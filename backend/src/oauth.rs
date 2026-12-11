//! Server otorisasi OAuth 2.1 untuk menghubungkan AI agent (ChatGPT, Claude, Cursor, …) ke /mcp.
//!
//! Alurnya mengikuti spesifikasi otorisasi MCP supaya pengguna cukup menempel satu alamat (`{APP_URL}/mcp`):
//! 1. Aplikasi AI memanggil /mcp tanpa token → 401 + `WWW-Authenticate` menunjuk metadata resource (RFC 9728).
//! 2. Aplikasi membaca metadata server otorisasi (RFC 8414) lalu mendaftar sendiri (RFC 7591, /oauth/register).
//! 3. Pengguna dibawa ke /oauth/authorize: masuk (kalau belum) lalu menekan "Izinkan" (PKCE S256 wajib).
//! 4. Aplikasi menukar kode di /oauth/token → access token 1 jam + refresh token (diputar, 90 hari sejak dipakai).
//!
//! Semua kode & token disimpan sebagai hash SHA-256. Koneksi bisa diputus pengguna di halaman MCP (/fitur-mcp).
use crate::auth::{self, User};
use crate::error::{ApiResult, AppError};
use crate::state::AppState;
use crate::util::{client_ip, ct_eq, hmac_sha256, random_hex, random_token, sha256, B64URL};
use axum::body::Bytes;
use axum::extract::{Path, Query, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode, Uri};
use axum::response::{Html, IntoResponse, Response};
use axum::{Form, Json};
use base64::Engine as _;
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::time::Duration;

/// Satu-satunya izin: membuat & melihat video atas nama pengguna.
pub const SCOPE: &str = "video";
const ACCESS_SECS: i64 = 3600;
const REFRESH_DAYS: i32 = 90;
const CODE_MINUTES: i32 = 10;
/// Refresh token lama masih diterima sebentar setelah diputar (aplikasi AI kadang mengirim ulang permintaan yang sama).
const ROTATION_GRACE_SECS: i32 = 120;

pub fn mcp_url(state: &AppState) -> String {
    format!("{}/mcp", state.cfg.app_url)
}

pub fn resource_metadata_url(state: &AppState) -> String {
    format!("{}/.well-known/oauth-protected-resource/mcp", state.cfg.app_url)
}

fn no_store(mut res: Response) -> Response {
    let h = res.headers_mut();
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    h.insert(header::PRAGMA, HeaderValue::from_static("no-cache"));
    res
}

/// Error format OAuth (RFC 6749 §5.2): { error, error_description }.
fn oauth_error(status: StatusCode, error: &str, description: &str) -> Response {
    no_store((status, Json(json!({ "error": error, "error_description": description }))).into_response())
}

// ---------------------------------------------------------------- Metadata

/// RFC 9728. Disajikan di /.well-known/oauth-protected-resource dan …/mcp.
pub async fn protected_resource_metadata(State(state): State<AppState>) -> Response {
    let base = &state.cfg.app_url;
    (
        [(header::CACHE_CONTROL, "public, max-age=3600")],
        Json(json!({
            "resource": mcp_url(&state),
            "authorization_servers": [base],
            "scopes_supported": [SCOPE],
            "bearer_methods_supported": ["header"],
            "resource_name": "Video Jualan",
            "resource_documentation": format!("{base}/fitur-mcp"),
        })),
    )
        .into_response()
}

/// RFC 8414 (juga disajikan sebagai openid-configuration untuk klien yang hanya mencari itu).
pub async fn authorization_server_metadata(State(state): State<AppState>) -> Response {
    let base = &state.cfg.app_url;
    let auth_methods = ["none", "client_secret_post", "client_secret_basic"];
    (
        [(header::CACHE_CONTROL, "public, max-age=3600")],
        Json(json!({
            "issuer": base,
            "authorization_endpoint": format!("{base}/oauth/authorize"),
            "token_endpoint": format!("{base}/oauth/token"),
            "registration_endpoint": format!("{base}/oauth/register"),
            "revocation_endpoint": format!("{base}/oauth/revoke"),
            "response_types_supported": ["code"],
            "response_modes_supported": ["query"],
            "grant_types_supported": ["authorization_code", "refresh_token"],
            "code_challenge_methods_supported": ["S256"],
            "token_endpoint_auth_methods_supported": auth_methods,
            "revocation_endpoint_auth_methods_supported": auth_methods,
            "scopes_supported": [SCOPE],
            "service_documentation": format!("{base}/fitur-mcp"),
            "authorization_response_iss_parameter_supported": true,
        })),
    )
        .into_response()
}

// ---------------------------------------------------------------- Redirect URI

fn is_loopback_host(host: &str) -> bool {
    matches!(host, "localhost" | "127.0.0.1" | "[::1]")
}

/// Pisahkan "scheme://host[:port]/sisa" → (scheme, host tanpa port, sisa). None bila bukan bentuk itu.
fn split_url(uri: &str) -> Option<(&str, &str, &str)> {
    let (scheme, rest) = uri.split_once("://")?;
    let end = rest.find(['/', '?']).unwrap_or(rest.len());
    let authority = &rest[..end];
    if authority.contains('@') {
        return None;
    }
    let host = if authority.starts_with('[') {
        &authority[..authority.find(']')? + 1]
    } else {
        authority.split(':').next().unwrap_or_default()
    };
    Some((scheme, host, &rest[end..]))
}

/// Redirect URI yang boleh didaftarkan: https, http hanya ke komputer sendiri (aplikasi desktop/CLI),
/// atau skema khusus aplikasi (mis. cursor://). Skema berbahaya ditolak.
pub fn valid_redirect_uri(uri: &str) -> bool {
    if uri.is_empty() || uri.len() > 2000 || uri.contains('#') || uri.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return false;
    }
    let Some((scheme, _)) = uri.split_once(':') else { return false };
    let scheme_ok = scheme.chars().next().is_some_and(|c| c.is_ascii_alphabetic())
        && scheme.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '-' | '.'));
    if !scheme_ok {
        return false;
    }
    match scheme.to_ascii_lowercase().as_str() {
        "https" => split_url(uri).is_some_and(|(_, host, _)| !host.is_empty()),
        "http" => split_url(uri).is_some_and(|(_, host, _)| is_loopback_host(host)),
        "javascript" | "data" | "file" | "vbscript" | "about" | "blob" | "ws" | "wss" | "ftp" | "mailto" | "tel" => false,
        _ => true,
    }
}

/// Cocokkan redirect_uri permintaan dengan yang terdaftar. Persis sama, kecuali loopback (http://127.0.0.1)
/// yang boleh beda port (RFC 8252 §7.3: aplikasi desktop memilih port acak).
pub fn redirect_matches(registered: &str, given: &str) -> bool {
    if registered == given {
        return true;
    }
    let strip_port = |u: &str| -> Option<String> {
        let (scheme, host, rest) = split_url(u)?;
        (scheme == "http" && is_loopback_host(host)).then(|| format!("http://{host}{rest}"))
    };
    matches!((strip_port(registered), strip_port(given)), (Some(a), Some(b)) if a == b)
}

fn append_query(uri: &str, params: &[(&str, &str)]) -> String {
    let mut out = uri.to_string();
    let mut sep = if uri.contains('?') { '&' } else { '?' };
    for (k, v) in params {
        out.push(sep);
        out.push_str(k);
        out.push('=');
        out.push_str(&urlencoding::encode(v));
        sep = '&';
    }
    out
}

