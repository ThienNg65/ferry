use std::fs;
use std::path::{Path, PathBuf};

use gtk4::gio;
use gtk4::glib;
use webkit6::{URISchemeRequest, WebContext};

pub fn register_ferry_scheme(context: &WebContext, renderer_root: PathBuf) {
    let canonical_root = renderer_root.canonicalize().unwrap_or(renderer_root);
    context.register_uri_scheme("ferry", move |request: &URISchemeRequest| {
        handle_request(request, &canonical_root);
    });
}

fn resolve_asset_path(root: &Path, rel: &str) -> Option<PathBuf> {
    let candidate = root.join(rel);
    if let Ok(resolved) = candidate.canonicalize() {
        if resolved.starts_with(root) {
            if resolved.is_dir() {
                let idx = resolved.join("index.html").canonicalize().ok()?;
                return idx.starts_with(root).then_some(idx);
            }
            return Some(resolved);
        }
        return None;
    }
    if Path::new(rel).extension().is_none() {
        let idx = root.join("index.html").canonicalize().ok()?;
        return idx.starts_with(root).then_some(idx);
    }
    None
}

fn handle_request(request: &URISchemeRequest, root: &Path) {
    let uri = match request.uri() {
        Some(u) => u.to_string(),
        None => {
            finish_error(request, "Missing URI");
            return;
        }
    };

    let Some(rel) = extract_relative_path(&uri) else {
        finish_error(request, "Invalid path");
        return;
    };

    let request = request.clone();
    let root = root.to_path_buf();
    glib::MainContext::default().spawn_local(async move {
        let result = gio::spawn_blocking(move || {
            let resolved = resolve_asset_path(&root, &rel)?;
            let bytes = fs::read(&resolved).ok()?;
            let mime = mime_for_path(&resolved);
            Some((bytes, mime))
        })
        .await
        .ok()
        .flatten();

        match result {
            Some((bytes, mime)) => {
                let len = bytes.len() as i64;
                let stream = gio::MemoryInputStream::from_bytes(&glib::Bytes::from_owned(bytes));
                request.finish(&stream, len, Some(mime));
            }
            None => finish_error(&request, "Not found"),
        }
    });
}

fn finish_error(request: &URISchemeRequest, message: &str) {
    let mut err = glib::Error::new(gio::IOErrorEnum::NotFound, message);
    request.finish_error(&mut err);
}

fn hex_val(byte: u8) -> Option<u8> {
    match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        b'A'..=b'F' => Some(byte - b'A' + 10),
        _ => None,
    }
}

pub fn percent_decode(input: &str) -> Option<String> {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(hi), Some(lo)) = (hex_val(bytes[i + 1]), hex_val(bytes[i + 2])) {
                let decoded_byte = (hi << 4) | lo;
                if decoded_byte == 0 {
                    return None;
                }
                out.push(decoded_byte);
                i += 3;
                continue;
            }
        }
        if bytes[i] == 0 {
            return None;
        }
        out.push(bytes[i]);
        i += 1;
    }
    Some(String::from_utf8_lossy(&out).into_owned())
}

pub fn extract_relative_path(uri: &str) -> Option<String> {
    let without_scheme = uri.strip_prefix("ferry://").unwrap_or("");
    let path_part = match without_scheme.find('/') {
        Some(idx) => &without_scheme[idx + 1..],
        None => "",
    };
    let clean = path_part.split(['?', '#']).next().unwrap_or("");
    let decoded = percent_decode(clean)?;
    let trimmed = decoded.trim_start_matches('/');
    if trimmed.is_empty() {
        Some("index.html".to_string())
    } else {
        Some(trimmed.to_string())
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
        Some("txt") => "text/plain; charset=utf-8",
        Some("json") | Some("map") => "application/json",
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("webp") => "image/webp",
        Some("gif") => "image/gif",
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
        assert_eq!(extract_relative_path("ferry://app"), Some("index.html".to_string()));
        assert_eq!(extract_relative_path("ferry://app/"), Some("index.html".to_string()));
        assert_eq!(
            extract_relative_path("ferry://app/assets/app.js?v=1"),
            Some("assets/app.js".to_string())
        );
        assert_eq!(
            extract_relative_path("ferry://app/assets/my%20font.woff2"),
            Some("assets/my font.woff2".to_string())
        );
        assert_eq!(
            extract_relative_path("ferry://app/%2Fetc/passwd"),
            Some("etc/passwd".to_string())
        );
        assert_eq!(extract_relative_path("ferry://app/bad%00path"), None);
    }

    #[test]
    fn resolves_expected_mime_types() {
        assert_eq!(mime_for_path(Path::new("index.html")), "text/html; charset=utf-8");
        assert_eq!(mime_for_path(Path::new("bundle.mjs")), "text/javascript; charset=utf-8");
        assert_eq!(mime_for_path(Path::new("style.css")), "text/css; charset=utf-8");
        assert_eq!(mime_for_path(Path::new("hero.webp")), "image/webp");
        assert_eq!(mime_for_path(Path::new("unknown.bin")), "application/octet-stream");
    }
}
