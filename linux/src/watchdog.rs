use std::env;
use std::ffi::OsStr;
use std::fs;
use std::io;
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant, UNIX_EPOCH};

pub const ISOLATED_ENV: &str = "FERRY_FONTCONFIG_ISOLATED";
pub const ORIG_XDG_SET_ENV: &str = "FERRY_ORIG_XDG_CACHE_SET";
pub const ORIG_XDG_VAL_ENV: &str = "FERRY_ORIG_XDG_CACHE_HOME";

const BYPASS_STAMP: &str = "fontconfig-bypass";
const BYPASS_TTL: Duration = Duration::from_secs(7 * 24 * 60 * 60);
const ISOLATED_CACHE_SUBDIR: &str = "ferry/ui";
const RELOAD_WINDOW: Duration = Duration::from_secs(30);
const STALL_TIMEOUT: Duration = Duration::from_secs(15);

static RENDERER_READY: AtomicBool = AtomicBool::new(false);
static PENDING_RECOVERY_REEXEC: AtomicBool = AtomicBool::new(false);

pub struct ReloadGuard {
    last_reload: Option<Instant>,
    reloads_in_window: u32,
}

impl ReloadGuard {
    pub const fn new() -> Self {
        Self {
            last_reload: None,
            reloads_in_window: 0,
        }
    }

    pub fn allow(&mut self, now: Instant) -> bool {
        match self.last_reload {
            Some(prev) if now.saturating_duration_since(prev) < RELOAD_WINDOW => {
                if self.reloads_in_window >= 1 {
                    return false;
                }
                self.reloads_in_window += 1;
                self.last_reload = Some(now);
                true
            }
            _ => {
                self.reloads_in_window = 1;
                self.last_reload = Some(now);
                true
            }
        }
    }

    #[cfg(test)]
    pub fn reset(&mut self) {
        self.last_reload = None;
        self.reloads_in_window = 0;
    }
}

pub fn mark_renderer_ready() {
    RENDERER_READY.store(true, Ordering::SeqCst);
}

pub fn is_renderer_ready() -> bool {
    RENDERER_READY.load(Ordering::SeqCst)
}

pub fn stall_timeout() -> Duration {
    STALL_TIMEOUT
}

pub fn user_fontconfig_dir(xdg_cache: Option<&Path>, home: Option<&Path>) -> Option<PathBuf> {
    let base = xdg_cache
        .filter(|p| !p.as_os_str().is_empty())
        .map(PathBuf::from)
        .or_else(|| home.map(|h| h.join(".cache")))?;
    Some(base.join("fontconfig"))
}

pub fn state_dir(xdg_state: Option<&Path>, home: Option<&Path>) -> Option<PathBuf> {
    let base = xdg_state
        .filter(|p| !p.as_os_str().is_empty())
        .map(PathBuf::from)
        .or_else(|| home.map(|h| h.join(".local/state")))?;
    Some(base.join("ferry"))
}

pub fn isolated_cache_dir(xdg_cache: Option<&Path>, home: Option<&Path>) -> Option<PathBuf> {
    let base = xdg_cache
        .filter(|p| !p.as_os_str().is_empty())
        .map(PathBuf::from)
        .or_else(|| home.map(|h| h.join(".cache")))?;
    Some(base.join(ISOLATED_CACHE_SUBDIR))
}

pub fn compute_fontconfig_fingerprint(dir: &Path) -> Option<String> {
    let entries = fs::read_dir(dir).ok()?;
    let mut parts = Vec::new();
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if !name.contains(".cache-") {
            continue;
        }
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        let mtime = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_secs())
            .unwrap_or(0);
        parts.push(format!("{}:{}:{}", name, meta.len(), mtime));
    }
    if parts.is_empty() {
        return None;
    }
    parts.sort();
    Some(parts.join("|"))
}

pub fn record_bypass(state_root: &Path, fingerprint: &str) -> io::Result<()> {
    fs::create_dir_all(state_root)?;
    fs::write(state_root.join(BYPASS_STAMP), format!("{}\n", fingerprint))
}

pub fn bypass_matches(state_root: &Path, fingerprint: &str) -> bool {
    let stamp = state_root.join(BYPASS_STAMP);
    if let Ok(meta) = fs::metadata(&stamp) {
        if meta
            .modified()
            .ok()
            .and_then(|t| t.elapsed().ok())
            .is_some_and(|age| age > BYPASS_TTL)
        {
            let _ = fs::remove_file(&stamp);
            return false;
        }
    }
    fs::read_to_string(&stamp)
        .map(|s| s.trim() == fingerprint)
        .unwrap_or(false)
}

pub fn configure_isolated_command(cmd: &mut Command, isolated_dir: &Path, orig_xdg: Option<&OsStr>) {
    cmd.env(ISOLATED_ENV, "1");
    cmd.env("XDG_CACHE_HOME", isolated_dir);
    match orig_xdg {
        Some(val) => {
            cmd.env(ORIG_XDG_SET_ENV, "1");
            cmd.env(ORIG_XDG_VAL_ENV, val);
        }
        None => {
            cmd.env(ORIG_XDG_SET_ENV, "0");
            cmd.env_remove(ORIG_XDG_VAL_ENV);
        }
    }
}

