//! Dashboard admin: KPI, kelola pengguna (CRUD + ban + kredit), pesanan, paket & asumsi biaya, log aktivitas.
//! Semua angka dihitung di database (agregat), bukan menarik baris mentah. Setiap perubahan dicatat di admin_audit.
use crate::auth::{self, User};
use crate::credits::{self, Package};
use crate::error::{ApiResult, AppError};
use crate::nexabot;
use crate::state::AppState;
use crate::util::normalize_email;
use axum::extract::{FromRequestParts, Path, Query, State};
use axum::http::request::Parts;
use axum::http::{HeaderMap, StatusCode};
use axum::response::Response;
use axum::Json;
use chrono::{DateTime, Duration as ChronoDuration, FixedOffset, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::time::{Duration, Instant};

pub const PAGE_SIZE: i64 = 20;

/// Pengguna yang login dan admin. Bukan admin = 403.
pub struct AdminUser(pub User);

impl FromRequestParts<AppState> for AdminUser {
    type Rejection = AppError;
    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self, Self::Rejection> {
        let user = auth::user_from_headers(state, &parts.headers).await?.ok_or_else(AppError::unauthorized)?;
        if !auth::is_admin(state, &user) {
            return Err(AppError::forbidden("Halaman ini khusus admin."));
        }
        Ok(AdminUser(user))
    }
}

/// Saat server start: buat akun untuk email di ADMIN_EMAILS yang belum terdaftar, memakai ADMIN_INITIAL_PASSWORD.
/// Akun yang sudah ada tidak diubah passwordnya (hanya ditandai admin). Kosongkan env setelah akun jadi.
pub async fn bootstrap_admins(db: &sqlx::PgPool, emails: &[String], password: &str) -> anyhow::Result<()> {
    if emails.is_empty() {
        return Ok(());
    }
    sqlx::query("UPDATE users SET is_admin = TRUE WHERE lower(email) = ANY($1) AND NOT is_admin").bind(emails).execute(db).await?;
    if password.is_empty() {
        return Ok(());
    }
    if auth::check_password_rules(password).is_err() {
        tracing::warn!("ADMIN_INITIAL_PASSWORD diabaikan: minimal 8 karakter");
        return Ok(());
    }
    for email in emails {
        let exists: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM users WHERE lower(email) = lower($1))").bind(email).fetch_one(db).await?;
        if exists {
            continue;
        }
        let hash = auth::hash_password(password.to_string()).await.map_err(|_| anyhow::anyhow!("hash password admin gagal"))?;
        let name = email.split('@').next().unwrap_or("Admin");
        sqlx::query("INSERT INTO users (email, name, password_hash, is_admin) VALUES ($1, $2, $3, TRUE) ON CONFLICT DO NOTHING")
            .bind(email)
            .bind(name)
            .bind(&hash)
            .execute(db)
            .await?;
        tracing::info!(email = %email, "akun admin dibuat dari ADMIN_INITIAL_PASSWORD");
    }
    Ok(())
}

pub async fn audit(state: &AppState, admin: &User, action: &str, target: &str, detail: Value) {
    let res = sqlx::query("INSERT INTO admin_audit (admin_id, action, target, detail) VALUES ($1, $2, $3, $4)")
        .bind(admin.id)
        .bind(action)
        .bind(target)
        .bind(detail)
        .execute(&state.db)
        .await;
    if let Err(err) = res {
        tracing::warn!(error = %err, action, "catatan admin gagal disimpan");
    }
}

// ---------------------------------------------------------------- Asumsi biaya

/// Asumsi biaya untuk hitungan untung. Biaya AI dalam kredit Nexabot (dari GET /api/v1/api/credit),
/// harga kredit dari nexabot.id, potongan pembayaran dari tarif Midtrans.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct PricingSettings {
    pub nexabot_idr_per_credit: f64,
    pub cost_omni: f64,
    pub cost_veo: f64,
    pub cost_image: f64,
    pub cost_image_fast: f64,
    pub qris_fee_pct: f64,
    pub va_fee_idr: f64,
    /// Perkiraan porsi adegan yang memakai Veo (sisanya Omni), untuk simulasi harga.
    pub veo_share_pct: f64,
    /// Gambar bahan video gratis per video 30 detik.
    pub asset_images_per_video: f64,
    pub scenes_per_video: f64,
}

impl Default for PricingSettings {
    fn default() -> Self {
        Self {
            nexabot_idr_per_credit: 1000.0,
            cost_omni: 0.3,
            cost_veo: 0.05,
            cost_image: 0.5,
            cost_image_fast: 0.15,
            qris_fee_pct: 0.7,
            va_fee_idr: 4440.0,
            veo_share_pct: 30.0,
            asset_images_per_video: 1.0,
            scenes_per_video: 5.0,
        }
    }
}

impl PricingSettings {
    fn validate(&self) -> Result<(), &'static str> {
        let in_range = |v: f64, lo: f64, hi: f64| v.is_finite() && v >= lo && v <= hi;
        if !in_range(self.nexabot_idr_per_credit, 1.0, 1_000_000.0) {
            return Err("Harga kredit Nexabot tidak masuk akal.");
        }
        for v in [self.cost_omni, self.cost_veo, self.cost_image, self.cost_image_fast] {
            if !in_range(v, 0.0, 100.0) {
                return Err("Biaya per aksi harus 0 sampai 100 kredit Nexabot.");
            }
        }
        if !in_range(self.qris_fee_pct, 0.0, 20.0) || !in_range(self.va_fee_idr, 0.0, 100_000.0) {
            return Err("Potongan pembayaran tidak masuk akal.");
        }
        if !in_range(self.veo_share_pct, 0.0, 100.0) || !in_range(self.asset_images_per_video, 0.0, 20.0) || !in_range(self.scenes_per_video, 1.0, 50.0) {
            return Err("Asumsi pemakaian tidak masuk akal.");
        }
        Ok(())
    }
}

pub async fn load_pricing(state: &AppState) -> Result<PricingSettings, sqlx::Error> {
    let v: Option<Value> = sqlx::query_scalar("SELECT value FROM app_settings WHERE key = 'pricing'").fetch_optional(&state.db).await?;
    Ok(v.and_then(|v| serde_json::from_value(v).ok()).unwrap_or_default())
}

pub async fn get_pricing(State(state): State<AppState>, _a: AdminUser) -> ApiResult<Json<Value>> {
    Ok(Json(json!({ "ok": true, "pricing": load_pricing(&state).await?, "defaults": PricingSettings::default() })))
}

pub async fn put_pricing(State(state): State<AppState>, AdminUser(admin): AdminUser, Json(p): Json<PricingSettings>) -> ApiResult<Json<Value>> {
    p.validate().map_err(AppError::bad_request)?;
    let before = load_pricing(&state).await?;
    sqlx::query(
        "INSERT INTO app_settings (key, value) VALUES ('pricing', $1) \
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()",
    )
    .bind(serde_json::to_value(&p).map_err(|_| AppError::internal())?)
    .execute(&state.db)
    .await?;
    audit(&state, &admin, "pricing.update", "pricing", json!({ "before": before, "after": p })).await;
    Ok(Json(json!({ "ok": true, "pricing": p })))
}

// ---------------------------------------------------------------- Pengaturan Mesin AI (Nexabot / Josji)

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct AiEngineSettings {
    /// "nexabot" | "josji" | "hybrid"
    pub mode: String,
    /// Saat mode = "hybrid": "nexabot" | "josji"
    pub primary: String,
    /// Model Kling untuk Josji: weavy_kling_26_std | weavy_kling_26_pro | weavy_kling_30_std | weavy_kling_30_pro
    pub josji_model: String,
    /// URL video referensi gerakan default (MP4 publik) untuk generate video jualan biasa memakai Josji.
    pub default_motion_video_url: String,
    /// "video" | "image"
    pub character_orientation: String,
    pub keep_original_sound: bool,
    /// Motion Control boleh memakai SnapGen Omni sebagai cadangan (±Rp4.500 per video, lebih mahal dari Nexabot ±Rp300).
    pub motion_snapgen_backup: bool,
}

impl Default for AiEngineSettings {
    fn default() -> Self {
        Self {
            mode: "nexabot".to_string(),
            primary: "nexabot".to_string(),
            josji_model: "weavy_kling_26_std".to_string(),
            default_motion_video_url: String::new(),
            character_orientation: "video".to_string(),
            keep_original_sound: true,
            motion_snapgen_backup: true,
        }
    }
}

