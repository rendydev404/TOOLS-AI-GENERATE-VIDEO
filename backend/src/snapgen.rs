//! SnapGenAI (api.snapgen.ai): 1) gambar Nano Banana dengan foto acuan, untuk Foto Produk dan bahan video berfoto acuan,
//! karena jalur gambar Nexabot (/api/v1/image) sedang mati (Des 2026). 2) video Omni 1.2 Flash sebagai cadangan Nexabot
//! (dipilih oleh video_route.rs).
//! Alur gambar: kirim multipart ke /uapi/v1/generate_image -> dapat uuid -> cek /uapi/v1/history/{uuid} sampai status 2 -> unduh.
//! Kunci hanya ada di server (SNAPGEN_API_KEY), dikirim lewat header x-api-key.
use crate::error::AppError;
use crate::nexabot::{download_image, is_blocked, ImageFile, VideoRequest, BLOCKED_MSG};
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

/// Model gambar yang masih didukung Google menurut dokumen SnapGen (Des 2026), urut sesuai pilihan. Model sering
/// dihentikan tiba-tiba (nano-banana-pro, 11 Des 2026), jadi bila ditolak langsung dicoba model berikutnya.
const IMAGE_MODELS: [&str; 3] = ["nano-banana-2.1", "nano-banana-3", "nano-banana-2-lite"];

fn unsupported_model(body: &str) -> bool {
    body.contains("MODEL_NOT_SUPPORTED")
}

/// Satu foto belum jadi setelah ini (normalnya 30-120 dtk): model berikutnya ikut mengerjakan, yang selesai duluan dipakai.
const IMAGE_HEDGE_SECS: u64 = 150;

/// Buat satu gambar. `images` = foto acuan (data URI) supaya produk/wajah sama persis.
pub async fn image(state: &AppState, prompt: &str, aspect: &str, images: &[String]) -> Result<ImageFile, AppError> {
    let first = state.cfg.snapgen_model.as_str();
    let mut models = std::iter::once(first).chain(IMAGE_MODELS.iter().copied().filter(|m| *m != first));
    let mut running: Vec<String> = Vec::new();
    let mut last = busy();
    let started = Instant::now();
    let mut sent_at = started;
    loop {
        // Kirim bila belum ada yang berjalan (awal / semua gagal), atau yang berjalan terlalu lama.
        while running.is_empty() || sent_at.elapsed() > Duration::from_secs(IMAGE_HEDGE_SECS) {
            let Some(model) = models.next() else { break };
            sent_at = Instant::now();
            match submit_image(state, model, prompt, aspect, images).await {
                Ok(Some(uuid)) => running.push(uuid),
                Ok(None) => tracing::warn!(model, "model gambar snapgen sudah tidak didukung, coba model lain"),
                Err(err) if err.retryable => last = err,
                Err(err) if running.is_empty() => return Err(err),
                Err(err) => last = err,
            }
        }
        if running.is_empty() {
            return Err(last);
        }
        if started.elapsed() > Duration::from_secs(WAIT_SECS) {
            tracing::warn!(?running, "snapgen terlalu lama");
            return Err(AppError::new(StatusCode::GATEWAY_TIMEOUT, "Foto terlalu lama dibuat. Kredit dikembalikan, coba lagi.").retryable());
        }
        tokio::time::sleep(POLL_EVERY).await;
        let mut i = 0;
        while i < running.len() {
            match poll_image(state, &running[i]).await {
                Ok(Some(img)) => {
                    tracing::info!(uuid = %running[i], secs = started.elapsed().as_secs(), "foto snapgen selesai");
                    return Ok(img);
                }
                Ok(None) => i += 1,
                // Ditolak filter: model lain akan menolak hal yang sama.
                Err(err) if !err.retryable => return Err(err),
                Err(err) => {
                    last = err;
                    running.remove(i);
                }
            }
        }
    }
}