fn redirect_to(location: &str, status: StatusCode) -> Response {
    match HeaderValue::from_str(location) {
        Ok(v) => no_store((status, [(header::LOCATION, v)]).into_response()),
        Err(_) => error_page(StatusCode::BAD_REQUEST, "Alamat kembali tidak valid", "Aplikasi AI mengirim alamat kembali yang tidak bisa dipakai."),
    }
}

// ---------------------------------------------------------------- Pendaftaran klien (RFC 7591)

#[derive(sqlx::FromRow)]
struct ClientRow {
    client_id: String,
    secret_hash: Option<Vec<u8>>,
    name: String,
    redirect_uris: Vec<String>,
}

async fn find_client(state: &AppState, client_id: &str) -> Result<Option<ClientRow>, sqlx::Error> {
    if client_id.is_empty() || client_id.len() > 100 {
        return Ok(None);
    }
    sqlx::query_as::<_, ClientRow>("SELECT client_id, secret_hash, name, redirect_uris FROM oauth_clients WHERE client_id = $1")
        .bind(client_id)
        .fetch_optional(&state.db)
        .await
}

/// Nama aplikasi dari pemohon: dipendekkan & dibersihkan. Selalu di-escape saat ditampilkan.
fn clean_client_name(raw: Option<&str>) -> String {
    let name: String = raw.unwrap_or_default().chars().filter(|c| !c.is_control()).take(60).collect();
    let name = name.trim();
    if name.is_empty() { "Aplikasi AI".to_string() } else { name.to_string() }
}

pub async fn register(State(state): State<AppState>, headers: HeaderMap, body: Bytes) -> Response {
    if !state.limiter.check(&format!("oauth-reg:{}", client_ip(&headers)), 30, Duration::from_secs(3600)) {
        return oauth_error(StatusCode::TOO_MANY_REQUESTS, "invalid_request", "Terlalu banyak pendaftaran. Coba lagi nanti.");
    }
    let Ok(meta) = serde_json::from_slice::<Value>(&body) else {
        return oauth_error(StatusCode::BAD_REQUEST, "invalid_client_metadata", "Body harus JSON.");
    };
    let uris: Vec<String> = meta["redirect_uris"].as_array().map(|a| a.iter().filter_map(|v| v.as_str().map(str::to_string)).collect()).unwrap_or_default();
    if uris.is_empty() || uris.len() > 10 {
        return oauth_error(StatusCode::BAD_REQUEST, "invalid_redirect_uri", "redirect_uris wajib diisi (1-10).");
    }
    if let Some(bad) = uris.iter().find(|u| !valid_redirect_uri(u)) {
        return oauth_error(StatusCode::BAD_REQUEST, "invalid_redirect_uri", &format!("redirect_uri tidak diizinkan: {bad}"));
    }
    let method = meta["token_endpoint_auth_method"].as_str().unwrap_or("none");
    if !matches!(method, "none" | "client_secret_post" | "client_secret_basic") {
        return oauth_error(StatusCode::BAD_REQUEST, "invalid_client_metadata", "token_endpoint_auth_method tidak didukung.");
    }
    let name = clean_client_name(meta["client_name"].as_str());
    let client_id = format!("vj_{}", random_hex(16));
    let secret = (method != "none").then(random_token);
    let res = sqlx::query("INSERT INTO oauth_clients (client_id, secret_hash, name, redirect_uris) VALUES ($1, $2, $3, $4)")
        .bind(&client_id)
        .bind(secret.as_ref().map(|s| sha256(s.as_bytes())))
        .bind(&name)
        .bind(&uris)
        .execute(&state.db)
        .await;
    if let Err(err) = res {
        tracing::error!(error = %err, "pendaftaran klien OAuth gagal");
        return oauth_error(StatusCode::INTERNAL_SERVER_ERROR, "server_error", "Coba lagi.");
    }
    tracing::info!(client_id, name, "aplikasi AI mendaftar");
    let mut out = json!({
        "client_id": client_id,
        "client_id_issued_at": chrono::Utc::now().timestamp(),
        "client_name": name,
        "redirect_uris": uris,
        "grant_types": ["authorization_code", "refresh_token"],
        "response_types": ["code"],
        "token_endpoint_auth_method": method,
        "scope": SCOPE,
    });
    if let Some(s) = secret {
        out["client_secret"] = json!(s);
        out["client_secret_expires_at"] = json!(0);
    }
    no_store((StatusCode::CREATED, Json(out)).into_response())
}

// ---------------------------------------------------------------- Halaman izin

fn esc(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            _ => out.push(c),
        }
    }
    out
}

const LOGO: &str = r##"<svg width="18" height="18" viewBox="0 0 40 40" fill="none" aria-hidden="true"><path d="M14 13v-2a6 6 0 0 1 12 0v2" stroke="#0f0f0f" stroke-width="3" stroke-linecap="round"/><path d="M7 13h26l-2.2 21.5a3 3 0 0 1-3 2.5H12.2a3 3 0 0 1-3-2.5z" fill="#ff0000"/><path d="M17 20.5v9l8-4.5z" fill="#fff"/></svg>"##;
const LOGO_TILE: &str = r##"<svg width="36" height="36" viewBox="0 0 40 40" fill="none" aria-label="Video Jualan"><path d="M14 13v-2a6 6 0 0 1 12 0v2" stroke="#0f0f0f" stroke-width="3" stroke-linecap="round"/><path d="M7 13h26l-2.2 21.5a3 3 0 0 1-3 2.5H12.2a3 3 0 0 1-3-2.5z" fill="#ff0000"/><path d="M17 20.5v9l8-4.5z" fill="#fff"/></svg>"##;

