//! Akun & sesi: daftar, masuk, keluar, lupa password. Sesi = cookie HttpOnly berisi token acak;
//! database hanya menyimpan hash SHA-256 token, jadi kebocoran database tidak membocorkan sesi.
use crate::affiliate;
use crate::credits;
use crate::error::{ApiResult, AppError};
use crate::mail;
use crate::member;
use crate::state::AppState;
use crate::util::{client_ip, normalize_email, random_token, sha256, user_agent};
use argon2::password_hash::{phc::PasswordHash, PasswordHasher, PasswordVerifier};
use argon2::Argon2;
use axum::extract::{FromRequestParts, State};
use axum::http::header::{COOKIE, SET_COOKIE};
use axum::http::request::Parts;
use axum::http::{HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Deserialize;
use serde_json::{json, Value};
use std::time::Duration;

pub const SESSION_COOKIE: &str = "ugc_sess";
pub const SESSION_DAYS: i64 = 30;

#[derive(sqlx::FromRow, Clone, Debug)]
pub struct User {
    pub id: i64,
    pub email: String,
    pub name: String,
    pub password_hash: Option<String>,
    pub avatar_url: Option<String>,
    pub member_area_buyer: bool,
    pub member_checked_at: Option<chrono::DateTime<chrono::Utc>>,
    pub is_admin: bool,
}

pub const USER_COLUMNS: &str =
    "u.id, u.email, u.name, u.password_hash, u.avatar_url, u.member_area_buyer, u.member_checked_at, u.is_admin";

/// Pengguna yang sudah login (dari cookie sesi). Gagal = 401 "Silakan masuk dulu."
pub struct CurrentUser(pub User);

/// Sama seperti CurrentUser tapi tidak wajib login.
pub struct MaybeUser(pub Option<User>);

pub fn cookie_value(headers: &HeaderMap, name: &str) -> Option<String> {
    headers.get_all(COOKIE).iter().filter_map(|v| v.to_str().ok()).flat_map(|v| v.split(';')).find_map(|pair| {
        let (k, v) = pair.trim().split_once('=')?;
        (k == name).then(|| v.to_string())
    })
}

pub async fn user_from_headers(state: &AppState, headers: &HeaderMap) -> Result<Option<User>, sqlx::Error> {
    let Some(token) = cookie_value(headers, SESSION_COOKIE) else { return Ok(None) };
    if token.len() < 20 || token.len() > 100 {
        return Ok(None);
    }
    sqlx::query_as::<_, User>(sqlx::AssertSqlSafe(format!(
        "SELECT {USER_COLUMNS} FROM sessions s JOIN users u ON u.id = s.user_id \
         WHERE s.token_hash = $1 AND s.expires_at > now() AND u.banned_at IS NULL"
    )))
    .bind(sha256(token.as_bytes()))
    .fetch_optional(&state.db)
    .await
}

impl FromRequestParts<AppState> for CurrentUser {
    type Rejection = AppError;
    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self, Self::Rejection> {
        match user_from_headers(state, &parts.headers).await? {
            Some(u) => Ok(CurrentUser(u)),
            None => Err(AppError::unauthorized()),
        }
    }
}

impl FromRequestParts<AppState> for MaybeUser {
    type Rejection = AppError;
    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self, Self::Rejection> {
        Ok(MaybeUser(user_from_headers(state, &parts.headers).await?))
    }
}

// ---------------------------------------------------------------- Password

pub async fn hash_password(password: String) -> ApiResult<String> {
    tokio::task::spawn_blocking(move || {
        Argon2::default().hash_password(password.as_bytes()).map(|h| h.to_string())
    })
    .await
    .map_err(|_| AppError::internal())?
    .map_err(|_| AppError::internal())
}

pub async fn verify_password(password: String, hash: String) -> bool {
    tokio::task::spawn_blocking(move || {
        PasswordHash::new(&hash).map(|parsed| Argon2::default().verify_password(password.as_bytes(), &parsed).is_ok()).unwrap_or(false)
    })
    .await
    .unwrap_or(false)
}

/// Hash palsu (dibuat sekali) untuk menyamakan waktu jawab saat email tidak terdaftar.
pub fn dummy_hash() -> &'static str {
    static DUMMY: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    DUMMY.get_or_init(|| Argon2::default().hash_password(b"tidak-dipakai").map(|h| h.to_string()).unwrap_or_default())
}

pub fn check_password_rules(pw: &str) -> ApiResult<()> {
    let n = pw.chars().count();
    if n < 8 {
        return Err(AppError::bad_request("Password minimal 8 karakter."));
    }
    if n > 128 {
        return Err(AppError::bad_request("Password terlalu panjang."));
    }
    Ok(())
}

// ---------------------------------------------------------------- Sesi