impl AiEngineSettings {
    pub fn validate(&mut self) -> Result<(), &'static str> {
        self.mode = self.mode.trim().to_lowercase();
        if !matches!(self.mode.as_str(), "nexabot" | "josji" | "hybrid") {
            return Err("Mode mesin harus nexabot, josji, atau hybrid.");
        }
        self.primary = self.primary.trim().to_lowercase();
        if !matches!(self.primary.as_str(), "nexabot" | "josji") {
            return Err("Mesin utama harus nexabot atau josji.");
        }
        self.josji_model = self.josji_model.trim().to_string();
        if !crate::josji::valid_model(&self.josji_model) {
            return Err("Model Kling Josji tidak dikenal.");
        }
        self.default_motion_video_url = self.default_motion_video_url.trim().to_string();
        if !self.default_motion_video_url.is_empty() && !crate::josji::is_http_url(&self.default_motion_video_url) {
            return Err("URL video referensi gerakan default harus diawali http:// atau https://.");
        }
        self.character_orientation = self.character_orientation.trim().to_lowercase();
        if !matches!(self.character_orientation.as_str(), "video" | "image") {
            return Err("Orientasi karakter harus video atau image.");
        }
        Ok(())
    }
}

pub async fn load_ai_engine(state: &AppState) -> Result<AiEngineSettings, sqlx::Error> {
    let v: Option<Value> = sqlx::query_scalar("SELECT value FROM app_settings WHERE key = 'ai_engine'").fetch_optional(&state.db).await?;
    Ok(v.and_then(|v| serde_json::from_value(v).ok()).unwrap_or_default())
}

pub async fn get_ai_engine(State(state): State<AppState>, _a: AdminUser) -> ApiResult<Json<Value>> {
    let (settings, josji_status) = tokio::join!(load_ai_engine(&state), crate::josji::status_summary(&state));
    Ok(Json(json!({
        "ok": true,
        "settings": settings?,
        "defaults": AiEngineSettings::default(),
        "providers": {
            "nexabotConfigured": !state.cfg.nexabot_key.is_empty(),
            "snapgenConfigured": crate::snapgen::enabled(&state),
            "josji": josji_status,
        }
    })))
}

pub async fn put_ai_engine(State(state): State<AppState>, AdminUser(admin): AdminUser, Json(mut body): Json<AiEngineSettings>) -> ApiResult<Json<Value>> {
    body.validate().map_err(AppError::bad_request)?;
    let before = load_ai_engine(&state).await?;
    sqlx::query(
        "INSERT INTO app_settings (key, value) VALUES ('ai_engine', $1) \
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()",
    )
    .bind(serde_json::to_value(&body).map_err(|_| AppError::internal())?)
    .execute(&state.db)
    .await?;
    audit(&state, &admin, "ai_engine.update", "ai_engine", json!({ "before": before, "after": body })).await;
    Ok(Json(json!({ "ok": true, "settings": body })))
}

pub async fn josji_list_accounts(State(state): State<AppState>, _a: AdminUser) -> ApiResult<Json<Value>> {
    let mut data = crate::josji::list_accounts(&state).await?;
    data["ok"] = json!(true);
    Ok(Json(data))
}

pub async fn josji_bulk_add(State(state): State<AppState>, AdminUser(admin): AdminUser, Json(body): Json<Value>) -> ApiResult<Json<Value>> {
    let tokens = body["tokens"].as_str().unwrap_or_default().trim();
    if tokens.is_empty() {
        return Err(AppError::bad_request("Masukkan minimal 1 refresh token Weavy."));
    }
    let allowed = body["allowedModels"].as_str().unwrap_or("ALL").trim();
    let allowed = if allowed.is_empty() { "ALL" } else { allowed };
    let mut data = crate::josji::bulk_add_accounts(&state, tokens, allowed).await?;
    audit(
        &state,
        &admin,
        "josji.accounts.bulk_add",
        "josji",
        json!({
            "added": data["added_count"],
            "updated": data["updated_count"],
            "ready": data["ready_count"],
            "failed": data["failed_count"],
            "allowedModels": allowed,
        }),
    )
    .await;
    data["ok"] = json!(true);
    Ok(Json(data))
}

pub async fn josji_check_accounts(State(state): State<AppState>, _a: AdminUser, Json(body): Json<Value>) -> ApiResult<Json<Value>> {
    let acc_id = body["accountId"].as_str();
    let mut data = crate::josji::check_accounts(&state, acc_id).await?;
    data["ok"] = json!(true);
    Ok(Json(data))
}

pub async fn josji_delete_account(State(state): State<AppState>, AdminUser(admin): AdminUser, Json(body): Json<Value>) -> ApiResult<Json<Value>> {
    let acc_id = body["accountId"].as_str().unwrap_or_default().trim();
    if acc_id.is_empty() {
        return Err(AppError::bad_request("ID akun wajib diisi."));
    }
    let mut data = crate::josji::delete_account(&state, acc_id).await?;
    audit(&state, &admin, "josji.accounts.delete", acc_id, json!({ "accountId": acc_id })).await;
    data["ok"] = json!(true);
    Ok(Json(data))
}

pub async fn josji_cleanup_accounts(State(state): State<AppState>, AdminUser(admin): AdminUser) -> ApiResult<Json<Value>> {
    let mut data = crate::josji::cleanup_accounts(&state).await?;
    audit(&state, &admin, "josji.accounts.cleanup", "josji", json!({ "removed": data["removed"] })).await;
    data["ok"] = json!(true);
    Ok(Json(data))
}

// ---------------------------------------------------------------- Meta Pixel (iklan)

pub const MAX_PIXELS: usize = 10;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct MetaPixel {
    /// ID pixel / dataset dari Meta Events Manager (angka saja).
    pub id: String,
    /// Nama bebas supaya admin ingat pixel ini untuk iklan apa.
    pub name: String,
    pub active: bool,
}

/// Pixel iklan yang dipasang di halaman publik & aplikasi (bukan di /admin). Disimpan di app_settings 'tracking'
/// dan di memori (AppState.tracking) supaya /api/config tidak perlu ke database.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct TrackingSettings {
    pub meta_pixels: Vec<MetaPixel>,
}

pub type TrackingCache = std::sync::Arc<std::sync::RwLock<TrackingSettings>>;

impl TrackingSettings {
    /// Rapikan isian (spasi, nama kosong) lalu periksa. ID pixel Meta berupa 15–16 digit; diberi kelonggaran 5–20.
    fn normalize(mut self) -> Result<Self, &'static str> {
        if self.meta_pixels.len() > MAX_PIXELS {
            return Err("Maksimal 10 pixel.");
        }
        let mut seen = std::collections::HashSet::new();
        for p in &mut self.meta_pixels {
            p.id = p.id.trim().to_string();
            p.name = p.name.trim().chars().take(40).collect();
            if !(5..=20).contains(&p.id.len()) || !p.id.bytes().all(|b| b.is_ascii_digit()) {
                return Err("ID pixel harus berupa angka (biasanya 15–16 digit) dari Meta Events Manager.");
            }
            if !seen.insert(p.id.clone()) {
                return Err("Ada ID pixel yang sama dua kali.");
            }
        }
        Ok(self)
    }

    pub fn active_pixel_ids(&self) -> Vec<String> {
        self.meta_pixels.iter().filter(|p| p.active).map(|p| p.id.clone()).collect()
    }
}

pub async fn load_tracking(db: &sqlx::PgPool) -> Result<TrackingSettings, sqlx::Error> {
    let v: Option<Value> = sqlx::query_scalar("SELECT value FROM app_settings WHERE key = 'tracking'").fetch_optional(db).await?;
    Ok(v.and_then(|v| serde_json::from_value(v).ok()).unwrap_or_default())
}

pub async fn get_tracking(State(state): State<AppState>, _a: AdminUser) -> ApiResult<Json<Value>> {
    Ok(Json(json!({ "ok": true, "tracking": load_tracking(&state.db).await? })))
}

pub async fn put_tracking(State(state): State<AppState>, AdminUser(admin): AdminUser, Json(t): Json<TrackingSettings>) -> ApiResult<Json<Value>> {
    let t = t.normalize().map_err(AppError::bad_request)?;
    let before = load_tracking(&state.db).await?;
    sqlx::query(
        "INSERT INTO app_settings (key, value) VALUES ('tracking', $1) \
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()",
    )
    .bind(serde_json::to_value(&t).map_err(|_| AppError::internal())?)
    .execute(&state.db)
    .await?;
    *state.tracking.write().unwrap_or_else(|e| e.into_inner()) = t.clone();
    audit(&state, &admin, "tracking.update", "tracking", json!({ "before": before, "after": t })).await;
    Ok(Json(json!({ "ok": true, "tracking": t })))
}