// Logo resmi aplikasi AI (@lobehub/icons, MIT). Dipilih dari alamat kembali (redirect_uri), bukan dari nama aplikasi,
// karena nama bisa diisi bebas oleh siapa pun yang mendaftar.
const LOGO_CHATGPT: &str = r##"<svg width="32" height="32" viewBox="0 0 24 24" fill="#0f0f0f" fill-rule="evenodd" aria-label="ChatGPT"><path d="M9.205 8.658v-2.26c0-.19.072-.333.238-.428l4.543-2.616c.619-.357 1.356-.523 2.117-.523 2.854 0 4.662 2.212 4.662 4.566 0 .167 0 .357-.024.547l-4.71-2.759a.797.797 0 00-.856 0l-5.97 3.473zm10.609 8.8V12.06c0-.333-.143-.57-.429-.737l-5.97-3.473 1.95-1.118a.433.433 0 01.476 0l4.543 2.617c1.309.76 2.189 2.378 2.189 3.948 0 1.808-1.07 3.473-2.76 4.163zM7.802 12.703l-1.95-1.142c-.167-.095-.239-.238-.239-.428V5.899c0-2.545 1.95-4.472 4.591-4.472 1 0 1.927.333 2.712.928L8.23 5.067c-.285.166-.428.404-.428.737v6.898zM12 15.128l-2.795-1.57v-3.33L12 8.658l2.795 1.57v3.33L12 15.128zm1.796 7.23c-1 0-1.927-.332-2.712-.927l4.686-2.712c.285-.166.428-.404.428-.737v-6.898l1.974 1.142c.167.095.238.238.238.428v5.233c0 2.545-1.974 4.472-4.614 4.472zm-5.637-5.303l-4.544-2.617c-1.308-.761-2.188-2.378-2.188-3.948A4.482 4.482 0 014.21 6.327v5.423c0 .333.143.571.428.738l5.947 3.449-1.95 1.118a.432.432 0 01-.476 0zm-.262 3.9c-2.688 0-4.662-2.021-4.662-4.519 0-.19.024-.38.047-.57l4.686 2.71c.286.167.571.167.856 0l5.97-3.448v2.26c0 .19-.07.333-.237.428l-4.543 2.616c-.619.357-1.356.523-2.117.523zm5.899 2.83a5.947 5.947 0 005.827-4.756C22.287 18.339 24 15.84 24 13.296c0-1.665-.713-3.282-1.998-4.448.119-.5.19-.999.19-1.498 0-3.401-2.759-5.947-5.946-5.947-.642 0-1.26.095-1.88.31A5.962 5.962 0 0010.205 0a5.947 5.947 0 00-5.827 4.757C1.713 5.447 0 7.945 0 10.49c0 1.666.713 3.283 1.998 4.448-.119.5-.19 1-.19 1.499 0 3.401 2.759 5.946 5.946 5.946.642 0 1.26-.095 1.88-.309a5.96 5.96 0 004.162 1.713z"/></svg>"##;
const LOGO_CLAUDE: &str = r##"<svg width="32" height="32" viewBox="0 0 24 24" aria-label="Claude"><path fill="#D97757" d="M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-.79-.048-2.698-.073-2.339-.097-2.266-.122-.571-.121L0 11.784l.055-.352.48-.321.686.06 1.52.103 2.278.158 1.652.097 2.449.255h.389l.055-.157-.134-.098-.103-.097-2.358-1.596-2.552-1.688-1.336-.972-.724-.491-.364-.462-.158-1.008.656-.722.881.06.225.061.893.686 1.908 1.476 2.491 1.833.365.304.145-.103.019-.073-.164-.274-1.355-2.446-1.446-2.49-.644-1.032-.17-.619a2.97 2.97 0 01-.104-.729L6.283.134 6.696 0l.996.134.42.364.62 1.414 1.002 2.229 1.555 3.03.456.898.243.832.091.255h.158V9.01l.128-1.706.237-2.095.23-2.695.08-.76.376-.91.747-.492.584.28.48.685-.067.444-.286 1.851-.559 2.903-.364 1.942h.212l.243-.242.985-1.306 1.652-2.064.73-.82.85-.904.547-.431h1.033l.76 1.129-.34 1.166-1.064 1.347-.881 1.142-1.264 1.7-.79 1.36.073.11.188-.02 2.856-.606 1.543-.28 1.841-.315.833.388.091.395-.328.807-1.969.486-2.309.462-3.439.813-.042.03.049.061 1.549.146.662.036h1.622l3.02.225.79.522.474.638-.079.485-1.215.62-1.64-.389-3.829-.91-1.312-.329h-.182v.11l1.093 1.068 2.006 1.81 2.509 2.33.127.578-.322.455-.34-.049-2.205-1.657-.851-.747-1.926-1.62h-.128v.17l.444.649 2.345 3.521.122 1.08-.17.353-.608.213-.668-.122-1.374-1.925-1.415-2.167-1.143-1.943-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747.322-1.476.389-1.924.315-1.53.286-1.9.17-.632-.012-.042-.14.018-1.434 1.967-2.18 2.945-1.726 1.845-.414.164-.717-.37.067-.662.401-.589 2.388-3.036 1.44-1.882.93-1.086-.006-.158h-.055L4.132 18.56l-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312-.006.006z"/></svg>"##;
macro_rules! gemini_path {
    () => {
        "M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z"
    };
}
const LOGO_GEMINI: &str = concat!(
    r##"<svg width="32" height="32" viewBox="0 0 24 24" aria-label="Gemini">"##,
    r##"<path fill="#3186FF" d=""##, gemini_path!(), r##""/>"##,
    r##"<path fill="url(#gm0)" d=""##, gemini_path!(), r##""/>"##,
    r##"<path fill="url(#gm1)" d=""##, gemini_path!(), r##""/>"##,
    r##"<path fill="url(#gm2)" d=""##, gemini_path!(), r##""/>"##,
    r##"<defs><linearGradient gradientUnits="userSpaceOnUse" id="gm0" x1="7" x2="11" y1="15.5" y2="12"><stop stop-color="#08B962"/><stop offset="1" stop-color="#08B962" stop-opacity="0"/></linearGradient><linearGradient gradientUnits="userSpaceOnUse" id="gm1" x1="8" x2="11.5" y1="5.5" y2="11"><stop stop-color="#F94543"/><stop offset="1" stop-color="#F94543" stop-opacity="0"/></linearGradient><linearGradient gradientUnits="userSpaceOnUse" id="gm2" x1="3.5" x2="17.5" y1="13.5" y2="12"><stop stop-color="#FABC12"/><stop offset=".46" stop-color="#FABC12" stop-opacity="0"/></linearGradient></defs></svg>"##
);

const ICON_VIDEO: &str = r##"<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#e60000" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m16 13 5.2 3.1a.5.5 0 0 0 .8-.4V8.3a.5.5 0 0 0-.8-.4L16 11"/><rect x="2" y="6" width="14" height="12" rx="2"/></svg>"##;
const ICON_LIST: &str = r##"<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#e60000" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 5h.01M3 12h.01M3 19h.01M8 5h13M8 12h13M8 19h13"/></svg>"##;
const ICON_LOCK: &str = r##"<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#71717a" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>"##;
const ICON_SHIELD: &str = r##"<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#8a8a93" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/></svg>"##;
const ICON_WARN: &str = r##"<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#d97706" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4M12 17h.01"/></svg>"##;
const ICON_CHECK_WHITE: &str = r##"<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>"##;

