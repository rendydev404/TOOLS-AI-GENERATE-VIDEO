//! Kredit: 1 kredit = 1 adegan video atau 1 foto. Jatah dipakai mulai dari yang paling cepat kedaluwarsa;
//! bonus Member Area (tanpa kedaluwarsa) dipakai paling akhir. Semua perubahan tercatat di credit_ledger.
//! Semua kredit (paket maupun bonus Member Area) bisa dipakai untuk apa saja: video, gambar, atau edit.
use crate::auth::User;
use crate::error::{ApiResult, AppError};
use chrono::{DateTime, Utc};
use serde::Serialize;
use sqlx::{PgPool, Postgres, Transaction};

/// Paket yang dijual (tabel packages, diatur dari dashboard admin). Harga dalam Rupiah, kredit berlaku `days` hari.
#[derive(Serialize, serde::Deserialize, Clone, Debug, PartialEq, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Package {
    pub id: String,
    pub name: String,
    pub credits: i32,
    pub price_idr: i32,
    pub days: i32,
    pub highlight: bool,
    #[serde(default)]
    pub tagline: String,
    #[serde(default = "yes")]
    pub active: bool,
    #[serde(default)]
    pub sort: i32,
}

fn yes() -> bool {
    true
}

pub const PACKAGE_COLUMNS: &str = "id, name, credits, price_idr, days, highlight, tagline, active, sort";

/// Daftar paket di memori (dibaca sekali saat start, diperbarui saat admin menyimpan). Halaman harga tidak perlu
/// bertanya ke database setiap kali dibuka.
pub type PackageCache = std::sync::Arc<std::sync::RwLock<Vec<Package>>>;

pub async fn load_packages(db: &PgPool) -> Result<Vec<Package>, sqlx::Error> {
    sqlx::query_as::<_, Package>(sqlx::AssertSqlSafe(format!("SELECT {PACKAGE_COLUMNS} FROM packages ORDER BY sort, price_idr, id")))
        .fetch_all(db)
        .await
}

/// Paket berdasarkan id (termasuk yang nonaktif: pesanan lama tetap bisa diproses).
pub fn find_package(cache: &PackageCache, id: &str) -> Option<Package> {
    cache.read().unwrap_or_else(|e| e.into_inner()).iter().find(|p| p.id == id).cloned()
}

pub fn active_packages(cache: &PackageCache) -> Vec<Package> {
    cache.read().unwrap_or_else(|e| e.into_inner()).iter().filter(|p| p.active).cloned().collect()
}

/// Aturan isi paket (sama dengan CHECK di tabel packages, supaya pesan errornya jelas).
pub fn validate_package(p: &Package) -> Result<(), &'static str> {
    let id_ok = (2..=30).contains(&p.id.len()) && p.id.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-');
    if !id_ok {
        return Err("ID paket hanya huruf kecil, angka, dan tanda minus (2-30 karakter).");
    }
    if p.name.trim().is_empty() || p.name.chars().count() > 40 {
        return Err("Nama paket wajib diisi (maks 40 karakter).");
    }
    if !(1..=100_000).contains(&p.credits) {
        return Err("Jumlah kredit harus 1 sampai 100.000.");
    }
    if !(1_000..=100_000_000).contains(&p.price_idr) {
        return Err("Harga harus antara Rp1.000 dan Rp100.000.000.");
    }
    if !(1..=3650).contains(&p.days) {
        return Err("Masa berlaku harus 1 sampai 3.650 hari.");
    }
    if p.tagline.chars().count() > 80 {
        return Err("Tagline maks 80 karakter.");
    }
    Ok(())
}

/// Bonus sekali untuk pembeli lewat Member Area: 5 klip video dan 5 gambar, dihitung terpisah.
pub const MEMBER_BONUS_VIDEOS: i32 = 5;
pub const MEMBER_BONUS_IMAGES: i32 = 5;
/// Biaya kredit kita per permintaan.
pub const SCENE_CREDITS: i32 = 1;
pub const PHOTO_CREDITS: i32 = 1;

/// Jenis pemakaian kredit. Menentukan jatah mana yang boleh dipotong.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Scope {
    Video,
    Image,
}


#[derive(Serialize, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Balance {
    /// Semua jatah yang masih bisa dipakai.
    pub total: i64,
    /// Yang bisa dipakai untuk video (kredit paket + jatah video Member Area).
    pub video: i64,
    /// Yang bisa dipakai untuk gambar (kredit paket + jatah gambar Member Area).
    pub image: i64,
    /// Sisa bonus Member Area per jenis (untuk ditampilkan).
    pub member_video: i64,
    pub member_image: i64,
    /// Tanggal kedaluwarsa terdekat dari jatah yang masih tersisa.
    pub next_expiry: Option<DateTime<Utc>>,
    pub expiring_amount: i64,
}

impl Balance {
    /// Bentuk yang dikirim ke frontend (`credits` di /auth/me dan respons generate).
    pub fn to_json(&self) -> serde_json::Value {
        serde_json::json!({
            "balance": self.total,
            "video": self.video,
            "image": self.image,
            "memberVideo": self.member_video,
            "memberImage": self.member_image,
            "nextExpiry": self.next_expiry,
            "expiringAmount": self.expiring_amount,
        })
    }
}

