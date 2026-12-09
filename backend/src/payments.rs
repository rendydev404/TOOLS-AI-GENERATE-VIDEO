//! Paket kredit & pembayaran Midtrans Core API dengan tampilan bayar sendiri (sama dengan Member Area akbaralatas.com).
//! Alur: POST /api/orders {packageId, method} -> /v2/charge -> halaman Kredit menampilkan QRIS / nomor VA
//! -> Midtrans memanggil /api/payments/midtrans/notify
//! -> tanda tangan dicek, lalu status DICEK ULANG langsung ke API Midtrans (notifikasi mentah tidak dipercaya)
//! -> lunas = kredit masuk (sekali per pesanan).
use crate::auth::CurrentUser;
use crate::credits::{self, PackageGrant, MEMBER_BONUS_IMAGES, MEMBER_BONUS_VIDEOS};
use crate::error::{ApiResult, AppError};
use crate::state::AppState;
use crate::config::{PaymentMethod, PAYMENT_METHODS};
use crate::mail;
use crate::midtrans::{self, PayInfo};
use crate::util::{ct_eq, random_hex, sha512_hex};
use axum::body::Body;
use axum::extract::{Path, State};
use axum::http::{header, StatusCode};
use axum::response::Response;
use axum::Json;
use serde::Deserialize;
use serde_json::{json, Value};
use std::time::Duration;

pub async fn public_config(State(state): State<AppState>) -> Json<Value> {
    Json(json!({
        "ok": true,
        "packages": credits::active_packages(&state.packages),
        "memberBonusVideos": MEMBER_BONUS_VIDEOS,
        "memberBonusImages": MEMBER_BONUS_IMAGES,
        "sceneCredits": credits::SCENE_CREDITS,
        "photoCredits": credits::PHOTO_CREDITS,
        "freeAssetImagesPerDay": state.cfg.free_asset_images_per_day,
        "googleEnabled": state.cfg.google.is_some(),
        "paymentsEnabled": state.cfg.midtrans.is_some() || state.cfg.dev_mode,
        "devPayments": state.cfg.midtrans.is_none() && state.cfg.dev_mode,
        "generateEnabled": state.cfg.generate_enabled(),
        "paymentMethods": state.cfg.payment_methods,
        "metaPixelIds": state.tracking.read().unwrap_or_else(|e| e.into_inner()).active_pixel_ids(),
    }))
}

#[derive(sqlx::FromRow, Debug)]
struct OrderRow {
    id: String,
    user_id: i64,
    package_id: String,
    credits: i32,
    amount_idr: i32,
    status: String,
    redirect_url: Option<String>,
    pay_method: Option<String>,
    pay_info: Option<sqlx::types::Json<PayInfo>>,
    charge_id: Option<String>,
    charge_attempt: i32,
    paid_at: Option<chrono::DateTime<chrono::Utc>>,
    created_at: chrono::DateTime<chrono::Utc>,
}

const ORDER_COLUMNS: &str =
    "id, user_id, package_id, credits, amount_idr, status, redirect_url, pay_method, pay_info, charge_id, charge_attempt, paid_at, created_at";

/// Kode QRIS bisa dibuat ulang paling banyak sekian kali per pesanan (QRIS Midtrans berlaku 15 menit).
const MAX_CHARGE_ATTEMPTS: i32 = 30;

impl OrderRow {
    /// order_id transaksi Midtrans yang sedang berlaku.
    fn current_charge(&self) -> &str {
        self.charge_id.as_deref().unwrap_or(&self.id)
    }
    fn method(&self) -> Option<PaymentMethod> {
        let id = self.pay_method.as_deref()?;
        PAYMENT_METHODS.iter().copied().find(|m| m.id == id)
    }
}

fn nonempty(s: &str) -> Option<&str> {
    (!s.is_empty()).then_some(s)
}