const PAGE_CSS: &str = "*{box-sizing:border-box}html,body{margin:0}body{min-height:100dvh;background:#f5f5f6;color:#0f0f0f;\
font:15px/1.55 \"Google Sans Text\",\"Google Sans\",Roboto,system-ui,-apple-system,\"Segoe UI\",sans-serif;-webkit-font-smoothing:antialiased;\
display:flex;flex-direction:column;align-items:center;padding:56px 16px 32px}\
button{font:inherit;cursor:pointer}\
.card{width:100%;max-width:448px;background:#fff;border:1px solid #e7e7ea;border-radius:24px;box-shadow:0 1px 2px rgba(0,0,0,.04),0 12px 32px -12px rgba(0,0,0,.1);overflow:hidden}\
.pad{padding:32px}.top{padding:32px 32px 0;text-align:center}\
.pair{display:flex;align-items:center;justify-content:center;margin-bottom:22px}\
.tile{width:64px;height:64px;border-radius:18px;display:grid;place-items:center;background:#fff;border:1px solid #e7e7ea;box-shadow:0 2px 6px rgba(0,0,0,.06)}\
.tile i{font:600 24px/1 \"Google Sans\",system-ui,sans-serif;font-style:normal;color:#0f0f0f}\
.link{width:72px;height:2px;background:repeating-linear-gradient(90deg,#d4d4d8 0 6px,transparent 6px 11px);position:relative}\
.link i{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:26px;height:26px;border-radius:50%;background:#16a34a;display:grid;place-items:center;box-shadow:0 0 0 4px #fff}\
h1{font:600 22px/1.3 \"Google Sans\",system-ui,sans-serif;margin:0 0 8px;letter-spacing:-.01em;overflow-wrap:anywhere}\
.sub{margin:0;color:#6b6b73;font-size:14px}\
.acct{margin:22px 32px 0;display:flex;align-items:center;gap:12px;padding:10px 12px;border:1px solid #ededf0;border-radius:14px}\
.av{flex:none;width:34px;height:34px;border-radius:50%;background:#0f0f0f;color:#fff;display:grid;place-items:center;font-weight:600}\
.who{min-width:0}.who b{display:block;font-size:14px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}\
.who span{display:block;font-size:12.5px;color:#6b6b73;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}\
.acct form{margin-left:auto;flex:none}.swap{background:none;border:0;padding:4px 0;font-size:13px;font-weight:500;color:#0f0f0f;text-decoration:underline;text-underline-offset:3px}\
.body{padding:22px 32px 28px}\
.lbl{font-size:12px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:#8a8a93;margin:0 0 10px}\
.perm{display:flex;gap:12px;align-items:flex-start;padding:10px 0}\
.perm .ib{flex:none;width:34px;height:34px;border-radius:10px;display:grid;place-items:center;background:#fff1f1}\
.perm.no .ib{background:#f4f4f5}\
.perm b{display:block;font-size:14px;font-weight:600}.perm span{font-size:13px;color:#6b6b73}\
hr{border:0;border-top:1px solid #f0f0f2;margin:12px 0}\
.btn{display:block;width:100%;height:48px;border-radius:999px;font-weight:600;font-size:15px;border:0}\
.btn:focus{outline:none}.btn:focus-visible{outline:2px solid #0f0f0f;outline-offset:2px}\
.yes{background:#e60000;color:#fff;margin-top:20px;box-shadow:0 6px 16px -6px rgba(230,0,0,.55)}.yes:hover{background:#cc0000}\
.no{background:transparent;color:#3f3f46;margin-top:8px}.no:hover{background:#f4f4f5}\
.foot{display:flex;align-items:center;justify-content:center;gap:8px;margin-top:20px;font-size:12.5px;color:#8a8a93;text-align:center}\
.foot svg{flex:none}\
.go{display:inline-block;margin-top:20px;padding:11px 22px;border-radius:999px;background:#0f0f0f;color:#fff;text-decoration:none;font-weight:600}\
.brand{display:flex;align-items:center;gap:8px;font-weight:600;margin-top:22px;color:#8a8a93;font-size:13px}\
.warn{margin:18px 32px 0;display:flex;gap:10px;align-items:flex-start;padding:12px 14px;border-radius:14px;background:#fffbeb;border:1px solid #fde68a;color:#78350f;font-size:13px;text-align:left}\
.warn svg{flex:none;margin-top:1px}.warn b{font-weight:600}\
@media(max-width:520px){body{padding:28px 14px}.top,.body{padding-left:22px;padding-right:22px}.pad{padding:26px 22px}.acct,.warn{margin-left:22px;margin-right:22px}}";

/// Domain situs untuk footer (dari APP_URL), mis. "videojualan.com".
fn site_host() -> &'static str {
    static HOST: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    HOST.get_or_init(|| {
        let url = std::env::var("APP_URL").unwrap_or_default();
        let host = url.split("://").nth(1).unwrap_or(&url).split('/').next().unwrap_or_default().to_string();
        if host.is_empty() { "videojualan.com".into() } else { host }
    })
}

pub(crate) fn page(title: &str, body: &str) -> String {
    format!(
        "<!doctype html><html lang=\"id\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">\
<meta name=\"robots\" content=\"noindex\"><title>{} · Video Jualan</title><link rel=\"icon\" href=\"/favicon.svg\"><style>{PAGE_CSS}</style></head>\
<body>{body}<div class=\"brand\">{LOGO}Video Jualan · {}</div></body></html>",
        esc(title),
        esc(site_host())
    )
}

pub fn error_page(status: StatusCode, title: &str, message: &str) -> Response {
    let body = format!(
        "<div class=\"card pad\"><h1>{}</h1><p class=\"sub\">{}</p><a class=\"go\" href=\"/fitur-mcp\">Lihat panduan</a></div>",
        esc(title),
        esc(message)
    );
    no_store((status, Html(page(title, &body))).into_response())
}

/// Token CSRF form izin: HMAC dari token sesi (rahasia milik browser pengguna), jadi tidak perlu disimpan.
fn consent_csrf(session_token: &str, client_id: &str) -> String {
    hex::encode(hmac_sha256(session_token.as_bytes(), format!("oauth-consent:{client_id}").as_bytes()))
}

fn redirect_host(uri: &str) -> String {
    match split_url(uri) {
        Some((_, host, _)) if !host.is_empty() => host.to_string(),
        _ => uri.split(':').next().unwrap_or_default().to_string(),
    }
}

/// Aplikasi AI yang dikenali dari alamat kembalinya → (nama resmi, logo resmi).
fn known_app(redirect_uri: &str) -> Option<(&'static str, &'static str)> {
    let (scheme, host, _) = split_url(redirect_uri)?;
    if scheme != "https" {
        return None;
    }
    let host = host.to_ascii_lowercase();
    let on = |d: &str| host == d || host.ends_with(&format!(".{d}"));
    if on("chatgpt.com") || on("openai.com") {
        Some(("ChatGPT", LOGO_CHATGPT))
    } else if on("claude.ai") || on("claude.com") || on("anthropic.com") {
        Some(("Claude", LOGO_CLAUDE))
    } else if on("gemini.google.com") || on("google.com") {
        Some(("Gemini", LOGO_GEMINI))
    } else {
        None
    }
}

#[derive(Deserialize, Default)]
pub struct AuthorizeParams {
    response_type: Option<String>,
    client_id: Option<String>,
    redirect_uri: Option<String>,
    code_challenge: Option<String>,
    code_challenge_method: Option<String>,
    state: Option<String>,
    resource: Option<String>,
    // Hanya dari form izin:
    csrf: Option<String>,
    decision: Option<String>,
}

/// Hasil cek permintaan otorisasi. Error sebelum redirect_uri tervalidasi ditampilkan sebagai halaman (bukan redirect).
struct Checked {
    client: ClientRow,
    redirect_uri: String,
    code_challenge: String,
    state: Option<String>,
}

fn valid_challenge(c: &str) -> bool {
    (43..=128).contains(&c.len()) && c.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.' | b'_' | b'~'))
}