pub fn session_cookie(state: &AppState, token: &str, max_age_secs: i64) -> HeaderValue {
    let secure = if state.cfg.cookie_secure { "; Secure" } else { "" };
    HeaderValue::from_str(&format!(
        "{SESSION_COOKIE}={token}; Path=/; HttpOnly; SameSite=Lax; Max-Age={max_age_secs}{secure}"
    ))
    .expect("cookie valid")
}

/// Buat sesi baru dan kembalikan header Set-Cookie-nya.
pub fn banned_error() -> AppError {
    AppError::forbidden("Akun kamu dinonaktifkan. Hubungi admin lewat WhatsApp kalau ini keliru.").code("banned")
}

/// Akun di-ban? (dipakai alur Google & SSO supaya bisa dialihkan ke halaman masuk dengan pesan yang jelas)
pub async fn is_banned(state: &AppState, user_id: i64) -> Result<bool, sqlx::Error> {
    sqlx::query_scalar("SELECT banned_at IS NOT NULL FROM users WHERE id = $1").bind(user_id).fetch_one(&state.db).await
}

/// Admin = tanda di database, atau email tercantum di ADMIN_EMAILS.
pub fn is_admin(state: &AppState, user: &User) -> bool {
    user.is_admin || state.cfg.admin_emails.iter().any(|e| e.eq_ignore_ascii_case(&user.email))
}

pub async fn start_session(state: &AppState, user_id: i64, headers: &HeaderMap) -> ApiResult<HeaderValue> {
    // Sekalian: email di ADMIN_EMAILS dijadikan admin, dan akun yang di-ban tidak boleh masuk.
    let banned: bool = sqlx::query_scalar(
        "UPDATE users SET is_admin = is_admin OR lower(email) = ANY($2) WHERE id = $1 RETURNING banned_at IS NOT NULL",
    )
    .bind(user_id)
    .bind(&state.cfg.admin_emails)
    .fetch_one(&state.db)
    .await?;
    if banned {
        return Err(banned_error());
    }
    let token = random_token();
    sqlx::query(
        "INSERT INTO sessions (token_hash, user_id, expires_at, user_agent, ip) \
         VALUES ($1, $2, now() + make_interval(days => $3), $4, $5)",
    )
    .bind(sha256(token.as_bytes()))
    .bind(user_id)
    .bind(SESSION_DAYS as i32)
    .bind(user_agent(headers))
    .bind(client_ip(headers))
    .execute(&state.db)
    .await?;
    Ok(session_cookie(state, &token, SESSION_DAYS * 86_400))
}

pub async fn find_user_by_email(state: &AppState, email: &str) -> Result<Option<User>, sqlx::Error> {
    sqlx::query_as::<_, User>(sqlx::AssertSqlSafe(format!("SELECT {USER_COLUMNS} FROM users u WHERE lower(u.email) = lower($1)")))
        .bind(email)
        .fetch_optional(&state.db)
        .await
}

/// Data akun untuk frontend: profil, status akses, dan saldo kredit.
pub async fn user_payload(state: &AppState, user: &User) -> ApiResult<Value> {
    let balance = credits::balance(&state.db, user.id).await?;
    let has_access = credits::has_access(&state.db, user).await?;
    let unread = crate::notify::unread(&state.db, user.id).await?;
    Ok(json!({
        "id": user.id,
        "email": user.email,
        "name": user.name,
        "avatarUrl": user.avatar_url,
        "memberAreaBuyer": user.member_area_buyer,
        "hasPassword": user.password_hash.is_some(),
        "hasAccess": has_access,
        "isAdmin": is_admin(state, user),
        "credits": balance.to_json(),
        "unreadNotifications": unread,
    }))
}

fn json_with_cookie(cookie: HeaderValue, body: Value) -> Response {
    let mut res = Json(body).into_response();
    res.headers_mut().append(SET_COOKIE, cookie);
    res
}

// ---------------------------------------------------------------- Handler

#[derive(Deserialize)]
pub struct RegisterBody {
    name: String,
    email: String,
    password: String,
}

