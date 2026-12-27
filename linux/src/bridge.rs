use std::cell::{Cell, RefCell};
use std::collections::HashSet;
use std::process::Command;
use std::rc::Rc;
use std::sync::Arc;

use gtk4::gio;
use gtk4::glib;
use gtk4::prelude::*;
use serde_json::{json, Value};
use webkit6::prelude::*;
use webkit6::{UserContentManager, WebView};

use crate::sidecar::Sidecar;
use crate::watchdog;

pub const SIDECAR_EXTENSION_ID: &str = "js.ferry.sidecar";

pub struct Bridge {
    webview: WebView,
    window: gtk4::ApplicationWindow,
    sidecar: Arc<Sidecar>,
    in_flight_rpcs: RefCell<HashSet<String>>,
    last_direct_endpoint_event: RefCell<Option<String>>,
    doc_generation: Cell<u64>,
    closing: Cell<bool>,
}

impl Bridge {
    pub fn attach(
        webview: WebView,
        window: gtk4::ApplicationWindow,
        sidecar: Arc<Sidecar>,
        content_manager: &UserContentManager,
    ) -> Rc<Self> {
        let bridge = Rc::new(Self {
            webview,
            window,
            sidecar,
            in_flight_rpcs: RefCell::new(HashSet::new()),
            last_direct_endpoint_event: RefCell::new(None),
            doc_generation: Cell::new(0),
            closing: Cell::new(false),
        });

        let bridge_for_msg = Rc::clone(&bridge);
        content_manager.register_script_message_handler("ferry", None);
        content_manager.connect_script_message_received(Some("ferry"), move |_, js_value| {
            let uri = bridge_for_msg
                .webview
                .uri()
                .map(|u| u.to_string())
                .unwrap_or_default();
            if !is_trusted_app_origin(&uri) {
                return;
            }
            let Some(json_str) = js_value.to_json(0).map(|s| s.to_string()) else {
                return;
            };
            let Ok(body) = serde_json::from_str::<Value>(&json_str) else {
                return;
            };
            let Some(id) = body.get("id").and_then(Value::as_i64) else {
                return;
            };
            let Some(op) = body.get("op").and_then(Value::as_str) else {
                return;
            };
            let args = body
                .get("args")
                .cloned()
                .unwrap_or_else(|| Value::Object(Default::default()));
            bridge_for_msg.handle_op(id, op, args);
        });

        bridge
    }

    pub fn is_closing(&self) -> bool {
        self.closing.get()
    }

    pub fn mark_closing(&self) {
        self.closing.set(true);
    }

    pub fn forward_sidecar_message(&self, object: Value, raw_line: String) {
        if let Some(id) = object.get("id") {
            if object.get("result").is_some() || object.get("error").is_some() {
                let key = id
                    .as_str()
                    .map(str::to_string)
                    .unwrap_or_else(|| id.to_string());
                if !self.in_flight_rpcs.borrow_mut().remove(&key) {
                    return;
                }
                if object.get("result").is_none() {
                    if let Some(err_val) = object.get("error") {
                        let message = err_val
                            .as_str()
                            .map(str::to_string)
                            .unwrap_or_else(|| err_val.to_string());
                        let normalized = json!({
                            "id": id,
                            "result": {
                                "ok": false,
                                "code": "SIDECAR_ERROR",
                                "message": message,
                            }
                        });
                        if let Ok(serialized) = serde_json::to_string(&normalized) {
                            self.emit_raw("rpc_reply", &serialized);
                            return;
                        }
                    }
                }
                self.emit_raw("rpc_reply", &raw_line);
                return;
            }
        }
        if let Some(channel) = object.get("event").and_then(Value::as_str) {
            let serialized = serialize_and_cache_sidecar_event(
                &mut self.last_direct_endpoint_event.borrow_mut(),
                channel,
                &object,
            );
            if let Some(serialized) = serialized {
                self.emit_raw("rpc_event", &serialized);
            }
        }
    }

    pub fn handle_sidecar_exit(&self) {
        let pending = drain_sidecar_exit_state(
            &mut self.in_flight_rpcs.borrow_mut(),
            &mut self.last_direct_endpoint_event.borrow_mut(),
        );
        for id in pending {
            let failure = json!({
                "id": id,
                "result": {
                    "ok": false,
                    "code": "SIDECAR_EXITED",
                    "message": "The Ferry background process exited unexpectedly."
                }
            });
            if let Ok(serialized) = serde_json::to_string(&failure) {
                self.emit_raw("rpc_reply", &serialized);
            }
        }
        self.emit_raw("extClientDisconnect", &sidecar_disconnect_payload());
        self.emit_raw("sidecar:exit", "{}");
    }