pub async fn balance(db: &PgPool, user_id: i64) -> Result<Balance, sqlx::Error> {
    // Satu kali jalan ke database: semua angka dihitung dari jatah aktif yang sama.
    type Row = (i64, i64, i64, i64, i64, Option<DateTime<Utc>>, i64);
    let r: Row = sqlx::query_as(
        "WITH g AS (SELECT remaining, scope, source, expires_at FROM credit_grants \
                    WHERE user_id = $1 AND remaining > 0 AND (expires_at IS NULL OR expires_at > now())) \
         SELECT COALESCE(SUM(remaining), 0)::BIGINT, \
                COALESCE(SUM(remaining), 0)::BIGINT, \
                COALESCE(SUM(remaining), 0)::BIGINT, \
                COALESCE(SUM(remaining) FILTER (WHERE source = 'member_bonus' AND scope = 'video'), 0)::BIGINT, \
                COALESCE(SUM(remaining) FILTER (WHERE source = 'member_bonus' AND scope = 'image'), 0)::BIGINT, \
                MIN(expires_at), \
                COALESCE(SUM(remaining) FILTER (WHERE expires_at = (SELECT MIN(expires_at) FROM g)), 0)::BIGINT \
         FROM g",
    )
    .bind(user_id)
    .fetch_one(db)
    .await?;
    Ok(Balance { total: r.0, video: r.1, image: r.2, member_video: r.3, member_image: r.4, next_expiry: r.5, expiring_amount: r.6 })
}

/// Akses ke alat (prompt & generate): pembeli Member Area, admin, atau pernah membeli paket.
pub async fn has_access(db: &PgPool, user: &User) -> Result<bool, sqlx::Error> {
    if user.member_area_buyer || user.is_admin {
        return Ok(true);
    }
    sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM orders WHERE user_id = $1 AND status = 'paid')")
        .bind(user.id)
        .fetch_one(db)
        .await
}

pub fn no_credits(scope: Scope) -> AppError {
    let msg = match scope {
        Scope::Video => "Kredit habis. Beli paket kredit untuk lanjut generate.",
        Scope::Image => "Kredit habis. Beli paket kredit untuk lanjut generate.",
    };
    AppError::new(axum::http::StatusCode::PAYMENT_REQUIRED, msg).code("no_credits")
}

/// Potong `amount` kredit untuk jenis `scope` di dalam transaksi. Gagal = no_credits (transaksi tidak berubah bila di-rollback).
pub async fn spend(tx: &mut Transaction<'_, Postgres>, user_id: i64, scope: Scope, amount: i32, reference: &str, note: &str) -> ApiResult<()> {
    if amount <= 0 {
        return Ok(());
    }
    let grants: Vec<(i64, i32)> = sqlx::query_as(
        "SELECT id, remaining FROM credit_grants \
         WHERE user_id = $1 AND remaining > 0 AND (expires_at IS NULL OR expires_at > now()) \
         ORDER BY expires_at ASC NULLS LAST, id ASC FOR UPDATE",
    )
    .bind(user_id)
    .fetch_all(&mut **tx)
    .await?;
    let available: i64 = grants.iter().map(|g| g.1 as i64).sum();
    if available < amount as i64 {
        return Err(no_credits(scope));
    }
    let mut left = amount;
    for (grant_id, remaining) in grants {
        if left == 0 {
            break;
        }
        let take = left.min(remaining);
        sqlx::query("UPDATE credit_grants SET remaining = remaining - $1 WHERE id = $2").bind(take).bind(grant_id).execute(&mut **tx).await?;
        sqlx::query("INSERT INTO credit_ledger (user_id, grant_id, delta, reason, ref, note) VALUES ($1, $2, $3, 'spend', $4, $5)")
            .bind(user_id)
            .bind(grant_id)
            .bind(-take)
            .bind(reference)
            .bind(note)
            .execute(&mut **tx)
            .await?;
        left -= take;
    }
    Ok(())
}

/// Kembalikan semua kredit yang dipotong untuk `reference` (sekali saja: dijaga oleh pemanggil).
pub async fn refund(tx: &mut Transaction<'_, Postgres>, user_id: i64, reference: &str, note: &str) -> Result<i64, sqlx::Error> {
    let spent: Vec<(Option<i64>, i32)> =
        sqlx::query_as("SELECT grant_id, delta FROM credit_ledger WHERE user_id = $1 AND ref = $2 AND reason = 'spend'")
            .bind(user_id)
            .bind(reference)
            .fetch_all(&mut **tx)
            .await?;
    let mut total = 0i64;
    for (grant_id, delta) in spent {
        let amount = -delta;
        if amount <= 0 {
            continue;
        }
        if let Some(gid) = grant_id {
            sqlx::query("UPDATE credit_grants SET remaining = LEAST(amount, remaining + $1) WHERE id = $2")
                .bind(amount)
                .bind(gid)
                .execute(&mut **tx)
                .await?;
        }
        sqlx::query("INSERT INTO credit_ledger (user_id, grant_id, delta, reason, ref, note) VALUES ($1, $2, $3, 'refund', $4, $5)")
            .bind(user_id)
            .bind(grant_id)
            .bind(amount)
            .bind(reference)
            .bind(note)
            .execute(&mut **tx)
            .await?;
        total += amount as i64;
    }
    Ok(total)
}