pub async fn register(State(state): State<AppState>, headers: HeaderMap, Json(b): Json<RegisterBody>) -> ApiResult<Response> {
    let ip = client_ip(&headers);
    if !state.limiter.check(&format!("register:{ip}"), 5, Duration::from_secs(600)) {
        return Err(AppError::too_many("Terlalu banyak pendaftaran dari jaringan ini. Coba lagi nanti."));
    }
    let email = normalize_email(&b.email).ok_or_else(|| AppError::bad_request("Alamat email tidak valid."))?;
    let name: String = b.name.trim().chars().take(80).collect();
    if name.is_empty() {
        return Err(AppError::bad_request("Nama wajib diisi."));
    }
    check_password_rules(&b.password)?;

    if let Some(existing) = find_user_by_email(&state, &email).await? {
        return Err(if existing.password_hash.is_none() {
            AppError::new(
                StatusCode::CONFLICT,
                "Email ini sudah terdaftar lewat Google atau Member Area. Masuk dengan Google, atau atur password lewat \"Lupa password\".",
            )
        } else {
            AppError::new(StatusCode::CONFLICT, "Email sudah terdaftar. Silakan masuk.")
        });
    }
    let hash = hash_password(b.password).await?;
    let inserted = sqlx::query_as::<_, User>(sqlx::AssertSqlSafe(format!(
        "INSERT INTO users AS u (email, name, password_hash, referred_by) VALUES ($1, $2, $3, {}) \
         ON CONFLICT DO NOTHING RETURNING {USER_COLUMNS}",
        affiliate::referrer_sql(4)
    )))
    .bind(&email)
    .bind(&name)
    .bind(&hash)
    .bind(affiliate::referral_code(&state, &headers))
    .fetch_optional(&state.db)
    .await?;
    let user = inserted.ok_or_else(|| AppError::new(StatusCode::CONFLICT, "Email sudah terdaftar. Silakan masuk."))?;
    let user = member::refresh_member_status(&state, user, true).await;
    let cookie = start_session(&state, user.id, &headers).await?;
    Ok(json_with_cookie(cookie, json!({ "ok": true, "user": user_payload(&state, &user).await? })))
}

#[derive(Deserialize)]
pub struct LoginBody {
    email: String,
    password: String,
}

pub async fn login(State(state): State<AppState>, headers: HeaderMap, Json(b): Json<LoginBody>) -> ApiResult<Response> {
    let ip = client_ip(&headers);
    let email = normalize_email(&b.email).ok_or_else(|| AppError::bad_request("Email atau password salah."))?;
    if !state.limiter.check(&format!("login-ip:{ip}"), 20, Duration::from_secs(600))
        || !state.limiter.check(&format!("login-email:{email}"), 8, Duration::from_secs(600))
    {
        return Err(AppError::too_many("Terlalu banyak percobaan masuk. Tunggu 10 menit lalu coba lagi."));
    }
    let wrong = || AppError::new(StatusCode::UNAUTHORIZED, "Email atau password salah.");
    let user = find_user_by_email(&state, &email).await?;
    let Some(user) = user else {
        // Tetap hitung hash supaya waktu jawab sama (tidak membocorkan email terdaftar atau tidak).
        let _ = verify_password(b.password, dummy_hash().to_string()).await;
        return Err(wrong());
    };
    let Some(hash) = user.password_hash.clone() else {
        return Err(AppError::new(
            StatusCode::UNAUTHORIZED,
            "Akun ini belum punya password. Masuk dengan Google, atau buat password lewat \"Lupa password\".",
        ));
    };
    if !verify_password(b.password, hash).await {
        return Err(wrong());
    }
    let user = member::refresh_member_status(&state, user, false).await;
    let cookie = start_session(&state, user.id, &headers).await?;
    Ok(json_with_cookie(cookie, json!({ "ok": true, "user": user_payload(&state, &user).await? })))
}

pub async fn logout(State(state): State<AppState>, headers: HeaderMap) -> ApiResult<Response> {
    if let Some(token) = cookie_value(&headers, SESSION_COOKIE) {
        sqlx::query("DELETE FROM sessions WHERE token_hash = $1").bind(sha256(token.as_bytes())).execute(&state.db).await?;
    }
    Ok(json_with_cookie(session_cookie(&state, "", 0), json!({ "ok": true })))
}

pub async fn me(State(state): State<AppState>, MaybeUser(user): MaybeUser) -> ApiResult<Json<Value>> {
    Ok(Json(match user {
        Some(u) => json!({ "ok": true, "user": user_payload(&state, &u).await? }),
        None => json!({ "ok": true, "user": null }),
    }))
}

/// Cek ulang ke Member Area ("Saya sudah beli di Member Area").
pub async fn member_check(State(state): State<AppState>, CurrentUser(user): CurrentUser) -> ApiResult<Json<Value>> {
    if !state.limiter.check(&format!("member-check:{}", user.id), 5, Duration::from_secs(600)) {
        return Err(AppError::too_many("Tunggu sebentar sebelum mengecek lagi."));
    }
    let user = member::refresh_member_status(&state, user, true).await;
    Ok(Json(json!({ "ok": true, "user": user_payload(&state, &user).await? })))
}

#[derive(Deserialize)]
pub struct ForgotBody {
    email: String,
}

pub const RESET_MINUTES: i32 = 60;