/// Kirim permintaan gambar. Ok(None) = model ini sudah dihentikan (tidak ditagih).
async fn submit_image(state: &AppState, model: &str, prompt: &str, aspect: &str, images: &[String]) -> Result<Option<String>, AppError> {
    let base = &state.cfg.snapgen_base;
    let mut form = reqwest::multipart::Form::new()
        .text("prompt", prompt.to_string())
        .text("model", model.to_string())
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
        return if unsupported_model(&body) { Ok(None) } else { Err(map_failure(status, &body)) };
    }
    let uuid = serde_json::from_str::<Value>(&body)
        .ok()
        .and_then(|v| v["uuid"].as_str().map(str::to_string))
        .filter(|u| valid_uuid(u))
        .ok_or_else(|| map_failure(502, &body))?;
    Ok(Some(uuid))
}

/// Cek satu foto. Ok(None) = masih dibuat. Gangguan sesaat saat mengecek dianggap masih dibuat.
async fn poll_image(state: &AppState, uuid: &str) -> Result<Option<ImageFile>, AppError> {
    let h = match history(state, uuid).await {
        Ok(h) => h,
        Err(err) => {
            tracing::warn!(uuid, error = %err, "cek status snapgen gagal");
            return Ok(None);
        }
    };
    let item = &h["generated_image"][0];
    match h["status"].as_i64() {
        Some(2) => {
            // http:// hanya untuk SnapGen tiruan saat uji lokal (DEV_MODE).
            let url_ok = |u: &&str| u.starts_with("https://") || (state.cfg.dev_mode && u.starts_with("http://"));
            let url = item["image_url"].as_str().filter(url_ok).ok_or_else(|| {
                tracing::warn!(uuid, "snapgen selesai tanpa link gambar");
                busy()
            })?;
            let (bytes, mime) = download_image(state, url, false).await?;
            // Link SnapGen bertanda tangan dan kedaluwarsa, jadi tidak disimpan sebagai result_url.
            Ok(Some(ImageFile { bytes, mime, url: None, width: None, height: None }))
        }
        Some(3) => {
            let err = [h["error_message"].as_str(), item["error_message"].as_str(), h["error_code"].as_str()].into_iter().flatten().collect::<Vec<_>>().join(" ");
            Err(map_failure(500, &err))
        }
        _ => Ok(None),
    }
}

// ---------------------------------------------------------------- Video (Omni 1.2 Flash)

const VIDEO_MODEL: &str = "omni-1.2-flash";
const VIDEO_SUBMIT_TIMEOUT_SECS: u64 = 60;
/// SnapGen menerima paling banyak 3 gambar bahan.
const VIDEO_MAX_REFS: usize = 3;

pub struct VideoSubmitted {
    pub uuid: String,
    pub credits: i32,
}

pub enum VideoStatus {
    Processing,
    Done { url: String, credits: Option<i32> },
    Failed { error: String, blocked: bool },
}

const VIDEO_BUSY: &str = "Server AI sedang penuh. Kredit dikembalikan, coba lagi sebentar lagi.";

fn map_video_failure(status: u16, body: &str) -> AppError {
    tracing::warn!(status, body = %body.chars().take(500).collect::<String>(), "snapgen menolak video");
    if is_blocked(body) {
        return AppError::new(StatusCode::UNPROCESSABLE_ENTITY, BLOCKED_MSG);
    }
    AppError::new(StatusCode::BAD_GATEWAY, VIDEO_BUSY).retryable()
}

