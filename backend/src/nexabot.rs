//! Klien API Nexabot (https://nexabot.id/developers). Aturan sama dengan shared/nexabot.ts yang sudah diuji langsung:
//! - Nilai yang salah (mis. resolution 999) DITERIMA & DITAGIH Nexabot diam-diam, jadi semua divalidasi di sini.
//! - Omni Flash menerima prompt panjang tanpa error, tapi hanya bagian awalnya yang dipakai (uji 8 Des 2026: dialog di
//!   karakter ke-4.518 = video bisu), jadi dibatasi 1.000 karakter. Veo maks 1.500 karakter. File Omni dihapus 30 menit setelah selesai.
//! - Gambar: tanpa foto acuan memakai jalur cepat `mode: img` (±18 dtk, uji 7 Des 2026); dengan foto acuan memakai
//!   /api/v1/image (Nano Banana Pro 2.1, sinkron, bisa lama).
use crate::error::AppError;
use crate::state::AppState;
use axum::http::StatusCode;
use serde_json::{json, Value};
use std::time::{Duration, Instant};

pub const OMNI_PROMPT_MAX: usize = 1000;
pub const VEO_PROMPT_MAX: usize = 1500;
pub const IMAGE_PROMPT_MAX: usize = 4000;
pub const MEDIA_MAX_DATA_URI: usize = 6 * 1024 * 1024;
pub const IMAGE_MAX_REFS: usize = 10;
pub const IMAGE_ASPECTS: [&str; 8] = ["auto", "1:1", "16:9", "9:16", "4:5", "5:4", "3:2", "2:3"];
const IMAGE_DOWNLOAD_MAX: usize = 15 * 1024 * 1024;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Engine {
    Omni,
    Veo,
}

impl Engine {
    pub fn as_str(self) -> &'static str {
        match self {
            Engine::Omni => "omni",
            Engine::Veo => "veo",
        }
    }
    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "omni" => Some(Engine::Omni),
            "veo" => Some(Engine::Veo),
            _ => None,
        }
    }
}

#[derive(Debug, Clone)]
pub struct VideoRequest {
    pub engine: Engine,
    pub mode: String,
    pub prompt: String,
    pub aspect: String,
    pub duration_s: i64,
    pub resolution: i64,
    pub media: Vec<String>,
}

fn is_data_uri(s: &str) -> bool {
    let Some(rest) = s.strip_prefix("data:image/") else { return false };
    let Some((kind, b64)) = rest.split_once(";base64,") else { return false };
    matches!(kind, "png" | "jpeg" | "webp")
        && !b64.is_empty()
        && b64.trim_end_matches('=').bytes().all(|c| c.is_ascii_alphanumeric() || c == b'+' || c == b'/')
}

fn parse_media(v: &Value) -> Result<Vec<String>, String> {
    if v.is_null() {
        return Ok(vec![]);
    }
    let arr = v.as_array().ok_or("Format foto acuan tidak valid.")?;
    let mut out = Vec::with_capacity(arr.len());
    for item in arr {
        let s = item.as_str().filter(|s| is_data_uri(s)).ok_or("Foto acuan harus JPG, PNG, atau WEBP.")?;
        if s.len() > MEDIA_MAX_DATA_URI {
            return Err("Foto acuan terlalu besar.".into());
        }
        out.push(s.to_string());
    }
    Ok(out)
}