fn order_json(o: &OrderRow) -> Value {
    // Instruksi bayar hanya selama menunggu. Alamat gambar QRIS asli tidak pernah dikirim ke browser.
    let payment = match (o.method(), &o.pay_info) {
        (Some(m), Some(info)) if o.status == "pending" => json!({
            "method": m.id,
            "name": m.name,
            "kind": match m.id { "qris" => "qris", "mandiri" => "bill", _ => "va" },
            "vaNumber": nonempty(&info.va_number),
            "billerCode": nonempty(&info.biller_code),
            "billKey": nonempty(&info.bill_key),
            "qrPath": (!info.qr_url.is_empty()).then(|| format!("/orders/{}/qr?v={}", urlencoding::encode(&o.id), o.charge_attempt)),
            "expiry": info.expiry,
        }),
        _ => Value::Null,
    };
    json!({
        "id": o.id,
        "packageId": o.package_id,
        "credits": o.credits,
        "amountIdr": o.amount_idr,
        "status": o.status,
        "redirectUrl": o.redirect_url,
        "paymentMethod": o.pay_method,
        "payment": payment,
        "paidAt": o.paid_at,
        "createdAt": o.created_at,
    })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateOrder {
    package_id: String,
    #[serde(default)]
    method: String,
}

pub async fn create_order(State(state): State<AppState>, CurrentUser(user): CurrentUser, Json(b): Json<CreateOrder>) -> ApiResult<Json<Value>> {
    let pkg = credits::find_package(&state.packages, &b.package_id)
        .filter(|p| p.active)
        .ok_or_else(|| AppError::bad_request("Paket tidak dikenal."))?;
    let method = state
        .cfg
        .payment_methods
        .iter()
        .copied()
        .find(|m| m.id == b.method)
        .ok_or_else(|| AppError::bad_request("Pilih metode pembayaran."))?;
    if !state.limiter.check(&format!("order:{}", user.id), 10, Duration::from_secs(600)) {
        return Err(AppError::too_many("Terlalu banyak pesanan. Tunggu sebentar."));
    }
    if state.cfg.midtrans.is_none() && !state.cfg.dev_mode {
        return Err(AppError::unavailable("Pembayaran belum dibuka. Hubungi admin."));
    }
    let order_id = format!("UGC-{}-{}", chrono::Utc::now().format("%y%m%d"), random_hex(5).to_uppercase());
    sqlx::query("INSERT INTO orders (id, user_id, package_id, credits, amount_idr, pay_method) VALUES ($1, $2, $3, $4, $5, $6)")
        .bind(&order_id)
        .bind(user.id)
        .bind(&pkg.id)
        .bind(pkg.credits)
        .bind(pkg.price_idr)
        .bind(method.id)
        .execute(&state.db)
        .await?;

    let Some(mt) = state.cfg.midtrans.clone() else {
        // Mode pengembangan tanpa Midtrans: tombol "bayar pura-pura" di halaman Kredit.
        let url = format!("/kredit?order={order_id}&dev=1");
        sqlx::query("UPDATE orders SET redirect_url = $1 WHERE id = $2").bind(&url).bind(&order_id).execute(&state.db).await?;
        return Ok(Json(json!({ "ok": true, "orderId": order_id, "dev": true })));
    };

    let item_name = format!("Paket {} - {} kredit UGC Marketing", pkg.name, pkg.credits);
    let buyer_name = if user.name.trim().is_empty() { user.email.split('@').next().unwrap_or("Pembeli") } else { user.name.trim() };
    let req = midtrans::ChargeRequest {
        charge_id: &order_id,
        amount: pkg.price_idr,
        item_id: &pkg.id,
        item_name: &item_name,
        buyer_name,
        buyer_email: &user.email,
        method,
    };
    match midtrans::charge(&state.http, &mt, &req).await {
        Ok(info) => {
            sqlx::query("UPDATE orders SET pay_info = $1, charge_id = $2, updated_at = now() WHERE id = $2")
                .bind(sqlx::types::Json(&info))
                .bind(&order_id)
                .execute(&state.db)
                .await?;
        }
        Err(err) => {
            sqlx::query("UPDATE orders SET status = 'failed', updated_at = now() WHERE id = $1").bind(&order_id).execute(&state.db).await?;
            return Err(err);
        }
    }
    Ok(Json(json!({ "ok": true, "orderId": order_id })))
}

async fn load_order(state: &AppState, id: &str) -> Result<Option<OrderRow>, sqlx::Error> {
    sqlx::query_as::<_, OrderRow>(sqlx::AssertSqlSafe(format!("SELECT {ORDER_COLUMNS} FROM orders WHERE id = $1")))
        .bind(id)
        .fetch_optional(&state.db)
        .await
}

async fn load_own_order(state: &AppState, user_id: i64, id: &str) -> ApiResult<OrderRow> {
    load_order(state, id).await?.filter(|o| o.user_id == user_id).ok_or_else(|| AppError::not_found("Pesanan tidak ditemukan."))
}

/// Pesanan yang masih menunggu: cek status ke Midtrans (paling sering tiap 8 detik per pesanan), lalu buat kode bayar
/// baru bila kode lama habis (QRIS 15 menit) supaya pembeli yang kembali tidak melihat QR mati.
async fn refresh_pending(state: &AppState, mut order: OrderRow) -> ApiResult<OrderRow> {
    let Some(mt) = state.cfg.midtrans.clone() else { return Ok(order) };
    if state.limiter.check(&format!("mt-status:{}", order.id), 1, Duration::from_secs(8)) {
        let current = order.current_charge().to_string();
        if let Err(err) = sync_charge(state, &order, &current).await {
            tracing::warn!(error = ?err.message, order = %order.id, "cek status Midtrans gagal");
        }
        order = load_order(state, &order.id).await?.ok_or_else(AppError::internal)?;
    }
    let expired_code = order.pay_info.as_ref().and_then(|i| i.expiry).is_some_and(|t| t <= chrono::Utc::now() + chrono::Duration::seconds(60));
    let young = chrono::Utc::now() - order.created_at < chrono::Duration::hours(23);
    if order.status != "pending" || !expired_code || !young || order.charge_attempt >= MAX_CHARGE_ATTEMPTS {
        return Ok(order);
    }
    let Some(method) = order.method() else { return Ok(order) };
    // Klaim nomor kode berikutnya dulu supaya dua permintaan bersamaan tidak membuat dua kode.
    let claimed: Option<i32> = sqlx::query_scalar(
        "UPDATE orders SET charge_attempt = charge_attempt + 1, updated_at = now() \
         WHERE id = $1 AND status = 'pending' AND charge_attempt = $2 RETURNING charge_attempt",
    )
    .bind(&order.id)
    .bind(order.charge_attempt)
    .fetch_optional(&state.db)
    .await?;
    let Some(attempt) = claimed else { return Ok(load_order(state, &order.id).await?.unwrap_or(order)) };
    let charge_id = format!("{}-R{attempt}", order.id);
    let pkg_name = credits::find_package(&state.packages, &order.package_id).map(|p| p.name).unwrap_or_else(|| order.package_id.clone());
    let item_name = format!("Paket {} - {} kredit UGC Marketing", pkg_name, order.credits);
    let email: Option<(String, String)> = sqlx::query_as("SELECT name, email FROM users WHERE id = $1").bind(order.user_id).fetch_optional(&state.db).await?;
    let (name, email) = email.unwrap_or_default();
    let buyer_name = if name.trim().is_empty() { email.split('@').next().unwrap_or("Pembeli").to_string() } else { name.trim().to_string() };
    let req = midtrans::ChargeRequest {
        charge_id: &charge_id,
        amount: order.amount_idr,
        item_id: &order.package_id,
        item_name: &item_name,
        buyer_name: &buyer_name,
        buyer_email: &email,
        method,
    };
    match midtrans::charge(&state.http, &mt, &req).await {
        Ok(info) => {
            // Pesanan bisa lunas selama charge berjalan: hanya ganti kode kalau masih menunggu.
            sqlx::query("UPDATE orders SET pay_info = $1, charge_id = $2, updated_at = now() WHERE id = $3 AND status = 'pending'")
                .bind(sqlx::types::Json(&info))
                .bind(&charge_id)
                .bind(&order.id)
                .execute(&state.db)
                .await?;
            tracing::info!(order = %order.id, method = method.id, attempt, "kode bayar habis, dibuat ulang");
        }
        Err(err) => tracing::warn!(error = ?err.message, order = %order.id, "kode bayar baru gagal dibuat"),
    }
    Ok(load_order(state, &order.id).await?.unwrap_or(order))
}

pub async fn get_order(State(state): State<AppState>, CurrentUser(user): CurrentUser, Path(id): Path<String>) -> ApiResult<Json<Value>> {
    let mut order = load_own_order(&state, user.id, &id).await?;
    if order.status == "pending" {
        order = refresh_pending(&state, order).await?;
    }
    let balance = credits::balance(&state.db, user.id).await?;
    Ok(Json(json!({ "ok": true, "order": order_json(&order), "balance": balance.total, "credits": balance.to_json() })))
}

/// Gambar QRIS pesanan, diambil dari Midtrans lewat server kita (hanya pemilik pesanan, hanya selama menunggu).
pub async fn order_qr(State(state): State<AppState>, CurrentUser(user): CurrentUser, Path(id): Path<String>) -> ApiResult<Response> {
    if !state.limiter.check(&format!("qr:{}", user.id), 60, Duration::from_secs(60)) {
        return Err(AppError::too_many("Terlalu sering. Tunggu sebentar."));
    }
    let order = load_own_order(&state, user.id, &id).await?;
    let (Some(mt), Some(info)) = (state.cfg.midtrans.clone(), order.pay_info.as_ref().filter(|i| !i.qr_url.is_empty())) else {
        return Err(AppError::not_found("Kode QR tidak ada."));
    };
    if order.status != "pending" {
        return Err(AppError::not_found("Kode QR tidak ada."));
    }
    let Some((mime, bytes)) = midtrans::fetch_qr(&state.http, &mt, &info.qr_url).await else {
        return Err(AppError::new(StatusCode::BAD_GATEWAY, "Kode QR belum bisa diambil. Muat ulang sebentar lagi.").retryable());
    };
    let mime = if mime.starts_with("image/") { mime } else { "image/png".to_string() };
    Response::builder()
        .header(header::CONTENT_TYPE, mime)
        .header(header::CACHE_CONTROL, "private, max-age=60")
        .header("x-content-type-options", "nosniff")
        .body(Body::from(bytes))
        .map_err(|_| AppError::internal())
}

pub async fn list_orders(State(state): State<AppState>, CurrentUser(user): CurrentUser) -> ApiResult<Json<Value>> {
    let rows = sqlx::query_as::<_, OrderRow>(sqlx::AssertSqlSafe(format!(
        "SELECT {ORDER_COLUMNS} FROM orders WHERE user_id = $1 ORDER BY created_at DESC, id DESC LIMIT 20"
    )))
    .bind(user.id)
    .fetch_all(&state.db)
    .await?;
    Ok(Json(json!({ "ok": true, "orders": rows.iter().map(order_json).collect::<Vec<_>>() })))
}

/// Riwayat & saldo kredit.
pub async fn credit_history(State(state): State<AppState>, CurrentUser(user): CurrentUser) -> ApiResult<Json<Value>> {
    let balance = credits::balance(&state.db, user.id).await?;
    let ledger: Vec<(i64, i32, String, String, chrono::DateTime<chrono::Utc>)> = sqlx::query_as(
        "SELECT id, delta, reason, note, created_at FROM credit_ledger WHERE user_id = $1 ORDER BY id DESC LIMIT 50",
    )
    .bind(user.id)
    .fetch_all(&state.db)
    .await?;
    let grants: Vec<(String, Option<String>, i32, i32, Option<chrono::DateTime<chrono::Utc>>)> = sqlx::query_as(
        "SELECT source, scope, amount, remaining, expires_at FROM credit_grants \
         WHERE user_id = $1 AND remaining > 0 AND (expires_at IS NULL OR expires_at > now()) ORDER BY expires_at ASC NULLS LAST, id",
    )
    .bind(user.id)
    .fetch_all(&state.db)
    .await?;
    Ok(Json(json!({
        "ok": true,
        "balance": balance,
        "grants": grants.iter().map(|g| json!({ "source": g.0, "scope": g.1, "amount": g.2, "remaining": g.3, "expiresAt": g.4 })).collect::<Vec<_>>(),
        "history": ledger.iter().map(|l| json!({ "id": l.0, "delta": l.1, "reason": l.2, "note": l.3, "at": l.4 })).collect::<Vec<_>>(),
    })))
}

/// Status transaksi dari Midtrans -> keputusan untuk pesanan kita.
pub fn decide_status(transaction_status: &str, fraud_status: Option<&str>) -> Option<&'static str> {
    match transaction_status {
        "settlement" => Some("paid"),
        "capture" => match fraud_status {
            Some("accept") | None => Some("paid"),
            _ => None, // "challenge": tunggu keputusan berikutnya
        },
        "expire" => Some("expired"),
        "cancel" => Some("cancelled"),
        "deny" | "failure" => Some("failed"),
        _ => None, // "pending" dll.
    }
}