    pub fn emit_raw(&self, event: &str, json_body: &str) {
        let Ok(event_literal) = serde_json::to_string(event) else {
            return;
        };
        let script = format!(
            "window.__ferryNative&&window.__ferryNative.emit({},{})",
            event_literal, json_body
        );
        self.webview
            .evaluate_javascript(&script, None, None, gio::Cancellable::NONE, |_| {});
    }

    fn reply(&self, id: i64, result: Value, error: Option<&str>) {
        let value_json = serde_json::to_string(&result).unwrap_or_else(|_| "null".to_string());
        let err_json = match error {
            Some(msg) => serde_json::to_string(msg).unwrap_or_else(|_| "\"error\"".to_string()),
            None => "undefined".to_string(),
        };
        let script = format!(
            "window.__ferryNative&&window.__ferryNative.reply({},{},{})",
            id, value_json, err_json
        );
        self.webview
            .evaluate_javascript(&script, None, None, gio::Cancellable::NONE, |_| {});
    }

    fn reply_for_generation(&self, generation: u64, id: i64, result: Value, error: Option<&str>) {
        if !is_current_generation(self.doc_generation.get(), generation) {
            return;
        }
        self.reply(id, result, error);
    }

    fn handle_op(self: &Rc<Self>, id: i64, op: &str, args: Value) {
        match op {
            "init" => {
                watchdog::mark_renderer_ready();
                self.doc_generation
                    .set(self.doc_generation.get().wrapping_add(1));
                self.in_flight_rpcs.borrow_mut().clear();
                self.reply(id, Value::Null, None);
                if self.sidecar.is_running() {
                    let weak = Rc::downgrade(self);
                    glib::idle_add_local_once(move || {
                        if let Some(b) = weak.upgrade() {
                            let events = init_replay_events(
                                b.sidecar.is_running(),
                                b.last_direct_endpoint_event.borrow().as_deref(),
                            );
                            for (event, payload) in events {
                                b.emit_raw(event, &payload);
                            }
                        }
                    });
                }
            }
            "stats" => {
                let connected = if self.sidecar.is_running() {
                    vec![SIDECAR_EXTENSION_ID]
                } else {
                    vec![]
                };
                self.reply(
                    id,
                    json!({ "loaded": [SIDECAR_EXTENSION_ID], "connected": connected }),
                    None,
                );
            }
            "sidecar" => {
                let Some(event) = args.get("event").and_then(Value::as_str) else {
                    self.reply(id, Value::Null, Some("bad event"));
                    return;
                };
                if !self.sidecar.is_running() {
                    self.reply(id, Value::Null, Some("The Ferry background process is not running."));
                    return;
                }
                let data = args.get("data").cloned().unwrap_or(Value::Null);
                if event == "rpc_invoke" {
                    if let Some(rid) = data.get("id") {
                        let key = rid
                            .as_str()
                            .map(str::to_string)
                            .unwrap_or_else(|| rid.to_string());
                        self.in_flight_rpcs.borrow_mut().insert(key.clone());
                        let sent = self.sidecar.send(&json!({
                            "id": rid,
                            "channel": data.get("channel").cloned().unwrap_or_else(|| json!("")),
                            "args": data.get("args").cloned().unwrap_or_else(|| json!([])),
                        }));
                        if !sent {
                            self.in_flight_rpcs.borrow_mut().remove(&key);
                            self.reply(id, Value::Null, Some("Failed to send request to Ferry background process."));
                            return;
                        }
                    }
                } else if event == "rpc_send" {
                    let sent = self.sidecar.send(&json!({
                        "type": "send",
                        "channel": data.get("channel").cloned().unwrap_or_else(|| json!("")),
                        "payload": data.get("payload").cloned().unwrap_or(Value::Null),
                    }));
                    if !sent {
                        self.reply(id, Value::Null, Some("Failed to send message to Ferry background process."));
                        return;
                    }
                }
                self.reply(id, Value::Null, None);
            }
            "window.minimize" => {
                self.window.minimize();
                self.reply(id, Value::Null, None);
            }
            "window.isMinimized" => {
                let minimized = self
                    .window
                    .surface()
                    .and_then(|s| s.downcast::<gtk4::gdk::Toplevel>().ok())
                    .is_some_and(|tl| tl.state().contains(gtk4::gdk::ToplevelState::MINIMIZED));
                self.reply(id, json!(minimized), None);
            }
            "window.maximize" => {
                self.window.maximize();
                self.reply(id, Value::Null, None);
            }
            "window.unmaximize" => {
                self.window.unmaximize();
                self.reply(id, Value::Null, None);
            }
            "window.isMaximized" => {
                self.reply(id, json!(self.window.is_maximized()), None);
            }
            "window.setFullScreen" => {
                self.window.fullscreen();
                self.reply(id, Value::Null, None);
            }
            "window.exitFullScreen" => {
                self.window.unfullscreen();
                self.reply(id, Value::Null, None);
            }
            "window.isFullScreen" => {
                self.reply(id, json!(self.window.is_fullscreen()), None);
            }
            "window.show" => {
                self.window.present();
                self.reply(id, Value::Null, None);
            }
            "window.setTitle" => {
                let title = args
                    .get("title")
                    .and_then(Value::as_str)
                    .unwrap_or("Ferry");
                self.window.set_title(Some(title));
                self.reply(id, Value::Null, None);
            }
            "window.getPosition" => {
                self.reply(id, json!({ "x": 0, "y": 0 }), None);
            }
            "window.getSize" => {
                let (default_w, default_h) = self.window.default_size();
                let (w, h) = resolve_window_size(
                    self.window.width(),
                    self.window.height(),
                    default_w,
                    default_h,
                );
                self.reply(id, json!({ "width": w, "height": h }), None);
            }
            "window.setSize" => {
                let (cur_w, cur_h) = self.window.default_size();
                let w = args
                    .get("width")
                    .and_then(Value::as_f64)
                    .map(|v| (v as i32).max(1))
                    .unwrap_or(cur_w.max(1));
                let h = args
                    .get("height")
                    .and_then(Value::as_f64)
                    .map(|v| (v as i32).max(1))
                    .unwrap_or(cur_h.max(1));
                self.window.set_default_size(w, h);
                self.reply(id, Value::Null, None);
            }
            "window.move" => {
                self.reply(id, Value::Null, None);
            }
            "app.exit" => {
                self.mark_closing();
                self.sidecar.shutdown_detached();
                self.window.close();
                self.reply(id, Value::Null, None);
            }
            "openExternal" => {
                let Some(url) = args.get("url").and_then(Value::as_str) else {
                    self.reply(id, Value::Null, Some("Only absolute HTTPS URLs can be opened"));
                    return;
                };
                if !validate_external_https_url(url) {
                    self.reply(id, Value::Null, Some("Only absolute HTTPS URLs can be opened"));
                    return;
                }
                let bridge = Rc::clone(self);
                let generation = self.doc_generation.get();
                let url_owned = url.to_string();
                glib::MainContext::default().spawn_local(async move {
                    let result = gio::spawn_blocking(move || open_external_https_checked(&url_owned))
                        .await
                        .unwrap_or(Err("Could not open the external URL"));
                    match result {
                        Ok(()) => bridge.reply_for_generation(generation, id, Value::Null, None),
                        Err(msg) => bridge.reply_for_generation(generation, id, Value::Null, Some(msg)),
                    }
                });
            }
            "dialog.open" => {
                self.open_file_dialog(id, &args, false);
            }
            "dialog.folder" => {
                self.open_file_dialog(id, &args, true);
            }
            "dialog.save" => {
                self.save_file_dialog(id, &args);
            }
            "clipboard.readText" => {
                let bridge = Rc::clone(self);
                let generation = self.doc_generation.get();
                let clipboard = self.window.clipboard();
                clipboard.read_text_async(gio::Cancellable::NONE, move |res| {
                    let text = res.ok().flatten().map(|s| s.to_string()).unwrap_or_default();
                    bridge.reply_for_generation(generation, id, json!(text), None);
                });
            }
            "path.get" => {
                let dir = glib::user_special_dir(glib::UserDirectory::Downloads)
                    .map(|p| p.to_string_lossy().to_string())
                    .unwrap_or_default();
                self.reply(id, json!(dir), None);
            }
            "log" => {
                self.reply(id, Value::Null, None);
            }
            _ => {
                self.reply(id, Value::Null, Some(&format!("Unknown native op: {}", op)));
            }
        }
    }