// ---------------------------------------------------------------- Pesanan uji

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TestOrderBody {
    email: String,
    #[serde(default)]
    package_id: Option<String>,
}

/// Pesanan uji tanpa uang: lunas seketika lewat jalur yang sama dengan pembayaran asli (kredit masuk, email terima kasih,
/// tercatat di admin akbaralatas.com). Nominal Rp1 + payment_type 'test'; di Member Area tercatat atas nama "Tes Sistem"
/// (data tes: tidak dikirim ke Meta, bisa dihapus lewat "Hapus data tes"). Akun dibuat bila email belum terdaftar.
pub async fn create_test_order(State(state): State<AppState>, AdminUser(admin): AdminUser, Json(b): Json<TestOrderBody>) -> ApiResult<Json<Value>> {
    let email = normalize_email(&b.email).ok_or_else(|| AppError::bad_request("Alamat email tidak valid."))?;
    if !state.limiter.check(&format!("test-order:{}", admin.id), 5, Duration::from_secs(600)) {
        return Err(AppError::too_many("Terlalu banyak pesanan uji. Tunggu sebentar."));
    }
    let pkg_id = b.package_id.as_deref().unwrap_or("coba");
    let pkg = credits::find_package(&state.packages, pkg_id).ok_or_else(|| AppError::bad_request("Paket tidak ditemukan."))?;
    let name = email.split('@').next().unwrap_or("").to_string();
    sqlx::query("INSERT INTO users (email, name) VALUES ($1, $2) ON CONFLICT DO NOTHING").bind(&email).bind(&name).execute(&state.db).await?;
    let user_id: i64 = sqlx::query_scalar("SELECT id FROM users WHERE lower(email) = lower($1)").bind(&email).fetch_one(&state.db).await?;
    let order_id = format!("UGC-{}-{}", Utc::now().format("%y%m%d"), crate::util::random_hex(5).to_uppercase());
    sqlx::query("INSERT INTO orders (id, user_id, package_id, credits, amount_idr, pay_method) VALUES ($1, $2, $3, $4, 1, 'test')")
        .bind(&order_id)
        .bind(user_id)
        .bind(&pkg.id)
        .bind(pkg.credits)
        .execute(&state.db)
        .await?;
    crate::payments::mark_paid(&state, &order_id, Some("test")).await?;
    audit(&state, &admin, "order.test", &order_id, json!({ "email": email, "package": pkg.id, "credits": pkg.credits })).await;
    Ok(Json(json!({ "ok": true, "orderId": order_id, "email": email, "credits": pkg.credits })))
}

// ---------------------------------------------------------------- Paket

pub async fn get_packages(State(state): State<AppState>, _a: AdminUser) -> ApiResult<Json<Value>> {
    let rows = credits::load_packages(&state.db).await?;
    // Jumlah terjual & omzet per paket (seumur hidup) untuk konteks saat mengubah harga.
    let sold: Vec<(String, i64, i64)> = sqlx::query_as(
        "SELECT package_id, COUNT(*), COALESCE(SUM(amount_idr), 0)::BIGINT FROM orders WHERE status = 'paid' GROUP BY package_id",
    )
    .fetch_all(&state.db)
    .await?;
    let sold: Vec<Value> = sold.iter().map(|s| json!({ "packageId": s.0, "orders": s.1, "revenue": s.2 })).collect();
    Ok(Json(json!({ "ok": true, "packages": rows, "sold": sold, "pricing": load_pricing(&state).await? })))
}

#[derive(Deserialize)]
pub struct PackagesBody {
    packages: Vec<Package>,
}