/// Cek permintaan video dari browser. Pesan error aman ditampilkan.
pub fn parse_video_request(b: &Value) -> Result<VideoRequest, String> {
    let engine = match b.get("engine").and_then(|v| v.as_str()) {
        None => Engine::Omni,
        Some(s) => Engine::parse(s).ok_or("Model video tidak dikenal.")?,
    };
    let mode = b.get("mode").and_then(|v| v.as_str()).unwrap_or_default().to_string();
    let limits: (usize, usize) = match (engine, mode.as_str()) {
        (_, "t2v") => (0, 0),
        (Engine::Omni, "sfv") => (1, 1),
        (Engine::Omni, "i2v") => (1, 5),
        (Engine::Veo, "i2v") => (1, 3),
        _ => return Err("Jenis video tidak didukung model ini.".into()),
    };
    let prompt = b.get("prompt").and_then(|v| v.as_str()).unwrap_or_default().trim().to_string();
    if prompt.is_empty() {
        return Err("Prompt kosong.".into());
    }
    let max_prompt = if engine == Engine::Veo { VEO_PROMPT_MAX } else { OMNI_PROMPT_MAX };
    if prompt.chars().count() > max_prompt {
        return Err(format!("Prompt terlalu panjang untuk model ini (maks {max_prompt} karakter)."));
    }
    let aspect = b.get("aspect").and_then(|v| v.as_str()).unwrap_or_default().to_string();
    if aspect != "9:16" && aspect != "16:9" {
        return Err("Ukuran video harus 9:16 atau 16:9.".into());
    }
    let duration = b.get("durationS").and_then(|v| v.as_f64()).unwrap_or(f64::NAN);
    let whole = duration.fract() == 0.0;
    let duration_s = duration as i64;
    match engine {
        Engine::Omni if !(whole && (3..=15).contains(&duration_s)) => return Err("Durasi harus 3-15 detik.".into()),
        Engine::Veo if mode == "t2v" && !(whole && [4, 6, 8].contains(&duration_s)) => {
            return Err("Durasi Veo harus 4, 6, atau 8 detik.".into())
        }
        _ => {}
    }
    let resolution = match b.get("resolution") {
        None | Some(Value::Null) => 720,
        Some(v) => v.as_i64().unwrap_or(0),
    };
    if resolution != 720 && resolution != 1080 {
        return Err("Resolusi harus 720 atau 1080.".into());
    }
    let media = parse_media(b.get("media").unwrap_or(&Value::Null))?;
    let (min, max) = limits;
    if media.len() < min || media.len() > max {
        return Err(if min == max {
            if min == 0 {
                "Jenis video ini tidak memakai foto acuan.".into()
            } else {
                format!("Jenis video ini butuh tepat {min} foto acuan.")
            }
        } else {
            format!("Jenis video ini butuh {min}-{max} foto acuan.")
        });
    }
    let duration_s = if engine == Engine::Veo && mode == "i2v" { 8 } else { duration_s };
    Ok(VideoRequest { engine, mode, prompt, aspect, duration_s, resolution, media })
}

pub fn upstream_video_body(r: &VideoRequest) -> Value {
    let ratio = if r.aspect == "9:16" { 2 } else { 1 };
    let mut body = match r.engine {
        Engine::Veo => {
            let mut b = json!({ "mode": r.mode, "prompt": r.prompt, "ratio": ratio });
            if r.mode == "t2v" {
                b["duration"] = json!(r.duration_s);
            }
            b
        }
        // r2v: panjang hasil mengikuti video referensi, duration tidak dikirim.
        Engine::Omni if r.mode == "r2v" => json!({
            "model": "omni_flash", "mode": r.mode, "prompt": r.prompt, "ratio": ratio, "resolution": r.resolution,
        }),
        Engine::Omni => json!({
            "model": "omni_flash", "mode": r.mode, "prompt": r.prompt,
            "ratio": ratio, "resolution": r.resolution, "duration": r.duration_s,
        }),
    };
    if !r.media.is_empty() {
        body["media"] = json!(r.media);
    }
    body
}

pub struct ImageRequest {
    pub prompt: String,
    pub aspect: String,
    pub images: Vec<String>,
}

pub fn parse_image_request(b: &Value) -> Result<ImageRequest, String> {
    let prompt = b.get("prompt").and_then(|v| v.as_str()).unwrap_or_default().trim().to_string();
    if prompt.is_empty() {
        return Err("Prompt kosong.".into());
    }
    if prompt.chars().count() > IMAGE_PROMPT_MAX {
        return Err(format!("Prompt terlalu panjang (maks {IMAGE_PROMPT_MAX} karakter)."));
    }
    let aspect = b.get("aspect").and_then(|v| v.as_str()).unwrap_or("auto").to_string();
    if !IMAGE_ASPECTS.contains(&aspect.as_str()) {
        return Err("Ukuran foto tidak dikenal.".into());
    }
    let images = parse_media(b.get("images").unwrap_or(&Value::Null))?;
    if images.len() > IMAGE_MAX_REFS {
        return Err(format!("Maksimal {IMAGE_MAX_REFS} foto acuan."));
    }
    Ok(ImageRequest { prompt, aspect, images })
}