async fn check_request(state: &AppState, p: &AuthorizeParams) -> Result<Checked, Response> {
    let client_id = p.client_id.as_deref().unwrap_or_default();
    let client = match find_client(state, client_id).await {
        Ok(Some(c)) => c,
        Ok(None) => {
            return Err(error_page(
                StatusCode::BAD_REQUEST,
                "Aplikasi tidak dikenal",
                "Koneksi ini sudah tidak berlaku. Hapus konektor Video Jualan di aplikasi AI kamu, lalu tambahkan lagi.",
            ))
        }
        Err(_) => return Err(error_page(StatusCode::INTERNAL_SERVER_ERROR, "Terjadi kesalahan", "Coba lagi sebentar lagi.")),
    };
    let redirect_uri = match p.redirect_uri.as_deref() {
        Some(given) if client.redirect_uris.iter().any(|r| redirect_matches(r, given)) => given.to_string(),
        None if client.redirect_uris.len() == 1 => client.redirect_uris[0].clone(),
        _ => return Err(error_page(StatusCode::BAD_REQUEST, "Alamat kembali tidak cocok", "Aplikasi AI mengirim alamat kembali yang tidak terdaftar.")),
    };
    let fail = |error: &str, desc: &str| {
        let mut q = vec![("error", error), ("error_description", desc), ("iss", state.cfg.app_url.as_str())];
        if let Some(s) = p.state.as_deref() {
            q.push(("state", s));
        }
        redirect_to(&append_query(&redirect_uri, &q), StatusCode::FOUND)
    };
    if p.response_type.as_deref() != Some("code") {
        return Err(fail("unsupported_response_type", "Hanya response_type=code."));
    }
    let challenge = p.code_challenge.as_deref().unwrap_or_default();
    if p.code_challenge_method.as_deref() != Some("S256") || !valid_challenge(challenge) {
        return Err(fail("invalid_request", "PKCE dengan code_challenge_method=S256 wajib."));
    }
    if let Some(res) = p.resource.as_deref().filter(|r| !r.is_empty()) {
        let res = res.trim_end_matches('/');
        if res != mcp_url(state) && res != state.cfg.app_url {
            return Err(fail("invalid_target", "Resource tidak dikenal."));
        }
    }
    Ok(Checked { redirect_uri, code_challenge: challenge.to_string(), state: p.state.clone(), client })
}

/// Token CSRF tombol "Ganti akun".
fn switch_csrf(session_token: &str) -> String {
    hex::encode(hmac_sha256(session_token.as_bytes(), b"oauth-switch"))
}

fn consent_page(user: &User, c: &Checked, p: &AuthorizeParams, csrf: &str, switch: (&str, &str)) -> String {
    let (official, logo) = match known_app(&c.redirect_uri) {
        Some((n, l)) => (Some(n), Some(l)),
        None => (None, None),
    };
    let name = esc(official.unwrap_or(&c.client.name));
    let tile = match logo {
        Some(l) => l.to_string(),
        None => format!("<i>{}</i>", esc(&c.client.name.chars().next().map(|ch| ch.to_uppercase().to_string()).unwrap_or_else(|| "A".into()))),
    };
    let display_name = if user.name.trim().is_empty() { user.email.split('@').next().unwrap_or_default().to_string() } else { user.name.trim().to_string() };
    let avatar = display_name.chars().next().map(|ch| ch.to_uppercase().to_string()).unwrap_or_else(|| "U".into());
    let hidden = |k: &str, v: &str| format!("<input type=\"hidden\" name=\"{k}\" value=\"{}\">", esc(v));
    let mut fields = String::new();
    for (k, v) in [
        ("response_type", "code"),
        ("client_id", c.client.client_id.as_str()),
        ("redirect_uri", c.redirect_uri.as_str()),
        ("code_challenge", c.code_challenge.as_str()),
        ("code_challenge_method", "S256"),
        ("csrf", csrf),
    ] {
        fields.push_str(&hidden(k, v));
    }
    if let Some(s) = &c.state {
        fields.push_str(&hidden("state", s));
    }
    if let Some(r) = &p.resource {
        fields.push_str(&hidden("resource", r));
    }
    let (here, switch_token) = switch;
    // Nama aplikasi diisi bebas oleh pendaftar: kalau alamat kembalinya bukan aplikasi AI yang dikenal (atau komputer
    // pengguna sendiri), ingatkan pengguna untuk memeriksa alamatnya.
    let host = redirect_host(&c.redirect_uri);
    let local = c.redirect_uri.starts_with("http://") || !c.redirect_uri.starts_with("https://");
    let warn = if official.is_none() && !local {
        format!(
            "<div class=\"warn\">{ICON_WARN}<span><b>Aplikasi ini belum dikenali.</b> Izinkan hanya kalau kamu memang sedang \
             menghubungkan Video Jualan dari <b>{}</b>.</span></div>",
            esc(&host)
        )
    } else {
        String::new()
    };
    let body = format!(
        "<div class=\"card\"><div class=\"top\">\
<div class=\"pair\"><div class=\"tile\">{tile}</div><div class=\"link\"><i>{ICON_CHECK_WHITE}</i></div><div class=\"tile\">{LOGO_TILE}</div></div>\
<h1>Hubungkan {name} ke Video Jualan</h1><p class=\"sub\">{name} meminta izin untuk memakai akun Video Jualan kamu.</p></div>{warn}\
<div class=\"acct\"><div class=\"av\">{avatar}</div><div class=\"who\"><b>{display}</b><span>{email}</span></div>\
<form method=\"post\" action=\"/oauth/switch\">{h_next}{h_csrf}<button class=\"swap\" type=\"submit\">Ganti akun</button></form></div>\
<div class=\"body\"><p class=\"lbl\">{name} akan bisa</p>\
<div class=\"perm\"><div class=\"ib\">{ICON_VIDEO}</div><div><b>Membuat video jualan</b><span>1 kredit per video, dikembalikan otomatis bila gagal</span></div></div>\
<div class=\"perm\"><div class=\"ib\">{ICON_LIST}</div><div><b>Melihat saldo &amp; daftar video</b><span>Untuk memberi tahu sisa kredit dan link hasil video</span></div></div>\
<hr><div class=\"perm no\"><div class=\"ib\">{ICON_LOCK}</div><div><b>Tidak bisa</b><span>Melihat password, data pembayaran, atau membeli kredit</span></div></div>\
<form method=\"post\" action=\"/oauth/authorize\">{fields}\
<button class=\"btn yes\" type=\"submit\" name=\"decision\" value=\"allow\">Izinkan akses</button>\
<button class=\"btn no\" type=\"submit\" name=\"decision\" value=\"deny\">Batal</button></form>\
<div class=\"foot\">{ICON_SHIELD}<span>Setelah diizinkan kamu kembali ke {host}. Putuskan kapan saja di menu MCP.</span></div></div></div>",
        display = esc(&display_name),
        avatar = esc(&avatar),
        email = esc(&user.email),
        host = esc(&host),
        h_next = hidden("next", here),
        h_csrf = hidden("csrf", switch_token),
    );
    page(&format!("Hubungkan {}", official.unwrap_or(&c.client.name)), &body)
}

/// GET /oauth/authorize: belum masuk → ke /masuk lalu kembali ke sini; sudah masuk → halaman izin.
pub async fn authorize_page(State(state): State<AppState>, headers: HeaderMap, uri: Uri, Query(p): Query<AuthorizeParams>) -> Response {
    let checked = match check_request(&state, &p).await {
        Ok(c) => c,
        Err(res) => return res,
    };
    let user = match auth::user_from_headers(&state, &headers).await {
        Ok(Some(u)) => u,
        Ok(None) => {
            let here = uri.path_and_query().map(|pq| pq.as_str().to_string()).unwrap_or_else(|| "/oauth/authorize".into());
            return redirect_to(&format!("/masuk?next={}", urlencoding::encode(&here)), StatusCode::FOUND);
        }
        Err(_) => return error_page(StatusCode::INTERNAL_SERVER_ERROR, "Terjadi kesalahan", "Coba lagi sebentar lagi."),
    };
    let session = auth::cookie_value(&headers, auth::SESSION_COOKIE).unwrap_or_default();
    let csrf = consent_csrf(&session, &checked.client.client_id);
    let here = uri.path_and_query().map(|pq| pq.as_str().to_string()).unwrap_or_else(|| "/oauth/authorize".into());
    let switch = switch_csrf(&session);
    no_store(Html(consent_page(&user, &checked, &p, &csrf, (&here, &switch))).into_response())
}

