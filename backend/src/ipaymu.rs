//! iPaymu API v2 Direct Payment (akun yang sama dengan akbaralatas.com, lib/ipaymu.js): nomor Virtual Account tampil di
//! halaman Kredit kita, tanpa halaman bayar iPaymu. Notifikasi iPaymu tidak pernah dipercaya mentah: status, nomor
//! pesanan, dan nominal selalu dicek ulang lewat /api/v2/transaction.
//! Docs: https://docs.ipaymu.com/en/docs/payment/direct-payment
use crate::config::{IpaymuConfig, PaymentMethod};
use crate::error::AppError;
use crate::midtrans::{parse_wib, PayInfo};
use crate::util::{hmac_sha256, sha256};
use axum::http::StatusCode;
use serde_json::{json, Value};
use std::time::Duration;

/// signature = HMAC-SHA256("POST:" + VA + ":" + sha256(body) + ":" + API_KEY, API_KEY), hex huruf kecil.
pub fn signature(va: &str, api_key: &str, body: &str) -> String {
    let body_hash = hex::encode(sha256(body.as_bytes()));
    hex::encode(hmac_sha256(api_key.as_bytes(), format!("POST:{va}:{body_hash}:{api_key}").as_bytes()))
}

fn gateway_error() -> AppError {
    AppError::new(StatusCode::BAD_GATEWAY, "Pembayaran gagal dibuat. Coba lagi atau pilih metode lain.").retryable()
}

/// POST ke iPaymu, kembalikan isi `Data` bila `Status` = 200. Pesan iPaymu (mis. "phone wajib diisi") dikembalikan apa adanya.
async fn post(http: &reqwest::Client, cfg: &IpaymuConfig, path: &str, body: &Value) -> Result<Value, String> {
    let json = body.to_string();
    let ts = (chrono::Utc::now() + chrono::Duration::hours(7)).format("%Y%m%d%H%M%S").to_string();
    let res = http
        .post(format!("{}{path}", cfg.api_base()))
        .header("accept", "application/json")
        .header("content-type", "application/json")
        .header("va", &cfg.va)
        .header("signature", signature(&cfg.va, &cfg.api_key, &json))
        .header("timestamp", ts)
        .body(json)
        .timeout(Duration::from_secs(20))
        .send()
        .await
        .map_err(|e| format!("iPaymu tidak terjangkau: {e}"))?;
    let http_status = res.status();
    let data: Value = res.json().await.unwrap_or(Value::Null);
    if !http_status.is_success() || data["Status"].as_i64() != Some(200) {
        return Err(data["Message"].as_str().map(str::to_string).unwrap_or_else(|| format!("HTTP {http_status}")));
    }
    Ok(data["Data"].clone())
}

pub struct DirectRequest<'a> {
    pub reference_id: &'a str,
    pub amount: i32,
    pub item_name: &'a str,
    pub buyer_name: &'a str,
    pub buyer_email: &'a str,
    pub buyer_phone: &'a str,
    pub notify_url: &'a str,
    pub method: PaymentMethod,
}

pub fn direct_body(r: &DirectRequest) -> Value {
    json!({
        "name": r.buyer_name.chars().take(50).collect::<String>(),
        "phone": r.buyer_phone,
        "email": r.buyer_email,
        "amount": r.amount,
        "notifyUrl": r.notify_url,
        "referenceId": r.reference_id,
        "paymentMethod": r.method.channel.0,
        "paymentChannel": r.method.channel.1,
        // Biaya ditanggung toko: pembeli membayar tepat harga paket.
        "feeDirection": "MERCHANT",
        "product": [r.item_name.chars().take(100).collect::<String>()],
        "qty": ["1"],
        "price": [r.amount.to_string()],
    })
}

/// Ambil data tampilan dari jawaban Direct Payment: nomor bayar, batas bayar (WIB), dan nomor transaksi iPaymu.
pub fn pay_info_from(data: &Value) -> Option<PayInfo> {
    let va = data["PaymentNo"].as_str().map(str::trim).filter(|v| !v.is_empty())?;
    let trx = match &data["TransactionId"] {
        Value::Number(n) => n.to_string(),
        Value::String(s) if !s.trim().is_empty() => s.trim().to_string(),
        _ => return None,
    };
    Some(PayInfo { va_number: va.to_string(), expiry: data["Expired"].as_str().and_then(parse_wib), trx, ..Default::default() })
}

pub async fn create_direct(http: &reqwest::Client, cfg: &IpaymuConfig, r: &DirectRequest<'_>) -> Result<PayInfo, AppError> {
    match post(http, cfg, "/api/v2/payment/direct", &direct_body(r)).await {
        Ok(data) => pay_info_from(&data).ok_or_else(|| {
            tracing::error!(order = r.reference_id, "iPaymu tidak mengembalikan nomor bayar");
            gateway_error()
        }),
        Err(msg) => {
            tracing::warn!(order = r.reference_id, error = %msg, "Direct Payment iPaymu gagal");
            Err(gateway_error())
        }
    }
}

/// Status resmi satu transaksi iPaymu.
pub async fn check_transaction(http: &reqwest::Client, cfg: &IpaymuConfig, trx_id: &str) -> Result<Value, AppError> {
    post(http, cfg, "/api/v2/transaction", &json!({ "transactionId": trx_id })).await.map_err(|msg| {
        tracing::warn!(trx = trx_id, error = %msg, "cek transaksi iPaymu gagal");
        gateway_error()
    })
}

