//! Penyajian frontend (SPA) + pengaman umum: header keamanan, cek Origin untuk permintaan yang mengubah data,
//! dan file kode alat (chunk "tool-*") yang hanya dikirim ke pengguna yang punya akses.
use crate::auth;
use crate::credits;
use crate::state::AppState;
use axum::body::Body;
use axum::extract::{Request, State};
use axum::http::{header, HeaderValue, Method, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::json;

/// Tolak POST/PUT/DELETE lintas situs (lapis kedua selain cookie SameSite=Lax).
pub async fn origin_guard(State(state): State<AppState>, req: Request, next: Next) -> Response {
    let unsafe_method = !matches!(*req.method(), Method::GET | Method::HEAD | Method::OPTIONS);
    let exempt = req.uri().path().starts_with("/api/payments/");
    if unsafe_method && !exempt {
        if let Some(origin) = req.headers().get(header::ORIGIN).and_then(|v| v.to_str().ok()) {
            let host = req.headers().get(header::HOST).and_then(|v| v.to_str().ok()).unwrap_or_default();
            let same_host = origin.split_once("://").map(|(_, h)| h) == Some(host);
            if origin != state.cfg.app_url && !same_host {
                return (StatusCode::FORBIDDEN, Json(json!({ "ok": false, "error": "Permintaan ditolak." }))).into_response();
            }
        }
    }
    next.run(req).await
}

pub async fn security_headers(req: Request, next: Next) -> Response {
    let is_html_route = !req.uri().path().starts_with("/api/") && !req.uri().path().starts_with("/assets/");
    let mut res = next.run(req).await;
    let h = res.headers_mut();
    h.insert("x-content-type-options", HeaderValue::from_static("nosniff"));
    h.insert("referrer-policy", HeaderValue::from_static("strict-origin-when-cross-origin"));
    h.insert("x-frame-options", HeaderValue::from_static("DENY"));
    if is_html_route && !h.contains_key(header::CACHE_CONTROL) {
        h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-cache"));
    }
    res
}

/// Chunk kode alat (nama berawalan "tool-") hanya untuk pengguna yang punya akses. Aset lain bebas & di-cache 1 tahun.
pub async fn asset_guard(State(state): State<AppState>, req: Request, next: Next) -> Response {
    let path = req.uri().path().to_string();
    if let Some(file) = path.strip_prefix("/assets/") {
        if file.starts_with("tool-") {
            let allowed = match auth::user_from_headers(&state, req.headers()).await {
                Ok(Some(u)) => credits::has_access(&state.db, &u).await.unwrap_or(false),
                _ => false,
            };
            if !allowed {
                return (StatusCode::FORBIDDEN, Body::from("Akses ditolak")).into_response();
            }
            let mut res = next.run(req).await;
            res.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("private, max-age=31536000, immutable"));
            return res;
        }
        let mut res = next.run(req).await;
        if res.status().is_success() {
            res.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("public, max-age=31536000, immutable"));
        }
        return res;
    }
    next.run(req).await
}