/// Tandai lunas & tambahkan kredit (idempoten).
pub async fn mark_paid(state: &AppState, order_id: &str, payment_type: Option<&str>) -> ApiResult<bool> {
    let mut tx = state.db.begin().await?;
    let row: Option<(i64, String, i32)> = sqlx::query_as(
        "UPDATE orders SET status = 'paid', paid_at = now(), payment_type = $2, updated_at = now() \
         WHERE id = $1 AND status IN ('pending', 'expired', 'failed', 'cancelled') RETURNING user_id, package_id, credits",
    )
    .bind(order_id)
    .bind(payment_type)
    .fetch_optional(&mut *tx)
    .await?;
    let Some((user_id, package_id, order_credits)) = row else {
        tx.rollback().await?;
        return Ok(false);
    };
    // Kredit sesuai yang tercatat di pesanan; nama & masa berlaku dari paket (bawaan 30 hari bila paket sudah dihapus).
    let pkg = credits::find_package(&state.packages, &package_id);
    let grant = PackageGrant {
        package_id: &package_id,
        name: pkg.as_ref().map(|p| p.name.as_str()).unwrap_or(&package_id),
        credits: order_credits,
        days: pkg.as_ref().map(|p| p.days).unwrap_or(30),
    };
    credits::grant_package(&mut tx, user_id, order_id, &grant).await?;
    tx.commit().await?;
    tracing::info!(order_id, user_id, credits = order_credits, "paket lunas, kredit ditambahkan");
    // Email bukti pembelian ke pembeli + notifikasi ke admin (sekali, karena hanya transisi ke "paid" yang sampai sini).
    if let Err(err) = send_paid_emails(state, order_id).await {
        tracing::warn!(error = %err, order_id, "email pesanan lunas gagal disiapkan");
    }
    Ok(true)
}

