use std::env;
use std::fs::{self, OpenOptions};
use std::io::{self, BufRead, BufReader, Write};
use std::os::unix::fs::OpenOptionsExt;
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, SyncSender};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use gtk4::gio;
use gtk4::gio::prelude::*;
use gtk4::glib;
use serde_json::{json, Value};

const WRITER_QUEUE_CAPACITY: usize = 4096;
const SHUTDOWN_GRACE_MS: u64 = 2000;
const SIGTERM_GRACE_MS: u64 = 1000;
const MAX_SIDECAR_LOG_BYTES: u64 = 2 * 1024 * 1024;

#[derive(Clone, Debug)]
pub struct ResourcePaths {
    pub renderer_dir: PathBuf,
    pub sidecar_script: PathBuf,
    pub node_binary: PathBuf,
    pub is_packaged: bool,
}

impl ResourcePaths {
    pub fn resolve() -> io::Result<Self> {
        if let Ok(out_dir) = env::var("FERRY_OUT") {
            let base = PathBuf::from(out_dir);
            let node = env::var("FERRY_NODE")
                .map(PathBuf::from)
                .unwrap_or_else(|_| PathBuf::from("node"));
            return Ok(Self {
                renderer_dir: base.join("renderer"),
                sidecar_script: base.join("sidecar").join("index.cjs"),
                node_binary: node,
                is_packaged: false,
            });
        }

        let exe = env::current_exe()?;
        let exe_dir = exe
            .parent()
            .ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, "Missing executable parent"))?;

        let candidates = [
            exe_dir.to_path_buf(),
            exe_dir.join("../lib/ferry"),
            PathBuf::from("/usr/lib/ferry"),
            PathBuf::from("/app/lib/ferry"),
        ];

        Self::resolve_from_candidates(&candidates)
    }

    pub fn resolve_from_candidates(candidates: &[PathBuf]) -> io::Result<Self> {
        for base in candidates {
            let renderer_dir = base.join("renderer");
            let sidecar_script = [base.join("sidecar").join("index.cjs"), base.join("sidecar.cjs")]
                .into_iter()
                .find(|p| p.exists());
            let node_binary = [base.join("bin").join("node"), base.join("node")]
                .into_iter()
                .find(|p| p.exists());
            if let (true, Some(sidecar_script), Some(node_binary)) =
                (renderer_dir.exists(), sidecar_script, node_binary)
            {
                return Ok(Self {
                    renderer_dir,
                    sidecar_script,
                    node_binary,
                    is_packaged: true,
                });
            }
        }

        Err(io::Error::new(
            io::ErrorKind::NotFound,
            "Ferry resources (renderer, sidecar/index.cjs, bin/node) could not be located",
        ))
    }
}

pub fn data_dir() -> io::Result<PathBuf> {
    let base = env::var_os("XDG_DATA_HOME")
        .map(PathBuf::from)
        .or_else(|| env::var_os("HOME").map(|h| PathBuf::from(h).join(".local/share")))
        .ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, "Missing HOME/XDG_DATA_HOME"))?;
    let dir = base.join("ferry");
    fs::create_dir_all(&dir)?;
    Ok(dir)
}

enum KeyLookupResult {
    Found(String),
    NotFound,
    Unavailable(String),
}

fn lookup_secret_tool_key() -> KeyLookupResult {
    let output = match Command::new("secret-tool")
        .args(["lookup", "service", "js.ferry.app", "account", "master-key"])
        .output()
    {
        Ok(out) => out,
        Err(e) => return KeyLookupResult::Unavailable(e.to_string()),
    };

    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();

    if output.status.success() && !stdout.is_empty() {
        return match BASE64.decode(&stdout) {
            Ok(decoded) if decoded.len() == 32 => KeyLookupResult::Found(stdout),
            _ => KeyLookupResult::Unavailable("Stored Ferry master key is malformed".to_string()),
        };
    }

    if stdout.is_empty() && stderr.is_empty() {
        return KeyLookupResult::NotFound;
    }

    KeyLookupResult::Unavailable(if stderr.is_empty() {
        "secret-tool lookup failed".to_string()
    } else {
        stderr
    })
}

fn has_existing_vault_files(data_dir: &Path) -> bool {
    let Ok(entries) = fs::read_dir(data_dir) else {
        return false;
    };
    entries.flatten().any(|entry| {
        let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
        matches!(
            name.as_str(),
            "sites.json" | "keys.json" | "vault.json" | "credentials.json"
        ) || name.ends_with(".enc")
    })
}

