use std::net::SocketAddr;

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Query, State};
use axum::http::header::{
    ACCESS_CONTROL_ALLOW_HEADERS, ACCESS_CONTROL_ALLOW_METHODS, ACCESS_CONTROL_ALLOW_ORIGIN,
    AUTHORIZATION, CACHE_CONTROL, CONTENT_TYPE, ORIGIN,
};
use axum::http::{HeaderMap, HeaderValue, Method, Request, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::json;
use tokio::net::TcpListener;
use tracing::{error, info, warn};

use super::manager::{DEFAULT_BRIDGE_PORT, DownloadManager, ExtensionCommandAck};
use super::types::{
    AddDownloadRequest, BrowserCompletedDownloadRequest, InterceptDownloadRequest, MediaTabReport,
};
use crate::capture::CaptureSessionState;

#[derive(Debug, Deserialize)]
struct WsQuery {
    token: Option<String>,
}

#[derive(Debug, Deserialize)]
struct CaptureFrameQuery {
    id: String,
    token: Option<String>,
}

/// Constant-time token comparison to avoid timing side-channels on the local bridge API.
pub fn constant_time_eq(expected: &str, provided: &str) -> bool {
    let a = expected.as_bytes();
    let b = provided.as_bytes();
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn extract_token(headers: &HeaderMap, query_token: Option<&str>) -> Option<String> {
    if let Some(auth) = headers.get(AUTHORIZATION).and_then(|v| v.to_str().ok())
        && let Some(bearer) = auth
            .strip_prefix("Bearer ")
            .or_else(|| auth.strip_prefix("bearer "))
    {
        return Some(bearer.trim().to_string());
    }
    if let Some(custom) = headers.get("x-kestrel-token").and_then(|v| v.to_str().ok()) {
        return Some(custom.trim().to_string());
    }
    query_token.map(|t| t.trim().to_string())
}

fn is_authorized(expected: &str, headers: &HeaderMap, query_token: Option<&str>) -> bool {
    extract_token(headers, query_token)
        .is_some_and(|provided| constant_time_eq(expected, &provided))
}

fn is_allowed_origin(origin: &str) -> bool {
    origin.starts_with("chrome-extension://")
        || origin.starts_with("moz-extension://")
        || origin.starts_with("http://127.0.0.1:")
        || origin.starts_with("http://localhost:")
        || origin == "http://127.0.0.1"
        || origin == "http://localhost"
        || origin == "http://tauri.localhost"
        || origin == "https://tauri.localhost"
}

async fn cors_middleware(req: Request<axum::body::Body>, next: Next) -> Response {
    let origin = req
        .headers()
        .get(ORIGIN)
        .and_then(|v| v.to_str().ok())
        .map(ToString::to_string);

    let allowed_origin = origin.filter(|o| is_allowed_origin(o));

    if req.method() == Method::OPTIONS {
        let mut resp = StatusCode::NO_CONTENT.into_response();
        apply_cors_headers(resp.headers_mut(), allowed_origin.as_deref());
        return resp;
    }

    let mut resp = next.run(req).await;
    apply_cors_headers(resp.headers_mut(), allowed_origin.as_deref());
    resp
}

fn apply_cors_headers(headers: &mut HeaderMap, origin: Option<&str>) {
    if let Some(orig) = origin
        && let Ok(val) = HeaderValue::from_str(orig)
    {
        headers.insert(ACCESS_CONTROL_ALLOW_ORIGIN, val);
    }
    headers.insert(
        ACCESS_CONTROL_ALLOW_METHODS,
        HeaderValue::from_static("GET, POST, OPTIONS"),
    );
    headers.insert(
        ACCESS_CONTROL_ALLOW_HEADERS,
        HeaderValue::from_static("Authorization, Content-Type, X-Kestrel-Token"),
    );
    headers.insert(
        axum::http::header::HeaderName::from_static("access-control-allow-private-network"),
        HeaderValue::from_static("true"),
    );
}

async fn health_handler(State(manager): State<DownloadManager>) -> impl IntoResponse {
    let info = manager.bridge_info();
    Json(json!({
        "ok": true,
        "app": "kestrel",
        "version": env!("CARGO_PKG_VERSION"),
        "aria2Ready": info.aria2_ready,
    }))
}

async fn list_downloads_handler(
    State(manager): State<DownloadManager>,
    headers: HeaderMap,
) -> Response {
    let expected = manager.bridge_token();
    if !is_authorized(&expected, &headers, None) {
        return (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "Invalid or missing Kestrel bridge token." })),
        )
            .into_response();
    }
    (StatusCode::OK, Json(manager.snapshot())).into_response()
}

