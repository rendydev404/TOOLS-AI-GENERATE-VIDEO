//! Midtrans Core API: buat pembayaran (/v2/charge), ambil gambar QRIS, dan cek status (/v2/{order_id}/status).
//! Pembeli memilih metode di aplikasi kita, lalu halaman Kredit menampilkan QR / nomor VA sendiri (tanpa halaman Snap),
//! sama dengan Member Area akbaralatas.com (lib/midtrans.js).
use crate::config::{MidtransConfig, PaymentMethod};
use crate::error::AppError;
use axum::http::StatusCode;
use base64::Engine;
use chrono::{DateTime, FixedOffset, NaiveDateTime, TimeZone};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::time::Duration;

/// Data pembayaran yang disimpan di orders.pay_info. `qr_url` hanya dibaca server (gambar diambil dengan kunci server).
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PayInfo {
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub qr_url: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub va_number: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub biller_code: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub bill_key: String,
    /// Batas bayar dari Midtrans (RFC 3339, WIB).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub expiry: Option<DateTime<FixedOffset>>,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub trx: String,
    /// GoPay: tautan yang membuka aplikasi Gojek/GoPay di HP pembeli.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub deeplink: String,
}

pub struct ChargeRequest<'a> {
    /// order_id untuk Midtrans: nomor pesanan kita, atau "<id>-R<n>" untuk kode pengganti.
    pub charge_id: &'a str,
    pub amount: i32,
    pub item_id: &'a str,
    pub item_name: &'a str,
    pub buyer_name: &'a str,
    pub buyer_email: &'a str,
    pub method: PaymentMethod,
    /// GoPay: halaman yang dibuka lagi setelah pembeli selesai di aplikasi Gojek/GoPay.
    pub callback_url: &'a str,
}

fn auth(mt: &MidtransConfig) -> String {
    format!("Basic {}", base64::engine::general_purpose::STANDARD.encode(format!("{}:", mt.server_key)))
}

fn gateway_error() -> AppError {
    AppError::new(StatusCode::BAD_GATEWAY, "Pembayaran gagal dibuat. Coba lagi atau pilih metode lain.").retryable()
}

/// Isi permintaan /v2/charge sesuai metode.
pub fn charge_body(r: &ChargeRequest) -> Value {
    let name: String = r.item_name.chars().take(50).collect();
    let mut body = json!({
        "transaction_details": { "order_id": r.charge_id, "gross_amount": r.amount },
        "item_details": [{ "id": r.item_id, "price": r.amount, "quantity": 1, "name": name }],
        "customer_details": { "first_name": r.buyer_name.chars().take(50).collect::<String>(), "email": r.buyer_email },
    });
    match r.method.id {
        "qris" => {
            body["payment_type"] = json!("qris");
            body["qris"] = json!({ "acquirer": "gopay" });
        }
        "gopay" => {
            body["payment_type"] = json!("gopay");
            body["gopay"] = json!({ "enable_callback": !r.callback_url.is_empty(), "callback_url": r.callback_url });
        }
        "mandiri" => {
            body["payment_type"] = json!("echannel");
            body["echannel"] = json!({ "bill_info1": "Pembayaran", "bill_info2": r.item_name.chars().take(30).collect::<String>() });
        }
        bank => {
            body["payment_type"] = json!("bank_transfer");
            body["bank_transfer"] = json!({ "bank": bank });
        }
    }
    body
}

/// "2026-12-08 10:15:00" (WIB) -> waktu dengan zona +07:00.
pub fn parse_wib(s: &str) -> Option<DateTime<FixedOffset>> {
    let naive = NaiveDateTime::parse_from_str(s.trim(), "%Y-%m-%d %H:%M:%S").ok()?;
    FixedOffset::east_opt(7 * 3600)?.from_local_datetime(&naive).single()
}

/// Ambil data yang ditampilkan dari jawaban /v2/charge. Err = jawaban tidak lengkap / ditolak.
pub fn parse_charge(method: &PaymentMethod, data: &Value) -> Result<PayInfo, String> {
    let code = data["status_code"].as_str().unwrap_or_default();
    if code != "200" && code != "201" {
        return Err(format!("charge ditolak {code}: {}", data["status_message"].as_str().unwrap_or("-")));
    }
    let mut info = PayInfo {
        expiry: data["expiry_time"].as_str().and_then(parse_wib),
        trx: data["transaction_id"].as_str().unwrap_or_default().to_string(),
        ..PayInfo::default()
    };
    let action = |name: &str| -> String {
        data["actions"]
            .as_array()
            .and_then(|a| a.iter().find(|x| x["name"].as_str().is_some_and(|n| n.contains(name))))
            .and_then(|x| x["url"].as_str())
            .unwrap_or_default()
            .to_string()
    };
    match method.id {
        "qris" => {
            info.qr_url = action("generate-qr-code");
            if info.qr_url.is_empty() {
                return Err("tanpa kode QRIS".into());
            }
        }
        "gopay" => {
            info.qr_url = action("generate-qr-code");
            // Hanya tautan https atau skema aplikasi Gojek yang diteruskan ke browser.
            let link = action("deeplink-redirect");
            if link.starts_with("https://") || link.starts_with("gojek://") {
                info.deeplink = link;
            }
            if info.qr_url.is_empty() && info.deeplink.is_empty() {
                return Err("tanpa kode QR / tautan GoPay".into());
            }
        }
        "mandiri" => {
            info.biller_code = data["biller_code"].as_str().unwrap_or_default().to_string();
            info.bill_key = data["bill_key"].as_str().unwrap_or_default().to_string();
            if info.bill_key.is_empty() {
                return Err("tanpa kode pembayaran Mandiri".into());
            }
        }
        _ => {
            info.va_number = data["va_numbers"][0]["va_number"]
                .as_str()
                .or_else(|| data["permata_va_number"].as_str())
                .unwrap_or_default()
                .to_string();
            if info.va_number.is_empty() {
                return Err("tanpa nomor Virtual Account".into());
            }
        }
    }
    Ok(info)
}