pub fn load_or_create_master_key(app_data_dir: &Path) -> io::Result<String> {
    let mut unavailable_reason = "Freedesktop Secret Service (secret-tool) is unavailable".to_string();
    match lookup_secret_tool_key() {
        KeyLookupResult::Found(existing) => return Ok(existing),
        KeyLookupResult::NotFound => {
            if has_existing_vault_files(app_data_dir) {
                return Err(io::Error::new(
                    io::ErrorKind::PermissionDenied,
                    "Existing Ferry vault found but master key is missing from Secret Service",
                ));
            }
            let mut raw = [0u8; 32];
            read_random_bytes(&mut raw)?;
            let encoded = BASE64.encode(raw);

            let mut store = Command::new("secret-tool")
                .args([
                    "store",
                    "--label=Ferry Credential Vault Master Key",
                    "service",
                    "js.ferry.app",
                    "account",
                    "master-key",
                ])
                .stdin(Stdio::piped())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn();

            if let Ok(ref mut child) = store {
                if let Some(mut stdin) = child.stdin.take() {
                    let _ = stdin.write_all(encoded.as_bytes());
                }
                if let Ok(status) = child.wait() {
                    if status.success() {
                        return Ok(encoded);
                    }
                }
            }
        }
        KeyLookupResult::Unavailable(reason) => {
            unavailable_reason = reason;
        }
    }

    if is_flatpak_env() {
        if let Ok(portal_key) = retrieve_flatpak_portal_secret() {
            return Ok(portal_key);
        }
    }

    if env::var("FERRY_ALLOW_EPHEMERAL_KEY").as_deref() == Ok("1")
        && !has_existing_vault_files(app_data_dir)
    {
        let mut raw = [0u8; 32];
        read_random_bytes(&mut raw)?;
        return Ok(BASE64.encode(raw));
    }

    Err(io::Error::new(
        io::ErrorKind::PermissionDenied,
        unavailable_reason,
    ))
}

fn is_flatpak_env() -> bool {
    env::var_os("FLATPAK_ID").is_some() || Path::new("/.flatpak-info").exists()
}

fn retrieve_flatpak_portal_secret() -> io::Result<String> {
    use std::io::Read;
    use std::os::fd::FromRawFd;

    let mut fds = [0i32; 2];
    if unsafe { libc::pipe(fds.as_mut_ptr()) } != 0 {
        return Err(io::Error::last_os_error());
    }
    let read_fd = fds[0];
    let write_fd = fds[1];

    let fd_list = gio::UnixFDList::new();
    let handle_idx = match fd_list.append(write_fd) {
        Ok(idx) => idx,
        Err(e) => {
            unsafe {
                libc::close(read_fd);
                libc::close(write_fd);
            }
            return Err(io::Error::other(e.to_string()));
        }
    };
    unsafe {
        libc::close(write_fd);
    }

    let conn = gio::bus_get_sync(gio::BusType::Session, gio::Cancellable::NONE).map_err(|e| {
        unsafe {
            libc::close(read_fd);
        }
        io::Error::other(e.to_string())
    })?;

    let options: std::collections::HashMap<String, glib::Variant> =
        std::collections::HashMap::new();
    let params = (glib::variant::Handle::from(handle_idx), options).to_variant();
    let call_res = conn.call_with_unix_fd_list_sync(
        Some("org.freedesktop.portal.Desktop"),
        "/org/freedesktop/portal/desktop",
        "org.freedesktop.portal.Secret",
        "RetrieveSecret",
        Some(&params),
        None,
        gio::DBusCallFlags::NONE,
        5000,
        Some(&fd_list),
        gio::Cancellable::NONE,
    );

    drop(fd_list);

    if let Err(e) = call_res {
        unsafe {
            libc::close(read_fd);
        }
        return Err(io::Error::other(e.to_string()));
    }

    let mut reader = unsafe { fs::File::from_raw_fd(read_fd) };
    let mut secret = Vec::new();
    reader.read_to_end(&mut secret)?;
    if secret.len() < 32 {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "Flatpak Secret portal returned fewer than 32 bytes",
        ));
    }
    Ok(BASE64.encode(&secret[..32]))
}

