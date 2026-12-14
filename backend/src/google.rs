//! Masuk dengan Google (OAuth 2.0 authorization code). Butuh GOOGLE_CLIENT_ID & GOOGLE_CLIENT_SECRET,
//! dengan redirect URI terdaftar: {APP_URL}/api/auth/google/callback
use crate::affiliate;
use crate::auth::{self, User, USER_COLUMNS};
use crate::error::ApiResult;
use crate::member;
use crate::state::AppState;
use crate::util::random_token;
use axum::extract::{Query, State};
use axum::http::header::{LOCATION, SET_COOKIE};
use axum::http::{HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use serde::Deserialize;
use std::time::Duration;

const STATE_COOKIE: &str = "ugc_oauth";

fn redirect_uri(state: &AppState) -> String {
    format!("{}/api/auth/google/callback", state.cfg.app_url)
}

fn redirect(location: &str, cookies: Vec<HeaderValue>) -> Response {
    let mut res = (StatusCode::FOUND, [(LOCATION, HeaderValue::from_str(location).unwrap_or(HeaderValue::from_static("/")))]).into_response();
    for c in cookies {
        res.headers_mut().append(SET_COOKIE, c);
    }
    res
}

fn state_cookie(state: &AppState, value: &str, max_age: i64) -> HeaderValue {
    let secure = if state.cfg.cookie_secure { "; Secure" } else { "" };
    HeaderValue::from_str(&format!("{STATE_COOKIE}={value}; Path=/api/auth/google; HttpOnly; SameSite=Lax; Max-Age={max_age}{secure}"))
        .expect("cookie valid")
}

/// Tujuan setelah masuk dengan Google. Hanya halaman izin aplikasi AI (/oauth/authorize) dan /affiliate yang diteruskan.
const NEXT_COOKIE: &str = "ugc_next";

fn valid_next(next: &str) -> bool {
    next == "/affiliate" || next.starts_with("/oauth/authorize") && next.len() <= 4000 && !next.chars().any(|c| c.is_control())
}

fn next_cookie(state: &AppState, value: &str, max_age: i64) -> HeaderValue {
    let secure = if state.cfg.cookie_secure { "; Secure" } else { "" };
    HeaderValue::from_str(&format!("{NEXT_COOKIE}={value}; Path=/api/auth/google; HttpOnly; SameSite=Lax; Max-Age={max_age}{secure}"))
        .expect("cookie valid")
}

#[derive(Deserialize)]
pub struct StartQuery {
    next: Option<String>,
}

pub async fn start(State(state): State<AppState>, Query(q): Query<StartQuery>) -> Response {
    let Some(g) = state.cfg.google.clone() else {
        return redirect("/masuk?error=google_off", vec![]);
    };
    let next = q.next.filter(|n| valid_next(n)).map(|n| next_cookie(&state, &urlencoding::encode(&n), 600));
    let csrf = random_token();
    let url = format!(
        "https://accounts.google.com/o/oauth2/v2/auth?client_id={}&redirect_uri={}&response_type=code&scope={}&state={}&prompt=select_account",
        urlencoding::encode(&g.client_id),
        urlencoding::encode(&redirect_uri(&state)),
        urlencoding::encode("openid email profile"),
        csrf
    );
    let mut cookies = vec![state_cookie(&state, &csrf, 600)];
    cookies.extend(next);
    redirect(&url, cookies)
}

#[derive(Deserialize)]
pub struct CallbackQuery {
    code: Option<String>,
    state: Option<String>,
    error: Option<String>,
}

#[derive(Deserialize)]
struct TokenResponse {
    access_token: String,
}

#[derive(Deserialize)]
struct UserInfo {
    sub: String,
    email: Option<String>,
    email_verified: Option<bool>,
    name: Option<String>,
    picture: Option<String>,
}

pub async fn callback(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<CallbackQuery>) -> ApiResult<Response> {
    let clear = state_cookie(&state, "", 0);
    let fail = |code: &str| redirect(&format!("/masuk?error={code}"), vec![state_cookie(&state, "", 0)]);
    let Some(g) = state.cfg.google.clone() else { return Ok(fail("google_off")) };
    if q.error.is_some() {
        return Ok(fail("google_cancel"));
    }
    let expected = auth::cookie_value(&headers, STATE_COOKIE);
    let (Some(code), Some(got), Some(expected)) = (q.code, q.state, expected) else { return Ok(fail("google_state")) };
    if !crate::util::ct_eq(&got, &expected) {
        return Ok(fail("google_state"));
    }

    let token = state
        .http
        .post("https://oauth2.googleapis.com/token")
        .timeout(Duration::from_secs(15))
        .form(&[
            ("code", code.as_str()),
            ("client_id", g.client_id.as_str()),
            ("client_secret", g.client_secret.as_str()),
            ("redirect_uri", redirect_uri(&state).as_str()),
            ("grant_type", "authorization_code"),
        ])
        .send()
        .await;
    let token: TokenResponse = match token {
        Ok(r) if r.status().is_success() => match r.json().await {
            Ok(t) => t,
            Err(_) => return Ok(fail("google_failed")),
        },
        _ => return Ok(fail("google_failed")),
    };
    let info: UserInfo = match state
        .http
        .get("https://openidconnect.googleapis.com/v1/userinfo")
        .bearer_auth(&token.access_token)
        .timeout(Duration::from_secs(15))
        .send()
        .await
    {
        Ok(r) if r.status().is_success() => match r.json().await {
            Ok(i) => i,
            Err(_) => return Ok(fail("google_failed")),
        },
        _ => return Ok(fail("google_failed")),
    };
    let Some(email) = info.email.as_deref().and_then(crate::util::normalize_email) else { return Ok(fail("google_email")) };
    if info.email_verified != Some(true) {
        return Ok(fail("google_email"));
    }
    let name: String = info.name.unwrap_or_default().trim().chars().take(80).collect();

    // Akun baru? Dipakai untuk event "daftar" pixel iklan (/mulai?daftar=google). Kena indeks lower(email).
    let is_new: bool = sqlx::query_scalar("SELECT NOT EXISTS (SELECT 1 FROM users WHERE lower(email) = lower($1))")
        .bind(&email)
        .fetch_one(&state.db)
        .await?;
    // Cari berdasarkan akun Google dulu, lalu email (akun lama yang daftar pakai password ditautkan).
    let user = sqlx::query_as::<_, User>(sqlx::AssertSqlSafe(format!(
        "INSERT INTO users AS u (email, name, google_sub, avatar_url, referred_by) VALUES ($1, $2, $3, $4, {}) \
         ON CONFLICT ((lower(email))) DO UPDATE SET \
           google_sub = COALESCE(u.google_sub, EXCLUDED.google_sub), \
           avatar_url = COALESCE(EXCLUDED.avatar_url, u.avatar_url), \
           name = CASE WHEN u.name = '' THEN EXCLUDED.name ELSE u.name END, \
           updated_at = now() \
         RETURNING {USER_COLUMNS}",
        affiliate::referrer_sql(5)
    )))
    .bind(&email)
    .bind(&name)
    .bind(&info.sub)
    .bind(&info.picture)
    .bind(affiliate::referral_code(&state, &headers))
    .fetch_one(&state.db)
    .await?;
    if auth::is_banned(&state, user.id).await? {
        return Ok(redirect("/masuk?error=banned", vec![clear]));
    }
    let user = member::refresh_member_status(&state, user, false).await;
    let session = auth::start_session(&state, user.id, &headers).await?;
    let next = auth::cookie_value(&headers, NEXT_COOKIE)
        .and_then(|v| urlencoding::decode(&v).ok().map(|s| s.into_owned()))
        .filter(|n| valid_next(n));
    let to = if let Some(n) = next.as_deref() {
        n
    } else if user.is_admin {
        "/admin"
    } else if is_new {
        "/mulai?daftar=google"
    } else {
        "/mulai"
    };
    Ok(redirect(to, vec![clear, next_cookie(&state, "", 0), session]))
}