// ---------------------------------------------------------------- Error

pub(crate) fn is_blocked(t: &str) -> bool {
    let t = t.to_lowercase();
    ["safety", "blocked", "prohibited", "policy", "sensitive", "filter"].iter().any(|k| t.contains(k))
}

pub(crate) const BLOCKED_MSG: &str = "Ditolak filter keamanan AI. Ubah sedikit isi prompt atau ganti foto acuannya.";

/// Ubah respons gagal Nexabot jadi pesan aman. Detail asli hanya masuk log server.
pub fn map_http_error(status: u16, upstream: &str, path: &str) -> AppError {
    tracing::warn!(status, path, upstream, "nexabot menolak");
    match status {
        400 => AppError::bad_request(if upstream.is_empty() {
            "Permintaan ditolak layanan AI.".to_string()
        } else {
            format!("Permintaan ditolak layanan AI: {upstream}")
        }),
        401 | 403 => AppError::unavailable("Layanan AI belum tersambung dengan benar. Hubungi admin."),
        402 => AppError::unavailable("Saldo layanan AI sedang habis. Hubungi admin."),
        404 => AppError::not_found("Hasil tidak ditemukan atau sudah kedaluwarsa."),
        409 => AppError::new(StatusCode::CONFLICT, "Video belum selesai dibuat.").retryable(),
        410 => AppError::new(StatusCode::GONE, "File hasil sudah kedaluwarsa (lebih dari 30 menit). Buat ulang videonya."),
        429 => AppError::too_many("Terlalu banyak permintaan ke AI. Tunggu sebentar lalu coba lagi."),
        502 if is_blocked(upstream) => AppError::new(StatusCode::UNPROCESSABLE_ENTITY, BLOCKED_MSG),
        502 => AppError::new(StatusCode::BAD_GATEWAY, "AI gagal membuat hasil. Kredit dikembalikan, coba lagi.").retryable(),
        503 => AppError::unavailable("Layanan AI sedang tidak tersedia. Coba beberapa menit lagi.").retryable(),
        _ => AppError::new(StatusCode::BAD_GATEWAY, "Layanan AI sedang bermasalah. Coba lagi nanti.").retryable(),
    }
}

fn network_error(err: &reqwest::Error) -> AppError {
    if err.is_timeout() {
        AppError::new(StatusCode::BAD_GATEWAY, "Layanan AI terlalu lama menjawab. Coba lagi.").retryable()
    } else {
        AppError::new(StatusCode::BAD_GATEWAY, "Gagal menghubungi layanan AI.").retryable()
    }
}

fn require_key(state: &AppState) -> Result<(), AppError> {
    if state.cfg.generate_enabled() {
        Ok(())
    } else {
        Err(AppError::unavailable("Fitur generate belum dibuka."))
    }
}

async fn call_json(state: &AppState, method: reqwest::Method, path: &str, body: Option<&Value>, timeout: Duration) -> Result<Value, AppError> {
    require_key(state)?;
    let mut req = state.http.request(method, format!("{}{}", state.cfg.nexabot_base, path)).header("x-api-key", &state.cfg.nexabot_key).timeout(timeout);
    if let Some(b) = body {
        req = req.json(b);
    }
    let res = req.send().await.map_err(|e| network_error(&e))?;
    let status = res.status().as_u16();
    let data: Value = res.json().await.unwrap_or_default();
    if !(200..300).contains(&status) || data.get("ok") == Some(&Value::Bool(false)) {
        let msg = data.get("error").and_then(|v| v.as_str()).unwrap_or_default();
        return Err(map_http_error(if (200..300).contains(&status) { 502 } else { status }, msg, path));
    }
    Ok(data)
}