fn read_random_bytes(buf: &mut [u8]) -> io::Result<()> {
    use std::io::Read;
    let mut urandom = fs::File::open("/dev/urandom")?;
    urandom.read_exact(buf)
}

fn open_sidecar_log(data_dir: &Path) -> Option<fs::File> {
    let path = data_dir.join("sidecar.log");
    let truncate = fs::metadata(&path)
        .map(|m| m.len() > MAX_SIDECAR_LOG_BYTES)
        .unwrap_or(false);
    OpenOptions::new()
        .create(true)
        .write(true)
        .append(!truncate)
        .truncate(truncate)
        .mode(0o600)
        .open(path)
        .ok()
}

pub struct Sidecar {
    child: Mutex<Option<Child>>,
    writer_tx: Mutex<Option<SyncSender<String>>>,
    running: AtomicBool,
}

impl Sidecar {
    pub fn start<F, E>(
        resources: &ResourcePaths,
        data_dir: &Path,
        key_b64: &str,
        on_message: F,
        on_exit: E,
    ) -> io::Result<Arc<Self>>
    where
        F: Fn(Value, String) + Send + Sync + 'static,
        E: Fn() + Send + Sync + 'static,
    {
        let mut cmd = Command::new(&resources.node_binary);
        cmd.arg(&resources.sidecar_script)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        if resources.is_packaged {
            cmd.env("FERRY_PACKAGED", "1");
        }
        crate::watchdog::restore_user_env(&mut cmd);

        let parent_pid = unsafe { libc::getpid() };
        unsafe {
            cmd.pre_exec(move || {
                libc::prctl(libc::PR_SET_PDEATHSIG, libc::SIGTERM);
                if libc::getppid() != parent_pid {
                    libc::_exit(1);
                }
                Ok(())
            });
        }

        let mut child = cmd.spawn()?;
        let mut stdin = child
            .stdin
            .take()
            .ok_or_else(|| io::Error::other("Failed to open sidecar stdin"))?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| io::Error::other("Failed to open sidecar stdout"))?;
        let stderr = child.stderr.take();

        if let Some(stderr) = stderr {
            let log_dir = data_dir.to_path_buf();
            thread::spawn(move || {
                let mut log_file = open_sidecar_log(&log_dir);
                let mut written_bytes = log_file
                    .as_ref()
                    .and_then(|f| f.metadata().ok())
                    .map(|m| m.len())
                    .unwrap_or(0);
                let mut reader = BufReader::new(stderr);
                let mut line = String::new();
                while let Ok(n) = reader.read_line(&mut line) {
                    if n == 0 {
                        break;
                    }
                    if let Some(ref mut file) = log_file {
                        let next_bytes = written_bytes.saturating_add(line.len() as u64);
                        if next_bytes <= MAX_SIDECAR_LOG_BYTES {
                            if file.write_all(line.as_bytes()).is_ok() {
                                written_bytes = next_bytes;
                            }
                        } else {
                            log_file = None;
                        }
                    }
                    line.clear();
                }
            });
        }

        let (tx, rx) = mpsc::sync_channel::<String>(WRITER_QUEUE_CAPACITY);

        let sidecar = Arc::new(Self {
            child: Mutex::new(Some(child)),
            writer_tx: Mutex::new(Some(tx)),
            running: AtomicBool::new(true),
        });

        let writer_sidecar = Arc::clone(&sidecar);
        thread::spawn(move || {
            for line in rx {
                if stdin.write_all(line.as_bytes()).is_err() || stdin.flush().is_err() {
                    break;
                }
            }
            if let Ok(mut guard) = writer_sidecar.writer_tx.lock() {
                *guard = None;
            }
        });

        let sidecar_ref = Arc::clone(&sidecar);
        let on_message = Arc::new(on_message);
        let on_exit = Arc::new(on_exit);

        thread::spawn(move || {
            let mut reader = BufReader::new(stdout);
            let mut line = String::new();
            loop {
                line.clear();
                match reader.read_line(&mut line) {
                    Ok(0) => break,
                    Ok(_) => {
                        let trimmed = line.trim();
                        if trimmed.is_empty() {
                            continue;
                        }
                        if let Ok(val) = serde_json::from_str::<Value>(trimmed) {
                            let raw = trimmed.to_string();
                            let cb = Arc::clone(&on_message);
                            glib::idle_add_once(move || cb(val, raw));
                        }
                    }
                    Err(_) => break,
                }
            }
            sidecar_ref.running.store(false, Ordering::SeqCst);
            if let Ok(mut guard) = sidecar_ref.writer_tx.lock() {
                *guard = None;
            }
            let exit_cb = Arc::clone(&on_exit);
            glib::idle_add_once(move || exit_cb());
        });