fn rupiah(n: i64) -> String {
    let s = n.abs().to_string();
    let mut out = String::new();
    for (i, c) in s.chars().enumerate() {
        if i > 0 && (s.len() - i) % 3 == 0 {
            out.push('.');
        }
        out.push(c);
    }
    format!("{}Rp{out}", if n < 0 { "-" } else { "" })
}

fn tanggal_wib(t: chrono::DateTime<chrono::Utc>) -> String {
    const BULAN: [&str; 12] = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
    let w = t.with_timezone(&chrono::FixedOffset::east_opt(7 * 3600).expect("WIB"));
    use chrono::Datelike;
    format!("{} {} {}", w.day(), BULAN[w.month0() as usize], w.year())
}

pub struct PaidEmail<'a> {
    pub app_url: &'a str,
    pub hello: &'a str,
    pub package: &'a str,
    pub credits: i32,
    pub valid: Option<&'a str>,
    pub summary: Vec<(String, String)>,
}

/// Isi email "Pembayaran berhasil" untuk pembeli.
pub fn paid_email(p: &PaidEmail) -> mail::Email {
    mail::Email {
        heading: "Pembayaran berhasil".into(),
        preheader: format!("{} kredit sudah masuk ke akunmu. Yuk langsung bikin video.", p.credits),
        lines: vec![
            format!("{}, pembayaranmu sudah kami terima. Makasih sudah beli Paket {}!", p.hello, p.package),
            format!(
                "{} kredit sudah masuk ke akun UGC Marketing kamu{}. 1 kredit = 1 video AI, atau tukar jadi foto produk ala studio.",
                p.credits,
                p.valid.map(|v| format!(" dan berlaku sampai {v}")).unwrap_or_default()
            ),
        ],
        summary: p.summary.clone(),
        buttons: vec![("Mulai bikin video".into(), format!("{}/mulai", p.app_url)), ("Lihat saldo kredit".into(), format!("{}/kredit", p.app_url))],
        note: "Email ini masuk folder Spam? Klik \"Bukan spam\" supaya email berikutnya masuk Inbox. Ada kendala? Balas email ini atau chat WhatsApp kami di 0821-2638-792.".into(),
    }
}