/// Jatah dari pesanan lunas: kredit = yang tercatat di pesanan (bukan harga paket terbaru).
pub struct PackageGrant<'a> {
    pub package_id: &'a str,
    pub name: &'a str,
    pub credits: i32,
    pub days: i32,
}

/// Tambah jatah dari paket yang sudah dibayar (idempoten per pesanan lewat indeks unik order_id).
pub async fn grant_package(tx: &mut Transaction<'_, Postgres>, user_id: i64, order_id: &str, pkg: &PackageGrant<'_>) -> Result<bool, sqlx::Error> {
    let grant_id: Option<i64> = sqlx::query_scalar(
        "INSERT INTO credit_grants (user_id, source, package_id, order_id, amount, remaining, expires_at) \
         VALUES ($1, 'package', $2, $3, $4, $4, now() + make_interval(days => $5)) \
         ON CONFLICT (order_id) WHERE order_id IS NOT NULL DO NOTHING RETURNING id",
    )
    .bind(user_id)
    .bind(pkg.package_id)
    .bind(order_id)
    .bind(pkg.credits)
    .bind(pkg.days)
    .fetch_optional(&mut **tx)
    .await?;
    if let Some(gid) = grant_id {
        sqlx::query("INSERT INTO credit_ledger (user_id, grant_id, delta, reason, ref, note) VALUES ($1, $2, $3, 'grant', $4, $5)")
            .bind(user_id)
            .bind(gid)
            .bind(pkg.credits)
            .bind(order_id)
            .bind(format!("Paket {}", pkg.name))
            .execute(&mut **tx)
            .await?;
    }
    Ok(grant_id.is_some())
}

/// Kredit dari produk VideoJualan di dalam paket akbaralatas.com: isi & masa berlaku = paket `pkg` (tabel packages), dihitung
/// sejak pertama kali dibuka. Sekali per baris pesanan (indeks unik member_ref), siapa pun yang membukanya.
pub async fn grant_member_package(db: &PgPool, user_id: i64, member_ref: &str, pkg: &Package) -> Result<bool, sqlx::Error> {
    let added: i64 = sqlx::query_scalar(
        "WITH added AS ( \
             INSERT INTO credit_grants (user_id, source, package_id, member_ref, amount, remaining, expires_at) \
             VALUES ($1, 'package', $2, $3, $4, $4, now() + make_interval(days => $5)) \
             ON CONFLICT (member_ref) WHERE member_ref IS NOT NULL DO NOTHING RETURNING id), \
         logged AS ( \
             INSERT INTO credit_ledger (user_id, grant_id, delta, reason, ref, note) \
             SELECT $1, id, $4, 'grant', $3, $6 FROM added RETURNING 1) \
         SELECT COUNT(*) FROM logged",
    )
    .bind(user_id)
    .bind(&pkg.id)
    .bind(member_ref)
    .bind(pkg.credits)
    .bind(pkg.days)
    .bind(format!("Paket {} dari akbaralatas.com", pkg.name))
    .fetch_one(db)
    .await?;
    Ok(added > 0)
}

/// Bonus pembeli Member Area: 5 klip video + 5 gambar, sekali seumur akun (dijaga indeks unik per jenis).
pub async fn grant_member_bonus(db: &PgPool, user_id: i64) -> Result<bool, sqlx::Error> {
    let mut tx = db.begin().await?;
    sqlx::query("UPDATE users SET member_area_buyer = TRUE, member_checked_at = now(), updated_at = now() WHERE id = $1")
        .bind(user_id)
        .execute(&mut *tx)
        .await?;
    let added: i64 = sqlx::query_scalar(
        "WITH added AS ( \
             INSERT INTO credit_grants (user_id, source, scope, amount, remaining) \
             VALUES ($1, 'member_bonus', 'video', $2, $2), ($1, 'member_bonus', 'image', $3, $3) \
             ON CONFLICT (user_id, scope) WHERE source = 'member_bonus' DO NOTHING \
             RETURNING id, scope, amount), \
         logged AS ( \
             INSERT INTO credit_ledger (user_id, grant_id, delta, reason, ref, note) \
             SELECT $1, id, amount, 'grant', 'member_bonus', \
                    CASE scope WHEN 'video' THEN 'Bonus pembeli Member Area (' || amount || ' klip video)' \
                               ELSE 'Bonus pembeli Member Area (' || amount || ' gambar)' END \
             FROM added RETURNING 1) \
         SELECT COUNT(*) FROM logged",
    )
    .bind(user_id)
    .bind(MEMBER_BONUS_VIDEOS)
    .bind(MEMBER_BONUS_IMAGES)
    .fetch_one(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(added > 0)
}