pub async fn put_packages(State(state): State<AppState>, AdminUser(admin): AdminUser, Json(b): Json<PackagesBody>) -> ApiResult<Json<Value>> {
    if b.packages.is_empty() || b.packages.len() > 12 {
        return Err(AppError::bad_request("Jumlah paket harus 1 sampai 12."));
    }
    let mut ids = std::collections::HashSet::new();
    for p in &b.packages {
        credits::validate_package(p).map_err(AppError::bad_request)?;
        if !ids.insert(p.id.as_str()) {
            return Err(AppError::bad_request(format!("ID paket \"{}\" dipakai dua kali.", p.id)));
        }
    }
    if !b.packages.iter().any(|p| p.active) {
        return Err(AppError::bad_request("Minimal satu paket harus aktif."));
    }
    let before = credits::load_packages(&state.db).await?;
    let mut tx = state.db.begin().await?;
    let keep: Vec<String> = b.packages.iter().map(|p| p.id.clone()).collect();
    sqlx::query("DELETE FROM packages WHERE NOT (id = ANY($1))").bind(&keep).execute(&mut *tx).await?;
    for (i, p) in b.packages.iter().enumerate() {
        sqlx::query(
            "INSERT INTO packages (id, name, credits, price_idr, days, highlight, tagline, active, sort) \
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) \
             ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, credits = EXCLUDED.credits, price_idr = EXCLUDED.price_idr, \
               days = EXCLUDED.days, highlight = EXCLUDED.highlight, tagline = EXCLUDED.tagline, active = EXCLUDED.active, \
               sort = EXCLUDED.sort, updated_at = now()",
        )
        .bind(&p.id)
        .bind(p.name.trim())
        .bind(p.credits)
        .bind(p.price_idr)
        .bind(p.days)
        .bind(p.highlight)
        .bind(p.tagline.trim())
        .bind(p.active)
        .bind(i as i32 + 1)
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;
    let fresh = credits::load_packages(&state.db).await?;
    *state.packages.write().unwrap_or_else(|e| e.into_inner()) = fresh.clone();
    audit(&state, &admin, "packages.update", "packages", json!({ "before": before, "after": fresh })).await;
    Ok(Json(json!({ "ok": true, "packages": fresh })))
}

// ---------------------------------------------------------------- Ringkasan KPI

#[derive(Deserialize)]
pub struct OverviewQuery {
    days: Option<i64>,
}

fn wib() -> FixedOffset {
    FixedOffset::east_opt(7 * 3600).expect("offset WIB")
}

/// Awal periode (00:00 WIB, `days` hari terakhir termasuk hari ini) dalam UTC, dan tanggal awalnya.
fn period_start(now: DateTime<Utc>, days: i64) -> (DateTime<Utc>, NaiveDate) {
    let today = now.with_timezone(&wib()).date_naive();
    let start = today - ChronoDuration::days(days - 1);
    let start_utc = start.and_hms_opt(0, 0, 0).expect("tengah malam").and_local_timezone(wib()).single().expect("WIB").with_timezone(&Utc);
    (start_utc, start)
}

async fn nexabot_balance(state: &AppState) -> Option<f64> {
    if let Some((at, v)) = *state.nexabot_balance.lock().unwrap_or_else(|e| e.into_inner()) {
        if at.elapsed() < Duration::from_secs(60) {
            return Some(v);
        }
    }
    let v = nexabot::balance(state).await?;
    *state.nexabot_balance.lock().unwrap_or_else(|e| e.into_inner()) = Some((Instant::now(), v));
    Some(v)
}

/// 1 kredit SnapGen dalam kredit Nexabot: $10 = 2.000 kredit SnapGen (±Rp82), 1 kredit Nexabot = Rp1.000.
const SNAPGEN_CREDIT_IN_NEXABOT: f64 = 0.082;

type DayRow = (NaiveDate, i64, i64, f64, i64, i64, i64, i64, f64, i64);

pub async fn overview(State(state): State<AppState>, _a: AdminUser, Query(q): Query<OverviewQuery>) -> ApiResult<Json<Value>> {
    let days = q.days.unwrap_or(30).clamp(1, 365);
    let p = load_pricing(&state).await?;
    let now = Utc::now();
    let (start, start_date) = period_start(now, days);
    let prev_start = start - ChronoDuration::days(days);

    // Satu baris per hari (WIB): pesanan lunas, omzet, potongan pembayaran, pendaftar, video, gambar, gagal, kredit Nexabot, komisi affiliate.
    let series: Vec<DayRow> = sqlx::query_as(
        "WITH days AS (SELECT generate_series($1::date, ($2 AT TIME ZONE 'Asia/Jakarta')::date, interval '1 day')::date AS day), \
         o AS (SELECT (paid_at AT TIME ZONE 'Asia/Jakarta')::date AS day, COUNT(*) AS orders, SUM(amount_idr)::BIGINT AS revenue, \
                 SUM(CASE WHEN payment_type = 'qris' THEN amount_idr * $4 / 100.0 \
                          WHEN payment_type IN ('bank_transfer', 'echannel') THEN $5 ELSE 0 END)::FLOAT8 AS fees \
               FROM orders WHERE status = 'paid' AND paid_at >= $3 GROUP BY 1), \
         a AS (SELECT (o.paid_at AT TIME ZONE 'Asia/Jakarta')::date AS day, SUM(c.amount_idr)::BIGINT AS commission \
               FROM affiliate_commissions c JOIN orders o ON o.id = c.order_id \
               WHERE c.voided_at IS NULL AND o.status = 'paid' AND o.paid_at >= $3 GROUP BY 1), \
         u AS (SELECT (created_at AT TIME ZONE 'Asia/Jakarta')::date AS day, COUNT(*) AS signups FROM users WHERE created_at >= $3 GROUP BY 1), \
         j AS (SELECT (created_at AT TIME ZONE 'Asia/Jakarta')::date AS day, \
                 COUNT(*) FILTER (WHERE kind = 'video' AND state <> 'failed') AS videos, \
                 COUNT(*) FILTER (WHERE kind = 'image' AND state <> 'failed') AS images, \
                 COUNT(*) FILTER (WHERE state = 'failed') AS failed, \
                 SUM(CASE WHEN state = 'failed' THEN 0 WHEN engine = 'omni' AND r.nexabot_ref IS NULL AND r.snapgen_credits > 0 THEN 0 \
                          WHEN engine = 'omni' THEN $6 WHEN engine = 'veo' THEN $7 \
                          WHEN engine = 'img-pro' THEN $8 WHEN engine = 'img-fast' THEN $9 ELSE 0 END \
                     + COALESCE(r.snapgen_credits, 0) * $10)::FLOAT8 AS ai \
               FROM gen_jobs LEFT JOIN video_routes r ON r.job_id = gen_jobs.id WHERE created_at >= $3 GROUP BY 1) \
         SELECT days.day, COALESCE(o.orders, 0), COALESCE(o.revenue, 0), COALESCE(o.fees, 0), COALESCE(u.signups, 0), \
                COALESCE(j.videos, 0), COALESCE(j.images, 0), COALESCE(j.failed, 0), COALESCE(j.ai, 0), COALESCE(a.commission, 0) \
         FROM days LEFT JOIN o USING (day) LEFT JOIN a USING (day) LEFT JOIN u USING (day) LEFT JOIN j USING (day) ORDER BY days.day",
    )
    .bind(start_date)
    .bind(now)
    .bind(start)
    .bind(p.qris_fee_pct)
    .bind(p.va_fee_idr)
    .bind(p.cost_omni)
    .bind(p.cost_veo)
    .bind(p.cost_image)
    .bind(p.cost_image_fast)
    .bind(SNAPGEN_CREDIT_IN_NEXABOT)
    .fetch_all(&state.db)
    .await?;

    // Periode sebelumnya (untuk naik/turun) + angka keseluruhan.
    type Snap = (i64, i64, i64, i64, i64, i64, i64, i64, i64, i64, i64, i64, i64);
    let s: Snap = sqlx::query_as(
        "SELECT \
           (SELECT COALESCE(SUM(amount_idr), 0)::BIGINT FROM orders WHERE status = 'paid' AND paid_at >= $1 AND paid_at < $2), \
           (SELECT COUNT(*) FROM orders WHERE status = 'paid' AND paid_at >= $1 AND paid_at < $2), \
           (SELECT COUNT(*) FROM users WHERE created_at >= $1 AND created_at < $2), \
           (SELECT COUNT(*) FROM gen_jobs WHERE kind = 'video' AND state <> 'failed' AND created_at >= $1 AND created_at < $2), \
           (SELECT COUNT(*) FROM users), \
           (SELECT COUNT(*) FROM users WHERE banned_at IS NOT NULL), \
           (SELECT COUNT(DISTINCT user_id) FROM orders WHERE status = 'paid'), \
           (SELECT COUNT(*) FROM users WHERE member_area_buyer), \
           (SELECT COALESCE(SUM(remaining), 0)::BIGINT FROM credit_grants WHERE remaining > 0 AND (expires_at IS NULL OR expires_at > now())), \
           (SELECT COUNT(*) FROM orders WHERE status = 'pending'), \
           (SELECT COUNT(*) FROM gen_jobs WHERE state IN ('queued', 'processing') AND created_at < now() - interval '30 minutes'), \
           (SELECT COUNT(DISTINCT user_id) FROM gen_jobs WHERE created_at >= $2), \
           (SELECT COUNT(DISTINCT user_id) FROM orders WHERE status = 'paid' AND paid_at >= $2)",
    )
    .bind(prev_start)
    .bind(start)
    .fetch_one(&state.db)
    .await?;

    let by_package: Vec<(String, i64, i64)> = sqlx::query_as(
        "SELECT package_id, COUNT(*), SUM(amount_idr)::BIGINT FROM orders WHERE status = 'paid' AND paid_at >= $1 \
         GROUP BY package_id ORDER BY 3 DESC",
    )
    .bind(start)
    .fetch_all(&state.db)
    .await?;
    let by_method: Vec<(Option<String>, i64, i64)> = sqlx::query_as(
        "SELECT payment_type, COUNT(*), SUM(amount_idr)::BIGINT FROM orders WHERE status = 'paid' AND paid_at >= $1 \
         GROUP BY payment_type ORDER BY 3 DESC",
    )
    .bind(start)
    .fetch_all(&state.db)
    .await?;
    let by_engine: Vec<(String, i64, i64)> = sqlx::query_as(
        "SELECT engine, COUNT(*) FILTER (WHERE state <> 'failed'), COUNT(*) FILTER (WHERE state = 'failed') \
         FROM gen_jobs WHERE created_at >= $1 GROUP BY engine ORDER BY 2 DESC",
    )
    .bind(start)
    .fetch_all(&state.db)
    .await?;

    let revenue: i64 = series.iter().map(|r| r.2).sum();
    let orders: i64 = series.iter().map(|r| r.1).sum();
    let fees: f64 = series.iter().map(|r| r.3).sum();
    let signups: i64 = series.iter().map(|r| r.4).sum();
    let videos: i64 = series.iter().map(|r| r.5).sum();
    let images: i64 = series.iter().map(|r| r.6).sum();
    let failed: i64 = series.iter().map(|r| r.7).sum();
    let ai_idr: f64 = series.iter().map(|r| r.8).sum::<f64>() * p.nexabot_idr_per_credit;
    let affiliate: i64 = series.iter().map(|r| r.9).sum();
    let profit = revenue as f64 - fees - ai_idr - affiliate as f64;
    let balance = nexabot_balance(&state).await;

    Ok(Json(json!({
        "ok": true,
        "days": days,
        "generatedAt": now,
        "kpi": {
            "revenue": revenue, "revenuePrev": s.0,
            "orders": orders, "ordersPrev": s.1,
            "signups": signups, "signupsPrev": s.2,
            "videos": videos, "videosPrev": s.3,
            "images": images, "failedJobs": failed,
            "feesIdr": fees.round(), "aiCostIdr": ai_idr.round(), "affiliateIdr": affiliate, "profitIdr": profit.round(),
            "marginPct": if revenue > 0 { (profit / revenue as f64 * 1000.0).round() / 10.0 } else { 0.0 },
            "activeUsers": s.11, "newBuyers": s.12,
        },
        "totals": {
            "users": s.4, "banned": s.5, "buyers": s.6, "memberAreaBuyers": s.7,
            "conversionPct": if s.4 > 0 { (s.6 as f64 / s.4 as f64 * 1000.0).round() / 10.0 } else { 0.0 },
            "outstandingCredits": s.8,
            // Biaya terburuk kalau semua kredit yang masih berlaku dipakai untuk video Omni.
            "outstandingCostIdr": (s.8 as f64 * p.cost_omni * p.nexabot_idr_per_credit).round(),
            "pendingOrders": s.9, "stuckJobs": s.10,
        },
        "series": series.iter().map(|r| json!({
            "date": r.0, "orders": r.1, "revenue": r.2, "fees": r.3.round(), "signups": r.4,
            "videos": r.5, "images": r.6, "failed": r.7, "aiCostIdr": (r.8 * p.nexabot_idr_per_credit).round(),
            "affiliateIdr": r.9,
        })).collect::<Vec<_>>(),
        "packages": by_package.iter().map(|r| json!({ "packageId": r.0, "orders": r.1, "revenue": r.2 })).collect::<Vec<_>>(),
        "methods": by_method.iter().map(|r| json!({ "method": r.0, "orders": r.1, "revenue": r.2 })).collect::<Vec<_>>(),
        "engines": by_engine.iter().map(|r| json!({ "engine": r.0, "done": r.1, "failed": r.2 })).collect::<Vec<_>>(),
        "nexabot": balance.map(|b| json!({
            "credits": b,
            "idr": (b * p.nexabot_idr_per_credit).round(),
            // Perkiraan sisa video Omni yang bisa dibuat dari saldo ini.
            "videosLeft": if p.cost_omni > 0.0 { (b / p.cost_omni).floor() } else { 0.0 },
        })),
    })))
}

// ---------------------------------------------------------------- Pengguna

#[derive(Deserialize)]
pub struct UsersQuery {
    q: Option<String>,
    status: Option<String>,
    page: Option<i64>,
}

type UserRow = (i64, String, String, bool, bool, Option<DateTime<Utc>>, Option<String>, DateTime<Utc>, bool, i64, i64, i64, Option<DateTime<Utc>>);

fn user_row_json(r: &UserRow) -> Value {
    json!({
        "id": r.0, "email": r.1, "name": r.2, "isAdmin": r.3, "memberAreaBuyer": r.4,
        "bannedAt": r.5, "bannedReason": r.6, "createdAt": r.7, "hasPassword": r.8,
        "credits": r.9, "paidOrders": r.10, "revenue": r.11, "lastSeen": r.12,
    })
}

const USER_LIST_SQL: &str = "WITH page AS ( \
       SELECT id, email, name, is_admin, member_area_buyer, banned_at, banned_reason, created_at, password_hash IS NOT NULL AS has_pw \
       FROM users u \
       WHERE ($1 = '' OR u.email ILIKE $1 OR u.name ILIKE $1) \
         AND ($2 = 'all' OR ($2 = 'banned' AND banned_at IS NOT NULL) OR ($2 = 'active' AND banned_at IS NULL) \
              OR ($2 = 'admin' AND is_admin) OR ($2 = 'member' AND member_area_buyer) \
              OR ($2 = 'buyer' AND EXISTS (SELECT 1 FROM orders o WHERE o.user_id = u.id AND o.status = 'paid'))) \
         AND ($5 = 0 OR u.id = $5) \
       ORDER BY created_at DESC, id DESC LIMIT $3 OFFSET $4) \
     SELECT page.id, page.email, page.name, page.is_admin, page.member_area_buyer, page.banned_at, page.banned_reason, page.created_at, page.has_pw, \
            COALESCE(g.bal, 0), COALESCE(o.n, 0), COALESCE(o.rev, 0), s.last_seen \
     FROM page \
     LEFT JOIN LATERAL (SELECT SUM(remaining)::BIGINT AS bal FROM credit_grants WHERE user_id = page.id AND remaining > 0 \
                        AND (expires_at IS NULL OR expires_at > now())) g ON TRUE \
     LEFT JOIN LATERAL (SELECT COUNT(*) AS n, SUM(amount_idr)::BIGINT AS rev FROM orders WHERE user_id = page.id AND status = 'paid') o ON TRUE \
     LEFT JOIN LATERAL (SELECT MAX(created_at) AS last_seen FROM sessions WHERE user_id = page.id) s ON TRUE \
     ORDER BY page.created_at DESC, page.id DESC";

pub fn like_pattern(q: &str) -> String {
    let q: String = q.trim().chars().take(80).collect();
    if q.is_empty() {
        return String::new();
    }
    format!("%{}%", q.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_"))
}

fn status_filter(s: Option<&str>) -> &'static str {
    match s.unwrap_or("all") {
        "active" => "active",
        "banned" => "banned",
        "admin" => "admin",
        "member" => "member",
        "buyer" => "buyer",
        _ => "all",
    }
}

pub async fn list_users(State(state): State<AppState>, _a: AdminUser, Query(q): Query<UsersQuery>) -> ApiResult<Json<Value>> {
    let page = q.page.unwrap_or(1).clamp(1, 10_000);
    let pattern = like_pattern(q.q.as_deref().unwrap_or(""));
    let status = status_filter(q.status.as_deref());
    let rows: Vec<UserRow> = sqlx::query_as(USER_LIST_SQL)
        .bind(&pattern)
        .bind(status)
        .bind(PAGE_SIZE)
        .bind((page - 1) * PAGE_SIZE)
        .bind(0i64)
        .fetch_all(&state.db)
        .await?;
    let total: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM users u WHERE ($1 = '' OR u.email ILIKE $1 OR u.name ILIKE $1) \
         AND ($2 = 'all' OR ($2 = 'banned' AND banned_at IS NOT NULL) OR ($2 = 'active' AND banned_at IS NULL) \
              OR ($2 = 'admin' AND is_admin) OR ($2 = 'member' AND member_area_buyer) \
              OR ($2 = 'buyer' AND EXISTS (SELECT 1 FROM orders o WHERE o.user_id = u.id AND o.status = 'paid')))",
    )
    .bind(&pattern)
    .bind(status)
    .fetch_one(&state.db)
    .await?;
    Ok(Json(json!({ "ok": true, "users": rows.iter().map(user_row_json).collect::<Vec<_>>(), "total": total, "page": page, "pageSize": PAGE_SIZE })))
}

