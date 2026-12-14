//! Paket kredit & pembayaran dengan tampilan bayar sendiri (sama dengan Member Area akbaralatas.com).
//! Alur: POST /api/orders {packageId, method, phone?} -> Midtrans /v2/charge atau iPaymu Direct Payment (BCA)
//! -> halaman Kredit menampilkan QRIS / nomor VA
//! -> gerbang memanggil /api/payments/midtrans/notify atau /api/payments/ipaymu/notify
//! -> status DICEK ULANG langsung ke API gerbang (notifikasi mentah tidak dipercaya)
//! -> lunas = kredit masuk (sekali per pesanan).
use crate::auth::CurrentUser;
use crate::credits::{self, PackageGrant, MEMBER_BONUS_IMAGES, MEMBER_BONUS_VIDEOS};
use crate::error::{ApiResult, AppError};
use crate::state::AppState;
use crate::config::{find_method, Gateway, PaymentMethod};
use crate::mail;
use crate::ipaymu;
use crate::midtrans::{self, PayInfo};
use crate::util::{ct_eq, random_hex, sha512_hex};
use axum::body::Body;
use axum::extract::{Path, State};
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::Response;
use axum::Json;
use serde::Deserialize;
use serde_json::{json, Value};
use std::time::Duration;

pub async fn public_config(State(state): State<AppState>) -> Json<Value> {
    let affiliate = crate::affiliate::settings(&state);
    Json(json!({
        "ok": true,
        "packages": credits::active_packages(&state.packages),
        "memberBonusVideos": MEMBER_BONUS_VIDEOS,
        "memberBonusImages": MEMBER_BONUS_IMAGES,
        "sceneCredits": credits::SCENE_CREDITS,
        "photoCredits": credits::PHOTO_CREDITS,
        // Video dari link produk: false = baru admin yang bisa mencoba.
        "linkVideoOpen": crate::link_video::OPEN,
        "linkVideoCredits": crate::link_render::COST,
        "freeAssetImagesPerDay": state.cfg.free_asset_images_per_day,
        "googleEnabled": state.cfg.google.is_some(),
        "paymentsEnabled": state.cfg.payments_enabled(),
        "devPayments": state.cfg.midtrans.is_none() && state.cfg.dev_mode,
        "generateEnabled": state.cfg.generate_enabled(),
        "paymentMethods": state.cfg.payment_methods,
        "metaPixelIds": state.tracking.read().unwrap_or_else(|e| e.into_inner()).active_pixel_ids(),
        // Persen komisi affiliate; null = program tidak dibuka, menunya disembunyikan.
        "affiliateRatePct": affiliate.enabled.then_some(affiliate.rate_pct),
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
    gateway: String,
    invoice_token: Option<String>,
    paid_at: Option<chrono::DateTime<chrono::Utc>>,
    created_at: chrono::DateTime<chrono::Utc>,
}

const ORDER_COLUMNS: &str =
    "id, user_id, package_id, credits, amount_idr, status, redirect_url, pay_method, pay_info, charge_id, charge_attempt, gateway, invoice_token, paid_at, created_at";

/// Kode QRIS bisa dibuat ulang paling banyak sekian kali per pesanan (QRIS Midtrans berlaku 15 menit).
const MAX_CHARGE_ATTEMPTS: i32 = 30;

impl OrderRow {
    /// order_id transaksi Midtrans yang sedang berlaku.
    fn current_charge(&self) -> &str {
        self.charge_id.as_deref().unwrap_or(&self.id)
    }
    fn method(&self) -> Option<PaymentMethod> {
        find_method(self.pay_method.as_deref()?, &self.gateway)
    }
    fn is_ipaymu(&self) -> bool {
        self.gateway == Gateway::Ipaymu.as_str()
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
            "kind": match m.id { "qris" => "qris", "gopay" => "ewallet", "mandiri" => "bill", _ => "va" },
            "deeplink": nonempty(&info.deeplink),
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
        "methodName": o.method().map(|m| m.name),
        "invoiceUrl": o.invoice_token.as_deref().filter(|_| o.status == "paid").map(|t| crate::invoice::path(&o.id, t)),
    })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateOrder {
    package_id: String,
    #[serde(default)]
    method: String,
    /// Nomor WhatsApp pembeli, wajib untuk metode iPaymu (needsPhone).
    #[serde(default)]
    phone: String,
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
    let phone = if method.needs_phone {
        Some(ipaymu::normalize_phone(&b.phone).ok_or_else(|| AppError::bad_request("Isi nomor WhatsApp yang aktif, mis. 0812xxxxxxxx."))?)
    } else {
        None
    };
    let ipaymu_cfg = match method.gateway {
        Gateway::Ipaymu => Some(state.cfg.ipaymu.clone().ok_or_else(|| AppError::unavailable("Metode ini sedang tidak tersedia. Pilih metode lain."))?),
        Gateway::Midtrans => {
            if state.cfg.midtrans.is_none() && !state.cfg.dev_mode {
                return Err(AppError::unavailable("Pembayaran belum dibuka. Hubungi admin."));
            }
            None
        }
    };
    let order_id = format!("UGC-{}-{}", chrono::Utc::now().format("%y%m%d"), random_hex(5).to_uppercase());
    sqlx::query("INSERT INTO orders (id, user_id, package_id, credits, amount_idr, pay_method, gateway) VALUES ($1, $2, $3, $4, $5, $6, $7)")
        .bind(&order_id)
        .bind(user.id)
        .bind(&pkg.id)
        .bind(pkg.credits)
        .bind(pkg.price_idr)
        .bind(method.id)
        .bind(method.gateway.as_str())
        .execute(&state.db)
        .await?;

    let item_name = format!("Paket {} - {} kredit Video Jualan", pkg.name, pkg.credits);
    let buyer_name = if user.name.trim().is_empty() { user.email.split('@').next().unwrap_or("Pembeli") } else { user.name.trim() };

    if let (Some(cfg), Some(phone)) = (ipaymu_cfg, phone.as_deref()) {
        let notify_url = format!("{}/api/payments/ipaymu/notify", state.cfg.app_url);
        let req = ipaymu::DirectRequest {
            reference_id: &order_id,
            amount: pkg.price_idr,
            item_name: &item_name,
            buyer_name,
            buyer_email: &user.email,
            buyer_phone: phone,
            notify_url: &notify_url,
            method,
        };
        return match ipaymu::create_direct(&state.http, &cfg, &req).await {
            Ok(info) => {
                // charge_id = nomor transaksi iPaymu (dipakai cek status).
                sqlx::query("UPDATE orders SET pay_info = $1, charge_id = $2, updated_at = now() WHERE id = $3")
                    .bind(sqlx::types::Json(&info))
                    .bind(&info.trx)
                    .bind(&order_id)
                    .execute(&state.db)
                    .await?;
                Ok(Json(json!({ "ok": true, "orderId": order_id })))
            }
            Err(err) => {
                sqlx::query("UPDATE orders SET status = 'failed', updated_at = now() WHERE id = $1").bind(&order_id).execute(&state.db).await?;
                Err(err)
            }
        };
    }

    let Some(mt) = state.cfg.midtrans.clone() else {
        // Mode pengembangan tanpa Midtrans: tombol "bayar pura-pura" di halaman Kredit.
        let url = format!("/kredit?order={order_id}&dev=1");
        sqlx::query("UPDATE orders SET redirect_url = $1 WHERE id = $2").bind(&url).bind(&order_id).execute(&state.db).await?;
        return Ok(Json(json!({ "ok": true, "orderId": order_id, "dev": true })));
    };

    let callback_url = format!("{}/kredit?order={}", state.cfg.app_url, urlencoding::encode(&order_id));
    let req = midtrans::ChargeRequest {
        charge_id: &order_id,
        amount: pkg.price_idr,
        item_id: &pkg.id,
        item_name: &item_name,
        buyer_name,
        buyer_email: &user.email,
        method,
        callback_url: &callback_url,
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
    if order.is_ipaymu() {
        // VA iPaymu berlaku lama (bawaan 24 jam): cukup cek status, tidak perlu membuat kode baru.
        if state.limiter.check(&format!("ip-status:{}", order.id), 1, Duration::from_secs(8)) {
            if let Err(err) = sync_ipaymu(state, &order).await {
                tracing::warn!(error = ?err.message, order = %order.id, "cek status iPaymu gagal");
            }
            order = load_order(state, &order.id).await?.ok_or_else(AppError::internal)?;
        }
        return Ok(order);
    }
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
    let item_name = format!("Paket {} - {} kredit Video Jualan", pkg_name, order.credits);
    let email: Option<(String, String)> = sqlx::query_as("SELECT name, email FROM users WHERE id = $1").bind(order.user_id).fetch_optional(&state.db).await?;
    let (name, email) = email.unwrap_or_default();
    let buyer_name = if name.trim().is_empty() { email.split('@').next().unwrap_or("Pembeli").to_string() } else { name.trim().to_string() };
    let callback_url = format!("{}/kredit?order={}", state.cfg.app_url, urlencoding::encode(&order.id));
    let req = midtrans::ChargeRequest {
        charge_id: &charge_id,
        amount: order.amount_idr,
        item_id: &order.package_id,
        item_name: &item_name,
        buyer_name: &buyer_name,
        buyer_email: &email,
        method,
        callback_url: &callback_url,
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
        "UPDATE orders SET status = 'paid', paid_at = now(), payment_type = $2, invoice_token = COALESCE(invoice_token, $3), updated_at = now() \
         WHERE id = $1 AND status IN ('pending', 'expired', 'failed', 'cancelled') RETURNING user_id, package_id, credits",
    )
    .bind(order_id)
    .bind(payment_type)
    .bind(random_hex(16))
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
    crate::affiliate::record_commission(&mut tx, &crate::affiliate::settings(state), order_id).await?;
    tx.commit().await?;
    tracing::info!(order_id, user_id, credits = order_credits, "paket lunas, kredit ditambahkan");
    // Email bukti pembelian ke pembeli + notifikasi ke admin (sekali, karena hanya transisi ke "paid" yang sampai sini).
    if let Err(err) = send_paid_emails(state, order_id).await {
        tracing::warn!(error = %err, order_id, "email pesanan lunas gagal disiapkan");
    }
    // Catat di admin akbaralatas.com (notifikasi order seperti produk lain). Gagal = dicoba ulang member::order_sync_loop.
    if crate::member::order_sync_enabled(state) {
        let (state, id) = (state.clone(), order_id.to_string());
        tokio::spawn(async move {
            crate::member::push_order(&state, &id).await;
        });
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
    /// Nama depan pembeli (boleh kosong).
    pub first_name: &'a str,
    pub credits: i32,
    pub order_id: &'a str,
}

/// Email ke pembeli setelah lunas: hanya ucapan terima kasih + selamat membuat video (permintaan pemilik, 2026-12-09).
/// Rincian pesanan & notifikasi penjualan ada di admin akbaralatas.com (lib/ugc-order.js di Member Area).
pub fn paid_email(p: &PaidEmail) -> mail::Email {
    let name = p.first_name.trim();
    mail::Email {
        badge: "Pembayaran berhasil".into(),
        heading: if name.is_empty() { "Terima kasih!".into() } else { format!("Terima kasih, {name}!") },
        preheader: "Terima kasih sudah berlangganan Video Jualan. Selamat membuat video!".into(),
        lines: vec![
            "Terima kasih sudah berlangganan Video Jualan. Pembayaranmu sudah kami terima.".into(),
            format!("{} kredit sudah masuk ke akunmu. Selamat membuat video, semoga jualannya makin laris!", p.credits),
        ],
        buttons: vec![("Mulai bikin video".into(), format!("{}/mulai", p.app_url))],
        note: format!("No. pesanan {}. Ada pertanyaan? Cukup balas email ini.", p.order_id),
        ..Default::default()
    }
}

/// Email invoice (bukti pembelian) dengan tombol ke halaman invoice yang bisa dicetak / disimpan PDF.
pub fn invoice_email(inv: &crate::invoice::Invoice, url: &str) -> mail::Email {
    mail::Email {
        badge: "Invoice".into(),
        heading: "Invoice pembelianmu".into(),
        preheader: format!("{} · {} · Lunas", inv.id, crate::invoice::rupiah(inv.amount)),
        lines: vec![format!("Berikut invoice untuk {}. Simpan sebagai bukti pembelian.", inv.package_name)],
        summary: vec![
            ("No. invoice".into(), inv.id.clone()),
            ("Paket".into(), format!("{} · {} kredit", inv.package_name, inv.credits)),
            ("Metode".into(), inv.method.clone()),
            ("Dibayar".into(), format!("{}, {}", crate::invoice::tanggal(inv.paid_at), crate::invoice::jam(inv.paid_at))),
            ("Total".into(), crate::invoice::rupiah(inv.amount)),
        ],
        buttons: vec![("Lihat & unduh invoice".into(), url.to_string())],
        note: "Invoice juga bisa dibuka kapan saja dari halaman Kredit. Ada pertanyaan? Cukup balas email ini.".into(),
        ..Default::default()
    }
}

/// Email terima kasih ke pembeli. Notifikasi penjualan untuk admin dikirim Member Area akbaralatas.com setelah pesanan
/// tercatat di sana (member::push_order); email admin dari sini hanya bila tautan Member Area belum diatur.
async fn send_paid_emails(state: &AppState, order_id: &str) -> Result<(), sqlx::Error> {
    type Row = (String, String, String, i32, i32, Option<String>, Option<String>);
    let row: Option<Row> = sqlx::query_as(
        "SELECT u.email, u.name, o.package_id, o.credits, o.amount_idr, o.pay_method, o.payment_type FROM orders o JOIN users u ON u.id = o.user_id WHERE o.id = $1",
    )
    .bind(order_id)
    .fetch_optional(&state.db)
    .await?;
    let Some((email, name, package_id, order_credits, amount, pay_method, payment_type)) = row else { return Ok(()) };
    let app = &state.cfg.app_url;
    let first_name = name.split_whitespace().next().unwrap_or("").to_string();
    let buyer = PaidEmail { app_url: app, first_name: &first_name, credits: order_credits, order_id };
    mail::send_bg(state, email.clone(), "Terima kasih, selamat membuat video!".into(), paid_email(&buyer));
    match crate::invoice::load(state, order_id, None).await {
        Ok(Some(inv)) => {
            let token: Option<String> = sqlx::query_scalar("SELECT invoice_token FROM orders WHERE id = $1").bind(order_id).fetch_one(&state.db).await?;
            if let Some(token) = token {
                let url = format!("{app}{}", crate::invoice::path(order_id, &token));
                mail::send_bg(state, email.clone(), format!("Invoice {order_id} · Video Jualan"), invoice_email(&inv, &url));
            }
        }
        Ok(None) => {}
        Err(err) => tracing::warn!(error = %err, order_id, "invoice untuk email gagal dimuat"),
    }
    if crate::member::order_sync_enabled(state) {
        return Ok(());
    }
    if let Some(admin) = state.cfg.notify_email.clone() {
        let pkg_name = credits::find_package(&state.packages, &package_id).map(|p| p.name).unwrap_or_else(|| package_id.clone());
        let method = pay_method
            .as_deref()
            .and_then(|m| crate::config::PAYMENT_METHODS.iter().find(|p| p.id == m).map(|p| p.name.to_string()))
            .or(payment_type)
            .unwrap_or_else(|| "-".into());
        mail::send_bg(
            state,
            admin,
            format!("Penjualan baru UGC: Paket {pkg_name} {}", rupiah(amount as i64)),
            mail::Email {
                heading: "Ada pesanan Video Jualan lunas".into(),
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
    if state.cfg.midtrans.is_none() && state.cfg.ipaymu.is_none() {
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
            let result = if order.is_ipaymu() {
                sync_ipaymu(&state, &order).await
            } else if state.cfg.midtrans.is_some() {
                let charge = order.current_charge().to_string();
                sync_charge(&state, &order, &charge).await
            } else {
                Ok(())
            };
            if let Err(err) = result {
                tracing::warn!(error = ?err.message, order = %order.id, gateway = %order.gateway, "cek status pembayaran berkala gagal");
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

/// Cek status resmi pesanan iPaymu (nomor transaksi di charge_id) lalu terapkan: lunas hanya bila nomor pesanan dan
/// nominal cocok (lihat ipaymu::decide).
async fn sync_ipaymu(state: &AppState, order: &OrderRow) -> ApiResult<()> {
    let cfg = state.cfg.ipaymu.clone().ok_or_else(AppError::internal)?;
    let Some(trx) = order.charge_id.as_deref().filter(|t| !t.is_empty()) else { return Ok(()) };
    let data = ipaymu::check_transaction(&state.http, &cfg, trx).await?;
    match ipaymu::decide(&data, &order.id, order.amount_idr) {
        Some("paid") => {
            if mark_paid(state, &order.id, Some("ipaymu")).await? {
                tracing::info!(order = %order.id, trx, "pesanan iPaymu lunas");
            }
        }
        Some("expired") => set_status(state, &order.id, "expired").await?,
        _ => {}
    }
    Ok(())
}

/// Notifikasi dari iPaymu (form-urlencoded: reference_id, trx_id, status). Isinya hanya dipakai untuk menemukan
/// pesanan; status selalu dicek ulang ke iPaymu dengan nomor transaksi yang tersimpan di pesanan kita.
pub async fn ipaymu_notify(State(state): State<AppState>, headers: HeaderMap, body: axum::body::Bytes) -> ApiResult<Json<Value>> {
    if state.cfg.ipaymu.is_none() {
        return Err(AppError::not_found("Tidak aktif."));
    }
    if !state.limiter.check("ipaymu-notify", 120, Duration::from_secs(60)) {
        return Err(AppError::too_many("Terlalu sering."));
    }
    let is_json = headers.get(header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).is_some_and(|v| v.contains("json"));
    let fields: std::collections::HashMap<String, String> = if is_json {
        serde_json::from_slice::<Value>(&body)
            .ok()
            .and_then(|v| v.as_object().cloned())
            .map(|o| o.into_iter().map(|(k, v)| (k, v.as_str().map(str::to_string).unwrap_or_else(|| v.to_string()))).collect())
            .unwrap_or_default()
    } else {
        serde_urlencoded::from_bytes(&body).unwrap_or_default()
    };
    let reference = fields.get("reference_id").map(|s| s.trim()).unwrap_or_default();
    let trx = fields.get("trx_id").map(|s| s.trim()).unwrap_or_default();
    let order = if reference.is_empty() || reference.len() > 64 { None } else { load_order(&state, reference).await? };
    tracing::info!(reference, trx, status = fields.get("status").map(String::as_str).unwrap_or("-"), known = order.is_some(), "notifikasi iPaymu");
    if let Some(order) = order.filter(|o| o.is_ipaymu() && o.status == "pending" && o.charge_id.as_deref() == Some(trx)) {
        if let Err(err) = sync_ipaymu(&state, &order).await {
            tracing::warn!(error = ?err.message, order = %order.id, "cek status iPaymu dari notifikasi gagal");
        }
    }
    Ok(Json(json!({ "status": "ok" })))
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
        let mut paid = paid_email(&PaidEmail { app_url: "https://studioflow.akbaralatas.com", first_name: "Ani", credits: 150, order_id: "UGC-261208-8A1F2" });
        paid.logo_url = "https://studioflow.akbaralatas.com/email/logo.png".into();
        let reset = crate::auth::reset_email("Halo Ani", "ganti password", "https://studioflow.akbaralatas.com/reset-password?token=abc");
        let (text, html) = mail::render(&paid);
        assert!(text.contains("Terima kasih, Ani!") && text.contains("150 kredit sudah masuk") && text.contains("Selamat membuat video"));
        assert!(html.contains("/mulai") && html.contains("/email/logo.png") && html.contains("Pembayaran berhasil"));
        // Hanya ucapan terima kasih: tanpa rincian pesanan / harga / tombol lain
        assert!(!html.contains("Rp") && paid.buttons.len() == 1 && paid.summary.is_empty());
        assert!(mail::render(&reset).0.contains("berlaku 60 menit"));
        if let Ok(dir) = std::env::var("EMAIL_PREVIEW_DIR") {
            std::fs::write(format!("{dir}/email-lunas.html"), html).unwrap();
            std::fs::write(format!("{dir}/email-atur-password.html"), mail::render(&reset).1).unwrap();
        }
    }

    #[test]
    fn email_invoice() {
        let paid = chrono::DateTime::parse_from_rfc3339("2026-12-09T08:32:00Z").unwrap().with_timezone(&chrono::Utc);
        let inv = crate::invoice::Invoice {
            id: "UGC-261209-A7F3C91E02".into(),
            buyer_name: "Rizky".into(),
            buyer_email: "rizky@contoh.com".into(),
            package_name: "Paket Laris".into(),
            credits: 150,
            days: 30,
            amount: 149_000,
            method: "GoPay".into(),
            reference: "-".into(),
            paid_at: paid,
            expires_at: None,
        };
        let mut e = invoice_email(&inv, "https://studioflow.akbaralatas.com/invoice/UGC-261209-A7F3C91E02?t=abc");
        e.logo_url = "https://studioflow.akbaralatas.com/email/logo.png".into();
        let (text, html) = mail::render(&e);
        assert!(text.contains("Rp149.000") && text.contains("UGC-261209-A7F3C91E02") && html.contains("/invoice/UGC-261209-A7F3C91E02?t=abc"));
        if let Ok(dir) = std::env::var("EMAIL_PREVIEW_DIR") {
            std::fs::write(format!("{dir}/email-invoice.html"), html).unwrap();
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