async fn add_download_handler(
    State(manager): State<DownloadManager>,
    headers: HeaderMap,
    Json(payload): Json<AddDownloadRequest>,
) -> Response {
    let expected = manager.bridge_token();
    if !is_authorized(&expected, &headers, None) {
        return (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "Invalid or missing Kestrel bridge token." })),
        )
            .into_response();
    }

    match manager.add_download(payload).await {
        Ok(item) => (StatusCode::CREATED, Json(item)).into_response(),
        Err(err) => (StatusCode::BAD_REQUEST, Json(json!({ "error": err }))).into_response(),
    }
}

async fn intercept_download_handler(
    State(manager): State<DownloadManager>,
    headers: HeaderMap,
    Json(payload): Json<InterceptDownloadRequest>,
) -> Response {
    let expected = manager.bridge_token();
    if !is_authorized(&expected, &headers, None) {
        return (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "Invalid or missing Kestrel bridge token." })),
        )
            .into_response();
    }

    if let Some(refresh_result) = manager.try_consume_url_refresh(&payload).await {
        return match refresh_result {
            Ok(item) => (
                StatusCode::OK,
                Json(json!({
                    "refreshed": true,
                    "id": item.id,
                    "filename": item.filename,
                    "url": item.url,
                })),
            )
                .into_response(),
            Err(err) => (StatusCode::BAD_REQUEST, Json(json!({ "error": err }))).into_response(),
        };
    }

    match manager.stage_intercept(payload) {
        Ok(intercept) => (StatusCode::ACCEPTED, Json(intercept)).into_response(),
        Err(err) => (StatusCode::BAD_REQUEST, Json(json!({ "error": err }))).into_response(),
    }
}

async fn browser_complete_handler(
    State(manager): State<DownloadManager>,
    headers: HeaderMap,
    Json(payload): Json<BrowserCompletedDownloadRequest>,
) -> Response {
    let expected = manager.bridge_token();
    if !is_authorized(&expected, &headers, None) {
        return (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "Invalid or missing Kestrel bridge token." })),
        )
            .into_response();
    }

    match manager.ingest_browser_download(payload).await {
        Ok((item, moved)) => (
            StatusCode::OK,
            Json(json!({ "item": item, "moved": moved })),
        )
            .into_response(),
        Err(err) => (StatusCode::BAD_REQUEST, Json(json!({ "error": err }))).into_response(),
    }
}

async fn media_tab_handler(
    State(manager): State<DownloadManager>,
    headers: HeaderMap,
    Json(payload): Json<MediaTabReport>,
) -> Response {
    let expected = manager.bridge_token();
    if !is_authorized(&expected, &headers, None) {
        return (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "Invalid or missing Kestrel bridge token." })),
        )
            .into_response();
    }

    manager.record_media_tab(payload);
    (StatusCode::OK, Json(json!({ "ok": true }))).into_response()
}

async fn ws_handler(
    ws: WebSocketUpgrade,
    State(manager): State<DownloadManager>,
    headers: HeaderMap,
    Query(query): Query<WsQuery>,
) -> Response {
    let expected = manager.bridge_token();
    if !is_authorized(&expected, &headers, query.token.as_deref()) {
        return (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "Invalid or missing Kestrel bridge token." })),
        )
            .into_response();
    }
    ws.on_upgrade(move |socket| handle_ws_connection(socket, manager))
}

struct WsClientGuard(DownloadManager);

impl Drop for WsClientGuard {
    fn drop(&mut self) {
        self.0.unregister_extension_ws_client();
    }
}

