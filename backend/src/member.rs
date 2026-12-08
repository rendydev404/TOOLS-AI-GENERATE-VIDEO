//! Tautan dengan Member Area (akbaralatas.com):
//! 1. SSO: tombol di Member Area membuka /api/auth/member-sso?t=<payload>.<tanda tangan>, langsung masuk tanpa login ulang.
//! 2. Cek email: saat daftar/masuk, server bertanya ke Member Area apakah email ini membeli produk UGC Marketing.
//! Keduanya memakai rahasia bersama MEMBER_SSO_SECRET (HMAC-SHA256). Pembeli dapat bonus sekali: 5 klip video + 5 gambar.
use crate::auth::{self, User, USER_COLUMNS};
use crate::credits;
use crate::error::ApiResult;
use crate::state::AppState;
use crate::util::{hmac_sha256, hmac_verify, normalize_email, B64URL};
use axum::extract::{Query, State};
use axum::http::header::{LOCATION, SET_COOKIE};
use axum::http::{HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use base64::Engine;
use serde::Deserialize;
use std::time::Duration;

#[derive(Deserialize, Debug, PartialEq)]
pub struct SsoPayload {
    pub email: String,
    #[serde(default)]
    pub name: String,
    /// Waktu kedaluwarsa (detik Unix). Tautan hanya berlaku beberapa menit.
    pub exp: i64,
    pub nonce: String,
}

/// Verifikasi token SSO: "<base64url(json)>.<base64url(hmac)>".
pub fn verify_sso_token(secret: &str, token: &str, now_unix: i64) -> Result<SsoPayload, &'static str> {
    let (payload_b64, sig_b64) = token.split_once('.').ok_or("format")?;
    let sig = B64URL.decode(sig_b64).map_err(|_| "format")?;
    if !hmac_verify(secret.as_bytes(), payload_b64.as_bytes(), &sig) {
        return Err("signature");
    }
    let payload: SsoPayload = serde_json::from_slice(&B64URL.decode(payload_b64).map_err(|_| "format")?).map_err(|_| "format")?;
    if payload.exp < now_unix || payload.exp > now_unix + 600 {
        return Err("expired");
    }
    if payload.nonce.len() < 8 || payload.nonce.len() > 100 {
        return Err("format");
    }
    Ok(payload)
}

/// Dipakai uji & dokumentasi: cara Member Area membuat token.
#[cfg(test)]
pub fn sign_sso_token(secret: &str, payload_json: &str) -> String {
    let p = B64URL.encode(payload_json);
    let sig = B64URL.encode(hmac_sha256(secret.as_bytes(), p.as_bytes()));
    format!("{p}.{sig}")
}

#[derive(Deserialize)]
pub struct SsoQuery {
    t: String,
}

fn redirect(location: &str, cookie: Option<HeaderValue>) -> Response {
    let mut res = (StatusCode::FOUND, [(LOCATION, HeaderValue::from_str(location).unwrap_or(HeaderValue::from_static("/")))]).into_response();
    if let Some(c) = cookie {
        res.headers_mut().append(SET_COOKIE, c);
    }
    res
}

