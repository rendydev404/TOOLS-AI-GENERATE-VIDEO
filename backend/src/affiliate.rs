//! Affiliate: pengguna membagikan tautan /r/{kode}. Alur:
//! /r/{kode} -> cookie `ugc_ref` -> akun baru (email, Google, Member Area) tercatat di users.referred_by
//! -> pesanan akun itu lunas = satu baris affiliate_commissions (dalam transaksi yang sama, lihat payments::mark_paid)
//! -> setelah masa tunggu, affiliate meminta pencairan -> admin mentransfer manual lalu menandai dibayar.
//! Persentase & aturan diatur admin (app_settings 'affiliate', disalin di AppState.affiliate).
use crate::admin::{audit, like_pattern, AdminUser, PAGE_SIZE};
use crate::auth::{cookie_value, CurrentUser};
use crate::error::{ApiResult, AppError};
use crate::invoice::rupiah;
use crate::mail;
use crate::nexabot::sniff_image;
use crate::notify::{self, Note};
use crate::state::AppState;
use crate::util::{client_ip, user_agent};
use axum::body::{Body, Bytes};
use axum::extract::{Path, Query, RawQuery, State};
use axum::http::header::{CACHE_CONTROL, CONTENT_TYPE, LOCATION, SET_COOKIE};
use axum::http::{HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::time::Duration;

const REF_COOKIE: &str = "ugc_ref";
/// Riwayat komisi di halaman affiliate dimuat sekian baris sekali jalan.
const LIST_LIMIT: i64 = 20;
/// Batas foto bukti transfer. Browser sudah mengecilkannya dulu (sisi terpanjang 1600 px, biasanya di bawah 300 KB).
pub const MAX_PROOF_BYTES: usize = 3 * 1024 * 1024;

// ---------------------------------------------------------------- Pengaturan

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct AffiliateSettings {
    /// Mati = tautan tidak mencatat akun baru, komisi baru tidak dihitung, menu disembunyikan. Saldo lama tetap bisa dicairkan.
    pub enabled: bool,
    /// Komisi umum, persen dari harga paket yang dibayar. Bisa ditimpa per affiliate.
    pub rate_pct: f64,
    /// true = hanya pembelian pertama tiap akun baru; false = setiap pembelian.
    pub first_order_only: bool,
    /// Berapa hari tautan diingat browser sejak diklik.
    pub cookie_days: i32,
    /// Masa tunggu sebelum komisi bisa dicairkan (jaga-jaga refund).
    pub hold_days: i32,
    pub min_payout_idr: i64,
}

impl Default for AffiliateSettings {
    fn default() -> Self {
        Self { enabled: false, rate_pct: 10.0, first_order_only: false, cookie_days: 30, hold_days: 7, min_payout_idr: 50_000 }
    }
}

pub type AffiliateCache = std::sync::Arc<std::sync::RwLock<AffiliateSettings>>;

fn valid_rate(v: f64) -> bool {
    v.is_finite() && (0.01..=90.0).contains(&v)
}

impl AffiliateSettings {
    fn validate(&self) -> Result<(), &'static str> {
        if !valid_rate(self.rate_pct) {
            return Err("Komisi harus lebih dari 0% dan paling banyak 90%.");
        }
        if !(1..=365).contains(&self.cookie_days) {
            return Err("Masa berlaku link 1 sampai 365 hari.");
        }
        if !(0..=90).contains(&self.hold_days) {
            return Err("Masa tunggu 0 sampai 90 hari.");
        }
        if !(1_000..=10_000_000).contains(&self.min_payout_idr) {
            return Err("Minimal pencairan Rp1.000 sampai Rp10.000.000.");
        }
        Ok(())
    }
}

pub async fn load_settings(db: &sqlx::PgPool) -> Result<AffiliateSettings, sqlx::Error> {
    let v: Option<Value> = sqlx::query_scalar("SELECT value FROM app_settings WHERE key = 'affiliate'").fetch_optional(db).await?;
    Ok(v.and_then(|v| serde_json::from_value(v).ok()).unwrap_or_default())
}

pub fn settings(state: &AppState) -> AffiliateSettings {
    state.affiliate.read().unwrap_or_else(|e| e.into_inner()).clone()
}

// ---------------------------------------------------------------- Tautan & pencatatan akun baru

fn valid_code(code: &str) -> bool {
    (4..=20).contains(&code.len()) && code.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
}

/// Pratinjau tautan (WhatsApp, Facebook, Telegram, …) dan crawler tidak dihitung sebagai klik.
fn is_bot(ua: &str) -> bool {
    let ua = ua.to_lowercase();
    ua.is_empty() || ["bot", "crawl", "spider", "facebookexternalhit", "whatsapp/", "preview"].iter().any(|k| ua.contains(k))
}