#[derive(Deserialize)]
pub struct LookupQuery {
    q: Option<String>,
    id: Option<i64>,
    limit: Option<i64>,
}

/// Pemilih pengguna (filter Generate): ringan, tanpa COUNT total dan tanpa statistik berat.
/// - `id`: ambil satu pengguna (label filter saat halaman dibuka dari tautan ?user=ID).
/// - `q` kosong: pengguna yang paling baru generate (dibaca dari 500 generate terakhir lewat index id).
/// - `q` terisi: cocok di email/nama (index trigram), urut: email persis, awalan email/nama, lalu terbaru.
pub async fn lookup_users(State(state): State<AppState>, _a: AdminUser, Query(q): Query<LookupQuery>) -> ApiResult<Json<Value>> {
    let limit = q.limit.unwrap_or(8).clamp(1, 20);
    let raw: String = q.q.as_deref().unwrap_or("").trim().chars().take(80).collect();
    type Row = (i64, String, String, Option<String>, i64);
    macro_rules! cols {
        () => {
            "SELECT u.id, u.email, u.name, u.avatar_url, (SELECT COUNT(*) FROM gen_jobs j WHERE j.user_id = u.id) AS jobs "
        };
    }
    let rows: Vec<Row> = if let Some(id) = q.id {
        sqlx::query_as(concat!(cols!(), "FROM users u WHERE u.id = $1")).bind(id).fetch_all(&state.db).await?
    } else if raw.is_empty() {
        sqlx::query_as(concat!(
            cols!(),
            "FROM (SELECT user_id, max(id) AS last FROM (SELECT user_id, id FROM gen_jobs ORDER BY id DESC LIMIT 500) r \
             GROUP BY user_id ORDER BY last DESC LIMIT $1) t JOIN users u ON u.id = t.user_id ORDER BY t.last DESC"
        ))
        .bind(limit)
        .fetch_all(&state.db)
        .await?
    } else {
        let esc = raw.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_");
        sqlx::query_as(concat!(
            cols!(),
            "FROM users u WHERE u.email ILIKE $1 OR u.name ILIKE $1 \
             ORDER BY (lower(u.email) = lower($3)) DESC, (u.email ILIKE $2 OR u.name ILIKE $2) DESC, u.id DESC LIMIT $4"
        ))
        .bind(format!("%{esc}%"))
        .bind(format!("{esc}%"))
        .bind(&raw)
        .bind(limit)
        .fetch_all(&state.db)
        .await?
    };
    let users: Vec<Value> = rows.iter().map(|r| json!({ "id": r.0, "email": r.1, "name": r.2, "avatarUrl": r.3, "jobs": r.4 })).collect();
    Ok(Json(json!({ "ok": true, "users": users })))
}

async fn user_json(state: &AppState, id: i64) -> ApiResult<Value> {
    let row: Option<UserRow> = sqlx::query_as(USER_LIST_SQL)
        .bind("")
        .bind("all")
        .bind(1i64)
        .bind(0i64)
        .bind(id)
        .fetch_optional(&state.db)
        .await?;
    row.map(|r| user_row_json(&r)).ok_or_else(|| AppError::not_found("Pengguna tidak ditemukan."))
}