pub async fn charge(http: &reqwest::Client, mt: &MidtransConfig, r: &ChargeRequest<'_>) -> Result<PayInfo, AppError> {
    let res = http
        .post(format!("{}/v2/charge", mt.api_base()))
        .header("Authorization", auth(mt))
        .header("Accept", "application/json")
        .json(&charge_body(r))
        .timeout(Duration::from_secs(20))
        .send()
        .await
        .map_err(|_| gateway_error())?;
    let data: Value = res.json().await.unwrap_or_default();
    parse_charge(&r.method, &data).map_err(|reason| {
        tracing::error!(charge_id = r.charge_id, method = r.method.id, %reason, body = %data, "Midtrans charge gagal");
        gateway_error()
    })
}

/// Hanya alamat resmi Midtrans (https, *.midtrans.com) yang boleh diambil dengan kunci server (anti-SSRF).
pub fn is_midtrans_url(url: &str) -> bool {
    reqwest::Url::parse(url).is_ok_and(|u| {
        u.scheme() == "https" && u.host_str().is_some_and(|h| h == "midtrans.com" || h.ends_with(".midtrans.com"))
    })
}

/// Gambar QRIS (mime, isi). QR yang baru dibuat kadang belum siap beberapa detik pertama: dicoba sekali lagi.
pub async fn fetch_qr(http: &reqwest::Client, mt: &MidtransConfig, url: &str) -> Option<(String, Vec<u8>)> {
    // Server Midtrans palsu (hanya DEV_MODE, lewat MIDTRANS_API_URL) juga diizinkan untuk uji lokal.
    let fake = mt.api_override.as_deref().is_some_and(|base| url.starts_with(&format!("{base}/")));
    if !is_midtrans_url(url) && !fake {
        return None;
    }
    for attempt in 0..2 {
        if attempt == 1 {
            tokio::time::sleep(Duration::from_millis(1200)).await;
        }
        let Ok(res) = http.get(url).header("Authorization", auth(mt)).timeout(Duration::from_secs(15)).send().await else { continue };
        if !res.status().is_success() {
            continue;
        }
        let mime = res.headers().get("content-type").and_then(|v| v.to_str().ok()).unwrap_or("image/png").to_string();
        if let Ok(bytes) = res.bytes().await {
            return Some((mime, bytes.to_vec()));
        }
    }
    None
}

/// Status transaksi langsung dari Midtrans (sumber kebenaran). None = transaksi belum ada.
pub async fn status(http: &reqwest::Client, mt: &MidtransConfig, charge_id: &str) -> Result<Option<Value>, AppError> {
    let res = http
        .get(format!("{}/v2/{}/status", mt.api_base(), urlencoding::encode(charge_id)))
        .header("Authorization", auth(mt))
        .header("Accept", "application/json")
        .timeout(Duration::from_secs(15))
        .send()
        .await
        .map_err(|_| AppError::new(StatusCode::BAD_GATEWAY, "Layanan pembayaran sedang tidak bisa dihubungi. Coba lagi sebentar.").retryable())?;
    let data: Value = res.json().await.unwrap_or_default();
    if data["status_code"].as_str() == Some("404") || data["transaction_status"].as_str().is_none() {
        return Ok(None);
    }
    Ok(Some(data))
}