    fn open_file_dialog(self: &Rc<Self>, id: i64, args: &Value, folder: bool) {
        let dialog = gtk4::FileDialog::new();
        if let Some(title) = args.get("title").and_then(Value::as_str) {
            if !title.is_empty() {
                dialog.set_title(title);
            }
        }
        if let Some(default_path) = args.get("defaultPath").and_then(Value::as_str) {
            if !default_path.is_empty() {
                let path = std::path::Path::new(default_path);
                let init_dir = if !folder && path.is_file() {
                    path.parent().unwrap_or(path)
                } else {
                    path
                };
                if !init_dir.as_os_str().is_empty() {
                    dialog.set_initial_folder(Some(&gio::File::for_path(init_dir)));
                }
            }
        }

        let bridge = Rc::clone(self);
        let generation = self.doc_generation.get();
        if folder {
            dialog.select_folder(Some(&self.window), gio::Cancellable::NONE, move |res| {
                let path = res
                    .ok()
                    .and_then(|f| f.path())
                    .map(|p| p.to_string_lossy().to_string())
                    .unwrap_or_default();
                bridge.reply_for_generation(generation, id, json!(path), None);
            });
            return;
        }

        apply_file_filters(&dialog, args);

        let multi = args
            .get("multiSelections")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        if multi {
            dialog.open_multiple(Some(&self.window), gio::Cancellable::NONE, move |res| {
                let mut paths = Vec::new();
                if let Ok(model) = res {
                    for i in 0..model.n_items() {
                        if let Some(obj) = model.item(i) {
                            if let Ok(file) = obj.downcast::<gio::File>() {
                                if let Some(p) = file.path() {
                                    paths.push(p.to_string_lossy().to_string());
                                }
                            }
                        }
                    }
                }
                bridge.reply_for_generation(generation, id, json!(paths), None);
            });
        } else {
            dialog.open(Some(&self.window), gio::Cancellable::NONE, move |res| {
                let paths: Vec<String> = res
                    .ok()
                    .and_then(|f| f.path())
                    .map(|p| vec![p.to_string_lossy().to_string()])
                    .unwrap_or_default();
                bridge.reply_for_generation(generation, id, json!(paths), None);
            });
        }
    }