/// Isi email link atur password.
pub fn reset_email(hello: &str, what: &str, link: &str) -> mail::Email {
    mail::Email {
        heading: "Atur password Video Jualan".into(),
        lines: vec![
            format!("{hello}, klik tombol di bawah untuk {what} akun Video Jualan kamu. Link berlaku {RESET_MINUTES} menit dan cuma bisa dipakai sekali."),
            "Kalau kamu tidak meminta ini, abaikan saja email ini. Password kamu tidak berubah.".into(),
        ],
        buttons: vec![("Atur password".into(), link.to_string())],
        ..Default::default()
    }
}

/// Lupa / atur password (sama dengan Member Area akbaralatas.com): link sekali pakai ke email, berlaku 60 menit,
/// link lama untuk akun ini otomatis batal. Akun Google / Member Area tanpa password juga bisa membuat password di sini.
pub async fn forgot(State(state): State<AppState>, headers: HeaderMap, Json(b): Json<ForgotBody>) -> ApiResult<Json<Value>> {
    let ip = client_ip(&headers);
    if !state.limiter.check(&format!("forgot:{ip}"), 5, Duration::from_secs(900)) {
        return Err(AppError::too_many("Terlalu sering. Coba lagi 15 menit lagi."));
    }
    let email = normalize_email(&b.email).ok_or_else(|| AppError::bad_request("Format email belum benar. Contoh: nama@gmail.com"))?;
    let user = find_user_by_email(&state, &email).await?.ok_or_else(|| {
        AppError::not_found("Email ini belum terdaftar di Video Jualan. Pastikan sama persis dengan email saat daftar, atau daftar dulu.")
            .code("not_registered")
    })?;
    if is_banned(&state, user.id).await? {
        return Err(banned_error());
    }
    if !state.limiter.check(&format!("forgot-user:{}", user.id), 3, Duration::from_secs(3600)) {
        return Err(AppError::too_many("Link sudah kami kirim beberapa kali ke email ini. Cek inbox dan folder Spam, atau coba lagi 1 jam lagi."));
    }
    let token = random_token();
    let mut tx = state.db.begin().await?;
    sqlx::query("DELETE FROM password_resets WHERE user_id = $1 AND used_at IS NULL").bind(user.id).execute(&mut *tx).await?;
    sqlx::query("INSERT INTO password_resets (token_hash, user_id, expires_at) VALUES ($1, $2, now() + make_interval(mins => $3))")
        .bind(sha256(token.as_bytes()))
        .bind(user.id)
        .bind(RESET_MINUTES)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    let link = format!("{}/reset-password?token={}", state.cfg.app_url, token);
    let hello = if user.name.trim().is_empty() { "Halo".to_string() } else { format!("Halo {}", user.name.trim()) };
    let what = if user.password_hash.is_some() { "ganti password" } else { "bikin password" };
    mail::send_bg(&state, user.email.clone(), "Atur password Video Jualan".into(), reset_email(&hello, what, &link));
    Ok(Json(json!({
        "ok": true,
        "message": format!("Link atur password sudah kami kirim ke {}. Cek inbox dan folder Spam ya, link berlaku {RESET_MINUTES} menit.", user.email),
    })))
}

#[derive(Deserialize)]
pub struct ResetBody {
    token: String,
    password: String,
}

pub async fn reset(State(state): State<AppState>, headers: HeaderMap, Json(b): Json<ResetBody>) -> ApiResult<Response> {
    check_password_rules(&b.password)?;
    let invalid = || AppError::bad_request("Link sudah kedaluwarsa atau tidak valid. Minta link baru.").code("invalid_token");
    if b.token.len() < 20 || b.token.len() > 100 {
        return Err(invalid());
    }
    let hash = hash_password(b.password).await?;
    let mut tx = state.db.begin().await?;
    let user_id: Option<i64> = sqlx::query_scalar(
        "UPDATE password_resets SET used_at = now() WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now() RETURNING user_id",
    )
    .bind(sha256(b.token.as_bytes()))
    .fetch_optional(&mut *tx)
    .await?;
    let user_id = user_id.ok_or_else(invalid)?;
    sqlx::query("UPDATE users SET password_hash = $1, updated_at = now() WHERE id = $2").bind(&hash).bind(user_id).execute(&mut *tx).await?;
    // Link lain untuk akun ini ikut batal.
    sqlx::query("DELETE FROM password_resets WHERE user_id = $1 AND used_at IS NULL").bind(user_id).execute(&mut *tx).await?;
    // Password baru = semua sesi lama keluar.
    sqlx::query("DELETE FROM sessions WHERE user_id = $1").bind(user_id).execute(&mut *tx).await?;
    tx.commit().await?;
    let cookie = start_session(&state, user_id, &headers).await?;
    Ok(json_with_cookie(cookie, json!({ "ok": true })))
}