/// GET /r/{kode}: ingat affiliate di cookie lalu buka landing page. Parameter iklan (utm, fbclid) diteruskan.
/// Klik terakhir yang menang bila pengunjung membuka beberapa tautan affiliate.
pub async fn visit(State(state): State<AppState>, Path(code): Path<String>, RawQuery(query): RawQuery, headers: HeaderMap) -> ApiResult<Response> {
    let to = query.filter(|q| !q.is_empty()).map(|q| format!("/?{q}")).unwrap_or_else(|| "/".into());
    let mut res = (StatusCode::FOUND, [(LOCATION, HeaderValue::from_str(&to).unwrap_or(HeaderValue::from_static("/")))]).into_response();
    let s = settings(&state);
    let code = code.to_lowercase();
    if !s.enabled || !valid_code(&code) {
        return Ok(res);
    }
    // Satu pengunjung dihitung satu klik per 10 menit, jadi muat ulang tidak menggelembungkan angka.
    let count = !is_bot(&user_agent(&headers)) && state.limiter.check(&format!("ref:{}:{code}", client_ip(&headers)), 1, Duration::from_secs(600));
    let sql = if count {
        "UPDATE affiliates SET clicks = clicks + 1 WHERE code = $1 AND active RETURNING TRUE"
    } else {
        "SELECT TRUE FROM affiliates WHERE code = $1 AND active"
    };
    let known: Option<bool> = sqlx::query_scalar(sql).bind(&code).fetch_optional(&state.db).await?;
    if known.is_some() {
        let secure = if state.cfg.cookie_secure { "; Secure" } else { "" };
        let cookie = format!("{REF_COOKIE}={code}; Path=/; HttpOnly; SameSite=Lax; Max-Age={}{secure}", s.cookie_days as i64 * 86_400);
        res.headers_mut().append(SET_COOKIE, HeaderValue::from_str(&cookie).map_err(|_| AppError::internal())?);
    }
    Ok(res)
}

/// Kode affiliate dari cookie pengunjung. None = tidak ada / program sedang mati.
pub fn referral_code(state: &AppState, headers: &HeaderMap) -> Option<String> {
    if !settings(state).enabled {
        return None;
    }
    cookie_value(headers, REF_COOKIE).filter(|c| valid_code(c))
}

/// Subquery untuk INSERT INTO users: id affiliate dari kode di parameter `$n` (NULL bila kode kosong, nonaktif, atau di-ban).
pub fn referrer_sql(n: u8) -> String {
    format!("(SELECT a.user_id FROM affiliates a JOIN users ru ON ru.id = a.user_id WHERE a.code = ${n} AND a.active AND ru.banned_at IS NULL)")
}

// ---------------------------------------------------------------- Komisi

/// Catat komisi pesanan yang baru lunas. Satu pernyataan, di dalam transaksi pelunasan; UNIQUE(order_id) menjaga tidak dobel.
/// Pesanan uji admin tidak memberi komisi.
pub async fn record_commission(tx: &mut sqlx::Transaction<'_, sqlx::Postgres>, s: &AffiliateSettings, order_id: &str) -> Result<(), sqlx::Error> {
    if !s.enabled {
        return Ok(());
    }
    let row: Option<(i64, i32)> = sqlx::query_as(
        "INSERT INTO affiliate_commissions (affiliate_id, order_id, rate_pct, amount_idr, available_at) \
         SELECT a.user_id, o.id, r.pct, FLOOR(o.amount_idr * r.pct / 100)::INT, now() + make_interval(days => $3) \
         FROM orders o \
         JOIN users b ON b.id = o.user_id \
         JOIN affiliates a ON a.user_id = b.referred_by AND a.active \
         JOIN users au ON au.id = a.user_id AND au.banned_at IS NULL \
         CROSS JOIN LATERAL (SELECT COALESCE(a.rate_pct, $2::FLOAT8::NUMERIC(5,2)) AS pct) r \
         WHERE o.id = $1 AND o.payment_type IS DISTINCT FROM 'test' AND FLOOR(o.amount_idr * r.pct / 100) > 0 \
           AND (NOT $4 OR NOT EXISTS (SELECT 1 FROM orders p WHERE p.user_id = o.user_id AND p.status = 'paid' AND p.id <> o.id \
                                      AND p.payment_type IS DISTINCT FROM 'test')) \
         ON CONFLICT (order_id) DO NOTHING RETURNING affiliate_id, amount_idr",
    )
    .bind(order_id)
    .bind(s.rate_pct)
    .bind(s.hold_days)
    .bind(s.first_order_only)
    .fetch_optional(&mut **tx)
    .await?;
    if let Some((affiliate_id, amount)) = row {
        tracing::info!(order_id, affiliate_id, amount, "komisi affiliate dicatat");
        let body = if s.hold_days > 0 {
            format!("Ada yang membeli paket lewat linkmu. Bisa dicairkan {} hari lagi.", s.hold_days)
        } else {
            "Ada yang membeli paket lewat linkmu. Sudah bisa dicairkan.".into()
        };
        let title = format!("Komisi baru {}", rupiah(amount as i64));
        notify::push(tx, affiliate_id, &Note { kind: "commission", title: &title, body: &body, link: "/affiliate" }).await?;
    }
    Ok(())
}

// ---------------------------------------------------------------- Halaman affiliate (pengguna)

/// "budi.santoso@gmail.com" -> "bu***@gmail.com": affiliate mengenali pembelinya tanpa melihat email lengkap.
fn mask_email(email: &str) -> String {
    let (local, domain) = email.split_once('@').unwrap_or((email, ""));
    let keep: String = local.chars().take(if local.chars().count() > 3 { 2 } else { 1 }).collect();
    format!("{keep}***@{domain}")
}

fn mask_account(no: &str) -> String {
    let tail: String = no.chars().skip(no.chars().count().saturating_sub(4)).collect();
    format!("•••• {tail}")
}

fn link_of(state: &AppState, code: &str) -> String {
    format!("{}/r/{code}", state.cfg.app_url)
}