        sidecar.send(&json!({
            "type": "init",
            "key": key_b64,
            "dataDir": data_dir.to_string_lossy(),
        }));

        Ok(sidecar)
    }

    pub fn is_running(&self) -> bool {
        self.running.load(Ordering::SeqCst)
    }

    pub fn send(&self, payload: &Value) -> bool {
        if !self.is_running() {
            return false;
        }
        let Ok(mut encoded) = serde_json::to_string(payload) else {
            return false;
        };
        encoded.push('\n');
        let Ok(mut guard) = self.writer_tx.lock() else {
            return false;
        };
        let Some(ref tx) = *guard else {
            return false;
        };
        match tx.try_send(encoded) {
            Ok(()) => true,
            Err(std::sync::mpsc::TrySendError::Full(_)) => false,
            Err(std::sync::mpsc::TrySendError::Disconnected(_)) => {
                *guard = None;
                false
            }
        }
    }

    pub fn shutdown(&self) {
        let _ = self.send(&json!({ "type": "shutdown" }));
        if let Ok(mut guard) = self.writer_tx.lock() {
            *guard = None;
        }
        let Ok(mut child_guard) = self.child.lock() else {
            return;
        };
        let Some(mut child) = child_guard.take() else {
            return;
        };
        terminate_child(&mut child);
        self.running.store(false, Ordering::SeqCst);
    }

    pub fn shutdown_detached(self: &Arc<Self>) {
        let _ = self.send(&json!({ "type": "shutdown" }));
        if let Ok(mut guard) = self.writer_tx.lock() {
            *guard = None;
        }
        let child = self.child.lock().ok().and_then(|mut g| g.take());
        if let Some(mut child) = child {
            let sidecar_ref = Arc::clone(self);
            thread::spawn(move || {
                terminate_child(&mut child);
                sidecar_ref.running.store(false, Ordering::SeqCst);
            });
        } else {
            self.running.store(false, Ordering::SeqCst);
        }
    }
}

fn terminate_child(child: &mut Child) {
    if wait_for_exit(child, Duration::from_millis(SHUTDOWN_GRACE_MS)) {
        return;
    }

    unsafe {
        libc::kill(child.id() as libc::pid_t, libc::SIGTERM);
    }
    if wait_for_exit(child, Duration::from_millis(SIGTERM_GRACE_MS)) {
        return;
    }

    let _ = child.kill();
    let _ = child.wait();
}

fn wait_for_exit(child: &mut Child, timeout: Duration) -> bool {
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        match child.try_wait() {
            Ok(Some(_)) => return true,
            Ok(None) => thread::sleep(Duration::from_millis(25)),
            Err(_) => return true,
        }
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_packaged_linux_payload_layout() {
        let tmp = env::temp_dir().join(format!("ferry-linux-res-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(tmp.join("renderer")).unwrap();
        fs::create_dir_all(tmp.join("sidecar")).unwrap();
        fs::create_dir_all(tmp.join("bin")).unwrap();
        fs::write(tmp.join("sidecar").join("index.cjs"), b"").unwrap();
        fs::write(tmp.join("bin").join("node"), b"").unwrap();

        let resolved = ResourcePaths::resolve_from_candidates(std::slice::from_ref(&tmp))
            .expect("packaged layout should resolve");
        assert!(resolved.is_packaged);
        assert_eq!(resolved.renderer_dir, tmp.join("renderer"));
        assert_eq!(resolved.sidecar_script, tmp.join("sidecar").join("index.cjs"));
        assert_eq!(resolved.node_binary, tmp.join("bin").join("node"));

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn detects_existing_vault_files() {
        let tmp = env::temp_dir().join(format!("ferry-vault-check-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();
        assert!(!has_existing_vault_files(&tmp));
        fs::write(tmp.join("vault.enc"), b"encrypted").unwrap();
        assert!(has_existing_vault_files(&tmp));
        let _ = fs::remove_dir_all(&tmp);
    }
}