/// "UGC-...-R3" -> ("UGC-...", 3); tanpa akhiran -> (id, 1).
pub fn split_charge_id(charge_id: &str) -> (&str, i32) {
    if let Some((base, n)) = charge_id.rsplit_once("-R") {
        if !n.is_empty() && n.len() <= 3 && n.bytes().all(|b| b.is_ascii_digit()) {
            return (base, n.parse().unwrap_or(1));
        }
    }
    (charge_id, 1)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::PAYMENT_METHODS;

    fn method(id: &str) -> PaymentMethod {
        *PAYMENT_METHODS.iter().find(|m| m.id == id).unwrap()
    }

    fn req(id: &str) -> ChargeRequest<'static> {
        ChargeRequest {
            charge_id: "UGC-1",
            amount: 29_000,
            item_id: "coba",
            item_name: "Paket Coba - 30 kredit UGC Marketing",
            buyer_name: "Ani",
            buyer_email: "a@b.co",
            method: method(id),
            callback_url: "https://studioflow.akbaralatas.com/kredit?order=UGC-1",
        }
    }

    #[test]
    fn isi_charge_per_metode() {
        let q = charge_body(&req("qris"));
        assert_eq!(q["payment_type"], "qris");
        assert_eq!(q["qris"]["acquirer"], "gopay");
        assert_eq!(q["transaction_details"]["gross_amount"], 29_000);
        let m = charge_body(&req("mandiri"));
        assert_eq!(m["payment_type"], "echannel");
        let g = charge_body(&req("gopay"));
        assert_eq!(g["payment_type"], "gopay");
        assert_eq!(g["gopay"]["enable_callback"], true);
        assert_eq!(g["gopay"]["callback_url"], "https://studioflow.akbaralatas.com/kredit?order=UGC-1");
        let b = charge_body(&req("bni"));
        assert_eq!(b["payment_type"], "bank_transfer");
        assert_eq!(b["bank_transfer"]["bank"], "bni");
    }

    #[test]
    fn jawaban_charge_dibaca() {
        let qris = json!({ "status_code": "201", "transaction_id": "t1", "expiry_time": "2026-12-08 10:15:00",
            "actions": [{ "name": "generate-qr-code", "url": "https://api.sandbox.midtrans.com/v2/qris/t1/qr-code" }] });
        let i = parse_charge(&method("qris"), &qris).unwrap();
        assert!(i.qr_url.ends_with("qr-code"));
        assert_eq!(i.expiry.unwrap().to_rfc3339(), "2026-12-08T10:15:00+07:00");
        let va = json!({ "status_code": "201", "va_numbers": [{ "bank": "bni", "va_number": "9881234" }] });
        assert_eq!(parse_charge(&method("bni"), &va).unwrap().va_number, "9881234");
        let permata = json!({ "status_code": "201", "permata_va_number": "8562000" });
        assert_eq!(parse_charge(&method("permata"), &permata).unwrap().va_number, "8562000");
        let mandiri = json!({ "status_code": "201", "biller_code": "70012", "bill_key": "123456" });
        let m = parse_charge(&method("mandiri"), &mandiri).unwrap();
        assert_eq!((m.biller_code.as_str(), m.bill_key.as_str()), ("70012", "123456"));
        assert!(parse_charge(&method("bni"), &json!({ "status_code": "402", "status_message": "Payment channel is not activated." })).is_err());
        assert!(parse_charge(&method("qris"), &json!({ "status_code": "201" })).is_err());
        // GoPay (bentuk jawaban dari transaksi uji produksi 9 Des 2026)
        let gopay = json!({ "status_code": "201", "transaction_id": "t2", "expiry_time": "2026-12-09 16:19:33", "actions": [
            { "name": "generate-qr-code", "url": "https://api.midtrans.com/v2/gopay/t2/qr-code" },
            { "name": "generate-qr-code-v2", "url": "https://api.midtrans.com/v2/gopay/t2/qr-code-v2" },
            { "name": "deeplink-redirect", "url": "https://gopay.co.id/app/merchanttransfer?tref=X" },
            { "name": "get-status", "url": "https://api.midtrans.com/v2/t2/status" } ] });
        let g = parse_charge(&method("gopay"), &gopay).unwrap();
        assert!(g.qr_url.ends_with("/qr-code"));
        assert!(g.deeplink.starts_with("https://gopay.co.id/"));
        let bad_link = json!({ "status_code": "201", "actions": [{ "name": "deeplink-redirect", "url": "javascript:alert(1)" }] });
        assert!(parse_charge(&method("gopay"), &bad_link).is_err());
    }

    #[test]
    fn hanya_alamat_midtrans() {
        assert!(is_midtrans_url("https://api.midtrans.com/v2/qris/x/qr-code"));
        assert!(is_midtrans_url("https://api.sandbox.midtrans.com/v2/qris/x/qr-code"));
        assert!(!is_midtrans_url("http://api.midtrans.com/x"));
        assert!(!is_midtrans_url("https://midtrans.com.evil.co/x"));
        assert!(!is_midtrans_url("https://evilmidtrans.com/x"));
    }

    #[test]
    fn nomor_charge_pengganti() {
        assert_eq!(split_charge_id("UGC-261208-AB12C"), ("UGC-261208-AB12C", 1));
        assert_eq!(split_charge_id("UGC-261208-AB12C-R4"), ("UGC-261208-AB12C", 4));
        assert_eq!(split_charge_id("UGC-261208-AB12C-Rx"), ("UGC-261208-AB12C-Rx", 1));
    }
}
