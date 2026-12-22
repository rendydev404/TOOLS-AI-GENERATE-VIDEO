//! Tautan dengan Member Area (akbaralatas.com):
//! 1. SSO: tombol di Member Area membuka /api/auth/member-sso?t=<payload>.<tanda tangan>, langsung masuk tanpa login ulang.
//! 2. Cek email: saat daftar/masuk, server bertanya ke Member Area apakah email ini membeli produk UGC Marketing.
//! 3. Pesanan: paket yang lunas dicatat di admin akbaralatas.com sebagai langganan (POST /api/ugc/order), supaya muncul di
//!    daftar pesanan & notifikasi order Member Area seperti produk lain. Dicoba ulang sampai tercatat (order_sync_loop).
//! Semuanya memakai rahasia bersama MEMBER_SSO_SECRET (HMAC-SHA256). Pembeli dapat bonus sekali: 5 klip video + 5 gambar.
//! 4. Isi paket: pembeli paket akbaralatas.com yang memuat VideoJualan membawa `grants` di token SSO dan dapat kredit paketnya.
use crate::affiliate;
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
    /// Pembelian produk VideoJualan di dalam paket akbaralatas.com (kosong untuk pembeli lain).
    #[serde(default)]
    pub grants: Vec<MemberGrant>,
}

/// Satu pembelian yang berhak atas kredit paket: nomor baris pesanan di akbaralatas.com + id paket di sini (mis. "coba").
#[derive(Deserialize, Debug, PartialEq)]
pub struct MemberGrant {
    #[serde(rename = "ref")]
    pub order_ref: String,
    pub package: String,
}

/// Paling banyak hak kredit yang diproses dalam satu tautan masuk.
const MAX_GRANTS: usize = 20;

impl MemberGrant {
    fn valid(&self) -> bool {
        (4..=60).contains(&self.order_ref.len()) && self.order_ref.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
    }
}

/// Beri kredit untuk tiap pembelian di token (idempoten). Gagal memberi kredit tidak boleh menghalangi pembeli masuk:
/// hak yang belum tercatat dicoba lagi saat tombol di Member Area dibuka berikutnya.
async fn grant_packages(state: &AppState, user_id: i64, grants: &[MemberGrant]) {
    for g in grants.iter().take(MAX_GRANTS).filter(|g| g.valid()) {
        let Some(pkg) = credits::find_package(&state.packages, &g.package) else {
            tracing::error!(order = %g.order_ref, package = %g.package, "paket kredit Member Area tidak ada");
            continue;
        };
        match credits::grant_member_package(&state.db, user_id, &g.order_ref, &pkg).await {
            Ok(true) => tracing::info!(user_id, order = %g.order_ref, credits = pkg.credits, "kredit paket Member Area diberikan"),
            Ok(false) => {}
            Err(err) => tracing::error!(error = %err, order = %g.order_ref, "kredit paket Member Area gagal diberikan"),
        }
    }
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
        "INSERT INTO users AS u (email, name, referred_by) VALUES ($1, $2, {}) \
         ON CONFLICT ((lower(email))) DO UPDATE SET name = CASE WHEN u.name = '' THEN EXCLUDED.name ELSE u.name END, updated_at = now() \
         RETURNING {USER_COLUMNS}",
        affiliate::referrer_sql(3)
    )))
    .bind(&email)
    .bind(&name)
    .bind(affiliate::referral_code(&state, &headers))
    .fetch_one(&state.db)
    .await?;
    if auth::is_banned(&state, user.id).await? {
        return Ok(redirect("/masuk?error=banned", None));
    }
    credits::grant_member_bonus(&state.db, user.id).await?;
    grant_packages(&state, user.id, &payload.grants).await;
    let cookie = auth::start_session(&state, user.id, &headers).await?;
    Ok(redirect(if user.is_admin { "/admin" } else { "/mulai" }, Some(cookie)))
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

/// Pesanan dicatat ke Member Area bila alamat & rahasia bersama diisi.
pub fn order_sync_enabled(state: &AppState) -> bool {
    state.cfg.member_area_url.is_some() && state.cfg.member_secret.is_some()
}

/// Tanda tangan permintaan pesanan: hex(HMAC-SHA256(rahasia, "order:<ts>:<body>")). Sama dengan lib/ugc-order.js.
pub fn sign_order(secret: &str, ts: i64, body: &str) -> String {
    hex::encode(hmac_sha256(secret.as_bytes(), format!("order:{ts}:{body}").as_bytes()))
}

type SyncRow = (String, String, i32, i32, Option<String>, Option<chrono::DateTime<chrono::Utc>>, String, String, Option<String>);