pub async fn get_user(State(state): State<AppState>, _a: AdminUser, Path(id): Path<i64>) -> ApiResult<Json<Value>> {
    let user = user_json(&state, id).await?;
    let orders: Vec<(String, String, i32, i32, String, Option<String>, DateTime<Utc>)> = sqlx::query_as(
        "SELECT id, package_id, credits, amount_idr, status, pay_method, created_at FROM orders WHERE user_id = $1 ORDER BY created_at DESC LIMIT 10",
    )
    .bind(id)
    .fetch_all(&state.db)
    .await?;
    let ledger: Vec<(i32, String, String, DateTime<Utc>)> =
        sqlx::query_as("SELECT delta, reason, note, created_at FROM credit_ledger WHERE user_id = $1 ORDER BY id DESC LIMIT 20")
            .bind(id)
            .fetch_all(&state.db)
            .await?;
    let jobs: (i64, i64, i64) = sqlx::query_as(
        "SELECT COUNT(*) FILTER (WHERE kind = 'video' AND state <> 'failed'), COUNT(*) FILTER (WHERE kind = 'image' AND state <> 'failed'), \
                COUNT(*) FILTER (WHERE state = 'failed') FROM gen_jobs WHERE user_id = $1",
    )
    .bind(id)
    .fetch_one(&state.db)
    .await?;
    Ok(Json(json!({
        "ok": true,
        "user": user,
        "orders": orders.iter().map(|o| json!({ "id": o.0, "packageId": o.1, "credits": o.2, "amountIdr": o.3, "status": o.4, "method": o.5, "createdAt": o.6 })).collect::<Vec<_>>(),
        "ledger": ledger.iter().map(|l| json!({ "delta": l.0, "reason": l.1, "note": l.2, "at": l.3 })).collect::<Vec<_>>(),
        "usage": { "videos": jobs.0, "images": jobs.1, "failed": jobs.2 },
    })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateUserBody {
    email: String,
    name: String,
    #[serde(default)]
    password: String,
    #[serde(default)]
    is_admin: bool,
    #[serde(default)]
    credits: i32,
    #[serde(default)]
    days: Option<i32>,
}

pub async fn create_user(State(state): State<AppState>, AdminUser(admin): AdminUser, Json(b): Json<CreateUserBody>) -> ApiResult<Json<Value>> {
    let email = normalize_email(&b.email).ok_or_else(|| AppError::bad_request("Alamat email tidak valid."))?;
    let name: String = b.name.trim().chars().take(80).collect();
    if name.is_empty() {
        return Err(AppError::bad_request("Nama wajib diisi."));
    }
    let hash = if b.password.is_empty() {
        None
    } else {
        auth::check_password_rules(&b.password)?;
        Some(auth::hash_password(b.password).await?)
    };
    if !(0..=100_000).contains(&b.credits) {
        return Err(AppError::bad_request("Kredit awal 0 sampai 100.000."));
    }
    let mut tx = state.db.begin().await?;
    let id: Option<i64> = sqlx::query_scalar(
        "INSERT INTO users (email, name, password_hash, is_admin) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING RETURNING id",
    )
    .bind(&email)
    .bind(&name)
    .bind(&hash)
    .bind(b.is_admin)
    .fetch_optional(&mut *tx)
    .await?;
    let id = id.ok_or_else(|| AppError::new(StatusCode::CONFLICT, "Email sudah terdaftar."))?;
    if b.credits > 0 {
        grant_admin_credits(&mut tx, id, b.credits, b.days, "Kredit dari admin (akun baru)").await?;
    }
    tx.commit().await?;
    audit(&state, &admin, "user.create", &id.to_string(), json!({ "email": email, "isAdmin": b.is_admin, "credits": b.credits })).await;
    Ok(Json(json!({ "ok": true, "user": user_json(&state, id).await? })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateUserBody {
    name: Option<String>,
    email: Option<String>,
    is_admin: Option<bool>,
    member_area_buyer: Option<bool>,
    password: Option<String>,
}

pub async fn update_user(
    State(state): State<AppState>,
    AdminUser(admin): AdminUser,
    Path(id): Path<i64>,
    Json(b): Json<UpdateUserBody>,
) -> ApiResult<Json<Value>> {
    if id == admin.id && b.is_admin == Some(false) {
        return Err(AppError::bad_request("Kamu tidak bisa mencabut status admin akunmu sendiri."));
    }
    let email = match &b.email {
        Some(e) => Some(normalize_email(e).ok_or_else(|| AppError::bad_request("Alamat email tidak valid."))?),
        None => None,
    };
    let name = match &b.name {
        Some(n) => {
            let n: String = n.trim().chars().take(80).collect();
            if n.is_empty() {
                return Err(AppError::bad_request("Nama wajib diisi."));
            }
            Some(n)
        }
        None => None,
    };
    let hash = match &b.password {
        Some(p) if !p.is_empty() => {
            auth::check_password_rules(p)?;
            Some(auth::hash_password(p.clone()).await?)
        }
        _ => None,
    };
    let res = sqlx::query(
        "UPDATE users SET name = COALESCE($2, name), email = COALESCE($3, email), is_admin = COALESCE($4, is_admin), \
           member_area_buyer = COALESCE($5, member_area_buyer), password_hash = COALESCE($6, password_hash), updated_at = now() \
         WHERE id = $1",
    )
    .bind(id)
    .bind(&name)
    .bind(&email)
    .bind(b.is_admin)
    .bind(b.member_area_buyer)
    .bind(&hash)
    .execute(&state.db)
    .await;
    match res {
        Ok(r) if r.rows_affected() == 0 => return Err(AppError::not_found("Pengguna tidak ditemukan.")),
        Ok(_) => {}
        Err(sqlx::Error::Database(e)) if e.is_unique_violation() => {
            return Err(AppError::new(StatusCode::CONFLICT, "Email sudah dipakai akun lain."));
        }
        Err(e) => return Err(e.into()),
    }
    if hash.is_some() {
        // Password diganti admin: keluarkan semua sesi lama.
        sqlx::query("DELETE FROM sessions WHERE user_id = $1").bind(id).execute(&state.db).await?;
    }
    audit(
        &state,
        &admin,
        "user.update",
        &id.to_string(),
        json!({ "name": name, "email": email, "isAdmin": b.is_admin, "memberAreaBuyer": b.member_area_buyer, "passwordChanged": hash.is_some() }),
    )
    .await;
    Ok(Json(json!({ "ok": true, "user": user_json(&state, id).await? })))
}

pub async fn delete_user(State(state): State<AppState>, AdminUser(admin): AdminUser, Path(id): Path<i64>) -> ApiResult<Json<Value>> {
    if id == admin.id {
        return Err(AppError::bad_request("Kamu tidak bisa menghapus akunmu sendiri."));
    }
    let email: Option<String> = sqlx::query_scalar("SELECT email FROM users WHERE id = $1").bind(id).fetch_optional(&state.db).await?;
    let email = email.ok_or_else(|| AppError::not_found("Pengguna tidak ditemukan."))?;
    let paid: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM orders WHERE user_id = $1 AND status = 'paid')")
        .bind(id)
        .fetch_one(&state.db)
        .await?;
    if paid {
        return Err(AppError::new(
            StatusCode::CONFLICT,
            "Pengguna ini punya pesanan lunas, jadi tidak bisa dihapus (catatan keuangan harus tetap ada). Nonaktifkan (ban) saja.",
        ));
    }
    let commissions: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM affiliate_commissions WHERE affiliate_id = $1)")
        .bind(id)
        .fetch_one(&state.db)
        .await?;
    if commissions {
        return Err(AppError::new(
            StatusCode::CONFLICT,
            "Pengguna ini punya catatan komisi affiliate, jadi tidak bisa dihapus. Nonaktifkan (ban) saja.",
        ));
    }
    let mut tx = state.db.begin().await?;
    sqlx::query("DELETE FROM orders WHERE user_id = $1").bind(id).execute(&mut *tx).await?;
    sqlx::query("DELETE FROM users WHERE id = $1").bind(id).execute(&mut *tx).await?;
    tx.commit().await?;
    audit(&state, &admin, "user.delete", &id.to_string(), json!({ "email": email })).await;
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
pub struct BanBody {
    #[serde(default)]
    reason: String,
}

pub async fn ban_user(State(state): State<AppState>, AdminUser(admin): AdminUser, Path(id): Path<i64>, Json(b): Json<BanBody>) -> ApiResult<Json<Value>> {
    if id == admin.id {
        return Err(AppError::bad_request("Kamu tidak bisa menonaktifkan akunmu sendiri."));
    }
    let reason: String = b.reason.trim().chars().take(300).collect();
    let mut tx = state.db.begin().await?;
    let n = sqlx::query("UPDATE users SET banned_at = COALESCE(banned_at, now()), banned_reason = $2, updated_at = now() WHERE id = $1")
        .bind(id)
        .bind(&reason)
        .execute(&mut *tx)
        .await?
        .rows_affected();
    if n == 0 {
        return Err(AppError::not_found("Pengguna tidak ditemukan."));
    }
    // Langsung keluar dari semua perangkat.
    sqlx::query("DELETE FROM sessions WHERE user_id = $1").bind(id).execute(&mut *tx).await?;
    tx.commit().await?;
    audit(&state, &admin, "user.ban", &id.to_string(), json!({ "reason": reason })).await;
    Ok(Json(json!({ "ok": true, "user": user_json(&state, id).await? })))
}

pub async fn unban_user(State(state): State<AppState>, AdminUser(admin): AdminUser, Path(id): Path<i64>) -> ApiResult<Json<Value>> {
    let n = sqlx::query("UPDATE users SET banned_at = NULL, banned_reason = NULL, updated_at = now() WHERE id = $1")
        .bind(id)
        .execute(&state.db)
        .await?
        .rows_affected();
    if n == 0 {
        return Err(AppError::not_found("Pengguna tidak ditemukan."));
    }
    audit(&state, &admin, "user.unban", &id.to_string(), json!({})).await;
    Ok(Json(json!({ "ok": true, "user": user_json(&state, id).await? })))
}

async fn grant_admin_credits(tx: &mut sqlx::Transaction<'_, sqlx::Postgres>, user_id: i64, amount: i32, days: Option<i32>, note: &str) -> Result<(), sqlx::Error> {
    let gid: i64 = sqlx::query_scalar(
        "INSERT INTO credit_grants (user_id, source, amount, remaining, expires_at) \
         VALUES ($1, 'admin', $2, $2, CASE WHEN $3::INT IS NULL THEN NULL ELSE now() + make_interval(days => $3::INT) END) RETURNING id",
    )
    .bind(user_id)
    .bind(amount)
    .bind(days)
    .fetch_one(&mut **tx)
    .await?;
    sqlx::query("INSERT INTO credit_ledger (user_id, grant_id, delta, reason, ref, note) VALUES ($1, $2, $3, 'grant', 'admin', $4)")
        .bind(user_id)
        .bind(gid)
        .bind(amount)
        .bind(note)
        .execute(&mut **tx)
        .await?;
    Ok(())
}

#[derive(Deserialize)]
pub struct CreditsBody {
    amount: i32,
    #[serde(default)]
    note: String,
    days: Option<i32>,
}

/// Tambah (+) atau kurangi (-) kredit pengguna.
pub async fn adjust_credits(
    State(state): State<AppState>,
    AdminUser(admin): AdminUser,
    Path(id): Path<i64>,
    Json(b): Json<CreditsBody>,
) -> ApiResult<Json<Value>> {
    if b.amount == 0 || b.amount.abs() > 100_000 {
        return Err(AppError::bad_request("Jumlah kredit harus antara -100.000 dan 100.000, bukan 0."));
    }
    if let Some(d) = b.days {
        if !(1..=3650).contains(&d) {
            return Err(AppError::bad_request("Masa berlaku 1 sampai 3.650 hari."));
        }
    }
    let note: String = b.note.trim().chars().take(120).collect();
    let note = if note.is_empty() { if b.amount > 0 { "Kredit dari admin".to_string() } else { "Kredit dikurangi admin".to_string() } } else { note };
    let exists: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM users WHERE id = $1)").bind(id).fetch_one(&state.db).await?;
    if !exists {
        return Err(AppError::not_found("Pengguna tidak ditemukan."));
    }
    let mut tx = state.db.begin().await?;
    if b.amount > 0 {
        grant_admin_credits(&mut tx, id, b.amount, b.days, &note).await?;
    } else {
        // Kurangi dari jatah mana pun, mulai dari yang paling cepat kedaluwarsa.
        let grants: Vec<(i64, i32)> = sqlx::query_as(
            "SELECT id, remaining FROM credit_grants WHERE user_id = $1 AND remaining > 0 AND (expires_at IS NULL OR expires_at > now()) \
             ORDER BY expires_at ASC NULLS LAST, id ASC FOR UPDATE",
        )
        .bind(id)
        .fetch_all(&mut *tx)
        .await?;
        let mut left = -b.amount;
        let available: i64 = grants.iter().map(|g| g.1 as i64).sum();
        if available < left as i64 {
            return Err(AppError::bad_request(format!("Saldo pengguna hanya {available} kredit.")));
        }
        for (gid, remaining) in grants {
            if left == 0 {
                break;
            }
            let take = left.min(remaining);
            sqlx::query("UPDATE credit_grants SET remaining = remaining - $1 WHERE id = $2").bind(take).bind(gid).execute(&mut *tx).await?;
            sqlx::query("INSERT INTO credit_ledger (user_id, grant_id, delta, reason, ref, note) VALUES ($1, $2, $3, 'spend', 'admin', $4)")
                .bind(id)
                .bind(gid)
                .bind(-take)
                .bind(&note)
                .execute(&mut *tx)
                .await?;
            left -= take;
        }
    }
    tx.commit().await?;
    audit(&state, &admin, "user.credits", &id.to_string(), json!({ "amount": b.amount, "note": note, "days": b.days })).await;
    Ok(Json(json!({ "ok": true, "user": user_json(&state, id).await? })))
}

// ---------------------------------------------------------------- Pesanan

#[derive(Deserialize)]
pub struct OrdersQuery {
    q: Option<String>,
    status: Option<String>,
    page: Option<i64>,
}

pub async fn list_orders(State(state): State<AppState>, _a: AdminUser, Query(q): Query<OrdersQuery>) -> ApiResult<Json<Value>> {
    let page = q.page.unwrap_or(1).clamp(1, 10_000);
    let pattern = like_pattern(q.q.as_deref().unwrap_or(""));
    let status = match q.status.as_deref().unwrap_or("all") {
        s @ ("pending" | "paid" | "expired" | "failed" | "cancelled") => s,
        _ => "all",
    };
    type Row = (String, i64, String, String, i32, i32, String, Option<String>, Option<String>, Option<DateTime<Utc>>, DateTime<Utc>);
    let rows: Vec<Row> = sqlx::query_as(
        "SELECT o.id, o.user_id, u.email, o.package_id, o.credits, o.amount_idr, o.status, o.pay_method, o.payment_type, o.paid_at, o.created_at \
         FROM orders o JOIN users u ON u.id = o.user_id \
         WHERE ($1 = 'all' OR o.status = $1) AND ($2 = '' OR o.id ILIKE $2 OR u.email ILIKE $2) \
         ORDER BY o.created_at DESC, o.id DESC LIMIT $3 OFFSET $4",
    )
    .bind(status)
    .bind(&pattern)
    .bind(PAGE_SIZE)
    .bind((page - 1) * PAGE_SIZE)
    .fetch_all(&state.db)
    .await?;
    let total: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM orders o JOIN users u ON u.id = o.user_id WHERE ($1 = 'all' OR o.status = $1) AND ($2 = '' OR o.id ILIKE $2 OR u.email ILIKE $2)",
    )
    .bind(status)
    .bind(&pattern)
    .fetch_one(&state.db)
    .await?;
    Ok(Json(json!({
        "ok": true,
        "orders": rows.iter().map(|r| json!({
            "id": r.0, "userId": r.1, "email": r.2, "packageId": r.3, "credits": r.4, "amountIdr": r.5, "status": r.6,
            "method": r.7, "paymentType": r.8, "paidAt": r.9, "createdAt": r.10,
        })).collect::<Vec<_>>(),
        "total": total, "page": page, "pageSize": PAGE_SIZE,
    })))
}

// ---------------------------------------------------------------- Generate pengguna (god mode)

#[derive(Deserialize)]
pub struct JobsQuery {
    page: Option<i64>,
    user: Option<i64>,
    kind: Option<String>,
    state: Option<String>,
    q: Option<String>,
    limit: Option<i64>,
}

#[derive(sqlx::FromRow)]
struct JobRow {
    id: i64,
    user_id: i64,
    email: String,
    name: String,
    kind: String,
    purpose: String,
    engine: String,
    credits: i32,
    state: String,
    error: Option<String>,
    refunded: bool,
    prompt: Option<String>,
    params: Option<Value>,
    result_url: Option<String>,
    created_at: DateTime<Utc>,
    finished_at: Option<DateTime<Utc>>,
    submitted: bool,
    stored_until: Option<DateTime<Utc>>,
}

/// Daftar semua generate (atau milik satu pengguna), terbaru dulu. Filter jenis/status/kata kunci
/// (email, nama, atau isi prompt).
pub async fn list_jobs(State(state): State<AppState>, _a: AdminUser, Query(q): Query<JobsQuery>) -> ApiResult<Json<Value>> {
    let page = q.page.unwrap_or(1).clamp(1, 10_000);
    let page_size = q.limit.unwrap_or(PAGE_SIZE).clamp(1, PAGE_SIZE);
    let pattern = like_pattern(q.q.as_deref().unwrap_or(""));
    let kind = match q.kind.as_deref().unwrap_or("all") {
        k @ ("video" | "image") => k,
        _ => "all",
    };
    let job_state = match q.state.as_deref().unwrap_or("all") {
        "done" => "done",
        "failed" => "failed",
        "running" => "running",
        _ => "all",
    };
    macro_rules! filter {
        () => {
            "($1::BIGINT IS NULL OR j.user_id = $1) AND ($2 = 'all' OR j.kind = $2) \
             AND ($3 = 'all' OR ($3 = 'running' AND j.state IN ('queued', 'processing')) OR j.state = $3) \
             AND ($4 = '' OR u.email ILIKE $4 OR u.name ILIKE $4 OR j.prompt ILIKE $4)"
        };
    }
    let rows: Vec<JobRow> = sqlx::query_as(concat!(
        "SELECT j.id, j.user_id, u.email, u.name, j.kind, j.purpose, j.engine, j.credits, j.state, j.error, j.refunded, \
                j.prompt, j.params, j.result_url, j.created_at, j.finished_at, j.upstream_id NOT LIKE 'pending-%' AS submitted, \
                f.expires_at AS stored_until \
         FROM gen_jobs j JOIN users u ON u.id = j.user_id \
         LEFT JOIN job_files f ON f.job_id = j.id AND f.expires_at > now() WHERE ",
        filter!(),
        " ORDER BY j.id DESC LIMIT $5 OFFSET $6"
    ))
    .bind(q.user)
    .bind(kind)
    .bind(job_state)
    .bind(&pattern)
    .bind(page_size)
    .bind((page - 1) * page_size)
    .fetch_all(&state.db)
    .await?;
    let total: i64 = sqlx::query_scalar(concat!("SELECT COUNT(*) FROM gen_jobs j JOIN users u ON u.id = j.user_id WHERE ", filter!()))
        .bind(q.user)
        .bind(kind)
        .bind(job_state)
        .bind(&pattern)
        .fetch_one(&state.db)
        .await?;
    let now = Utc::now();
    Ok(Json(json!({
        "ok": true,
        "jobs": rows.iter().map(|r| {
            // File Omni dihapus Nexabot 30 menit setelah selesai; Veo tidak diketahui, jadi dicoba saja.
            let expires_at = (r.engine == "omni").then(|| r.finished_at.map(|f| f + ChronoDuration::minutes(30))).flatten();
            let stored = r.stored_until.is_some();
            let playable = r.kind == "video" && r.state == "done" && (stored || (r.submitted && expires_at.is_none_or(|e| e > now)));
            json!({
                "id": r.id, "userId": r.user_id, "email": r.email, "name": r.name, "kind": r.kind, "purpose": r.purpose,
                "engine": r.engine, "credits": r.credits, "state": r.state, "error": r.error, "refunded": r.refunded,
                "prompt": r.prompt, "params": r.params, "resultUrl": r.result_url, "createdAt": r.created_at,
                "finishedAt": r.finished_at, "expiresAt": expires_at, "playable": playable,
                "stored": stored, "storedUntil": r.stored_until,
            })
        }).collect::<Vec<_>>(),
        "total": total, "page": page, "pageSize": page_size,
    })))
}

/// File hasil generate pengguna mana pun: salinan di database (72 jam) bila ada; kalau tidak, video langsung dari
/// Nexabot selama file di sana masih ada.
pub async fn job_file(State(state): State<AppState>, _a: AdminUser, Path(id): Path<i64>, headers: HeaderMap) -> ApiResult<Response> {
    if let Some(res) = crate::files::serve(&state, id, crate::files::Part::Final, &headers).await? {
        return Ok(res);
    }
    let row: Option<(String, String, String)> =
        sqlx::query_as("SELECT kind, engine, upstream_id FROM gen_jobs WHERE id = $1 AND state = 'done'").bind(id).fetch_optional(&state.db).await?;
    let (kind, engine, upstream) = row.ok_or_else(|| AppError::not_found("Video tidak ditemukan."))?;
    let engine = nexabot::Engine::parse(&engine).filter(|_| kind == "video").ok_or_else(|| AppError::not_found("Bukan video."))?;
    if !nexabot::valid_job_id(&upstream) {
        return Err(AppError::not_found("Video tidak ditemukan."));
    }
    crate::generate::stream_video(&state, id, engine, &upstream, &headers).await
}

// ---------------------------------------------------------------- Log aktivitas

#[derive(Deserialize)]
pub struct AuditQuery {
    page: Option<i64>,
}

pub async fn list_audit(State(state): State<AppState>, _a: AdminUser, Query(q): Query<AuditQuery>) -> ApiResult<Json<Value>> {
    let page = q.page.unwrap_or(1).clamp(1, 10_000);
    let rows: Vec<(i64, Option<String>, String, String, Value, DateTime<Utc>)> = sqlx::query_as(
        "SELECT a.id, u.email, a.action, a.target, a.detail, a.created_at FROM admin_audit a LEFT JOIN users u ON u.id = a.admin_id \
         ORDER BY a.id DESC LIMIT $1 OFFSET $2",
    )
    .bind(PAGE_SIZE)
    .bind((page - 1) * PAGE_SIZE)
    .fetch_all(&state.db)
    .await?;
    let total: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM admin_audit").fetch_one(&state.db).await?;
    Ok(Json(json!({
        "ok": true,
        "items": rows.iter().map(|r| json!({ "id": r.0, "admin": r.1, "action": r.2, "target": r.3, "detail": r.4, "at": r.5 })).collect::<Vec<_>>(),
        "total": total, "page": page, "pageSize": PAGE_SIZE,
    })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn periode_mulai_tengah_malam_wib() {
        // 8 Des 2026 02:00 WIB = 7 Des 19:00 UTC; 7 hari terakhir mulai 2 Des 00:00 WIB = 1 Des 17:00 UTC.
        let now = DateTime::parse_from_rfc3339("2026-12-07T19:00:00Z").unwrap().with_timezone(&Utc);
        let (start, date) = period_start(now, 7);
        assert_eq!(date.to_string(), "2026-12-02");
        assert_eq!(start.to_rfc3339(), "2026-12-01T17:00:00+00:00");
    }

    #[test]
    fn pola_cari_aman() {
        assert_eq!(like_pattern("  "), "");
        assert_eq!(like_pattern("ani"), "%ani%");
        assert_eq!(like_pattern("50%_a"), "%50\\%\\_a%");
        assert_eq!(status_filter(Some("hapus")), "all");
    }

    #[test]
    fn asumsi_biaya_divalidasi() {
        assert!(PricingSettings::default().validate().is_ok());
        assert!(PricingSettings { nexabot_idr_per_credit: 0.0, ..Default::default() }.validate().is_err());
        assert!(PricingSettings { veo_share_pct: 120.0, ..Default::default() }.validate().is_err());
        let partial: PricingSettings = serde_json::from_value(json!({ "costOmni": 0.25 })).unwrap();
        assert_eq!(partial.cost_omni, 0.25);
        assert_eq!(partial.nexabot_idr_per_credit, 1000.0);
    }

    #[test]
    fn pixel_divalidasi() {
        let px = |id: &str, active: bool| MetaPixel { id: id.into(), name: " Iklan  ".into(), active };
        let ok = TrackingSettings { meta_pixels: vec![px(" 1234567890123456 ", true), px("987654321098765", false)] }.normalize().unwrap();
        assert_eq!(ok.meta_pixels[0].id, "1234567890123456");
        assert_eq!(ok.meta_pixels[0].name, "Iklan");
        assert_eq!(ok.active_pixel_ids(), vec!["1234567890123456".to_string()]);
        assert!(TrackingSettings { meta_pixels: vec![px("12ab", true)] }.normalize().is_err());
        assert!(TrackingSettings { meta_pixels: vec![px("1234567890", true), px("1234567890", true)] }.normalize().is_err());
        assert!(TrackingSettings { meta_pixels: (0..11).map(|i| px(&format!("1234567890{i}"), true)).collect() }.normalize().is_err());
        assert_eq!(TrackingSettings::default().normalize().unwrap().active_pixel_ids().len(), 0);
    }
}