/// Email "Pembayaran berhasil" ke pembeli dan "Penjualan baru" ke admin (gaya sama dengan akbaralatas.com).
async fn send_paid_emails(state: &AppState, order_id: &str) -> Result<(), sqlx::Error> {
    type Row = (String, String, String, i32, i32, Option<String>, Option<String>, Option<chrono::DateTime<chrono::Utc>>);
    let row: Option<Row> = sqlx::query_as(
        "SELECT u.email, u.name, o.package_id, o.credits, o.amount_idr, o.pay_method, o.payment_type, g.expires_at          FROM orders o JOIN users u ON u.id = o.user_id LEFT JOIN credit_grants g ON g.order_id = o.id WHERE o.id = $1",
    )
    .bind(order_id)
    .fetch_optional(&state.db)
    .await?;
    let Some((email, name, package_id, order_credits, amount, pay_method, payment_type, expires)) = row else { return Ok(()) };
    let pkg_name = credits::find_package(&state.packages, &package_id).map(|p| p.name).unwrap_or_else(|| package_id.clone());
    let method = pay_method
        .as_deref()
        .and_then(|m| PAYMENT_METHODS.iter().find(|p| p.id == m).map(|p| p.name.to_string()))
        .or(payment_type)
        .unwrap_or_else(|| "-".into());
    let hello = if name.trim().is_empty() { "Halo".to_string() } else { format!("Halo {}", name.trim()) };
    let valid = expires.map(tanggal_wib);
    let mut summary = vec![
        ("Paket".to_string(), format!("Paket {pkg_name}")),
        ("Kredit".to_string(), format!("{order_credits} video AI")),
        ("Metode bayar".to_string(), method.clone()),
        ("Total bayar".to_string(), rupiah(amount as i64)),
        ("No. pesanan".to_string(), order_id.to_string()),
    ];
    if let Some(v) = &valid {
        summary.push(("Kredit berlaku sampai".to_string(), v.clone()));
    }
    let app = &state.cfg.app_url;
    let buyer = PaidEmail { app_url: app, hello: &hello, package: &pkg_name, credits: order_credits, valid: valid.as_deref(), summary };
    mail::send_bg(state, email.clone(), format!("Pembayaran berhasil: Paket {pkg_name} — pesanan {order_id}"), paid_email(&buyer));
    if let Some(admin) = state.cfg.notify_email.clone() {
        mail::send_bg(
            state,
            admin,
            format!("Penjualan baru UGC: Paket {pkg_name} {}", rupiah(amount as i64)),
            mail::Email {
                heading: "Ada pesanan UGC Marketing lunas".into(),
                lines: vec![
                    format!("Paket {pkg_name} ({order_credits} kredit) — {}", rupiah(amount as i64)),
                    format!("Pembeli: {} · {email}", if name.trim().is_empty() { "-" } else { name.trim() }),
                    format!("Pesanan: {order_id} · {method}"),
                    "Kredit sudah masuk otomatis ke akun pembeli.".into(),
                ],
                buttons: vec![("Buka dashboard admin".into(), format!("{app}/admin/pesanan"))],
                ..Default::default()
            },
        );
    }
    Ok(())
}