/// Kirim video Omni. sfv = gambar pertama jadi frame awal, i2v = gambar jadi bahan (orang/produk/tempat).
pub async fn submit_video(state: &AppState, r: &VideoRequest) -> Result<VideoSubmitted, AppError> {
    let mut form = reqwest::multipart::Form::new()
        .text("prompt", r.prompt.clone())
        .text("model", VIDEO_MODEL)
        .text("resolution", format!("{}p", r.resolution))
        .text("duration", r.duration_s.to_string())
        .text("aspect_ratio", r.aspect.clone());
    if !r.media.is_empty() {
        form = form.text("mode_image", if r.mode == "sfv" { "frame" } else { "ingredient" });
        if r.media.len() > VIDEO_MAX_REFS {
            tracing::warn!(refs = r.media.len(), "snapgen hanya menerima 3 foto acuan, sisanya dilewati");
        }
    }
    for (i, uri) in r.media.iter().take(VIDEO_MAX_REFS).enumerate() {
        let (bytes, mime, name) = decode_data_uri(uri, i).ok_or_else(|| AppError::bad_request("Foto acuan tidak valid."))?;
        let part = reqwest::multipart::Part::bytes(bytes).file_name(name).mime_str(mime).map_err(|_| AppError::internal())?;
        form = form.part("ref_images", part);
    }
    let res = state
        .http
        .post(format!("{}/uapi/v1/video-gen/veo", state.cfg.snapgen_base))
        .header("x-api-key", &state.cfg.snapgen_key)
        .multipart(form)
        .timeout(Duration::from_secs(VIDEO_SUBMIT_TIMEOUT_SECS))
        .send()
        .await
        .map_err(|err| map_video_failure(0, &err.to_string()))?;
    let status = res.status().as_u16();
    let body = res.text().await.unwrap_or_default();
    if !(200..300).contains(&status) {
        return Err(map_video_failure(status, &body));
    }
    let v: Value = serde_json::from_str(&body).unwrap_or_default();
    let uuid = v["uuid"].as_str().filter(|u| valid_uuid(u)).ok_or_else(|| map_video_failure(502, &body))?.to_string();
    Ok(VideoSubmitted { uuid, credits: v["estimated_credit"].as_i64().unwrap_or(0) as i32 })
}

/// Motion Control lewat Omni 1.2 Flash "edit video": 1 video referensi + 1 foto bahan (mode ingredient). Panjang hasil
/// mengikuti video referensi. ±54 kredit SnapGen per video.
pub async fn submit_motion(state: &AppState, m: &crate::video_route::MotionReq) -> Result<VideoSubmitted, AppError> {
    let b64 = base64::engine::general_purpose::STANDARD;
    let decode = |uri: &str, prefix: &str| uri.strip_prefix(prefix).and_then(|r| r.split_once(";base64,")).and_then(|(_, d)| b64.decode(d).ok());
    let video = decode(&m.video, "data:video/").ok_or_else(|| AppError::bad_request("Video referensi tidak valid."))?;
    let image = decode(&m.image, "data:image/").ok_or_else(|| AppError::bad_request("Foto tidak valid."))?;
    let part = |bytes: Vec<u8>, name: &str, mime: &str| reqwest::multipart::Part::bytes(bytes).file_name(name.to_string()).mime_str(mime).map_err(|_| AppError::internal());
    let form = reqwest::multipart::Form::new()
        .text("prompt", m.prompt.clone())
        .text("model", VIDEO_MODEL)
        .text("resolution", "720p")
        .text("duration", m.duration_s.clamp(3, 15).to_string())
        .text("aspect_ratio", m.aspect.clone())
        .text("mode_image", "ingredient")
        .part("ref_images", part(image, "karakter.jpg", "image/jpeg")?)
        .part("ref_videos", part(video, "gerakan.mp4", "video/mp4")?);
    let res = state
        .http
        .post(format!("{}/uapi/v1/video-gen/veo", state.cfg.snapgen_base))
        .header("x-api-key", &state.cfg.snapgen_key)
        .multipart(form)
        .timeout(Duration::from_secs(VIDEO_SUBMIT_TIMEOUT_SECS * 2))
        .send()
        .await
        .map_err(|err| map_video_failure(0, &err.to_string()))?;
    let status = res.status().as_u16();
    let body = res.text().await.unwrap_or_default();
    if !(200..300).contains(&status) {
        return Err(map_video_failure(status, &body));
    }
    let v: Value = serde_json::from_str(&body).unwrap_or_default();
    let uuid = v["uuid"].as_str().filter(|u| valid_uuid(u)).ok_or_else(|| map_video_failure(502, &body))?.to_string();
    Ok(VideoSubmitted { uuid, credits: v["estimated_credit"].as_i64().unwrap_or(0) as i32 })
}