/// Status komisi untuk ditampilkan. `c` = affiliate_commissions, `p` = affiliate_payouts (LEFT JOIN).
const COMMISSION_STATUS: &str = "CASE WHEN c.voided_at IS NOT NULL THEN 'void' WHEN p.status = 'paid' THEN 'paid' \
     WHEN p.status = 'requested' THEN 'requested' WHEN c.available_at > now() THEN 'hold' ELSE 'available' END";

async fn own_commissions(state: &AppState, user_id: i64, before: Option<i64>) -> Result<Vec<Value>, sqlx::Error> {
    type Row = (i64, i32, f64, i32, String, String, String, DateTime<Utc>, DateTime<Utc>);
    let rows: Vec<Row> = sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "SELECT c.id, c.amount_idr, c.rate_pct::FLOAT8, o.amount_idr, o.package_id, u.email, {COMMISSION_STATUS}, c.available_at, c.created_at \
         FROM affiliate_commissions c JOIN orders o ON o.id = c.order_id JOIN users u ON u.id = o.user_id \
         LEFT JOIN affiliate_payouts p ON p.id = c.payout_id \
         WHERE c.affiliate_id = $1 AND ($2::BIGINT IS NULL OR c.id < $2) ORDER BY c.id DESC LIMIT $3"
    )))
    .bind(user_id)
    .bind(before)
    .bind(LIST_LIMIT)
    .fetch_all(&state.db)
    .await?;
    Ok(rows
        .iter()
        .map(|r| {
            json!({
                "id": r.0, "amountIdr": r.1, "ratePct": r.2, "orderAmountIdr": r.3, "packageId": r.4,
                "buyer": mask_email(&r.5), "status": r.6, "availableAt": r.7, "createdAt": r.8,
            })
        })
        .collect())
}

/// Semua isi halaman affiliate dalam satu permintaan.
pub async fn dashboard(State(state): State<AppState>, CurrentUser(user): CurrentUser) -> ApiResult<Json<Value>> {
    let s = settings(&state);
    type Aff = (String, Option<f64>, bool, i64, String, String, String);
    let aff: Option<Aff> = sqlx::query_as(
        "SELECT code, rate_pct::FLOAT8, active, clicks, bank_name, bank_account, bank_holder FROM affiliates WHERE user_id = $1",
    )
    .bind(user.id)
    .fetch_optional(&state.db)
    .await?;
    let program = json!({
        "enabled": s.enabled, "ratePct": aff.as_ref().and_then(|a| a.1).unwrap_or(s.rate_pct), "firstOrderOnly": s.first_order_only,
        "cookieDays": s.cookie_days, "holdDays": s.hold_days, "minPayoutIdr": s.min_payout_idr,
    });
    let Some((code, _, active, clicks, bank_name, bank_account, bank_holder)) = aff else {
        return Ok(Json(json!({ "ok": true, "program": program, "affiliate": null })));
    };
    type Stats = (i64, i64, i64, i64, i64, i64);
    let stats = sqlx::query_as::<_, Stats>(
        "SELECT (SELECT COUNT(*) FROM users WHERE referred_by = $1), COUNT(DISTINCT o.user_id), \
                COALESCE(SUM(c.amount_idr) FILTER (WHERE c.payout_id IS NULL AND c.available_at > now()), 0)::BIGINT, \
                COALESCE(SUM(c.amount_idr) FILTER (WHERE c.payout_id IS NULL AND c.available_at <= now()), 0)::BIGINT, \
                COALESCE(SUM(c.amount_idr) FILTER (WHERE p.status = 'requested'), 0)::BIGINT, \
                COALESCE(SUM(c.amount_idr) FILTER (WHERE p.status = 'paid'), 0)::BIGINT \
         FROM affiliate_commissions c JOIN orders o ON o.id = c.order_id LEFT JOIN affiliate_payouts p ON p.id = c.payout_id \
         WHERE c.affiliate_id = $1 AND c.voided_at IS NULL",
    )
    .bind(user.id)
    .fetch_one(&state.db);
    type Payout = (i64, i64, String, String, String, String, DateTime<Utc>, Option<DateTime<Utc>>);
    let payouts = sqlx::query_as::<_, Payout>(
        "SELECT id, amount_idr, status, bank_name, bank_account, note, created_at, processed_at FROM affiliate_payouts \
         WHERE affiliate_id = $1 ORDER BY id DESC LIMIT 10",
    )
    .bind(user.id)
    .fetch_all(&state.db);
    let (st, commissions, payouts) = tokio::try_join!(stats, own_commissions(&state, user.id, None), payouts)?;
    Ok(Json(json!({
        "ok": true,
        "program": program,
        "affiliate": {
            "code": code, "link": link_of(&state, &code), "active": active, "clicks": clicks,
            "bankName": bank_name, "bankAccount": bank_account, "bankHolder": bank_holder,
        },
        "stats": {
            "signups": st.0, "buyers": st.1, "holdIdr": st.2, "availableIdr": st.3, "requestedIdr": st.4, "paidIdr": st.5,
            "totalIdr": st.2 + st.3 + st.4 + st.5,
        },
        "commissions": commissions,
        "pageSize": LIST_LIMIT,
        "payouts": payouts.iter().map(|p| json!({
            "id": p.0, "amountIdr": p.1, "status": p.2, "bank": format!("{} {}", p.3, mask_account(&p.4)), "note": p.5,
            "createdAt": p.6, "processedAt": p.7,
        })).collect::<Vec<_>>(),
    })))
}

#[derive(Deserialize)]
pub struct BeforeQuery {
    before: Option<i64>,
}

