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

const LOGO: &str = r##"<svg width="34" height="34" viewBox="0 0 40 40" fill="none" aria-hidden="true"><path d="M14 13v-2a6 6 0 0 1 12 0v2" stroke="#0f0f0f" stroke-width="3" stroke-linecap="round"/><path d="M7 13h26l-2.2 21.5a3 3 0 0 1-3 2.5H12.2a3 3 0 0 1-3-2.5z" fill="#ff0000"/><path d="M17 20.5v9l8-4.5z" fill="#fff"/></svg>"##;

const PAGE_CSS: &str = "*{box-sizing:border-box}body{margin:0;min-height:100dvh;background:#f4f4f5;color:#0f0f0f;\
font:15px/1.55 \"Google Sans Text\",\"Google Sans\",Roboto,system-ui,-apple-system,\"Segoe UI\",sans-serif;-webkit-font-smoothing:antialiased;\
display:flex;flex-direction:column;align-items:center;padding:40px 16px}\
.brand{display:flex;align-items:center;gap:10px;font-weight:600;font-size:16px;margin-bottom:22px}\
.card{width:100%;max-width:440px;background:#fff;border:1px solid #e4e4e7;border-radius:24px;padding:28px}\
h1{font:600 22px/1.3 \"Google Sans\",system-ui,sans-serif;margin:0 0 6px}\
.sub{color:#52525b;margin:0 0 20px;font-size:14px}.sub b{color:#0f0f0f;font-weight:600}\
.app{display:flex;align-items:center;gap:12px;padding:14px;border-radius:16px;background:#fafafa;border:1px solid #f0f0f0;margin-bottom:18px}\
.app i{flex:none;width:40px;height:40px;border-radius:12px;background:#0f0f0f;color:#fff;display:grid;place-items:center;font:600 17px/1 system-ui;font-style:normal}\
.app b{display:block;font-weight:600;overflow-wrap:anywhere}.app span{display:block;font-size:12.5px;line-height:1.4;color:#71717a;overflow-wrap:anywhere}\
ul{list-style:none;margin:0 0 18px;padding:0}li{display:flex;gap:10px;padding:7px 0;font-size:14px;color:#27272a}\
li svg{flex:none;margin-top:2px}.note{font-size:12.5px;color:#71717a;margin:0 0 20px}\
.btns{display:flex;gap:10px}.btns button{flex:1;height:46px;border-radius:999px;font:600 15px system-ui,sans-serif;cursor:pointer}\
.btns button:focus{outline:none}.btns button:focus-visible{outline:2px solid #0f0f0f;outline-offset:2px}.no{background:#fff;border:1px solid #d4d4d8;color:#0f0f0f}.yes{background:#e60000;border:0;color:#fff}.yes:hover{background:#c80000}\
.btn{display:inline-block;margin-top:6px;padding:11px 22px;border-radius:999px;background:#0f0f0f;color:#fff;text-decoration:none;font-weight:600}\
.foot{margin-top:18px;font-size:12.5px;color:#a1a1aa}";

pub(crate) fn page(title: &str, body: &str) -> String {
    format!(
        "<!doctype html><html lang=\"id\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">\
<meta name=\"robots\" content=\"noindex\"><title>{} · Video Jualan</title><link rel=\"icon\" href=\"/favicon.svg\"><style>{PAGE_CSS}</style></head>\
<body><div class=\"brand\">{LOGO}Video Jualan</div>{body}<div class=\"foot\">Video Jualan · studioflow.akbaralatas.com</div></body></html>",
        esc(title)
    )
}

pub fn error_page(status: StatusCode, title: &str, message: &str) -> Response {
    let body = format!(
        "<div class=\"card\"><h1>{}</h1><p class=\"sub\">{}</p><a class=\"btn\" href=\"/fitur-mcp\">Lihat panduan</a></div>",
        esc(title),
        esc(message)
    );
    no_store((status, Html(page(title, &body))).into_response())
}

const CHECK: &str = r##"<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#16a34a" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>"##;
const CROSS: &str = r##"<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#a1a1aa" stroke-width="2.5" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>"##;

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

fn consent_page(user: &User, c: &Checked, p: &AuthorizeParams, csrf: &str) -> String {
    let name = esc(&c.client.name);
    let initial = c.client.name.chars().next().map(|ch| ch.to_uppercase().to_string()).unwrap_or_else(|| "A".into());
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
    let body = format!(
        "<div class=\"card\"><h1>Hubungkan {name} ke Video Jualan?</h1>\
<p class=\"sub\">Masuk sebagai <b>{email}</b></p>\
<div class=\"app\"><i>{initial}</i><div><b>{name}</b><span>Kembali ke {host} setelah diizinkan</span></div></div>\
<ul><li>{CHECK}<span>Membuat video jualan memakai kredit kamu (1 kredit per video, dikembalikan otomatis bila gagal)</span></li>\
<li>{CHECK}<span>Melihat sisa kredit dan daftar video kamu</span></li>\
<li>{CROSS}<span>Tidak bisa melihat password, data pembayaran, atau membeli kredit</span></li></ul>\
<p class=\"note\">Koneksi bisa diputus kapan saja di menu <b>MCP</b>.</p>\
<form method=\"post\" action=\"/oauth/authorize\">{fields}<div class=\"btns\">\
<button class=\"no\" type=\"submit\" name=\"decision\" value=\"deny\">Batal</button>\
<button class=\"yes\" type=\"submit\" name=\"decision\" value=\"allow\">Izinkan</button></div></form></div>",
        email = esc(&user.email),
        initial = esc(&initial),
        host = esc(&redirect_host(&c.redirect_uri)),
    );
    page(&format!("Hubungkan {}", c.client.name), &body)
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
    no_store(Html(consent_page(&user, &checked, &p, &csrf)).into_response())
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
}