/// Keputusan untuk pesanan dari data transaksi iPaymu. Status iPaymu: 1 = berhasil, 6 = berhasil (belum settle),
/// -2 = kedaluwarsa. Lunas hanya bila nomor pesanan dan nominal cocok.
pub fn decide(trx: &Value, order_id: &str, amount_idr: i32) -> Option<&'static str> {
    let num = |v: &Value| v.as_i64().or_else(|| v.as_str().and_then(|s| s.trim().parse::<f64>().ok().map(|f| f as i64)));
    let status = num(&trx["Status"])?;
    let reference = trx["ReferenceId"].as_str().or_else(|| trx["referenceId"].as_str()).unwrap_or_default();
    if reference != order_id {
        return None;
    }
    match status {
        1 | 6 => {
            let amount = num(&trx["Amount"]).unwrap_or(-1);
            (amount >= i64::from(amount_idr)).then_some("paid")
        }
        -2 => Some("expired"),
        _ => None,
    }
}

/// Nomor HP pembeli -> format 08xx (iPaymu mewajibkan nomor HP). None = bukan nomor HP Indonesia yang wajar.
pub fn normalize_phone(raw: &str) -> Option<String> {
    let digits: String = raw.chars().filter(|c| c.is_ascii_digit()).collect();
    let local = if let Some(rest) = digits.strip_prefix("62") {
        format!("0{rest}")
    } else if digits.starts_with('8') {
        format!("0{digits}")
    } else {
        digits
    };
    (local.starts_with("08") && (10..=14).contains(&local.len())).then_some(local)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::IPAYMU_METHODS;

    #[test]
    fn tanda_tangan_sama_dengan_member_area() {
        // Nilai dari lib/ipaymu.js sign('{"a":1}', 'VA123', 'KEY456') (Node crypto) di akbaralatas.com
        assert_eq!(signature("VA123", "KEY456", r#"{"a":1}"#), "7a5d246772a6ff1ae27924700b51173fc34a67b2c61bf26520a5ff7ffd1289ea");
    }

    #[test]
    fn isi_direct_payment_bca() {
        let r = DirectRequest {
            reference_id: "UGC-261209-ABCDE",
            amount: 79_000,
            item_name: "Paket Coba - 60 kredit UGC Marketing",
            buyer_name: "Ani",
            buyer_email: "ani@contoh.test",
            buyer_phone: "081234567890",
            notify_url: "https://studioflow.akbaralatas.com/api/payments/ipaymu/notify",
            method: IPAYMU_METHODS[0],
        };
        let b = direct_body(&r);
        assert_eq!(b["paymentMethod"], "va");
        assert_eq!(b["paymentChannel"], "bca");
        assert_eq!(b["feeDirection"], "MERCHANT");
        assert_eq!(b["price"], json!(["79000"]));
        assert_eq!(b["referenceId"], "UGC-261209-ABCDE");
    }

    #[test]
    fn jawaban_direct_dibaca() {
        let info = pay_info_from(&json!({ "PaymentNo": "1234567890123456", "TransactionId": 998877, "Expired": "2026-12-10 15:30:00" })).unwrap();
        assert_eq!(info.va_number, "1234567890123456");
        assert_eq!(info.trx, "998877");
        assert_eq!(info.expiry.unwrap().to_rfc3339(), "2026-12-10T15:30:00+07:00");
        assert!(pay_info_from(&json!({ "PaymentNo": "", "TransactionId": 1 })).is_none());
        assert!(pay_info_from(&json!({ "PaymentNo": "123" })).is_none());
    }

    #[test]
    fn status_transaksi_dicek_ketat() {
        let ok = json!({ "Status": 1, "ReferenceId": "UGC-1", "Amount": 79000 });
        assert_eq!(decide(&ok, "UGC-1", 79_000), Some("paid"));
        assert_eq!(decide(&json!({ "Status": "6", "ReferenceId": "UGC-1", "Amount": "79000" }), "UGC-1", 79_000), Some("paid"));
        // nomor pesanan lain / nominal kurang -> tidak lunas
        assert_eq!(decide(&ok, "UGC-2", 79_000), None);
        assert_eq!(decide(&json!({ "Status": 1, "ReferenceId": "UGC-1", "Amount": 1000 }), "UGC-1", 79_000), None);
        assert_eq!(decide(&json!({ "Status": 0, "ReferenceId": "UGC-1", "Amount": 79000 }), "UGC-1", 79_000), None);
        assert_eq!(decide(&json!({ "Status": -2, "ReferenceId": "UGC-1" }), "UGC-1", 79_000), Some("expired"));
    }

    #[test]
    fn nomor_hp_dirapikan() {
        assert_eq!(normalize_phone("0812-3456-7890").as_deref(), Some("081234567890"));
        assert_eq!(normalize_phone("+62 812 3456 7890").as_deref(), Some("081234567890"));
        assert_eq!(normalize_phone("81234567890").as_deref(), Some("081234567890"));
        assert_eq!(normalize_phone("021123456"), None);
        assert_eq!(normalize_phone("0812"), None);
        assert_eq!(normalize_phone(""), None);
    }
}