pub async fn commissions(State(state): State<AppState>, CurrentUser(user): CurrentUser, Query(q): Query<BeforeQuery>) -> ApiResult<Json<Value>> {
    Ok(Json(json!({ "ok": true, "commissions": own_commissions(&state, user.id, q.before).await? })))
}

/// Kode dari nama depan + 4 angka, mis. "rizky4821". Nama tanpa huruf latin = "mitra".
fn make_code(name: &str) -> String {
    let base: String = name.split_whitespace().next().unwrap_or("").to_lowercase().chars().filter(char::is_ascii_alphanumeric).take(12).collect();
    format!("{}{:04}", if base.is_empty() { "mitra" } else { &base }, rand::random::<u16>() % 10_000)
}

pub async fn join(State(state): State<AppState>, CurrentUser(user): CurrentUser) -> ApiResult<Json<Value>> {
    if !settings(&state).enabled {
        return Err(AppError::forbidden("Program affiliate sedang tidak dibuka."));
    }
    // Kode bisa kebetulan sama dengan milik orang lain: coba kode lain. Sudah pernah gabung = tidak ada yang berubah.
    for _ in 0..8 {
        let joined: bool = sqlx::query_scalar(
            "WITH ins AS (INSERT INTO affiliates (user_id, code) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING 1) \
             SELECT EXISTS (SELECT 1 FROM ins) OR EXISTS (SELECT 1 FROM affiliates WHERE user_id = $1)",
        )
        .bind(user.id)
        .bind(make_code(&user.name))
        .fetch_one(&state.db)
        .await?;
        if joined {
            return Ok(Json(json!({ "ok": true })));
        }
    }
    Err(AppError::internal())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BankBody {
    bank_name: String,
    bank_account: String,
    bank_holder: String,
}

impl BankBody {
    fn normalize(self) -> Result<Self, &'static str> {
        let clean = |s: &str| s.split_whitespace().collect::<Vec<_>>().join(" ");
        let (bank_name, bank_holder) = (clean(&self.bank_name), clean(&self.bank_holder));
        let bank_account: String = self.bank_account.chars().filter(|c| !matches!(c, ' ' | '-' | '.')).collect();
        if !(2..=30).contains(&bank_name.chars().count()) {
            return Err("Isi nama bank atau e-wallet, mis. BCA atau DANA.");
        }
        if !(6..=25).contains(&bank_account.len()) || !bank_account.bytes().all(|b| b.is_ascii_digit()) {
            return Err("Nomor rekening / e-wallet harus 6 sampai 25 angka.");
        }
        if !(2..=80).contains(&bank_holder.chars().count()) {
            return Err("Isi nama pemilik rekening.");
        }
        Ok(Self { bank_name, bank_account, bank_holder })
    }
}

pub async fn save_bank(State(state): State<AppState>, CurrentUser(user): CurrentUser, Json(b): Json<BankBody>) -> ApiResult<Json<Value>> {
    let b = b.normalize().map_err(AppError::bad_request)?;
    let n = sqlx::query("UPDATE affiliates SET bank_name = $2, bank_account = $3, bank_holder = $4 WHERE user_id = $1")
        .bind(user.id)
        .bind(&b.bank_name)
        .bind(&b.bank_account)
        .bind(&b.bank_holder)
        .execute(&state.db)
        .await?
        .rows_affected();
    if n == 0 {
        return Err(AppError::not_found("Kamu belum bergabung di program affiliate."));
    }
    Ok(Json(json!({ "ok": true })))
}

/// Cairkan semua komisi yang sudah bisa dicairkan. Satu pernyataan: baris komisi dikunci, dijumlah, lalu ditautkan ke
/// pencairan baru, jadi permintaan bersamaan atau pembatalan admin tidak bisa membuat nominalnya meleset.
pub async fn request_payout(State(state): State<AppState>, CurrentUser(user): CurrentUser) -> ApiResult<Json<Value>> {
    let s = settings(&state);
    let aff: Option<(bool, String)> =
        sqlx::query_as("SELECT active, bank_account FROM affiliates WHERE user_id = $1").bind(user.id).fetch_optional(&state.db).await?;
    let (active, account) = aff.ok_or_else(|| AppError::not_found("Kamu belum bergabung di program affiliate."))?;
    if !active {
        return Err(AppError::forbidden("Akun affiliate kamu sedang dinonaktifkan. Hubungi admin."));
    }
    if account.is_empty() {
        return Err(AppError::bad_request("Isi rekening tujuan dulu."));
    }
    let amount: Result<Option<i64>, sqlx::Error> = sqlx::query_scalar(
        "WITH c AS (SELECT id, amount_idr FROM affiliate_commissions \
                    WHERE affiliate_id = $1 AND payout_id IS NULL AND voided_at IS NULL AND available_at <= now() FOR UPDATE), \
              t AS (SELECT SUM(amount_idr)::BIGINT AS total FROM c), \
              p AS (INSERT INTO affiliate_payouts (affiliate_id, amount_idr, bank_name, bank_account, bank_holder) \
                    SELECT a.user_id, t.total, a.bank_name, a.bank_account, a.bank_holder FROM affiliates a CROSS JOIN t \
                    WHERE a.user_id = $1 AND t.total >= $2 RETURNING id, amount_idr), \
              u AS (UPDATE affiliate_commissions x SET payout_id = p.id FROM c CROSS JOIN p WHERE x.id = c.id) \
         SELECT amount_idr FROM p",
    )
    .bind(user.id)
    .bind(s.min_payout_idr)
    .fetch_optional(&state.db)
    .await;
    let amount = match amount {
        Ok(Some(a)) => a,
        Ok(None) => return Err(AppError::bad_request(format!("Saldo yang bisa dicairkan belum mencapai {}.", rupiah(s.min_payout_idr)))),
        Err(sqlx::Error::Database(e)) if e.is_unique_violation() => {
            return Err(AppError::new(StatusCode::CONFLICT, "Masih ada pencairan yang sedang diproses. Tunggu sampai selesai."));
        }
        Err(e) => return Err(e.into()),
    };
    tracing::info!(user_id = user.id, amount, "pencairan komisi diminta");
    let title = format!("Permintaan pencairan {}", rupiah(amount));
    let note = Note { kind: "request", title: &title, body: &user.email, link: "/admin/affiliate?tab=pencairan" };
    if let Err(err) = notify::push_admins(&state.db, &note).await {
        tracing::warn!(error = %err, "notifikasi pencairan untuk admin gagal disimpan");
    }
    if let Some(admin) = state.cfg.notify_email.clone() {
        mail::send_bg(
            &state,
            admin,
            format!("Pencairan komisi affiliate {}", rupiah(amount)),
            mail::Email {
                heading: "Ada permintaan pencairan komisi".into(),
                lines: vec![format!(
                    "{} meminta pencairan {}. Transfer ke rekeningnya, lalu tandai sudah dibayar di dashboard.",
                    user.email,
                    rupiah(amount)
                )],
                buttons: vec![("Buka pencairan".into(), format!("{}/admin/affiliate?tab=pencairan", state.cfg.app_url))],
                ..Default::default()
            },
        );
    }
    Ok(Json(json!({ "ok": true, "amountIdr": amount })))
}