async fn set_status(state: &AppState, order_id: &str, status: &str) -> ApiResult<()> {
    sqlx::query("UPDATE orders SET status = $2, updated_at = now() WHERE id = $1 AND status = 'pending'")
        .bind(order_id)
        .bind(status)
        .execute(&state.db)
        .await?;
    Ok(())
}

/// Ambil status resmi satu transaksi (`charge_id`) dari Midtrans lalu terapkan ke pesanan.
/// Transaksi mana pun yang lunas melunasi pesanan (pembeli bisa membayar kode lama); status lain hanya dari kode
/// yang sedang berlaku. Kode yang habis tidak membuat pesanan kedaluwarsa: kode baru dibuat saat halaman dibuka lagi,
/// dan pesanan baru kedaluwarsa setelah 1 hari (pembersihan berkala).
async fn sync_charge(state: &AppState, order: &OrderRow, charge_id: &str) -> ApiResult<()> {
    let mt = state.cfg.midtrans.clone().ok_or_else(AppError::internal)?;
    let Some(data) = midtrans::status(&state.http, &mt, charge_id).await? else { return Ok(()) };
    let txn = data["transaction_status"].as_str().unwrap_or_default();
    // Nominal wajib sama dengan harga paket (cegah pesanan dibayar dengan nominal lain).
    let gross = data["gross_amount"].as_str().and_then(|g| g.parse::<f64>().ok()).unwrap_or(-1.0);
    if (gross - order.amount_idr as f64).abs() > 0.5 {
        tracing::error!(order = %order.id, charge_id, gross, expected = order.amount_idr, "nominal Midtrans tidak cocok, diabaikan");
        return Ok(());
    }
    match decide_status(txn, data["fraud_status"].as_str()) {
        Some("paid") => {
            mark_paid(state, &order.id, data["payment_type"].as_str()).await?;
        }
        Some("expired") => {}
        Some(other) if charge_id == order.current_charge() => set_status(state, &order.id, other).await?,
        _ => {}
    }
    Ok(())
}