/// Sisa kredit akun Nexabot (untuk dashboard admin). None = belum dikonfigurasi / gagal.
pub async fn balance(state: &AppState) -> Option<f64> {
    let data = call_json(state, reqwest::Method::GET, "/api/v1/api/credit", None, Duration::from_secs(10)).await.ok()?;
    data.get("credit").and_then(|v| v.as_f64())
}

pub fn valid_job_id(id: &str) -> bool {
    (8..=64).contains(&id.len()) && id.bytes().all(|c| c.is_ascii_hexdigit())
}

fn job_path(engine: Engine, id: &str) -> String {
    match engine {
        Engine::Veo => format!("/api/v1/veo/jobs/{id}"),
        Engine::Omni => format!("/api/v1/jobs/{id}"),
    }
}

// ---------------------------------------------------------------- Video

/// Batas waktu kirim ke Nexabot. Dipakai juga generate.rs untuk menentukan kapan job tanpa ID dianggap terputus.
/// Singkat supaya cepat pindah ke penyedia cadangan (video_route.rs) bila Nexabot tidak menjawab.
pub const VIDEO_SUBMIT_TIMEOUT_SECS: u64 = 45;
pub const IMAGE_SUBMIT_TIMEOUT_SECS: u64 = 540;

pub struct Submitted {
    pub job_id: String,
    pub est_seconds: i64,
}

pub async fn submit_video(state: &AppState, r: &VideoRequest) -> Result<Submitted, AppError> {
    let path = if r.engine == Engine::Veo { "/api/v1/veo" } else { "/api/v1/api" };
    let data = call_json(state, reqwest::Method::POST, path, Some(&upstream_video_body(r)), Duration::from_secs(VIDEO_SUBMIT_TIMEOUT_SECS)).await?;
    let job_id = data.get("job_id").and_then(|v| v.as_str()).unwrap_or_default().to_string();
    if !valid_job_id(&job_id) {
        return Err(AppError::new(StatusCode::BAD_GATEWAY, "Layanan AI tidak mengirim ID video.").retryable());
    }
    let est_seconds = data.get("est_seconds").and_then(|v| v.as_i64()).unwrap_or(if r.engine == Engine::Veo { 75 } else { 180 });
    Ok(Submitted { job_id, est_seconds })
}

fn friendly_progress(state: &str, raw: &str) -> &'static str {
    let raw = raw.to_lowercase();
    match state {
        "queued" => "Menunggu antrean AI…",
        "done" => "Video selesai.",
        "failed" => "Video gagal dibuat.",
        _ if raw.contains("quota") || raw.contains("retrying") => "Server AI sedang penuh, mencoba lagi otomatis…",
        _ if raw.contains("upload") => "Mengunggah bahan ke AI…",
        _ if raw.contains("send") => "Mengirim ke AI…",
        _ if raw.contains("download") => "Menyiapkan file video…",
        _ => "AI sedang membuat video…",
    }
}

fn friendly_failure(raw: &str) -> (&'static str, bool) {
    let r = raw.to_lowercase();
    if ["quota", "exhausted", "busy", "capacity", "overload", "timeout", "timed out"].iter().any(|k| r.contains(k)) {
        ("Server AI sedang penuh. Kredit dikembalikan, coba lagi sebentar lagi.", true)
    } else if is_blocked(raw) {
        (BLOCKED_MSG, false)
    } else {
        ("Video gagal dibuat. Kredit dikembalikan otomatis, silakan coba lagi.", true)
    }
}