// ---------------------------------------------------------------- Admin

/// Pengaturan + angka ringkas program.
pub async fn admin_summary(State(state): State<AppState>, _a: AdminUser) -> ApiResult<Json<Value>> {
    type Row = (i64, i64, i64, i64, i64, i64, i64, i64);
    let r: Row = sqlx::query_as(
        "WITH c AS (SELECT COUNT(*) AS orders, COALESCE(SUM(o.amount_idr), 0)::BIGINT AS sales, COALESCE(SUM(c.amount_idr), 0)::BIGINT AS total, \
                           COALESCE(SUM(c.amount_idr) FILTER (WHERE p.status IS DISTINCT FROM 'paid'), 0)::BIGINT AS unpaid \
                    FROM affiliate_commissions c JOIN orders o ON o.id = c.order_id LEFT JOIN affiliate_payouts p ON p.id = c.payout_id \
                    WHERE c.voided_at IS NULL), \
              q AS (SELECT COUNT(*) AS n, COALESCE(SUM(amount_idr), 0)::BIGINT AS total FROM affiliate_payouts WHERE status = 'requested') \
         SELECT (SELECT COUNT(*) FROM affiliates), (SELECT COUNT(*) FROM users WHERE referred_by IS NOT NULL), \
                c.orders, c.sales, c.total, c.unpaid, q.n, q.total FROM c CROSS JOIN q",
    )
    .fetch_one(&state.db)
    .await?;
    Ok(Json(json!({
        "ok": true,
        "settings": settings(&state),
        "totals": {
            "affiliates": r.0, "signups": r.1, "orders": r.2, "salesIdr": r.3, "commissionIdr": r.4, "unpaidIdr": r.5,
            "requestedCount": r.6, "requestedIdr": r.7,
        },
    })))
}

pub async fn put_settings(State(state): State<AppState>, AdminUser(admin): AdminUser, Json(s): Json<AffiliateSettings>) -> ApiResult<Json<Value>> {
    s.validate().map_err(AppError::bad_request)?;
    let s = AffiliateSettings { rate_pct: (s.rate_pct * 100.0).round() / 100.0, ..s };
    sqlx::query(
        "INSERT INTO app_settings (key, value) VALUES ('affiliate', $1) \
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()",
    )
    .bind(serde_json::to_value(&s).map_err(|_| AppError::internal())?)
    .execute(&state.db)
    .await?;
    let before = std::mem::replace(&mut *state.affiliate.write().unwrap_or_else(|e| e.into_inner()), s.clone());
    audit(&state, &admin, "affiliate.settings", "", json!({ "before": before, "after": s })).await;
    Ok(Json(json!({ "ok": true, "settings": s })))
}

#[derive(Deserialize)]
pub struct ListQuery {
    q: Option<String>,
    status: Option<String>,
    page: Option<i64>,
}

impl ListQuery {
    fn page(&self) -> i64 {
        self.page.unwrap_or(1).clamp(1, 10_000)
    }
    fn pattern(&self) -> String {
        like_pattern(self.q.as_deref().unwrap_or(""))
    }
}