/// Akun Midtrans dipakai bersama akbaralatas.com dan Notification URL-nya mengarah ke sana, jadi notifikasi pesanan UGC
/// bisa tidak pernah sampai. Pesanan yang menunggu dicek sendiri tiap 2 menit supaya pembayaran tetap masuk walau
/// pembeli sudah menutup halaman (mis. bayar VA belakangan).
pub async fn reconcile_loop(state: AppState) {
    if state.cfg.midtrans.is_none() {
        return;
    }
    let mut tick = tokio::time::interval(Duration::from_secs(120));
    loop {
        tick.tick().await;
        let rows = sqlx::query_as::<_, OrderRow>(sqlx::AssertSqlSafe(format!(
            "SELECT {ORDER_COLUMNS} FROM orders WHERE status = 'pending' AND charge_id IS NOT NULL              AND created_at > now() - interval '25 hours' ORDER BY created_at LIMIT 200"
        )))
        .fetch_all(&state.db)
        .await;
        let rows = match rows {
            Ok(r) => r,
            Err(err) => {
                tracing::warn!(error = %err, "cek pesanan menunggu gagal");
                continue;
            }
        };
        for order in rows {
            let charge = order.current_charge().to_string();
            if let Err(err) = sync_charge(&state, &order, &charge).await {
                tracing::warn!(error = ?err.message, order = %order.id, "cek status Midtrans berkala gagal");
            }
        }
    }
}

/// Notifikasi HTTP dari Midtrans. Selalu jawab 200 bila tanda tangan valid, supaya Midtrans tidak mengulang terus.
pub async fn midtrans_notify(State(state): State<AppState>, Json(n): Json<Value>) -> ApiResult<Json<Value>> {
    let Some(mt) = state.cfg.midtrans.clone() else { return Err(AppError::not_found("Tidak aktif.")) };
    let charge_id = n["order_id"].as_str().unwrap_or_default();
    let status_code = n["status_code"].as_str().unwrap_or_default();
    let gross = n["gross_amount"].as_str().unwrap_or_default();
    let signature = n["signature_key"].as_str().unwrap_or_default().to_lowercase();
    // Tanda tangan = sha512(order_id + status_code + gross_amount + kunci); kunci = server key atau Signature Secret Key.
    let valid = [Some(&mt.server_key), mt.signature_key.as_ref()]
        .into_iter()
        .flatten()
        .any(|key| ct_eq(&sha512_hex(format!("{charge_id}{status_code}{gross}{key}").as_bytes()), &signature));
    if charge_id.is_empty() || !valid {
        tracing::warn!(charge_id, "notifikasi Midtrans dengan tanda tangan salah");
        return Err(AppError::forbidden("Tanda tangan tidak valid."));
    }
    let (base, _) = midtrans::split_charge_id(charge_id);
    let order = match load_order(&state, charge_id).await? {
        Some(o) => Some(o),
        None => load_order(&state, base).await?,
    };
    let Some(order) = order else {
        return Ok(Json(json!({ "ok": true, "ignored": true })));
    };
    sync_charge(&state, &order, charge_id).await?;
    Ok(Json(json!({ "ok": true })))
}