/// Status job yang dirapikan (tanpa prompt panjang dari Nexabot).
pub fn normalize_job(engine: Engine, id: &str, job: &Value) -> Value {
    let state = match job.get("status").and_then(|v| v.as_str()) {
        Some(s @ ("queued" | "processing" | "done" | "failed")) => s,
        _ => "processing",
    };
    let raw = job.get("status_text").or_else(|| job.get("progress")).and_then(|v| v.as_str()).unwrap_or_default();
    let num = |k: &str| job.get(k).and_then(|v| v.as_i64());
    let mut out = json!({
        "id": id,
        "engine": engine.as_str(),
        "state": state,
        "progress": friendly_progress(state, raw),
        "width": num("width"),
        "height": num("height"),
        "sizeBytes": num("size_bytes"),
        "finishedAt": num("finished_at"),
        "expiresAt": num("local_expires_at"),
    });
    if state == "failed" {
        // Alasan asli hanya masuk log (untuk diagnosa), pengguna melihat pesan yang sudah dirapikan.
        tracing::warn!(id, raw = job.get("error").and_then(|v| v.as_str()).unwrap_or_default(), "nexabot: job gagal");
        let (error, retryable) = friendly_failure(job.get("error").and_then(|v| v.as_str()).unwrap_or_default());
        out["error"] = json!(error);
        out["retryable"] = json!(retryable);
    }
    if state == "done" && out["expiresAt"].is_null() && engine == Engine::Omni {
        if let Some(f) = num("finished_at") {
            out["expiresAt"] = json!(f + 30 * 60_000);
        }
    }
    out
}

pub async fn job_status(state: &AppState, engine: Engine, id: &str) -> Result<Value, AppError> {
    let data = call_json(state, reqwest::Method::GET, &job_path(engine, id), None, Duration::from_secs(10)).await?;
    let job = data.get("job").filter(|j| j.is_object()).ok_or_else(|| {
        AppError::new(StatusCode::BAD_GATEWAY, "Layanan AI tidak mengirim status video.").retryable()
    })?;
    Ok(normalize_job(engine, id, job))
}

/// Buka file hasil (stream). Range diteruskan untuk pemutar video. Veo menjawab 302; reqwest mengikutinya.
pub async fn open_file(state: &AppState, engine: Engine, id: &str, range: Option<&str>) -> Result<reqwest::Response, AppError> {
    require_key(state)?;
    let mut req = state
        .http
        .get(format!("{}{}/download", state.cfg.nexabot_base, job_path(engine, id)))
        .header("x-api-key", &state.cfg.nexabot_key)
        .timeout(Duration::from_secs(300));
    if let Some(r) = range.filter(|r| is_valid_range(r)) {
        req = req.header("Range", r);
    }
    let res = req.send().await.map_err(|e| network_error(&e))?;
    let status = res.status().as_u16();
    if status != 200 && status != 206 {
        let data: Value = res.json().await.unwrap_or_default();
        return Err(map_http_error(status, data.get("error").and_then(|v| v.as_str()).unwrap_or_default(), "download"));
    }
    Ok(res)
}

pub(crate) fn is_valid_range(r: &str) -> bool {
    r.strip_prefix("bytes=").is_some_and(|rest| {
        rest.split_once('-').is_some_and(|(a, b)| a.bytes().all(|c| c.is_ascii_digit()) && b.bytes().all(|c| c.is_ascii_digit()))
    })
}

// ---------------------------------------------------------------- Foto

pub struct ImageFile {
    pub bytes: Vec<u8>,
    pub mime: &'static str,
    pub url: Option<String>,
    pub width: Option<i64>,
    pub height: Option<i64>,
}

pub(crate) fn sniff_image(b: &[u8]) -> Option<&'static str> {
    if b.len() >= 8 && b[..4] == [0x89, 0x50, 0x4e, 0x47] {
        Some("image/png")
    } else if b.len() >= 3 && b[..3] == [0xff, 0xd8, 0xff] {
        Some("image/jpeg")
    } else if b.len() >= 12 && &b[..4] == b"RIFF" && &b[8..12] == b"WEBP" {
        Some("image/webp")
    } else {
        None
    }
}

pub(crate) async fn download_image(state: &AppState, url: &str, with_key: bool) -> Result<(Vec<u8>, &'static str), AppError> {
    let mut req = state.http.get(url).timeout(Duration::from_secs(60));
    if with_key {
        req = req.header("x-api-key", &state.cfg.nexabot_key);
    }
    let fail = || AppError::new(StatusCode::BAD_GATEWAY, "Foto hasil tidak bisa diunduh. Coba lagi.").retryable();
    let res = req.send().await.map_err(|_| fail())?;
    if !res.status().is_success() {
        return Err(fail());
    }
    if res.content_length().is_some_and(|l| l as usize > IMAGE_DOWNLOAD_MAX) {
        return Err(AppError::new(StatusCode::BAD_GATEWAY, "Foto hasil terlalu besar."));
    }
    let bytes = res.bytes().await.map_err(|_| fail())?;
    if bytes.len() > IMAGE_DOWNLOAD_MAX {
        return Err(AppError::new(StatusCode::BAD_GATEWAY, "Foto hasil terlalu besar."));
    }
    let mime = sniff_image(&bytes).ok_or_else(|| AppError::new(StatusCode::BAD_GATEWAY, "File hasil bukan foto."))?;
    Ok((bytes.to_vec(), mime))
}