async fn handle_ws_connection(mut socket: WebSocket, manager: DownloadManager) {
    manager.register_extension_ws_client();
    let _ws_guard = WsClientGuard(manager.clone());

    // Push current snapshot immediately on connect.
    if let Ok(initial) = serde_json::to_string(&manager.snapshot())
        && socket.send(Message::Text(initial.into())).await.is_err()
    {
        return;
    }

    let mut rx = manager.subscribe();
    let mut ext_rx = manager.subscribe_extension_commands();
    loop {
        tokio::select! {
            snapshot = rx.recv() => {
                match snapshot {
                    Ok(snap) => {
                        if let Ok(text) = serde_json::to_string(&snap)
                            && socket.send(Message::Text(text.into())).await.is_err()
                        {
                            break;
                        }
                    }
                    Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                    Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
                }
            }
            ext_cmd = ext_rx.recv() => {
                match ext_cmd {
                    Ok(cmd) => {
                        if let Ok(text) = serde_json::to_string(&cmd)
                            && socket.send(Message::Text(text.into())).await.is_err()
                        {
                            break;
                        }
                    }
                    Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                    Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
                }
            }
            incoming = socket.recv() => {
                match incoming {
                    Some(Ok(Message::Close(_))) | None => break,
                    Some(Ok(Message::Ping(data))) => {
                        if socket.send(Message::Pong(data)).await.is_err() {
                            break;
                        }
                    }
                    Some(Ok(Message::Text(text))) => {
                        if let Ok(val) = serde_json::from_str::<serde_json::Value>(&text) {
                            let kind = val.get("type").and_then(|v| v.as_str()).unwrap_or_default();
                            if kind == "kestrel:ping" {
                                let _ = socket
                                    .send(Message::Text(r#"{"type":"kestrel:pong"}"#.into()))
                                    .await;
                            } else if kind == "kestrel:command-ack"
                                && let Ok(ack) = serde_json::from_value::<ExtensionCommandAck>(val)
                            {
                                manager.resolve_extension_ack(ack);
                            }
                        }
                    }
                    _ => {}
                }
            }
        }
    }
}

async fn capture_frame_handler(
    State(manager): State<DownloadManager>,
    axum::Extension(capture_state): axum::Extension<CaptureSessionState>,
    headers: HeaderMap,
    Query(query): Query<CaptureFrameQuery>,
) -> Response {
    if !is_authorized(&manager.bridge_token(), &headers, query.token.as_deref()) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    let Some(bmp_bytes) = capture_state.frame_bmp_if_id(&query.id) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    (
        StatusCode::OK,
        [
            (CONTENT_TYPE, HeaderValue::from_static("image/bmp")),
            (CACHE_CONTROL, HeaderValue::from_static("no-store")),
        ],
        bmp_bytes,
    )
        .into_response()
}

pub fn build_router(manager: DownloadManager, capture_state: CaptureSessionState) -> Router {
    Router::new()
        .route("/health", get(health_handler))
        .route(
            "/api/v1/downloads",
            get(list_downloads_handler).post(add_download_handler),
        )
        .route("/api/v1/intercept", post(intercept_download_handler))
        .route("/api/v1/browser-complete", post(browser_complete_handler))
        .route("/api/v1/media-tab", post(media_tab_handler))
        .route("/api/v1/capture/frame", get(capture_frame_handler))
        .route("/ws", get(ws_handler))
        .layer(axum::Extension(capture_state))
        .layer(middleware::from_fn(cors_middleware))
        .with_state(manager)
}

/// Spawns the local `127.0.0.1` HTTP + WebSocket bridge server for Chrome Extension integration
/// and instant local screenshot frame streaming.
pub fn spawn_bridge_server(manager: DownloadManager, capture_state: CaptureSessionState) {
    tauri::async_runtime::spawn(async move {
        let primary_addr = SocketAddr::from(([127, 0, 0, 1], DEFAULT_BRIDGE_PORT));
        let listener = match TcpListener::bind(primary_addr).await {
            Ok(listener) => listener,
            Err(err) => {
                warn!(
                    port = DEFAULT_BRIDGE_PORT,
                    error = %err,
                    "default bridge port busy; falling back to ephemeral loopback port"
                );
                match TcpListener::bind(SocketAddr::from(([127, 0, 0, 1], 0))).await {
                    Ok(listener) => listener,
                    Err(bind_err) => {
                        error!(error = %bind_err, "failed to bind local bridge server");
                        return;
                    }
                }
            }
        };

        if let Ok(local_addr) = listener.local_addr() {
            manager.set_bridge_port(local_addr.port());
            info!(
                addr = %local_addr,
                "Kestrel local HTTP/WS bridge listening on loopback"
            );
        }

        let app = build_router(manager, capture_state);
        if let Err(err) = axum::serve(listener, app).await {
            error!(error = %err, "local bridge server stopped with error");
        }
    });
}

#[cfg(test)]
mod tests {
    use axum::http::{HeaderMap, HeaderValue, header::AUTHORIZATION};

    use super::{constant_time_eq, is_allowed_origin, is_authorized};

    #[test]
    fn verifies_constant_time_token_equality() {
        assert!(constant_time_eq("kst_abc123", "kst_abc123"));
        assert!(!constant_time_eq("kst_abc123", "kst_abc124"));
        assert!(!constant_time_eq("kst_abc123", "kst_abc"));
    }

    #[test]
    fn validates_authorization_headers_and_query_tokens() {
        let mut headers = HeaderMap::new();
        headers.insert(AUTHORIZATION, HeaderValue::from_static("Bearer secret_tok"));
        assert!(is_authorized("secret_tok", &headers, None));
        assert!(!is_authorized("other_tok", &headers, None));

        let empty = HeaderMap::new();
        assert!(is_authorized("secret_tok", &empty, Some("secret_tok")));
        assert!(!is_authorized("secret_tok", &empty, None));
    }

    #[test]
    fn restricts_cors_origins_to_extensions_and_loopback() {
        assert!(is_allowed_origin("chrome-extension://abcdefghijklmnop"));
        assert!(is_allowed_origin("http://127.0.0.1:1420"));
        assert!(!is_allowed_origin("https://evil.example.com"));
    }
}