pub async fn admin_list(State(state): State<AppState>, _a: AdminUser, Query(q): Query<ListQuery>) -> ApiResult<Json<Value>> {
    let (page, pattern) = (q.page(), q.pattern());
    type Row = (i64, String, String, String, Option<f64>, bool, bool, i64, DateTime<Utc>, i64, i64, i64, i64, i64);
    // Halaman dipilih dulu, baru angka per affiliate dihitung (indeks users_referred_by_idx & affiliate_commissions_affiliate_idx).
    let rows = sqlx::query_as::<_, Row>(
        "WITH page AS (SELECT a.user_id, u.email, u.name, a.code, a.rate_pct, a.active, u.banned_at IS NOT NULL AS banned, a.clicks, a.created_at \
                       FROM affiliates a JOIN users u ON u.id = a.user_id \
                       WHERE ($1 = '' OR u.email ILIKE $1 OR u.name ILIKE $1 OR a.code ILIKE $1) \
                       ORDER BY a.created_at DESC, a.user_id DESC LIMIT $2 OFFSET $3) \
         SELECT page.user_id, page.email, page.name, page.code, page.rate_pct::FLOAT8, page.active, page.banned, page.clicks, page.created_at, \
                r.n, c.buyers, c.sales, c.total, c.unpaid \
         FROM page \
         CROSS JOIN LATERAL (SELECT COUNT(*) AS n FROM users WHERE referred_by = page.user_id) r \
         CROSS JOIN LATERAL (SELECT COUNT(DISTINCT o.user_id) AS buyers, COALESCE(SUM(o.amount_idr), 0)::BIGINT AS sales, \
                                    COALESCE(SUM(c.amount_idr), 0)::BIGINT AS total, \
                                    COALESCE(SUM(c.amount_idr) FILTER (WHERE p.status IS DISTINCT FROM 'paid'), 0)::BIGINT AS unpaid \
                             FROM affiliate_commissions c JOIN orders o ON o.id = c.order_id LEFT JOIN affiliate_payouts p ON p.id = c.payout_id \
                             WHERE c.affiliate_id = page.user_id AND c.voided_at IS NULL) c \
         ORDER BY page.created_at DESC, page.user_id DESC",
    )
    .bind(&pattern)
    .bind(PAGE_SIZE)
    .bind((page - 1) * PAGE_SIZE)
    .fetch_all(&state.db);
    let total = sqlx::query_scalar::<_, i64>(
        "SELECT COUNT(*) FROM affiliates a JOIN users u ON u.id = a.user_id WHERE ($1 = '' OR u.email ILIKE $1 OR u.name ILIKE $1 OR a.code ILIKE $1)",
    )
    .bind(&pattern)
    .fetch_one(&state.db);
    let (rows, total) = tokio::try_join!(rows, total)?;
    Ok(Json(json!({
        "ok": true,
        "items": rows.iter().map(|r| json!({
            "id": r.0, "email": r.1, "name": r.2, "code": r.3, "link": link_of(&state, &r.3), "ratePct": r.4, "active": r.5, "banned": r.6,
            "clicks": r.7, "createdAt": r.8, "signups": r.9, "buyers": r.10, "salesIdr": r.11, "commissionIdr": r.12, "unpaidIdr": r.13,
        })).collect::<Vec<_>>(),
        "total": total, "page": page, "pageSize": PAGE_SIZE,
    })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateAffiliate {
    /// null = ikut persentase umum.
    rate_pct: Option<f64>,
    active: bool,
}

pub async fn admin_update(
    State(state): State<AppState>,
    AdminUser(admin): AdminUser,
    Path(id): Path<i64>,
    Json(b): Json<UpdateAffiliate>,
) -> ApiResult<Json<Value>> {
    if b.rate_pct.is_some_and(|r| !valid_rate(r)) {
        return Err(AppError::bad_request("Komisi harus lebih dari 0% dan paling banyak 90%."));
    }
    let n = sqlx::query("UPDATE affiliates SET rate_pct = $2::FLOAT8::NUMERIC(5,2), active = $3 WHERE user_id = $1")
        .bind(id)
        .bind(b.rate_pct)
        .bind(b.active)
        .execute(&state.db)
        .await?
        .rows_affected();
    if n == 0 {
        return Err(AppError::not_found("Affiliate tidak ditemukan."));
    }
    audit(&state, &admin, "affiliate.update", &id.to_string(), json!({ "ratePct": b.rate_pct, "active": b.active })).await;
    Ok(Json(json!({ "ok": true })))
}

pub async fn admin_commissions(State(state): State<AppState>, _a: AdminUser, Query(q): Query<ListQuery>) -> ApiResult<Json<Value>> {
    let (page, pattern) = (q.page(), q.pattern());
    type Row = (i64, String, i32, f64, i32, String, String, String, String, DateTime<Utc>);
    const FROM: &str = "FROM affiliate_commissions c JOIN orders o ON o.id = c.order_id JOIN users b ON b.id = o.user_id \
         JOIN users a ON a.id = c.affiliate_id LEFT JOIN affiliate_payouts p ON p.id = c.payout_id \
         WHERE ($1 = '' OR a.email ILIKE $1 OR b.email ILIKE $1 OR c.order_id ILIKE $1)";
    let rows = sqlx::query_as::<_, Row>(sqlx::AssertSqlSafe(format!(
        "SELECT c.id, c.order_id, c.amount_idr, c.rate_pct::FLOAT8, o.amount_idr, a.email, b.email, {COMMISSION_STATUS}, c.void_reason, c.created_at \
         {FROM} ORDER BY c.id DESC LIMIT $2 OFFSET $3"
    )))
    .bind(&pattern)
    .bind(PAGE_SIZE)
    .bind((page - 1) * PAGE_SIZE)
    .fetch_all(&state.db);
    // Tanpa pencarian, jumlahnya sama dengan isi tabel komisi: tidak perlu menggabungkan pesanan & pengguna.
    let count = if pattern.is_empty() { "SELECT COUNT(*) FROM affiliate_commissions WHERE $1 = ''".to_string() } else { format!("SELECT COUNT(*) {FROM}") };
    let total = sqlx::query_scalar::<_, i64>(sqlx::AssertSqlSafe(count)).bind(&pattern).fetch_one(&state.db);
    let (rows, total) = tokio::try_join!(rows, total)?;
    Ok(Json(json!({
        "ok": true,
        "items": rows.iter().map(|r| json!({
            "id": r.0, "orderId": r.1, "amountIdr": r.2, "ratePct": r.3, "orderAmountIdr": r.4, "affiliate": r.5, "buyer": r.6,
            "status": r.7, "voidReason": r.8, "createdAt": r.9,
        })).collect::<Vec<_>>(),
        "total": total, "page": page, "pageSize": PAGE_SIZE,
    })))
}

#[derive(Deserialize)]
pub struct NoteBody {
    #[serde(default)]
    note: String,
}

impl NoteBody {
    fn text(&self) -> String {
        self.note.trim().chars().take(200).collect()
    }
}

/// Batalkan komisi (refund / curang). Hanya yang belum masuk pencairan.
pub async fn admin_void(State(state): State<AppState>, AdminUser(admin): AdminUser, Path(id): Path<i64>, Json(b): Json<NoteBody>) -> ApiResult<Json<Value>> {
    let reason = b.text();
    let n = sqlx::query("UPDATE affiliate_commissions SET voided_at = now(), void_reason = $2 WHERE id = $1 AND voided_at IS NULL AND payout_id IS NULL")
        .bind(id)
        .bind(&reason)
        .execute(&state.db)
        .await?
        .rows_affected();
    if n == 0 {
        return Err(AppError::new(StatusCode::CONFLICT, "Komisi ini sudah dibatalkan atau sudah masuk pencairan. Tolak pencairannya dulu."));
    }
    audit(&state, &admin, "affiliate.void", &id.to_string(), json!({ "reason": reason })).await;
    Ok(Json(json!({ "ok": true })))
}

pub async fn admin_payouts(State(state): State<AppState>, _a: AdminUser, Query(q): Query<ListQuery>) -> ApiResult<Json<Value>> {
    let page = q.page();
    let status = match q.status.as_deref().unwrap_or("all") {
        s @ ("requested" | "paid" | "rejected") => s,
        _ => "all",
    };
    type Row = (i64, String, String, i64, String, String, String, String, String, DateTime<Utc>, Option<DateTime<Utc>>);
    let rows = sqlx::query_as::<_, Row>(
        "SELECT p.id, u.email, u.name, p.amount_idr, p.status, p.bank_name, p.bank_account, p.bank_holder, p.note, p.created_at, p.processed_at \
         FROM affiliate_payouts p JOIN users u ON u.id = p.affiliate_id WHERE ($1 = 'all' OR p.status = $1) \
         ORDER BY p.id DESC LIMIT $2 OFFSET $3",
    )
    .bind(status)
    .bind(PAGE_SIZE)
    .bind((page - 1) * PAGE_SIZE)
    .fetch_all(&state.db);
    let total = sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM affiliate_payouts WHERE ($1 = 'all' OR status = $1)").bind(status).fetch_one(&state.db);
    let (rows, total) = tokio::try_join!(rows, total)?;
    Ok(Json(json!({
        "ok": true,
        "items": rows.iter().map(|r| json!({
            "id": r.0, "email": r.1, "name": r.2, "amountIdr": r.3, "status": r.4, "bankName": r.5, "bankAccount": r.6, "bankHolder": r.7,
            "note": r.8, "createdAt": r.9, "processedAt": r.10,
        })).collect::<Vec<_>>(),
        "total": total, "page": page, "pageSize": PAGE_SIZE,
    })))
}

type PayoutInfo = (i64, i64, String, String);

/// Ubah status pencairan yang masih menunggu. Error 409 bila sudah diproses (mis. dua admin menekan bersamaan).
async fn finish_payout(tx: &mut sqlx::Transaction<'_, sqlx::Postgres>, id: i64, status: &str, note: &str) -> ApiResult<PayoutInfo> {
    sqlx::query_as(
        "UPDATE affiliate_payouts SET status = $2, note = $3, processed_at = now() WHERE id = $1 AND status = 'requested' \
         RETURNING affiliate_id, amount_idr, bank_name, bank_account",
    )
    .bind(id)
    .bind(status)
    .bind(note)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(|| AppError::new(StatusCode::CONFLICT, "Pencairan ini sudah diproses."))
}

/// Tandai sudah ditransfer. Isi permintaan = foto bukti transfer (wajib); catatan di ?note=.
/// Status, bukti, dan notifikasi affiliate tersimpan dalam satu transaksi.
pub async fn admin_pay(
    State(state): State<AppState>,
    AdminUser(admin): AdminUser,
    Path(id): Path<i64>,
    Query(q): Query<NoteBody>,
    proof: Bytes,
) -> ApiResult<Json<Value>> {
    if proof.is_empty() {
        return Err(AppError::bad_request("Foto bukti transfer wajib dilampirkan."));
    }
    // Jenis file dibaca dari isinya, bukan dari header, supaya yang tersimpan & disajikan pasti gambar.
    let mime = sniff_image(&proof).ok_or_else(|| AppError::bad_request("Bukti transfer harus berupa foto JPG, PNG, atau WEBP."))?;
    let note = q.text();
    let mut tx = state.db.begin().await?;
    let (affiliate_id, amount, bank, account) = finish_payout(&mut tx, id, "paid", &note).await?;
    sqlx::query("INSERT INTO affiliate_payout_proofs (payout_id, mime, data) VALUES ($1, $2, $3)")
        .bind(id)
        .bind(mime)
        .bind(proof.as_ref())
        .execute(&mut *tx)
        .await?;
    let title = format!("Komisi {} sudah ditransfer", rupiah(amount));
    let body = format!("Ke {bank} {}. Buka untuk lihat bukti transfernya.", mask_account(&account));
    notify::push(&mut tx, affiliate_id, &Note { kind: "paid", title: &title, body: &body, link: &format!("/affiliate?bukti={id}") }).await?;
    tx.commit().await?;
    audit(&state, &admin, "affiliate.payout.paid", &id.to_string(), json!({ "amountIdr": amount, "note": note })).await;
    Ok(Json(json!({ "ok": true })))
}

/// Tolak pencairan: komisinya kembali ke saldo affiliate.
pub async fn admin_reject(State(state): State<AppState>, AdminUser(admin): AdminUser, Path(id): Path<i64>, Json(b): Json<NoteBody>) -> ApiResult<Json<Value>> {
    let note = b.text();
    let mut tx = state.db.begin().await?;
    let (affiliate_id, amount, ..) = finish_payout(&mut tx, id, "rejected", &note).await?;
    sqlx::query("UPDATE affiliate_commissions SET payout_id = NULL WHERE payout_id = $1").bind(id).execute(&mut *tx).await?;
    let title = format!("Pencairan {} ditolak", rupiah(amount));
    let body = if note.is_empty() { "Saldonya sudah kembali ke akunmu.".to_string() } else { format!("{}. Saldonya sudah kembali ke akunmu.", note.trim_end_matches('.')) };
    notify::push(&mut tx, affiliate_id, &Note { kind: "rejected", title: &title, body: &body, link: "/affiliate" }).await?;
    tx.commit().await?;
    audit(&state, &admin, "affiliate.payout.rejected", &id.to_string(), json!({ "amountIdr": amount, "note": note })).await;
    Ok(Json(json!({ "ok": true })))
}

/// Foto bukti transfer: hanya untuk affiliate pemilik pencairan dan admin.
pub async fn payout_proof(State(state): State<AppState>, CurrentUser(user): CurrentUser, Path(id): Path<i64>) -> ApiResult<Response> {
    let row: Option<(String, Vec<u8>)> = sqlx::query_as(
        "SELECT f.mime, f.data FROM affiliate_payout_proofs f JOIN affiliate_payouts p ON p.id = f.payout_id \
         WHERE f.payout_id = $1 AND (p.affiliate_id = $2 OR $3)",
    )
    .bind(id)
    .bind(user.id)
    .bind(crate::auth::is_admin(&state, &user))
    .fetch_optional(&state.db)
    .await?;
    let (mime, data) = row.ok_or_else(|| AppError::not_found("Bukti transfer tidak ditemukan."))?;
    Response::builder()
        .header(CONTENT_TYPE, mime)
        .header(CACHE_CONTROL, "private, max-age=86400, immutable")
        .body(Body::from(data))
        .map_err(|_| AppError::internal())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn kode_dan_samaran() {
        for name in ["Rizky Pratama", "", "李", "Élodie", "Abcdefghijklmnopqrstuvwxyz"] {
            let c = make_code(name);
            assert!(valid_code(&c), "{name} -> {c}");
        }
        assert!(make_code("Rizky Pratama").starts_with("rizky"));
        assert!(!valid_code("abc") && !valid_code("a b c d") && !valid_code("ABCD"));
        assert_eq!(mask_email("budi.santoso@gmail.com"), "bu***@gmail.com");
        assert_eq!(mask_email("a@b.co"), "a***@b.co");
        assert_eq!(mask_account("1234567890"), "•••• 7890");
        assert!(is_bot("WhatsApp/2.23") && is_bot("") && !is_bot("Mozilla/5.0 (Linux; Android 14) Chrome/130"));
    }

    #[test]
    fn pengaturan_divalidasi() {
        let ok = AffiliateSettings::default();
        assert!(ok.validate().is_ok() && !ok.enabled);
        assert!(AffiliateSettings { rate_pct: 0.0, ..ok.clone() }.validate().is_err());
        assert!(AffiliateSettings { rate_pct: 95.0, ..ok.clone() }.validate().is_err());
        assert!(AffiliateSettings { rate_pct: f64::NAN, ..ok.clone() }.validate().is_err());
        assert!(AffiliateSettings { hold_days: -1, ..ok.clone() }.validate().is_err());
        assert!(AffiliateSettings { cookie_days: 0, ..ok.clone() }.validate().is_err());
        assert!(AffiliateSettings { min_payout_idr: 0, ..ok }.validate().is_err());
    }

    #[test]
    fn rekening_dirapikan() {
        let b = |n: &str, a: &str, h: &str| BankBody { bank_name: n.into(), bank_account: a.into(), bank_holder: h.into() }.normalize();
        let ok = b(" BCA ", "123-456 7890", "Rizky   Pratama").unwrap_or_else(|e| panic!("{e}"));
        assert_eq!((ok.bank_name.as_str(), ok.bank_account.as_str(), ok.bank_holder.as_str()), ("BCA", "1234567890", "Rizky Pratama"));
        assert!(b("", "1234567890", "Rizky").is_err() && b("BCA", "12ab567", "Rizky").is_err() && b("BCA", "1234567890", " ").is_err());
    }
}
