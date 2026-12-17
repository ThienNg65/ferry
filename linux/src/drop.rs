use std::fs;
use std::time::UNIX_EPOCH;

use gtk4::gdk;
use gtk4::gio;
use gtk4::prelude::*;
use serde_json::json;
use webkit6::prelude::*;
use webkit6::WebView;

pub fn attach_drop_target(webview: &WebView) {
    let target = gtk4::DropTarget::new(gdk::FileList::static_type(), gdk::DragAction::COPY);
    let view = webview.clone();

    target.connect_drop(move |_, value, _, _| {
        let Ok(file_list) = value.get::<gdk::FileList>() else {
            return false;
        };
        let items: Vec<serde_json::Value> = file_list
            .files()
            .into_iter()
            .filter_map(|f| f.path())
            .map(|path| {
                let meta = fs::metadata(&path).ok();
                let size = meta.as_ref().map(|m| m.len() as i64).unwrap_or(-1);
                let is_dir = meta.as_ref().map(|m| m.is_dir()).unwrap_or(false);
                let mtime = meta
                    .as_ref()
                    .and_then(|m| m.modified().ok())
                    .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                    .map(|d| d.as_millis() as i64)
                    .unwrap_or(0);
                let name = path
                    .file_name()
                    .map(|n| n.to_string_lossy().to_string())
                    .unwrap_or_default();
                json!({
                    "name": name,
                    "path": path.to_string_lossy(),
                    "size": size,
                    "mtime": mtime,
                    "isDir": is_dir,
                })
            })
            .collect();

        if let Ok(serialized) = serde_json::to_string(&items) {
            let script = format!(
                "window.__ferryNative&&window.__ferryNative.setDropFiles({})",
                serialized
            );
            view.evaluate_javascript(&script, None, None, gio::Cancellable::NONE, |_| {});
        }
        false
    });

    webview.add_controller(target);
}