    fn save_file_dialog(self: &Rc<Self>, id: i64, args: &Value) {
        let dialog = gtk4::FileDialog::new();
        if let Some(title) = args.get("title").and_then(Value::as_str) {
            if !title.is_empty() {
                dialog.set_title(title);
            }
        }
        if let Some(default_path) = args.get("defaultPath").and_then(Value::as_str) {
            if !default_path.is_empty() {
                let path = std::path::Path::new(default_path);
                if let Some(parent) = path.parent() {
                    if !parent.as_os_str().is_empty() {
                        dialog.set_initial_folder(Some(&gio::File::for_path(parent)));
                    }
                }
                if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
                    dialog.set_initial_name(Some(name));
                }
            }
        }
        apply_file_filters(&dialog, args);
        let bridge = Rc::clone(self);
        let generation = self.doc_generation.get();
        dialog.save(Some(&self.window), gio::Cancellable::NONE, move |res| {
            let path = res
                .ok()
                .and_then(|f| f.path())
                .map(|p| p.to_string_lossy().to_string())
                .unwrap_or_default();
            bridge.reply_for_generation(generation, id, json!(path), None);
        });
    }
}

fn apply_file_filters(dialog: &gtk4::FileDialog, args: &Value) {
    let Some(filters_arr) = args.get("filters").and_then(Value::as_array) else {
        return;
    };
    if filters_arr.is_empty() {
        return;
    }
    let store = gio::ListStore::new::<gtk4::FileFilter>();
    let mut first_filter: Option<gtk4::FileFilter> = None;

    for item in filters_arr {
        let filter = gtk4::FileFilter::new();
        if let Some(name) = item.get("name").and_then(Value::as_str) {
            if !name.is_empty() {
                filter.set_name(Some(name));
            }
        }
        let mut added = false;
        if let Some(exts) = item.get("extensions").and_then(Value::as_array) {
            for ext in exts.iter().filter_map(Value::as_str) {
                let clean = ext.trim().trim_start_matches('.');
                if clean == "*" {
                    filter.add_pattern("*");
                    added = true;
                } else if !clean.is_empty() {
                    filter.add_suffix(clean);
                    added = true;
                }
            }
        }
        if added {
            if first_filter.is_none() {
                first_filter = Some(filter.clone());
            }
            store.append(&filter);
        }
    }

    if store.n_items() > 0 {
        dialog.set_filters(Some(&store));
        if let Some(default_filter) = first_filter {
            dialog.set_default_filter(Some(&default_filter));
        }
    }
}

