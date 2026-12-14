use std::cell::RefCell;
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

pub struct Bridge {
    webview: WebView,
    window: gtk4::ApplicationWindow,
    sidecar: Arc<Sidecar>,
    in_flight_rpcs: RefCell<HashSet<String>>,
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

    pub fn forward_sidecar_message(&self, object: Value, raw_line: String) {
        if let Some(id) = object.get("id") {
            if object.get("result").is_some() {
                if let Some(id_str) = id.as_str() {
                    self.in_flight_rpcs.borrow_mut().remove(id_str);
                }
                self.emit_raw("rpc_reply", &raw_line);
                return;
            }
        }
        if let Some(channel) = object.get("event").and_then(Value::as_str) {
            let detail = json!({
                "channel": channel,
                "payload": object.get("payload").cloned().unwrap_or(Value::Null),
            });
            if let Ok(serialized) = serde_json::to_string(&detail) {
                self.emit_raw("rpc_event", &serialized);
            }
        }
    }

    pub fn handle_sidecar_exit(&self) {
        let pending: Vec<String> = self.in_flight_rpcs.borrow_mut().drain().collect();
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

    fn handle_op(self: &Rc<Self>, id: i64, op: &str, args: Value) {
        match op {
            "init" => {
                watchdog::mark_renderer_ready();
                self.reply(id, Value::Null, None);
                let weak = Rc::downgrade(self);
                glib::idle_add_local_once(move || {
                    if let Some(b) = weak.upgrade() {
                        b.emit_raw("sidecar:ready", "{}");
                    }
                });
            }
            "stats" => {
                let connected = if self.sidecar.is_running() {
                    vec!["js.ferry.sidecar"]
                } else {
                    vec![]
                };
                self.reply(
                    id,
                    json!({ "loaded": ["js.ferry.sidecar"], "connected": connected }),
                    None,
                );
            }
            "sidecar" => {
                let Some(event) = args.get("event").and_then(Value::as_str) else {
                    self.reply(id, Value::Null, Some("bad event"));
                    return;
                };
                let data = args.get("data").cloned().unwrap_or(Value::Null);
                if event == "rpc_invoke" {
                    if let Some(rid) = data.get("id") {
                        if let Some(rid_str) = rid.as_str() {
                            self.in_flight_rpcs.borrow_mut().insert(rid_str.to_string());
                        }
                        self.sidecar.send(&json!({
                            "id": rid,
                            "channel": data.get("channel").cloned().unwrap_or_else(|| json!("")),
                            "args": data.get("args").cloned().unwrap_or_else(|| json!([])),
                        }));
                    }
                } else if event == "rpc_send" {
                    self.sidecar.send(&json!({
                        "type": "send",
                        "channel": data.get("channel").cloned().unwrap_or_else(|| json!("")),
                        "payload": data.get("payload").cloned().unwrap_or(Value::Null),
                    }));
                }
                self.reply(id, Value::Null, None);
            }
            "window.minimize" => {
                self.window.minimize();
                self.reply(id, Value::Null, None);
            }
            "window.isMinimized" => {
                self.reply(id, json!(!self.window.is_visible()), None);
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
                let (w, h) = self.window.default_size();
                self.reply(id, json!({ "width": w.max(0), "height": h.max(0) }), None);
            }
            "window.setSize" => {
                let (cur_w, cur_h) = self.window.default_size();
                let w = args
                    .get("width")
                    .and_then(Value::as_f64)
                    .map(|v| v as i32)
                    .unwrap_or(cur_w);
                let h = args
                    .get("height")
                    .and_then(Value::as_f64)
                    .map(|v| v as i32)
                    .unwrap_or(cur_h);
                self.window.set_default_size(w, h);
                self.reply(id, Value::Null, None);
            }
            "window.move" => {
                self.reply(id, Value::Null, None);
            }
            "app.exit" => {
                self.sidecar.shutdown();
                self.window.close();
                self.reply(id, Value::Null, None);
            }
            "openExternal" => {
                let Some(url) = args.get("url").and_then(Value::as_str) else {
                    self.reply(id, Value::Null, Some("Only absolute HTTPS URLs can be opened"));
                    return;
                };
                match open_external_https(url) {
                    Ok(()) => self.reply(id, Value::Null, None),
                    Err(msg) => self.reply(id, Value::Null, Some(msg)),
                }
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
                let clipboard = self.window.clipboard();
                clipboard.read_text_async(gio::Cancellable::NONE, move |res| {
                    let text = res.ok().flatten().map(|s| s.to_string()).unwrap_or_default();
                    bridge.reply(id, json!(text), None);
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
                dialog.set_initial_folder(Some(&gio::File::for_path(default_path)));
            }
        }

        let bridge = Rc::clone(self);
        if folder {
            dialog.select_folder(Some(&self.window), gio::Cancellable::NONE, move |res| {
                let path = res
                    .ok()
                    .and_then(|f| f.path())
                    .map(|p| p.to_string_lossy().to_string())
                    .unwrap_or_default();
                bridge.reply(id, json!(path), None);
            });
            return;
        }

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
                bridge.reply(id, json!(paths), None);
            });
        } else {
            dialog.open(Some(&self.window), gio::Cancellable::NONE, move |res| {
                let paths: Vec<String> = res
                    .ok()
                    .and_then(|f| f.path())
                    .map(|p| vec![p.to_string_lossy().to_string()])
                    .unwrap_or_default();
                bridge.reply(id, json!(paths), None);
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
        let bridge = Rc::clone(self);
        dialog.save(Some(&self.window), gio::Cancellable::NONE, move |res| {
            let path = res
                .ok()
                .and_then(|f| f.path())
                .map(|p| p.to_string_lossy().to_string())
                .unwrap_or_default();
            bridge.reply(id, json!(path), None);
        });
    }
}

pub fn is_trusted_app_origin(uri: &str) -> bool {
    uri == "ferry://app" || uri.starts_with("ferry://app/")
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_app_origin() {
        assert!(is_trusted_app_origin("ferry://app"));
        assert!(is_trusted_app_origin("ferry://app/index.html"));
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
}
