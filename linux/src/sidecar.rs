use std::env;
use std::fs;
use std::io::{self, BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use gtk4::gio;
use gtk4::gio::prelude::*;
use gtk4::glib;
use serde_json::{json, Value};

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

pub fn load_or_create_master_key() -> io::Result<String> {
    if let Ok(output) = Command::new("secret-tool")
        .args(["lookup", "service", "js.ferry.app", "account", "master-key"])
        .output()
    {
        if output.status.success() {
            let trimmed = String::from_utf8_lossy(&output.stdout).trim().to_string();
            if let Ok(decoded) = BASE64.decode(&trimmed) {
                if decoded.len() == 32 {
                    return Ok(trimmed);
                }
            }
        }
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

    if is_flatpak_env() {
        if let Ok(portal_key) = retrieve_flatpak_portal_secret() {
            return Ok(portal_key);
        }
    }

    if env::var("FERRY_ALLOW_EPHEMERAL_KEY").as_deref() == Ok("1") {
        return Ok(encoded);
    }

    Err(io::Error::new(
        io::ErrorKind::PermissionDenied,
        "Freedesktop Secret Service (secret-tool) is unavailable",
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

    let conn = gio::bus_get_sync(gio::BusType::Session, gio::Cancellable::NONE)
        .map_err(|e| {
            unsafe {
                libc::close(read_fd);
            }
            io::Error::other(e.to_string())
        })?;

    let options: std::collections::HashMap<String, glib::Variant> = std::collections::HashMap::new();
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

pub struct Sidecar {
    child: Mutex<Option<Child>>,
    stdin: Mutex<Option<ChildStdin>>,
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
            .stderr(Stdio::null());
        if resources.is_packaged {
            cmd.env("FERRY_PACKAGED", "1");
        }
        crate::watchdog::restore_user_env(&mut cmd);

        let mut child = cmd.spawn()?;
        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| io::Error::other("Failed to open sidecar stdin"))?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| io::Error::other("Failed to open sidecar stdout"))?;

        let sidecar = Arc::new(Self {
            child: Mutex::new(Some(child)),
            stdin: Mutex::new(Some(stdin)),
            running: AtomicBool::new(true),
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

    pub fn send(&self, payload: &Value) {
        let Ok(mut encoded) = serde_json::to_string(payload) else {
            return;
        };
        encoded.push('\n');
        if let Ok(mut guard) = self.stdin.lock() {
            if let Some(stdin) = guard.as_mut() {
                if stdin.write_all(encoded.as_bytes()).is_err() || stdin.flush().is_err() {
                    *guard = None;
                }
            }
        }
    }

    pub fn shutdown(&self) {
        self.send(&json!({ "type": "shutdown" }));
        if let Ok(mut guard) = self.stdin.lock() {
            *guard = None;
        }
        let Ok(mut child_guard) = self.child.lock() else {
            return;
        };
        let Some(mut child) = child_guard.take() else {
            return;
        };

        if wait_for_exit(&mut child, Duration::from_millis(2500)) {
            self.running.store(false, Ordering::SeqCst);
            return;
        }

        unsafe {
            libc::kill(child.id() as libc::pid_t, libc::SIGTERM);
        }
        if wait_for_exit(&mut child, Duration::from_millis(2000)) {
            self.running.store(false, Ordering::SeqCst);
            return;
        }

        let _ = child.kill();
        let _ = child.wait();
        self.running.store(false, Ordering::SeqCst);
    }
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
}