fn drain_sidecar_exit_state(
    in_flight_rpcs: &mut HashSet<String>,
    last_direct_endpoint_event: &mut Option<String>,
) -> Vec<String> {
    *last_direct_endpoint_event = None;
    in_flight_rpcs.drain().collect()
}

fn init_replay_events(
    sidecar_running: bool,
    last_direct_endpoint_event: Option<&str>,
) -> Vec<(&'static str, String)> {
    if !sidecar_running {
        return Vec::new();
    }
    let mut events = vec![("sidecar:ready", "{}".to_string())];
    if let Some(event) = last_direct_endpoint_event {
        events.push(("rpc_event", event.to_string()));
    }
    events
}

fn serialize_and_cache_sidecar_event(
    cache: &mut Option<String>,
    channel: &str,
    object: &Value,
) -> Option<String> {
    let detail = json!({
        "channel": channel,
        "payload": object.get("payload").cloned().unwrap_or(Value::Null),
    });
    let serialized = serde_json::to_string(&detail).ok()?;
    if channel == "sidecar:directEndpoint" {
        *cache = Some(serialized.clone());
    }
    Some(serialized)
}

pub fn sidecar_disconnect_payload() -> String {
    serde_json::to_string(SIDECAR_EXTENSION_ID).unwrap_or_else(|_| "\"js.ferry.sidecar\"".to_string())
}

pub fn is_current_generation(current: u64, captured: u64) -> bool {
    current == captured
}

pub fn resolve_window_size(
    live_width: i32,
    live_height: i32,
    default_width: i32,
    default_height: i32,
) -> (i32, i32) {
    if live_width > 0 && live_height > 0 {
        (live_width, live_height)
    } else {
        (default_width.max(0), default_height.max(0))
    }
}

pub fn is_trusted_app_origin(uri: &str) -> bool {
    uri == "ferry://app"
        || uri.starts_with("ferry://app/")
        || uri.starts_with("ferry://app?")
        || uri.starts_with("ferry://app#")
}

pub fn validate_external_https_url(raw: &str) -> bool {
    let trimmed = raw.trim();
    if trimmed.contains(char::is_whitespace) {
        return false;
    }
    let Some(rest) = trimmed.strip_prefix("https://") else {
        return false;
    };
    let host = rest.split(['/', '?', '#']).next().unwrap_or("");
    !host.is_empty() && !host.starts_with('.')
}

pub fn open_external_https(url: &str) -> Result<(), &'static str> {
    if !validate_external_https_url(url) {
        return Err("Only absolute HTTPS URLs can be opened");
    }
    let mut cmd = Command::new("xdg-open");
    cmd.arg(url);
    watchdog::restore_user_env(&mut cmd);
    cmd.spawn()
        .map(|_| ())
        .map_err(|_| "Could not open the external URL")
}