#[derive(Deserialize)]
pub struct SwitchForm {
    next: Option<String>,
    csrf: Option<String>,
}

/// POST /oauth/switch: tombol "Ganti akun" di halaman izin. Keluar, lalu masuk lagi dan kembali ke halaman izin.
pub async fn switch_account(State(state): State<AppState>, headers: HeaderMap, Form(f): Form<SwitchForm>) -> Response {
    let session = auth::cookie_value(&headers, auth::SESSION_COOKIE).unwrap_or_default();
    let next = f.next.filter(|n| n.starts_with("/oauth/authorize") && n.len() <= 4000 && !n.chars().any(|c| c.is_control()));
    let (Some(next), false) = (next, session.is_empty()) else {
        return error_page(StatusCode::BAD_REQUEST, "Permintaan ditolak", "Ulangi menghubungkan dari aplikasi AI kamu.");
    };
    if !ct_eq(f.csrf.as_deref().unwrap_or_default(), &switch_csrf(&session)) {
        return error_page(StatusCode::FORBIDDEN, "Permintaan ditolak", "Halaman izin sudah kedaluwarsa. Ulangi dari aplikasi AI kamu.");
    }
    if let Err(err) = sqlx::query("DELETE FROM sessions WHERE token_hash = $1").bind(sha256(session.as_bytes())).execute(&state.db).await {
        tracing::error!(error = %err, "keluar untuk ganti akun gagal");
        return error_page(StatusCode::INTERNAL_SERVER_ERROR, "Terjadi kesalahan", "Coba lagi sebentar lagi.");
    }
    let mut res = redirect_to(&format!("/masuk?next={}", urlencoding::encode(&next)), StatusCode::SEE_OTHER);
    res.headers_mut().append(header::SET_COOKIE, auth::session_cookie(&state, "", 0));
    res
}

/// POST /oauth/authorize: tombol Izinkan / Batal.
pub async fn authorize_submit(State(state): State<AppState>, headers: HeaderMap, Form(p): Form<AuthorizeParams>) -> Response {
    let checked = match check_request(&state, &p).await {
        Ok(c) => c,
        Err(res) => return res,
    };
    let user = match auth::user_from_headers(&state, &headers).await {
        Ok(Some(u)) => u,
        _ => return error_page(StatusCode::UNAUTHORIZED, "Sesi berakhir", "Silakan ulangi menghubungkan dari aplikasi AI kamu."),
    };
    let session = auth::cookie_value(&headers, auth::SESSION_COOKIE).unwrap_or_default();
    if !ct_eq(p.csrf.as_deref().unwrap_or_default(), &consent_csrf(&session, &checked.client.client_id)) {
        return error_page(StatusCode::FORBIDDEN, "Permintaan ditolak", "Halaman izin sudah kedaluwarsa. Ulangi dari aplikasi AI kamu.");
    }
    let iss = state.cfg.app_url.as_str();
    let mut q: Vec<(&str, &str)> = vec![("iss", iss)];
    if let Some(s) = checked.state.as_deref() {
        q.push(("state", s));
    }
    if p.decision.as_deref() != Some("allow") {
        q.insert(0, ("error", "access_denied"));
        return redirect_to(&append_query(&checked.redirect_uri, &q), StatusCode::SEE_OTHER);
    }
    match issue_code(&state, user.id, &checked).await {
        Ok(code) => {
            tracing::info!(user = user.id, client = %checked.client.client_id, "aplikasi AI diizinkan");
            q.insert(0, ("code", code.as_str()));
            redirect_to(&append_query(&checked.redirect_uri, &q), StatusCode::SEE_OTHER)
        }
        Err(err) => {
            tracing::error!(error = %err, "buat kode otorisasi gagal");
            error_page(StatusCode::INTERNAL_SERVER_ERROR, "Terjadi kesalahan", "Coba lagi sebentar lagi.")
        }
    }
}

async fn issue_code(state: &AppState, user_id: i64, c: &Checked) -> Result<String, sqlx::Error> {
    let mut tx = state.db.begin().await?;
    let grant_id: i64 = sqlx::query_scalar(
        "INSERT INTO oauth_grants (user_id, client_id, scope) VALUES ($1, $2, $3) \
         ON CONFLICT (user_id, client_id) DO UPDATE SET scope = EXCLUDED.scope RETURNING id",
    )
    .bind(user_id)
    .bind(&c.client.client_id)
    .bind(SCOPE)
    .fetch_one(&mut *tx)
    .await?;
    sqlx::query("UPDATE oauth_clients SET granted_at = COALESCE(granted_at, now()) WHERE client_id = $1")
        .bind(&c.client.client_id)
        .execute(&mut *tx)
        .await?;
    let code = random_token();
    sqlx::query(
        "INSERT INTO oauth_codes (code_hash, grant_id, redirect_uri, code_challenge, expires_at) \
         VALUES ($1, $2, $3, $4, now() + make_interval(mins => $5))",
    )
    .bind(sha256(code.as_bytes()))
    .bind(grant_id)
    .bind(&c.redirect_uri)
    .bind(&c.code_challenge)
    .bind(CODE_MINUTES)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(code)
}

// ---------------------------------------------------------------- Token

/// Parameter form (standar) atau JSON (beberapa klien).
fn parse_params(headers: &HeaderMap, body: &[u8]) -> HashMap<String, String> {
    let is_json = headers.get(header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).is_some_and(|v| v.contains("json"));
    if is_json {
        serde_json::from_slice::<HashMap<String, Value>>(body)
            .unwrap_or_default()
            .into_iter()
            .filter_map(|(k, v)| match v {
                Value::String(s) => Some((k, s)),
                Value::Number(n) => Some((k, n.to_string())),
                _ => None,
            })
            .collect()
    } else {
        serde_urlencoded::from_bytes::<Vec<(String, String)>>(body).unwrap_or_default().into_iter().collect()
    }
}

/// client_id + secret dari header Basic atau dari body.
fn client_credentials(headers: &HeaderMap, params: &HashMap<String, String>) -> (String, Option<String>) {
    if let Some(basic) = headers.get(header::AUTHORIZATION).and_then(|v| v.to_str().ok()).and_then(|v| v.strip_prefix("Basic ")) {
        if let Some((id, secret)) = base64::engine::general_purpose::STANDARD
            .decode(basic.trim())
            .ok()
            .and_then(|b| String::from_utf8(b).ok())
            .and_then(|s| s.split_once(':').map(|(a, b)| (a.to_string(), b.to_string())))
        {
            let decode = |s: &str| urlencoding::decode(s).map(|c| c.into_owned()).unwrap_or_else(|_| s.to_string());
            return (decode(&id), Some(decode(&secret)));
        }
    }
    (params.get("client_id").cloned().unwrap_or_default(), params.get("client_secret").cloned())
}