/// Jalur cepat tanpa foto acuan: `mode: img` (job singkat), lalu unduh. Hanya 1:1, 16:9, 9:16.
pub async fn image_fast(state: &AppState, prompt: &str, aspect: &str) -> Result<ImageFile, AppError> {
    let code = match aspect {
        "1:1" | "auto" => 1,
        "16:9" => 2,
        "9:16" => 5,
        _ => return Err(AppError::bad_request("Ukuran ini butuh jalur foto acuan.")),
    };
    let data = call_json(state, reqwest::Method::POST, "/api/v1/api", Some(&json!({ "mode": "img", "prompt": prompt, "aspect": code })), Duration::from_secs(60)).await?;
    let id = data.get("job_id").and_then(|v| v.as_str()).filter(|id| valid_job_id(id)).map(str::to_string).ok_or_else(|| {
        AppError::new(StatusCode::BAD_GATEWAY, "Layanan AI tidak mengirim ID foto.").retryable()
    })?;
    let started = Instant::now();
    loop {
        tokio::time::sleep(Duration::from_secs(2)).await;
        let d = call_json(state, reqwest::Method::GET, &format!("/api/v1/jobs/{id}"), None, Duration::from_secs(20)).await?;
        let job = &d["job"];
        match job["status"].as_str() {
            Some("done") => {
                let (bytes, mime) = download_image(state, &format!("{}/api/v1/jobs/{id}/download", state.cfg.nexabot_base), true).await?;
                return Ok(ImageFile {
                    bytes,
                    mime,
                    url: job["storage_url"].as_str().map(str::to_string),
                    width: job["width"].as_i64(),
                    height: job["height"].as_i64(),
                });
            }
            Some("failed") => {
                let err = job["error"].as_str().unwrap_or_default();
                tracing::warn!(id, err, "foto cepat gagal");
                return Err(if is_blocked(err) {
                    AppError::new(StatusCode::UNPROCESSABLE_ENTITY, BLOCKED_MSG)
                } else {
                    AppError::new(StatusCode::BAD_GATEWAY, "AI gagal membuat foto. Kredit dikembalikan, coba lagi.").retryable()
                });
            }
            _ if started.elapsed() > Duration::from_secs(150) => {
                return Err(AppError::new(StatusCode::GATEWAY_TIMEOUT, "Foto terlalu lama dibuat. Coba lagi.").retryable());
            }
            _ => {}
        }
    }
}

/// Dengan foto acuan: Nano Banana Pro 2.1 (sinkron). Batas tunggu 6 menit (pernah >4 menit saat uji).
pub async fn image_pro(state: &AppState, r: &ImageRequest) -> Result<ImageFile, AppError> {
    let mut body = json!({ "prompt": r.prompt, "aspect": r.aspect });
    if !r.images.is_empty() {
        body["images"] = json!(r.images);
    }
    // Uji 8 Des 2026: 1 foto acuan butuh 252 dtk; beri ruang sampai 9 menit.
    let data = call_json(state, reqwest::Method::POST, "/api/v1/image", Some(&body), Duration::from_secs(IMAGE_SUBMIT_TIMEOUT_SECS)).await?;
    let img = &data["image"];
    let url = img["url"].as_str().filter(|u| u.starts_with("https://")).ok_or_else(|| {
        AppError::new(StatusCode::BAD_GATEWAY, "AI tidak mengirim foto. Coba lagi.").retryable()
    })?;
    let (bytes, mime) = download_image(state, url, false).await?;
    Ok(ImageFile { bytes, mime, url: Some(url.to_string()), width: img["width"].as_i64(), height: img["height"].as_i64() })
}

