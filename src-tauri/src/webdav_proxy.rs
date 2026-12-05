//! `mdav://` — lets the webview load images and video from a WebDAV server
//! that needs authentication. An `<img>` or `<video>` cannot send an
//! Authorization header, so the frontend points them here instead and this
//! side adds the credentials. Only servers the frontend registered (i.e. ones
//! the user opened a workspace on) are reachable; this is not an open proxy.

use std::sync::Mutex;

use percent_encoding::percent_decode_str;
use tauri::http::{header, Request, Response, StatusCode};
use tauri::{Manager, Runtime, UriSchemeContext, UriSchemeResponder};
use tauri_plugin_http::reqwest;

/// Open-ended range requests (`bytes=N-`, which is what a video element sends)
/// are capped to this many bytes per response, so seeking through a long
/// recording never buffers the whole file in memory.
const MAX_CHUNK: u64 = 4 * 1024 * 1024;

struct Credential {
    base: String,
    username: String,
    password: String,
}

#[derive(Default)]
pub struct DavCredentials {
    entries: Mutex<Vec<Credential>>,
    client: Mutex<Option<reqwest::Client>>,
}

#[tauri::command]
pub fn webdav_register(
    base_url: String,
    username: String,
    password: String,
    state: tauri::State<'_, DavCredentials>,
) -> Result<(), String> {
    let base = base_url.trim_end_matches('/').to_string();
    let mut entries = state.entries.lock().map_err(|e| e.to_string())?;
    entries.retain(|c| !(c.base == base && c.username == username));
    entries.push(Credential { base, username, password });
    Ok(())
}

fn text_response(status: StatusCode, message: &str) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "text/plain")
        .body(message.as_bytes().to_vec())
        .unwrap_or_default()
}

/// `bytes=N-` becomes `bytes=N-(N+MAX_CHUNK-1)`; anything else is left alone.
fn bounded_range(range: &str) -> String {
    if let Some(start) = range.strip_prefix("bytes=").and_then(|r| r.strip_suffix('-')) {
        if let Ok(start) = start.parse::<u64>() {
            return format!("bytes={}-{}", start, start + MAX_CHUNK - 1);
        }
    }
    range.to_string()
}

fn target_url(request: &Request<Vec<u8>>) -> String {
    let path = request.uri().path().trim_start_matches('/');
    percent_decode_str(path).decode_utf8_lossy().into_owned()
}

async fn proxy<R: Runtime>(app: tauri::AppHandle<R>, request: Request<Vec<u8>>) -> Response<Vec<u8>> {
    let url = target_url(&request);
    let state = app.state::<DavCredentials>();
    let credential = {
        let Ok(entries) = state.entries.lock() else {
            return text_response(StatusCode::INTERNAL_SERVER_ERROR, "credential store poisoned");
        };
        entries
            .iter()
            .find(|c| url == c.base || url.starts_with(&format!("{}/", c.base)))
            .map(|c| (c.username.clone(), c.password.clone()))
    };
    let Some((username, password)) = credential else {
        return text_response(StatusCode::FORBIDDEN, "server not registered");
    };

    let client = {
        let Ok(mut slot) = state.client.lock() else {
            return text_response(StatusCode::INTERNAL_SERVER_ERROR, "client poisoned");
        };
        if slot.is_none() {
            // Same trust policy as the WebDAV client in the frontend, which
            // accepts self-signed certificates on private servers.
            match reqwest::Client::builder().danger_accept_invalid_certs(true).build() {
                Ok(client) => *slot = Some(client),
                Err(e) => return text_response(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string()),
            }
        }
        match slot.as_ref() {
            Some(client) => client.clone(),
            None => return text_response(StatusCode::INTERNAL_SERVER_ERROR, "no client"),
        }
    };

    let mut upstream = client.get(&url).basic_auth(username, Some(password));
    if let Some(range) = request.headers().get(header::RANGE).and_then(|v| v.to_str().ok()) {
        upstream = upstream.header(header::RANGE, bounded_range(range));
    }

    let response = match upstream.send().await {
        Ok(response) => response,
        Err(e) => return text_response(StatusCode::BAD_GATEWAY, &e.to_string()),
    };
    let status = response.status().as_u16();
    let mut builder = Response::builder().status(status);
    for name in [
        header::CONTENT_TYPE,
        header::CONTENT_RANGE,
        header::ACCEPT_RANGES,
        header::ETAG,
        header::LAST_MODIFIED,
    ] {
        if let Some(value) = response.headers().get(&name) {
            builder = builder.header(name, value.as_bytes());
        }
    }
    match response.bytes().await {
        Ok(body) => builder
            .header(header::CONTENT_LENGTH, body.len())
            .body(body.to_vec())
            .unwrap_or_else(|e| text_response(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string())),
        Err(e) => text_response(StatusCode::BAD_GATEWAY, &e.to_string()),
    }
}

pub fn handle<R: Runtime>(ctx: UriSchemeContext<'_, R>, request: Request<Vec<u8>>, responder: UriSchemeResponder) {
    let app = ctx.app_handle().clone();
    tauri::async_runtime::spawn(async move {
        responder.respond(proxy(app, request).await);
    });
}

#[cfg(test)]
mod tests {
    use super::bounded_range;

    #[test]
    fn caps_open_ended_ranges_only() {
        assert_eq!(bounded_range("bytes=0-"), format!("bytes=0-{}", super::MAX_CHUNK - 1));
        assert_eq!(bounded_range("bytes=100-200"), "bytes=100-200");
        assert_eq!(bounded_range("bytes=-500"), "bytes=-500");
    }
}
