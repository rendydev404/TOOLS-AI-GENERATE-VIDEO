//! Penyajian frontend (SPA) + pengaman umum: header keamanan, cek Origin untuk permintaan yang mengubah data,
//! dan file kode alat (chunk "tool-*") yang hanya dikirim ke pengguna yang punya akses.
use crate::auth;
use crate::credits;
use crate::state::AppState;
use axum::body::Body;
use axum::extract::{RawQuery, Request, State};
use axum::http::{header, HeaderValue, Method, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Redirect, Response};
use axum::routing::get;
use axum::{Json, Router};
use serde_json::json;
use tower_http::services::{ServeDir, ServeFile};

/// Halaman web: "/" = landing page statis (public/affiliasi), alamat lain = file statis atau aplikasi React.
pub fn pages<S: Clone + Send + Sync + 'static>(static_dir: &std::path::Path) -> Router<S> {
    // `fallback` (bukan not_found_service) supaya rute SPA seperti /masuk dijawab 200, bukan 404.
    let spa = ServeDir::new(static_dir).fallback(ServeFile::new(static_dir.join("index.html")));
    Router::new()
        .route_service("/", ServeFile::new(static_dir.join("affiliasi/index.html")))
        .route("/affiliasi", get(to_home))
        .route("/affiliasi/", get(to_home))
        .fallback_service(spa)
}

/// Alamat lama landing page. Parameter iklan (utm, fbclid) diteruskan.
async fn to_home(RawQuery(query): RawQuery) -> Redirect {
    Redirect::temporary(&query.map(|q| format!("/?{q}")).unwrap_or_else(|| "/".into()))
}

/// Tolak POST/PUT/DELETE lintas situs (lapis kedua selain cookie SameSite=Lax).
pub async fn origin_guard(State(state): State<AppState>, req: Request, next: Next) -> Response {
    let unsafe_method = !matches!(*req.method(), Method::GET | Method::HEAD | Method::OPTIONS);
    let path = req.uri().path();
    // Dipanggil server/aplikasi lain (bukan dari halaman kita): webhook pembayaran, MCP & OAuth (pakai token, bukan cookie).
    let exempt = path.starts_with("/api/payments/") || is_public_api(path);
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

/// Endpoint yang boleh dipanggil lintas situs: autentikasinya token Bearer / client_id, bukan cookie.
fn is_public_api(path: &str) -> bool {
    matches!(path, "/mcp" | "/oauth/token" | "/oauth/register" | "/oauth/revoke") || path.starts_with("/.well-known/")
}

/// CORS terbuka untuk MCP & OAuth supaya klien MCP berbasis browser juga bisa tersambung.
pub async fn public_cors(req: Request, next: Next) -> Response {
    if !is_public_api(req.uri().path()) {
        return next.run(req).await;
    }
    let mut res = if req.method() == Method::OPTIONS {
        StatusCode::NO_CONTENT.into_response()
    } else {
        next.run(req).await
    };
    let h = res.headers_mut();
    h.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, HeaderValue::from_static("*"));
    h.insert(header::ACCESS_CONTROL_ALLOW_METHODS, HeaderValue::from_static("GET, POST, DELETE, OPTIONS"));
    h.insert(
        header::ACCESS_CONTROL_ALLOW_HEADERS,
        HeaderValue::from_static("Authorization, Content-Type, Accept, Mcp-Protocol-Version, Mcp-Session-Id, Last-Event-ID"),
    );
    h.insert(header::ACCESS_CONTROL_EXPOSE_HEADERS, HeaderValue::from_static("WWW-Authenticate, Mcp-Session-Id"));
    h.insert(header::ACCESS_CONTROL_MAX_AGE, HeaderValue::from_static("86400"));
    res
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

#[cfg(test)]
mod tests {
    use super::*;
    use tower::ServiceExt;

    async fn open(app: &Router, path: &str) -> (StatusCode, String, String) {
        let res = app.clone().oneshot(Request::get(path).body(Body::empty()).unwrap()).await.unwrap();
        let location = res.headers().get(header::LOCATION).map(|v| v.to_str().unwrap().to_string()).unwrap_or_default();
        let status = res.status();
        let body = axum::body::to_bytes(res.into_body(), usize::MAX).await.unwrap();
        (status, location, String::from_utf8_lossy(&body).into_owned())
    }

    #[tokio::test]
    async fn home_is_static_landing_and_old_address_redirects() {
        let dir = std::env::temp_dir().join(format!("vj-pages-{}", crate::util::random_hex(4)));
        std::fs::create_dir_all(dir.join("affiliasi/aset")).unwrap();
        std::fs::write(dir.join("index.html"), "aplikasi").unwrap();
        std::fs::write(dir.join("affiliasi/index.html"), "landing").unwrap();
        std::fs::write(dir.join("affiliasi/aset/a.txt"), "aset").unwrap();
        let app: Router = pages(&dir);
        for (path, want) in [("/", "landing"), ("/?utm_source=ig", "landing"), ("/video-ai", "aplikasi"), ("/masuk", "aplikasi"), ("/affiliasi/aset/a.txt", "aset")] {
            let (status, _, body) = open(&app, path).await;
            assert_eq!((status, body.as_str()), (StatusCode::OK, want), "{path}");
        }
        for (path, want) in [("/affiliasi", "/"), ("/affiliasi/", "/"), ("/affiliasi/?fbclid=x&utm_source=ig", "/?fbclid=x&utm_source=ig")] {
            let (status, location, _) = open(&app, path).await;
            assert_eq!((status, location.as_str()), (StatusCode::TEMPORARY_REDIRECT, want), "{path}");
        }
        let _ = std::fs::remove_dir_all(&dir);
    }
}