#[cfg(test)]
mod tests {
    use super::*;

    const IMG: &str = "data:image/jpeg;base64,/9j/4AAQ";

    #[test]
    fn validasi_video_sama_dengan_versi_ts() {
        let ok = parse_video_request(&json!({"mode":"i2v","prompt":" kopi ","aspect":"9:16","durationS":6,"media":[IMG, IMG]})).unwrap();
        assert_eq!((ok.engine, ok.prompt.as_str(), ok.resolution), (Engine::Omni, "kopi", 720));
        // Nilai yang akan diabaikan diam-diam (tetap ditagih) oleh Nexabot wajib ditolak.
        assert!(parse_video_request(&json!({"mode":"t2v","prompt":"a","aspect":"9:16","durationS":8,"resolution":999})).is_err());
        assert!(parse_video_request(&json!({"mode":"t2v","prompt":"a","aspect":"4:3","durationS":8})).is_err());
        assert!(parse_video_request(&json!({"mode":"t2v","prompt":"a","aspect":"9:16","durationS":16})).is_err());
        assert!(parse_video_request(&json!({"mode":"t2v","prompt":"a","aspect":"9:16","durationS":7.5})).is_err());
        assert!(parse_video_request(&json!({"mode":"sfv","prompt":"a","aspect":"9:16","durationS":8})).is_err());
        assert!(parse_video_request(&json!({"mode":"i2v","prompt":"a","aspect":"9:16","durationS":8,"media":["data:image/gif;base64,R0lG"]})).is_err());
        assert!(parse_video_request(&json!({"engine":"veo","mode":"t2v","prompt":"x".repeat(1501),"aspect":"16:9","durationS":8})).is_err());
        assert!(parse_video_request(&json!({"engine":"veo","mode":"sfv","prompt":"a","aspect":"16:9","durationS":8,"media":[IMG]})).is_err());
        assert_eq!(parse_video_request(&json!({"engine":"veo","mode":"i2v","prompt":"a","aspect":"16:9","durationS":3,"media":[IMG]})).unwrap().duration_s, 8);
    }

    #[test]
    fn body_upstream() {
        let r = parse_video_request(&json!({"mode":"t2v","prompt":"a cup","aspect":"9:16","durationS":8})).unwrap();
        assert_eq!(upstream_video_body(&r), json!({"model":"omni_flash","mode":"t2v","prompt":"a cup","ratio":2,"resolution":720,"duration":8}));
    }

    #[test]
    fn status_job_dirapikan() {
        let failed = normalize_job(Engine::Omni, "abcdef12", &json!({"status":"failed","prompt":"a ".repeat(5000),"error":"Server quota is currently exhausted."}));
        assert_eq!(failed["retryable"], json!(true));
        assert!(!failed.to_string().contains("a a a"));
        let done = normalize_job(Engine::Omni, "abcdef12", &json!({"status":"done","finished_at":1000}));
        assert_eq!(done["expiresAt"], json!(1000 + 30 * 60_000));
        assert_eq!(normalize_job(Engine::Omni, "x", &json!({"status":"processing","progress":"Sending model…"}))["progress"], json!("Mengirim ke AI…"));
    }

    #[test]
    fn id_job_dan_range() {
        assert!(valid_job_id("32c8be32272b4b90"));
        assert!(!valid_job_id("../api/credit"));
        assert!(is_valid_range("bytes=0-99"));
        assert!(!is_valid_range("evil"));
        assert_eq!(map_http_error(401, "", "x").status, StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(map_http_error(502, "blocked by safety", "x").status, StatusCode::UNPROCESSABLE_ENTITY);
    }

    #[test]
    fn validasi_foto() {
        assert!(parse_image_request(&json!({"prompt":"a"})).is_ok());
        assert!(parse_image_request(&json!({"prompt":"a","aspect":"3:4"})).is_err());
        assert!(parse_image_request(&json!({"prompt":"x".repeat(4001)})).is_err());
        assert_eq!(sniff_image(&[0xff, 0xd8, 0xff, 0]), Some("image/jpeg"));
    }
}