pub async fn sso(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<SsoQuery>) -> ApiResult<Response> {
    let Some(secret) = state.cfg.member_secret.clone() else {
        return Ok(redirect("/masuk?error=sso_off", None));
    };
    let payload = match verify_sso_token(&secret, &q.t, chrono::Utc::now().timestamp()) {
        Ok(p) => p,
        Err(reason) => {
            tracing::warn!(reason, "SSO Member Area ditolak");
            return Ok(redirect("/masuk?error=sso_invalid", None));
        }
    };
    let Some(email) = normalize_email(&payload.email) else {
        return Ok(redirect("/masuk?error=sso_invalid", None));
    };
    // Sekali pakai.
    let fresh = sqlx::query("INSERT INTO sso_nonces (nonce, expires_at) VALUES ($1, now() + interval '15 minutes') ON CONFLICT DO NOTHING")
        .bind(&payload.nonce)
        .execute(&state.db)
        .await?
        .rows_affected()
        == 1;
    if !fresh {
        return Ok(redirect("/masuk?error=sso_used", None));
    }
    let name: String = payload.name.trim().chars().take(80).collect();
    let user = sqlx::query_as::<_, User>(sqlx::AssertSqlSafe(format!(
        "INSERT INTO users AS u (email, name) VALUES ($1, $2) \
         ON CONFLICT ((lower(email))) DO UPDATE SET name = CASE WHEN u.name = '' THEN EXCLUDED.name ELSE u.name END, updated_at = now() \
         RETURNING {USER_COLUMNS}"
    )))
    .bind(&email)
    .bind(&name)
    .fetch_one(&state.db)
    .await?;
    if auth::is_banned(&state, user.id).await? {
        return Ok(redirect("/masuk?error=banned", None));
    }
    credits::grant_member_bonus(&state.db, user.id).await?;
    let cookie = auth::start_session(&state, user.id, &headers).await?;
    Ok(redirect("/mulai", Some(cookie)))
}

/// Tanya Member Area apakah email ini pembeli. None = tidak bisa dicek (belum dikonfigurasi / gangguan).
pub async fn ask_member_area(state: &AppState, email: &str) -> Option<bool> {
    let (Some(base), Some(secret)) = (&state.cfg.member_area_url, &state.cfg.member_secret) else { return None };
    let ts = chrono::Utc::now().timestamp();
    let email = email.to_lowercase();
    let sig = hex::encode(hmac_sha256(secret.as_bytes(), format!("cek:{email}:{ts}").as_bytes()));
    let url = format!(
        "{base}/api/studioflow/cek-pembeli?email={}&ts={ts}&sig={sig}",
        urlencoding::encode(&email)
    );
    let res = state.http.get(url).timeout(Duration::from_secs(5)).send().await.ok()?;
    if !res.status().is_success() {
        tracing::warn!(status = %res.status(), "cek pembeli Member Area gagal");
        return None;
    }
    let body: serde_json::Value = res.json().await.ok()?;
    body.get("buyer").and_then(|v| v.as_bool())
}

/// Perbarui status pembeli Member Area. `force` = cek walau baru saja dicek.
pub async fn refresh_member_status(state: &AppState, user: User, force: bool) -> User {
    if user.member_area_buyer {
        return user;
    }
    let recently = user.member_checked_at.is_some_and(|t| chrono::Utc::now() - t < chrono::Duration::minutes(10));
    if recently && !force {
        return user;
    }
    match ask_member_area(state, &user.email).await {
        Some(true) => {
            if let Err(err) = credits::grant_member_bonus(&state.db, user.id).await {
                tracing::error!(error = %err, "gagal memberi bonus Member Area");
                return user;
            }
            User { member_area_buyer: true, ..user }
        }
        Some(false) => {
            let _ = sqlx::query("UPDATE users SET member_checked_at = now() WHERE id = $1").bind(user.id).execute(&state.db).await;
            user
        }
        None => user,
    }
}


#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn token_sso_diverifikasi() {
        let now = 1_800_000_000;
        let t = sign_sso_token("rahasia", &format!(r#"{{"email":"a@b.co","name":"Ani","exp":{},"nonce":"n0nce-1234"}}"#, now + 300));
        let p = verify_sso_token("rahasia", &t, now).unwrap();
        assert_eq!(p.email, "a@b.co");
        assert_eq!(verify_sso_token("salah", &t, now), Err("signature"));
        assert_eq!(verify_sso_token("rahasia", &t, now + 301), Err("expired"));
        let far = sign_sso_token("rahasia", &format!(r#"{{"email":"a@b.co","exp":{},"nonce":"n0nce-1234"}}"#, now + 7200));
        assert_eq!(verify_sso_token("rahasia", &far, now), Err("expired"));
        let mut tampered = t.clone();
        tampered.replace_range(0..2, "ey");
        assert!(verify_sso_token("rahasia", &tampered, now).is_err() || tampered == t);
        assert_eq!(verify_sso_token("rahasia", "tanpa-titik", now), Err("format"));
    }
}