/// Khusus DEV_MODE tanpa Midtrans: bayar pura-pura untuk uji lokal.
pub async fn dev_pay(State(state): State<AppState>, CurrentUser(user): CurrentUser, Path(id): Path<String>) -> ApiResult<Json<Value>> {
    if !state.cfg.dev_mode || state.cfg.midtrans.is_some() {
        return Err(AppError::not_found("Tidak tersedia."));
    }
    let order = load_order(&state, &id).await?.filter(|o| o.user_id == user.id).ok_or_else(|| AppError::not_found("Pesanan tidak ditemukan."))?;
    mark_paid(&state, &order.id, Some("dev")).await?;
    let balance = credits::balance(&state.db, user.id).await?;
    Ok(Json(json!({ "ok": true, "balance": balance.total, "credits": balance.to_json() })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn status_midtrans_dipetakan() {
        assert_eq!(decide_status("settlement", None), Some("paid"));
        assert_eq!(decide_status("capture", Some("accept")), Some("paid"));
        assert_eq!(decide_status("capture", Some("challenge")), None);
        assert_eq!(decide_status("pending", None), None);
        assert_eq!(decide_status("expire", None), Some("expired"));
        assert_eq!(decide_status("deny", None), Some("failed"));
    }

    #[test]
    fn tanda_tangan_midtrans() {
        // Contoh dari dokumentasi Midtrans: sha512(order_id + status_code + gross_amount + server_key)
        let sig = sha512_hex(b"Postman-1578568851200SB-Mid-server-xxxx");
        assert_eq!(sig.len(), 128);
    }

    /// EMAIL_PREVIEW_DIR=<folder> cargo test pratinjau_email -> tulis HTML email untuk dicek di browser.
    #[test]
    fn pratinjau_email() {
        let paid = paid_email(&PaidEmail {
            app_url: "https://studioflow.akbaralatas.com",
            hello: "Halo Ani",
            package: "Laris",
            credits: 150,
            valid: Some("7 Januari 2027"),
            summary: vec![
                ("Paket".into(), "Paket Laris".into()),
                ("Kredit".into(), "150 video AI".into()),
                ("Metode bayar".into(), "QRIS".into()),
                ("Total bayar".into(), rupiah(149_000)),
                ("No. pesanan".into(), "UGC-261208-8A1F2".into()),
                ("Kredit berlaku sampai".into(), "7 Januari 2027".into()),
            ],
        });
        let reset = crate::auth::reset_email("Halo Ani", "ganti password", "https://studioflow.akbaralatas.com/reset-password?token=abc");
        let (text, html) = mail::render(&paid);
        assert!(text.contains("150 kredit sudah masuk") && html.contains("Rp149.000") && html.contains("/mulai"));
        assert!(mail::render(&reset).0.contains("berlaku 60 menit"));
        if let Ok(dir) = std::env::var("EMAIL_PREVIEW_DIR") {
            std::fs::write(format!("{dir}/email-lunas.html"), html).unwrap();
            std::fs::write(format!("{dir}/email-atur-password.html"), mail::render(&reset).1).unwrap();
        }
    }

    #[test]
    fn format_rupiah_dan_tanggal() {
        assert_eq!(rupiah(79_000), "Rp79.000");
        assert_eq!(rupiah(1_490_000), "Rp1.490.000");
        assert_eq!(rupiah(500), "Rp500");
        let t = chrono::DateTime::parse_from_rfc3339("2026-12-31T20:00:00Z").unwrap().with_timezone(&chrono::Utc);
        assert_eq!(tanggal_wib(t), "1 Januari 2027");
    }

    #[test]
    fn aturan_isi_paket() {
        let ok = credits::Package {
            id: "coba".into(),
            name: "Coba".into(),
            credits: 60,
            price_idr: 79_000,
            days: 30,
            highlight: false,
            tagline: String::new(),
            active: true,
            sort: 1,
        };
        assert!(credits::validate_package(&ok).is_ok());
        assert!(credits::validate_package(&credits::Package { id: "Coba Baru".into(), ..ok.clone() }).is_err());
        assert!(credits::validate_package(&credits::Package { price_idr: 500, ..ok.clone() }).is_err());
        assert!(credits::validate_package(&credits::Package { credits: 0, ..ok.clone() }).is_err());
        assert!(credits::validate_package(&credits::Package { name: " ".into(), ..ok }).is_err());
    }
}