/// Isi permintaan untuk satu pesanan lunas. None = pesanan tidak ada / belum lunas.
async fn order_payload(state: &AppState, order_id: &str) -> Result<Option<serde_json::Value>, sqlx::Error> {
    let row: Option<SyncRow> = sqlx::query_as(
        "SELECT o.id, o.package_id, o.credits, o.amount_idr, o.pay_method, o.paid_at, u.email, u.name, o.payment_type \
         FROM orders o JOIN users u ON u.id = o.user_id WHERE o.id = $1 AND o.status = 'paid'",
    )
    .bind(order_id)
    .fetch_optional(&state.db)
    .await?;
    let Some((id, package_id, order_credits, amount, pay_method, paid_at, email, name, payment_type)) = row else { return Ok(None) };
    // Pesanan uji dari admin (tanpa uang): Member Area mencatatnya sebagai data tes "Tes Sistem"
    let test = payment_type.as_deref() == Some("test");
    let pkg = credits::find_package(&state.packages, &package_id);
    let method_name = pay_method
        .as_deref()
        .and_then(|m| crate::config::PAYMENT_METHODS.iter().find(|p| p.id == m))
        .map(|p| p.name.to_string())
        .unwrap_or_default();
    Ok(Some(serde_json::json!({
        "id": id,
        "packageId": package_id,
        "packageName": pkg.as_ref().map(|p| p.name.clone()).unwrap_or_else(|| package_id.clone()),
        "credits": order_credits,
        "days": pkg.as_ref().map(|p| p.days).unwrap_or(30),
        "amount": amount,
        "email": email,
        "name": name,
        "method": pay_method.unwrap_or_default(),
        "methodName": method_name,
        "paidAt": paid_at.map(|t| t.to_rfc3339()),
        "appUrl": state.cfg.app_url,
        "test": test,
    })))
}

/// Catat satu pesanan lunas di Member Area. true = tercatat (baru atau sudah ada sebelumnya).
pub async fn push_order(state: &AppState, order_id: &str) -> bool {
    let (Some(base), Some(secret)) = (&state.cfg.member_area_url, &state.cfg.member_secret) else { return false };
    let body = match order_payload(state, order_id).await {
        Ok(Some(v)) => v.to_string(),
        Ok(None) => return false,
        Err(err) => {
            tracing::warn!(error = %err, order_id, "pesanan untuk Member Area tidak bisa dibaca");
            return false;
        }
    };
    let ts = chrono::Utc::now().timestamp();
    let res = state
        .http
        .post(format!("{base}/api/ugc/order"))
        .header("content-type", "application/json")
        .header("x-ugc-ts", ts.to_string())
        .header("x-ugc-sig", sign_order(secret, ts, &body))
        .body(body)
        .timeout(Duration::from_secs(10))
        .send()
        .await;
    match res {
        Ok(r) if r.status().is_success() => {
            if let Err(err) = sqlx::query("UPDATE orders SET member_synced_at = now() WHERE id = $1").bind(order_id).execute(&state.db).await {
                tracing::warn!(error = %err, order_id, "tanda tercatat di Member Area gagal disimpan");
            }
            tracing::info!(order_id, "pesanan tercatat di Member Area");
            true
        }
        Ok(r) => {
            tracing::warn!(status = %r.status(), order_id, "Member Area menolak pesanan");
            false
        }
        Err(err) => {
            tracing::warn!(error = %err, order_id, "Member Area tidak terjangkau");
            false
        }
    }
}

/// Pesanan lunas 30 hari terakhir yang belum tercatat di Member Area dicoba lagi tiap 5 menit
/// (Member Area sedang deploy / gangguan jaringan). Indeks parsial orders_member_unsynced_idx.
pub async fn order_sync_loop(state: AppState) {
    if !order_sync_enabled(&state) {
        return;
    }
    let mut tick = tokio::time::interval(Duration::from_secs(300));
    loop {
        tick.tick().await;
        let ids: Vec<String> = match sqlx::query_scalar(
            "SELECT id FROM orders WHERE status = 'paid' AND member_synced_at IS NULL AND paid_at > now() - interval '30 days' \
             AND paid_at < now() - interval '1 minute' ORDER BY paid_at LIMIT 20",
        )
        .fetch_all(&state.db)
        .await
        {
            Ok(v) => v,
            Err(err) => {
                tracing::warn!(error = %err, "cek pesanan belum tercatat di Member Area gagal");
                continue;
            }
        };
        for id in ids {
            push_order(&state, &id).await;
        }
    }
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
        assert!(p.grants.is_empty(), "tautan lama tanpa hak kredit tetap diterima");
        let g = sign_sso_token("rahasia", &format!(r#"{{"email":"a@b.co","exp":{},"nonce":"n0nce-1234","grants":[{{"ref":"AAVJ1-P05","package":"coba"}},{{"ref":"x y","package":"coba"}}]}}"#, now + 300));
        let p = verify_sso_token("rahasia", &g, now).unwrap();
        assert_eq!(p.grants[0], MemberGrant { order_ref: "AAVJ1-P05".into(), package: "coba".into() });
        assert!(p.grants[0].valid() && !p.grants[1].valid());
        assert_eq!(verify_sso_token("salah", &t, now), Err("signature"));
        assert_eq!(verify_sso_token("rahasia", &t, now + 301), Err("expired"));
        let far = sign_sso_token("rahasia", &format!(r#"{{"email":"a@b.co","exp":{},"nonce":"n0nce-1234"}}"#, now + 7200));
        assert_eq!(verify_sso_token("rahasia", &far, now), Err("expired"));
        let mut tampered = t.clone();
        tampered.replace_range(0..2, "ey");
        assert!(verify_sso_token("rahasia", &tampered, now).is_err() || tampered == t);
        assert_eq!(verify_sso_token("rahasia", "tanpa-titik", now), Err("format"));
    }

    #[test]
    fn tanda_tangan_pesanan_sama_dengan_member_area() {
        // Nilai dari crypto.createHmac('sha256','rahasia').update('order:1700000000:{"id":"UGC-1"}').digest('hex') di Node
        assert_eq!(sign_order("rahasia", 1_700_000_000, r#"{"id":"UGC-1"}"#), "50fffa00a4722137bff3173e0dabb55f289163658e798fece504e078167d2997");
        assert_eq!(sign_order("rahasia", 1_700_000_000, "x").len(), 64);
    }
}