pub async fn video_status(state: &AppState, uuid: &str) -> Result<VideoStatus, reqwest::Error> {
    Ok(parse_video_status(&history(state, uuid).await?, state.cfg.dev_mode))
}

fn parse_video_status(h: &Value, allow_http: bool) -> VideoStatus {
    let item = &h["generated_video"][0];
    match h["status"].as_i64() {
        Some(2) => match item["video_url"].as_str().filter(|u| u.starts_with("https://") || (allow_http && u.starts_with("http://"))) {
            Some(url) => VideoStatus::Done { url: url.to_string(), credits: h["used_credit"].as_i64().map(|c| c as i32) },
            None => VideoStatus::Failed { error: VIDEO_BUSY.into(), blocked: false },
        },
        Some(3) => {
            let raw = [h["error_code"].as_str(), h["error_message"].as_str(), item["error_message"].as_str()].into_iter().flatten().collect::<Vec<_>>().join(" ");
            tracing::warn!(uuid = h["uuid"].as_str().unwrap_or_default(), raw, "snapgen: video gagal");
            let blocked = is_blocked(&raw);
            VideoStatus::Failed { error: if blocked { BLOCKED_MSG.into() } else { VIDEO_BUSY.into() }, blocked }
        }
        _ => VideoStatus::Processing,
    }
}

/// Buka file video hasil. Link SnapGen bertanda tangan & kedaluwarsa, jadi selalu diminta baru.
pub async fn open_video(state: &AppState, uuid: &str, range: Option<&str>) -> Result<reqwest::Response, AppError> {
    let gone = || AppError::new(StatusCode::BAD_GATEWAY, "File video tidak bisa diunduh. Coba lagi.").retryable();
    let VideoStatus::Done { url, .. } = video_status(state, uuid).await.map_err(|_| gone())? else { return Err(gone()) };
    let mut req = state.http.get(url).timeout(Duration::from_secs(300));
    if let Some(r) = range.filter(|r| crate::nexabot::is_valid_range(r)) {
        req = req.header("Range", r);
    }
    let res = req.send().await.map_err(|_| gone())?;
    if res.status().is_success() { Ok(res) } else { Err(gone()) }
}

/// Sisa kredit SnapGen (dicatat di log saat server menyala, supaya kunci yang salah langsung ketahuan).
pub async fn balance(state: &AppState) -> Option<i64> {
    let res = state
        .http
        .get(format!("{}/uapi/v1/account", state.cfg.snapgen_base))
        .header("x-api-key", &state.cfg.snapgen_key)
        .timeout(Duration::from_secs(15))
        .send()
        .await
        .ok()?;
    res.json::<Value>().await.ok()?["user_credit"]["available_credit"].as_i64()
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
    fn status_video() {
        let done = serde_json::json!({"status":2,"used_credit":24,"generated_video":[{"video_url":"https://x/v.mp4"}]});
        assert!(matches!(parse_video_status(&done, false), VideoStatus::Done { credits: Some(24), .. }));
        assert!(matches!(parse_video_status(&serde_json::json!({"status":0}), false), VideoStatus::Processing));
        let rai = serde_json::json!({"status":3,"error_code":"GEMINI_RAI_MEDIA_FILTERED"});
        assert!(matches!(parse_video_status(&rai, false), VideoStatus::Failed { blocked: true, .. }));
        let busy = serde_json::json!({"status":3,"error_code":"GEMINI_RATE_LIMIT"});
        assert!(matches!(parse_video_status(&busy, false), VideoStatus::Failed { blocked: false, .. }));
        assert!(unsupported_model(r#"{"detail":{"error_code":"MODEL_NOT_SUPPORTED_BY_GOOGLE"}}"#));
    }

    #[test]
    fn error_snapgen_jadi_pesan_aman() {
        assert_eq!(map_failure(402, "insufficient credit").status, StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(map_failure(500, "blocked by safety filter").status, StatusCode::UNPROCESSABLE_ENTITY);
        assert!(map_failure(500, "x").retryable);
    }
}
