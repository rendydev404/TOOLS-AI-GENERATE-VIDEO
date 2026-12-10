//! SnapGenAI (api.snapgen.ai): pembuatan gambar Nano Banana dengan foto acuan. Dipakai untuk Foto Produk dan bahan
//! video yang memakai foto acuan, karena jalur gambar Nexabot (/api/v1/image) sedang mati (Des 2026).
//! Alur: kirim multipart ke /uapi/v1/generate_image -> dapat uuid -> cek /uapi/v1/history/{uuid} sampai status 2 -> unduh.
//! Kunci hanya ada di server (SNAPGEN_API_KEY), dikirim lewat header x-api-key.
use crate::error::AppError;
use crate::nexabot::{download_image, is_blocked, ImageFile, BLOCKED_MSG};
use crate::state::AppState;
use axum::http::StatusCode;
use base64::Engine as _;
use serde_json::Value;
use std::time::{Duration, Instant};

/// Batas tunggu total satu foto. Uji 10 Des 2026: 1 foto acuan, 9:16, 1K = ±3,5 menit. Harus di bawah batas
/// job terputus di generate.rs (ORPHAN_IMAGE_MINUTES), sama seperti jalur Pro Nexabot dulu.
pub const WAIT_SECS: u64 = 480;
const POLL_EVERY: Duration = Duration::from_secs(4);

/// Ukuran yang diterima SnapGen: 1:1, 16:9, 9:16, 4:3, 3:4. Ukuran lain dipetakan ke yang terdekat.
/// Halaman Foto Produk mengirim pilihan 3:4 sebagai "4:5".
pub fn aspect_for(aspect: &str) -> &'static str {
    match aspect {
        "16:9" => "16:9",
        "9:16" => "9:16",
        "4:5" | "2:3" => "3:4",
        "5:4" | "3:2" => "4:3",
        _ => "1:1",
    }
}

/// Ubah data URI (sudah divalidasi parse_media) jadi (byte, mime, nama file).
fn decode_data_uri(s: &str, i: usize) -> Option<(Vec<u8>, &'static str, String)> {
    let rest = s.strip_prefix("data:image/")?;
    let (kind, b64) = rest.split_once(";base64,")?;
    let (mime, ext) = match kind {
        "png" => ("image/png", "png"),
        "webp" => ("image/webp", "webp"),
        _ => ("image/jpeg", "jpg"),
    };
    let bytes = base64::engine::general_purpose::STANDARD.decode(b64).ok()?;
    Some((bytes, mime, format!("acuan-{i}.{ext}")))
}

fn busy() -> AppError {
    AppError::new(StatusCode::BAD_GATEWAY, "Layanan foto AI sedang sibuk. Kredit dikembalikan, coba lagi.").retryable()
}

/// Pesan aman untuk pengguna dari error SnapGen. Detail asli hanya masuk log server.
fn map_failure(status: u16, body: &str) -> AppError {
    tracing::warn!(status, body = %body.chars().take(500).collect::<String>(), "snapgen menolak");
    if is_blocked(body) {
        return AppError::new(StatusCode::UNPROCESSABLE_ENTITY, BLOCKED_MSG);
    }
    match status {
        401 | 403 => AppError::unavailable("Layanan foto AI belum siap. Hubungi admin."),
        402 => AppError::unavailable("Saldo layanan foto AI habis. Hubungi admin."),
        429 => AppError::new(StatusCode::TOO_MANY_REQUESTS, "Antrean foto AI penuh. Tunggu 1 menit lalu coba lagi.").retryable(),
        _ => busy(),
    }
}

pub fn enabled(state: &AppState) -> bool {
    !state.cfg.snapgen_key.is_empty()
}