/// Autentikasi klien di endpoint token/revoke. Klien publik cukup client_id (keamanan dari PKCE).
async fn authenticate_client(state: &AppState, headers: &HeaderMap, params: &HashMap<String, String>) -> Result<ClientRow, Response> {
    let (id, secret) = client_credentials(headers, params);
    let invalid = || oauth_error(StatusCode::UNAUTHORIZED, "invalid_client", "Klien tidak dikenal. Hubungkan ulang aplikasinya.");
    let client = match find_client(state, &id).await {
        Ok(Some(c)) => c,
        Ok(None) => return Err(invalid()),
        Err(_) => return Err(oauth_error(StatusCode::INTERNAL_SERVER_ERROR, "server_error", "Coba lagi.")),
    };
    if let Some(expected) = &client.secret_hash {
        let given = secret.map(|s| sha256(s.as_bytes())).unwrap_or_default();
        if given.len() != expected.len() || !ct_eq(&hex::encode(&given), &hex::encode(expected)) {
            return Err(invalid());
        }
    }
    Ok(client)
}

async fn issue_tokens(state: &AppState, grant_id: i64) -> Result<Value, sqlx::Error> {
    let access = random_token();
    let refresh = random_token();
    sqlx::query(
        "INSERT INTO oauth_tokens (token_hash, grant_id, kind, expires_at) VALUES \
         ($1, $3, 'access', now() + make_interval(secs => $4)), ($2, $3, 'refresh', now() + make_interval(days => $5))",
    )
    .bind(sha256(access.as_bytes()))
    .bind(sha256(refresh.as_bytes()))
    .bind(grant_id)
    .bind(ACCESS_SECS as f64)
    .bind(REFRESH_DAYS)
    .execute(&state.db)
    .await?;
    Ok(json!({
        "access_token": access,
        "token_type": "Bearer",
        "expires_in": ACCESS_SECS,
        "refresh_token": refresh,
        "scope": SCOPE,
    }))
}

pub fn pkce_matches(verifier: &str, challenge: &str) -> bool {
    valid_challenge(verifier) && ct_eq(&B64URL.encode(sha256(verifier.as_bytes())), challenge)
}

pub async fn token(State(state): State<AppState>, headers: HeaderMap, body: Bytes) -> Response {
    let params = parse_params(&headers, &body);
    let client = match authenticate_client(&state, &headers, &params).await {
        Ok(c) => c,
        Err(res) => return res,
    };
    let get = |k: &str| params.get(k).map(String::as_str).unwrap_or_default();
    let result = match get("grant_type") {
        "authorization_code" => exchange_code(&state, &client, get("code"), get("redirect_uri"), get("code_verifier")).await,
        "refresh_token" => refresh(&state, &client, get("refresh_token")).await,
        _ => return oauth_error(StatusCode::BAD_REQUEST, "unsupported_grant_type", "grant_type tidak didukung."),
    };
    match result {
        Ok(Ok(tokens)) => no_store(Json(tokens).into_response()),
        Ok(Err(desc)) => oauth_error(StatusCode::BAD_REQUEST, "invalid_grant", desc),
        Err(err) => {
            tracing::error!(error = %err, "endpoint token gagal");
            oauth_error(StatusCode::INTERNAL_SERVER_ERROR, "server_error", "Coba lagi.")
        }
    }
}

type GrantResult = Result<Result<Value, &'static str>, sqlx::Error>;

async fn exchange_code(state: &AppState, client: &ClientRow, code: &str, redirect_uri: &str, verifier: &str) -> GrantResult {
    if code.is_empty() || code.len() > 100 {
        return Ok(Err("Kode tidak valid."));
    }
    // DELETE … RETURNING: kode hanya bisa ditukar sekali walau dikirim bersamaan.
    let row: Option<(i64, String, String, bool)> = sqlx::query_as(
        "DELETE FROM oauth_codes WHERE code_hash = $1 RETURNING grant_id, redirect_uri, code_challenge, expires_at > now()",
    )
    .bind(sha256(code.as_bytes()))
    .fetch_optional(&state.db)
    .await?;
    let Some((grant_id, stored_redirect, challenge, fresh)) = row else { return Ok(Err("Kode tidak valid atau sudah dipakai.")) };
    if !fresh {
        return Ok(Err("Kode sudah kedaluwarsa. Ulangi menghubungkan."));
    }
    let owned: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM oauth_grants WHERE id = $1 AND client_id = $2)")
        .bind(grant_id)
        .bind(&client.client_id)
        .fetch_one(&state.db)
        .await?;
    if !owned {
        return Ok(Err("Kode bukan untuk klien ini."));
    }
    if !redirect_uri.is_empty() && redirect_uri != stored_redirect {
        return Ok(Err("redirect_uri tidak cocok."));
    }
    if !pkce_matches(verifier, &challenge) {
        return Ok(Err("code_verifier tidak cocok (PKCE)."));
    }
    Ok(Ok(issue_tokens(state, grant_id).await?))
}

async fn refresh(state: &AppState, client: &ClientRow, token: &str) -> GrantResult {
    if token.is_empty() || token.len() > 100 {
        return Ok(Err("Refresh token tidak valid."));
    }
    let hash = sha256(token.as_bytes());
    // Putar token: yang lama hanya berlaku ROTATION_GRACE_SECS lagi. Akun yang di-ban tidak bisa refresh.
    let grant: Option<i64> = sqlx::query_scalar(
        "UPDATE oauth_tokens t SET rotated_at = COALESCE(t.rotated_at, now()), \
                expires_at = LEAST(t.expires_at, now() + make_interval(secs => $3)) \
         FROM oauth_grants g JOIN users u ON u.id = g.user_id \
         WHERE t.token_hash = $1 AND t.kind = 'refresh' AND t.expires_at > now() AND g.id = t.grant_id \
           AND g.client_id = $2 AND u.banned_at IS NULL \
           AND (t.rotated_at IS NULL OR t.rotated_at > now() - make_interval(secs => $3)) \
         RETURNING t.grant_id",
    )
    .bind(&hash)
    .bind(&client.client_id)
    .bind(ROTATION_GRACE_SECS as f64)
    .fetch_optional(&state.db)
    .await?;
    match grant {
        Some(grant_id) => Ok(Ok(issue_tokens(state, grant_id).await?)),
        None => Ok(Err("Refresh token tidak berlaku. Hubungkan ulang aplikasinya.")),
    }
}

/// RFC 7009: selalu 200, token milik klien lain diabaikan.
pub async fn revoke(State(state): State<AppState>, headers: HeaderMap, body: Bytes) -> Response {
    let params = parse_params(&headers, &body);
    let client = match authenticate_client(&state, &headers, &params).await {
        Ok(c) => c,
        Err(res) => return res,
    };
    let token = params.get("token").map(String::as_str).unwrap_or_default();
    if !token.is_empty() && token.len() <= 100 {
        let res = sqlx::query("DELETE FROM oauth_tokens t USING oauth_grants g WHERE t.grant_id = g.id AND t.token_hash = $1 AND g.client_id = $2")
            .bind(sha256(token.as_bytes()))
            .bind(&client.client_id)
            .execute(&state.db)
            .await;
        if let Err(err) = res {
            tracing::warn!(error = %err, "cabut token gagal");
        }
    }
    no_store(StatusCode::OK.into_response())
}

// ---------------------------------------------------------------- Dipakai /mcp

#[derive(sqlx::FromRow)]
struct BearerRow {
    #[sqlx(flatten)]
    user: User,
    grant_id: i64,
    stale: bool,
}