fn open_external_https_checked(url: &str) -> Result<(), &'static str> {
    if !validate_external_https_url(url) {
        return Err("Only absolute HTTPS URLs can be opened");
    }
    let mut cmd = Command::new("xdg-open");
    cmd.arg(url);
    watchdog::restore_user_env(&mut cmd);
    match cmd.status() {
        Ok(status) if status.success() => Ok(()),
        _ => Err("Could not open the external URL"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn serializes_direct_endpoint_event_for_replay() {
        let event = json!({
            "event": "sidecar:directEndpoint",
            "payload": { "port": 43123, "token": "local-token" }
        });

        let serialized = serialize_and_cache_sidecar_event(
            &mut None,
            "sidecar:directEndpoint",
            &event,
        )
        .unwrap();
        let detail: Value = serde_json::from_str(&serialized).unwrap();

        assert_eq!(detail["channel"], "sidecar:directEndpoint");
        assert_eq!(detail["payload"]["port"], 43123);
        assert_eq!(detail["payload"]["token"], "local-token");
    }

    #[test]
    fn serializes_direct_endpoint_updates_without_losing_latest_payload() {
        let first = json!({ "payload": { "port": 1000, "token": "first" } });
        let latest = json!({ "payload": { "port": 2000, "token": "latest" } });

        let mut cache = None;
        serialize_and_cache_sidecar_event(&mut cache, "sidecar:directEndpoint", &first);
        serialize_and_cache_sidecar_event(&mut cache, "sidecar:ready", &json!({ "payload": {} }));
        serialize_and_cache_sidecar_event(&mut cache, "sidecar:directEndpoint", &latest);

        let detail: Value = serde_json::from_str(cache.as_deref().unwrap()).unwrap();

        assert_eq!(detail["payload"]["port"], 2000);
        assert_eq!(detail["payload"]["token"], "latest");
    }

    #[test]
    fn resolves_live_and_fallback_window_sizes() {
        assert_eq!(resolve_window_size(1440, 900, 1280, 800), (1440, 900));
        assert_eq!(resolve_window_size(0, 0, 1280, 800), (1280, 800));
        assert_eq!(resolve_window_size(1440, 0, 1280, 800), (1280, 800));
        assert_eq!(resolve_window_size(-1, 500, -10, 800), (0, 800));
    }

    #[test]
    fn validates_app_origin() {
        assert!(is_trusted_app_origin("ferry://app"));
        assert!(is_trusted_app_origin("ferry://app/index.html"));
        assert!(is_trusted_app_origin("ferry://app?tab=1"));
        assert!(is_trusted_app_origin("ferry://app#settings"));
        assert!(!is_trusted_app_origin("ferry://evil/index.html"));
        assert!(!is_trusted_app_origin("https://ferryssh.com"));
        assert!(!is_trusted_app_origin("file:///tmp/index.html"));
    }

    #[test]
    fn validates_external_https_urls() {
        assert!(validate_external_https_url("https://ferryssh.com/pricing"));
        assert!(!validate_external_https_url("http://ferryssh.com"));
        assert!(!validate_external_https_url("javascript:alert(1)"));
        assert!(!validate_external_https_url("file:///etc/passwd"));
        assert!(!validate_external_https_url("https://"));
    }

    #[test]
    fn guards_stale_document_generation() {
        assert!(is_current_generation(1, 1));
        assert!(!is_current_generation(2, 1));
    }

    #[test]
    fn formats_sidecar_disconnect_payload() {
        assert_eq!(sidecar_disconnect_payload(), "\"js.ferry.sidecar\"");
    }

    #[test]
    fn clears_cached_direct_endpoint_and_drains_in_flight_rpcs_on_sidecar_exit() {
        let mut cache = None;
        serialize_and_cache_sidecar_event(
            &mut cache,
            "sidecar:directEndpoint",
            &json!({ "payload": { "port": 43123, "token": "stale-token" } }),
        );
        let mut in_flight = HashSet::new();
        in_flight.insert("rpc-1".to_string());
        in_flight.insert("rpc-2".to_string());

        let mut drained = drain_sidecar_exit_state(&mut in_flight, &mut cache);
        drained.sort();

        assert!(cache.is_none());
        assert!(in_flight.is_empty());
        assert_eq!(drained, vec!["rpc-1".to_string(), "rpc-2".to_string()]);
        assert_eq!(
            init_replay_events(true, cache.as_deref()),
            vec![("sidecar:ready", "{}".to_string())]
        );

        serialize_and_cache_sidecar_event(
            &mut cache,
            "sidecar:directEndpoint",
            &json!({ "payload": { "port": 44999, "token": "fresh-token" } }),
        );
        let replayed = init_replay_events(true, cache.as_deref());
        assert_eq!(replayed.len(), 2);
        assert_eq!(replayed[0], ("sidecar:ready", "{}".to_string()));
        assert_eq!(replayed[1].0, "rpc_event");
        let detail: Value = serde_json::from_str(&replayed[1].1).unwrap();
        assert_eq!(detail["payload"]["port"], 44999);
        assert_eq!(detail["payload"]["token"], "fresh-token");
    }

    #[test]
    fn replays_sidecar_ready_then_cached_direct_endpoint_on_init_while_running() {
        let mut cache = None;
        let cached = serialize_and_cache_sidecar_event(
            &mut cache,
            "sidecar:directEndpoint",
            &json!({ "payload": { "port": 43123, "token": "active-token" } }),
        )
        .unwrap();

        let cold_start = init_replay_events(true, cache.as_deref());
        let reload = init_replay_events(true, cache.as_deref());
        let expected = vec![
            ("sidecar:ready", "{}".to_string()),
            ("rpc_event", cached),
        ];

        assert_eq!(cold_start, expected);
        assert_eq!(reload, expected);
        assert!(init_replay_events(false, cache.as_deref()).is_empty());
    }
}