/// Buat satu gambar. `images` = foto acuan (data URI) supaya produk/wajah sama persis.
pub async fn image(state: &AppState, prompt: &str, aspect: &str, images: &[String]) -> Result<ImageFile, AppError> {
    let base = &state.cfg.snapgen_base;
    let mut form = reqwest::multipart::Form::new()
        .text("prompt", prompt.to_string())
        .text("model", state.cfg.snapgen_model.clone())
        .text("aspect_ratio", aspect_for(aspect))
        .text("resolution", "1K")
        .text("output_format", "jpeg");
    for (i, uri) in images.iter().enumerate() {
        let (bytes, mime, name) = decode_data_uri(uri, i).ok_or_else(|| AppError::bad_request("Foto acuan tidak valid."))?;
        let part = reqwest::multipart::Part::bytes(bytes).file_name(name).mime_str(mime).map_err(|_| AppError::internal())?;
        form = form.part("files", part);
    }
    let res = state
        .http
        .post(format!("{base}/uapi/v1/generate_image"))
        .header("x-api-key", &state.cfg.snapgen_key)
        .multipart(form)
        .timeout(Duration::from_secs(90))
        .send()
        .await
        .map_err(|err| {
            tracing::warn!(error = %err, "kirim ke snapgen gagal");
            busy()
        })?;
    let status = res.status().as_u16();
    let body = res.text().await.unwrap_or_default();
    if !(200..300).contains(&status) {
        return Err(map_failure(status, &body));
    }
    let uuid = serde_json::from_str::<Value>(&body)
        .ok()
        .and_then(|v| v["uuid"].as_str().map(str::to_string))
        .filter(|u| valid_uuid(u))
        .ok_or_else(|| map_failure(502, &body))?;

    let started = Instant::now();
    loop {
        tokio::time::sleep(POLL_EVERY).await;
        if started.elapsed() > Duration::from_secs(WAIT_SECS) {
            tracing::warn!(uuid, "snapgen terlalu lama");
            return Err(AppError::new(StatusCode::GATEWAY_TIMEOUT, "Foto terlalu lama dibuat. Kredit dikembalikan, coba lagi.").retryable());
        }
        let h = match history(state, &uuid).await {
            Ok(h) => h,
            // Gangguan sesaat saat mengecek: coba lagi di putaran berikutnya.
            Err(err) => {
                tracing::warn!(uuid, error = %err, "cek status snapgen gagal");
                continue;
            }
        };
        match h["status"].as_i64() {
            Some(2) => {
                let item = &h["generated_image"][0];
                // http:// hanya untuk SnapGen tiruan saat uji lokal (DEV_MODE).
                let url_ok = |u: &&str| u.starts_with("https://") || (state.cfg.dev_mode && u.starts_with("http://"));
                let url = item["image_url"].as_str().filter(url_ok).ok_or_else(|| {
                    tracing::warn!(uuid, "snapgen selesai tanpa link gambar");
                    busy()
                })?;
                let (bytes, mime) = download_image(state, url, false).await?;
                tracing::info!(uuid, credit = ?h["used_credit"].as_i64(), secs = started.elapsed().as_secs(), "foto snapgen selesai");
                // Link SnapGen bertanda tangan dan kedaluwarsa, jadi tidak disimpan sebagai result_url.
                return Ok(ImageFile { bytes, mime, url: None, width: None, height: None });
            }
            Some(3) => {
                let err = [h["error_message"].as_str(), h["generated_image"][0]["error_message"].as_str(), h["error_code"].as_str()]
                    .into_iter()
                    .flatten()
                    .collect::<Vec<_>>()
                    .join(" ");
                return Err(map_failure(500, &err));
            }
            _ => {}
        }
    }
}

async fn history(state: &AppState, uuid: &str) -> Result<Value, reqwest::Error> {
    state
        .http
        .get(format!("{}/uapi/v1/history/{uuid}", state.cfg.snapgen_base))
        .header("x-api-key", &state.cfg.snapgen_key)
        .header("accept", "application/json")
        .timeout(Duration::from_secs(20))
        .send()
        .await?
        .error_for_status()?
        .json::<Value>()
        .await
}

/// uuid dari SnapGen hanya boleh huruf/angka/strip, supaya aman dipakai di path URL.
fn valid_uuid(u: &str) -> bool {
    (8..=64).contains(&u.len()) && u.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ukuran_dipetakan_ke_yang_didukung() {
        assert_eq!(aspect_for("4:5"), "3:4");
        assert_eq!(aspect_for("9:16"), "9:16");
        assert_eq!(aspect_for("auto"), "1:1");
        assert_eq!(aspect_for("3:2"), "4:3");
    }

    #[test]
    fn uuid_dan_data_uri() {
        assert!(valid_uuid("97c8ed9e-f467-11f1-9518-5ea75a21f6bf"));
        assert!(!valid_uuid("../account"));
        let (b, mime, name) = decode_data_uri("data:image/png;base64,iVBORw0KGgo=", 0).unwrap();
        assert_eq!((b[0], mime, name.as_str()), (0x89, "image/png", "acuan-0.png"));
    }

    #[test]
    fn error_snapgen_jadi_pesan_aman() {
        assert_eq!(map_failure(402, "insufficient credit").status, StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(map_failure(500, "blocked by safety filter").status, StatusCode::UNPROCESSABLE_ENTITY);
        assert!(map_failure(500, "x").retryable);
    }
}
