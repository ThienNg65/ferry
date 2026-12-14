use std::fs;
use std::path::{Path, PathBuf};

use gtk4::gio;
use gtk4::glib;
use webkit6::prelude::*;
use webkit6::{URISchemeRequest, WebContext};

pub fn register_ferry_scheme(context: &WebContext, renderer_root: PathBuf) {
    let canonical_root = renderer_root.canonicalize().unwrap_or(renderer_root);
    context.register_uri_scheme("ferry", move |request: &URISchemeRequest| {
        handle_request(request, &canonical_root);
    });
}

fn handle_request(request: &URISchemeRequest, root: &Path) {
    let uri = match request.uri() {
        Some(u) => u.to_string(),
        None => {
            finish_error(request, "Missing URI");
            return;
        }
    };

    let rel = extract_relative_path(&uri);
    let candidate = root.join(rel);
    let resolved = match candidate.canonicalize() {
        Ok(p) if p.starts_with(root) => p,
        _ => {
            finish_error(request, "Not found");
            return;
        }
    };

    match fs::read(&resolved) {
        Ok(bytes) => {
            let mime = mime_for_path(&resolved);
            let len = bytes.len() as i64;
            let stream = gio::MemoryInputStream::from_bytes(&glib::Bytes::from_owned(bytes));
            request.finish(&stream, len, Some(mime));
        }
        Err(_) => finish_error(request, "Not found"),
    }
}

fn finish_error(request: &URISchemeRequest, message: &str) {
    let err = glib::Error::new(gio::IOErrorEnum::NotFound, message);
    request.finish_error(&err);
}

pub fn extract_relative_path(uri: &str) -> String {
    let without_scheme = uri.strip_prefix("ferry://").unwrap_or("");
    let path_part = match without_scheme.find('/') {
        Some(idx) => &without_scheme[idx + 1..],
        None => "",
    };
    let clean = path_part
        .split(['?', '#'])
        .next()
        .unwrap_or("")
        .trim_start_matches('/');
    if clean.is_empty() {
        "index.html".to_string()
    } else {
        clean.to_string()
    }
}

pub fn mime_for_path(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .as_deref()
    {
        Some("html") => "text/html; charset=utf-8",
        Some("js") | Some("mjs") => "text/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("json") | Some("map") => "application/json",
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("woff") => "font/woff",
        Some("woff2") => "font/woff2",
        Some("ttf") => "font/ttf",
        Some("wasm") => "application/wasm",
        Some("ico") => "image/x-icon",
        _ => "application/octet-stream",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defaults_root_uri_to_index_html() {
        assert_eq!(extract_relative_path("ferry://app"), "index.html");
        assert_eq!(extract_relative_path("ferry://app/"), "index.html");
        assert_eq!(extract_relative_path("ferry://app/assets/app.js?v=1"), "assets/app.js");
    }

    #[test]
    fn resolves_expected_mime_types() {
        assert_eq!(mime_for_path(Path::new("index.html")), "text/html; charset=utf-8");
        assert_eq!(mime_for_path(Path::new("bundle.mjs")), "text/javascript; charset=utf-8");
        assert_eq!(mime_for_path(Path::new("style.css")), "text/css; charset=utf-8");
        assert_eq!(mime_for_path(Path::new("unknown.bin")), "application/octet-stream");
    }
}