pub fn restore_user_env(cmd: &mut Command) {
    if env::var(ISOLATED_ENV).as_deref() != Ok("1") {
        return;
    }
    cmd.env_remove(ISOLATED_ENV);
    if env::var(ORIG_XDG_SET_ENV).as_deref() == Ok("1") {
        if let Ok(val) = env::var(ORIG_XDG_VAL_ENV) {
            cmd.env("XDG_CACHE_HOME", val);
        }
    } else {
        cmd.env_remove("XDG_CACHE_HOME");
    }
    cmd.env_remove(ORIG_XDG_SET_ENV);
    cmd.env_remove(ORIG_XDG_VAL_ENV);
}

pub fn reexec_if_bypassed(args: &[String]) {
    if env::var(ISOLATED_ENV).as_deref() == Ok("1") {
        return;
    }
    let home = env::var_os("HOME").map(PathBuf::from);
    let xdg_cache = env::var_os("XDG_CACHE_HOME").map(PathBuf::from);
    let xdg_state = env::var_os("XDG_STATE_HOME").map(PathBuf::from);

    let (Some(fc_dir), Some(st_dir), Some(iso_dir)) = (
        user_fontconfig_dir(xdg_cache.as_deref(), home.as_deref()),
        state_dir(xdg_state.as_deref(), home.as_deref()),
        isolated_cache_dir(xdg_cache.as_deref(), home.as_deref()),
    ) else {
        return;
    };

    let Some(fp) = compute_fontconfig_fingerprint(&fc_dir) else {
        return;
    };
    if !bypass_matches(&st_dir, &fp) {
        return;
    }
    exec_isolated(args, &iso_dir);
}

pub fn prepare_fontconfig_recovery_if_stalled() -> bool {
    if is_renderer_ready() || env::var(ISOLATED_ENV).as_deref() == Ok("1") {
        return false;
    }
    let home = env::var_os("HOME").map(PathBuf::from);
    let xdg_cache = env::var_os("XDG_CACHE_HOME").map(PathBuf::from);
    let xdg_state = env::var_os("XDG_STATE_HOME").map(PathBuf::from);

    let (Some(fc_dir), Some(st_dir), Some(iso_dir)) = (
        user_fontconfig_dir(xdg_cache.as_deref(), home.as_deref()),
        state_dir(xdg_state.as_deref(), home.as_deref()),
        isolated_cache_dir(xdg_cache.as_deref(), home.as_deref()),
    ) else {
        return false;
    };

    let Some(fp) = compute_fontconfig_fingerprint(&fc_dir) else {
        return false;
    };
    if record_bypass(&st_dir, &fp).is_err() || fs::create_dir_all(&iso_dir).is_err() {
        return false;
    }
    PENDING_RECOVERY_REEXEC.store(true, Ordering::SeqCst);
    true
}

pub fn exec_pending_recovery(args: &[String]) {
    if !PENDING_RECOVERY_REEXEC.swap(false, Ordering::SeqCst) {
        return;
    }
    let home = env::var_os("HOME").map(PathBuf::from);
    let xdg_cache = env::var_os("XDG_CACHE_HOME").map(PathBuf::from);
    let Some(iso_dir) = isolated_cache_dir(xdg_cache.as_deref(), home.as_deref()) else {
        return;
    };
    exec_isolated(args, &iso_dir);
}

fn exec_isolated(args: &[String], iso_dir: &Path) {
    if fs::create_dir_all(iso_dir).is_err() {
        return;
    }
    let Ok(exe) = env::current_exe() else {
        return;
    };
    let mut cmd = Command::new(exe);
    if args.len() > 1 {
        cmd.args(&args[1..]);
    }
    let orig_xdg = env::var_os("XDG_CACHE_HOME");
    configure_isolated_command(&mut cmd, iso_dir, orig_xdg.as_deref());
    let _ = cmd.exec();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reload_guard_blocks_crash_loops_within_window() {
        let mut guard = ReloadGuard::new();
        let t0 = Instant::now();
        assert!(guard.allow(t0));
        assert!(!guard.allow(t0 + Duration::from_secs(5)));
        assert!(guard.allow(t0 + Duration::from_secs(31)));
        guard.reset();
        assert!(guard.allow(t0 + Duration::from_secs(32)));
    }

    #[test]
    fn fontconfig_fingerprint_and_bypass_roundtrip() {
        let tmp = env::temp_dir().join(format!("ferry-fc-test-{}", std::process::id()));
        let fc = tmp.join("fontconfig");
        let st = tmp.join("state");
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&fc).unwrap();
        fs::write(fc.join("abc123-le64.cache-8"), b"0123456789abcdef0123456789abcdef").unwrap();

        let fp = compute_fontconfig_fingerprint(&fc).expect("fingerprint");
        assert!(!bypass_matches(&st, &fp));
        record_bypass(&st, &fp).unwrap();
        assert!(bypass_matches(&st, &fp));
        assert!(!bypass_matches(&st, "different"));

        let _ = fs::remove_dir_all(&tmp);
    }
}