/// Pengguna dari header `Authorization: Bearer …`. Err(true) = token dikirim tapi tidak berlaku.
pub async fn user_from_bearer(state: &AppState, headers: &HeaderMap) -> Result<Result<User, bool>, sqlx::Error> {
    let raw = headers.get(header::AUTHORIZATION).and_then(|v| v.to_str().ok()).unwrap_or_default();
    let token = match raw.split_once(' ') {
        Some((scheme, t)) if scheme.eq_ignore_ascii_case("bearer") => t.trim(),
        _ => return Ok(Err(false)),
    };
    if token.len() < 20 || token.len() > 100 {
        return Ok(Err(true));
    }
    let row = sqlx::query_as::<_, BearerRow>(sqlx::AssertSqlSafe(format!(
        "SELECT {cols}, g.id AS grant_id, (g.last_used_at IS NULL OR g.last_used_at < now() - interval '10 minutes') AS stale \
         FROM oauth_tokens t JOIN oauth_grants g ON g.id = t.grant_id JOIN users u ON u.id = g.user_id \
         WHERE t.token_hash = $1 AND t.kind = 'access' AND t.expires_at > now() AND u.banned_at IS NULL",
        cols = auth::USER_COLUMNS
    )))
    .bind(sha256(token.as_bytes()))
    .fetch_optional(&state.db)
    .await?;
    let Some(row) = row else { return Ok(Err(true)) };
    if row.stale {
        // "Terakhir dipakai" di halaman MCP; ditulis paling sering tiap 10 menit.
        sqlx::query("UPDATE oauth_grants SET last_used_at = now() WHERE id = $1").bind(row.grant_id).execute(&state.db).await?;
    }
    Ok(Ok(row.user))
}

// ---------------------------------------------------------------- Halaman MCP (/fitur-mcp)

pub async fn list_connections(State(state): State<AppState>, auth::CurrentUser(user): auth::CurrentUser) -> ApiResult<Json<Value>> {
    let rows: Vec<(String, String, chrono::DateTime<chrono::Utc>, Option<chrono::DateTime<chrono::Utc>>)> = sqlx::query_as(
        "SELECT g.client_id, c.name, g.created_at, g.last_used_at FROM oauth_grants g \
         JOIN oauth_clients c ON c.client_id = g.client_id \
         WHERE g.user_id = $1 AND EXISTS (SELECT 1 FROM oauth_tokens t WHERE t.grant_id = g.id AND t.expires_at > now()) \
         ORDER BY COALESCE(g.last_used_at, g.created_at) DESC, g.id DESC LIMIT 50",
    )
    .bind(user.id)
    .fetch_all(&state.db)
    .await?;
    let connections: Vec<Value> = rows
        .into_iter()
        .map(|(id, name, created, used)| json!({ "clientId": id, "name": name, "connectedAt": created, "lastUsedAt": used }))
        .collect();
    Ok(Json(json!({ "ok": true, "mcpUrl": mcp_url(&state), "connections": connections })))
}

pub async fn delete_connection(
    State(state): State<AppState>,
    auth::CurrentUser(user): auth::CurrentUser,
    Path(client_id): Path<String>,
) -> ApiResult<Json<Value>> {
    let n = sqlx::query("DELETE FROM oauth_grants WHERE user_id = $1 AND client_id = $2")
        .bind(user.id)
        .bind(&client_id)
        .execute(&state.db)
        .await?
        .rows_affected();
    if n == 0 {
        return Err(AppError::not_found("Koneksi tidak ditemukan."));
    }
    tracing::info!(user = user.id, client = %client_id, "koneksi aplikasi AI diputus");
    Ok(Json(json!({ "ok": true })))
}

/// Dipanggil loop pembersihan per jam.
pub const CLEANUP_QUERIES: [&str; 4] = [
    "DELETE FROM oauth_codes WHERE expires_at < now()",
    "DELETE FROM oauth_tokens WHERE expires_at < now()",
    "DELETE FROM oauth_grants g WHERE g.created_at < now() - interval '1 day' \
     AND NOT EXISTS (SELECT 1 FROM oauth_tokens t WHERE t.grant_id = g.id) \
     AND NOT EXISTS (SELECT 1 FROM oauth_codes c WHERE c.grant_id = g.id)",
    "DELETE FROM oauth_clients WHERE granted_at IS NULL AND created_at < now() - interval '7 days'",
];

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn redirect_uri_rules() {
        assert!(valid_redirect_uri("https://chatgpt.com/connector_platform_oauth_redirect"));
        assert!(valid_redirect_uri("https://claude.ai/api/mcp/auth_callback"));
        assert!(valid_redirect_uri("http://localhost:6274/oauth/callback"));
        assert!(valid_redirect_uri("http://127.0.0.1:33418/callback"));
        assert!(valid_redirect_uri("cursor://anysphere.cursor-mcp/oauth/callback"));
        assert!(!valid_redirect_uri("http://evil.com/cb"));
        assert!(!valid_redirect_uri("javascript:alert(1)"));
        assert!(!valid_redirect_uri("https://a.com/cb#frag"));
        assert!(!valid_redirect_uri("https://user@evil.com/cb"));
        assert!(!valid_redirect_uri("data:text/html,hi"));
        assert!(!valid_redirect_uri(""));
    }

    #[test]
    fn loopback_port_may_differ() {
        assert!(redirect_matches("http://127.0.0.1:1234/cb", "http://127.0.0.1:5555/cb"));
        assert!(redirect_matches("http://localhost/cb", "http://localhost:8080/cb"));
        assert!(!redirect_matches("http://127.0.0.1:1234/cb", "http://127.0.0.1:1234/other"));
        assert!(!redirect_matches("https://claude.ai/cb", "https://claude.ai:444/cb"));
        assert!(redirect_matches("https://claude.ai/cb", "https://claude.ai/cb"));
    }

    #[test]
    fn pkce_s256() {
        // Contoh RFC 7636 Lampiran B.
        assert!(pkce_matches("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk", "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"));
        assert!(!pkce_matches("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXX", "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"));
        assert!(!pkce_matches("short", "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"));
    }

    #[test]
    fn query_appended() {
        assert_eq!(append_query("https://a.com/cb", &[("code", "x y"), ("state", "s")]), "https://a.com/cb?code=x%20y&state=s");
        assert_eq!(append_query("https://a.com/cb?k=1", &[("code", "c")]), "https://a.com/cb?k=1&code=c");
    }

    #[test]
    fn names_escaped() {
        assert_eq!(esc("<b>\"x\"</b>"), "&lt;b&gt;&quot;x&quot;&lt;/b&gt;");
        assert_eq!(clean_client_name(Some("  ")), "Aplikasi AI");
        assert_eq!(clean_client_name(Some("Claude\u{0007}")), "Claude");
    }

    #[test]
    fn official_logo_follows_redirect_host_not_name() {
        assert_eq!(known_app("https://chatgpt.com/connector_platform_oauth_redirect").map(|a| a.0), Some("ChatGPT"));
        assert_eq!(known_app("https://claude.ai/api/mcp/auth_callback").map(|a| a.0), Some("Claude"));
        assert_eq!(known_app("https://gemini.google.com/mcp/oauth/callback/1").map(|a| a.0), Some("Gemini"));
        assert_eq!(known_app("https://chatgpt.com.evil.com/cb"), None);
        assert_eq!(known_app("https://evilchatgpt.com/cb"), None);
        assert_eq!(known_app("http://127.0.0.1:3000/cb"), None);
        assert_eq!(known_app("cursor://anysphere.cursor-mcp/oauth/callback"), None);
    }
}
