//! Klien aggregator Josji (Weavy Kling Motion Control: 2.6 Std/Pro, 3.0 Std/Pro).
//! Server Josji berjalan terpisah di VPS dan diakses lewat `JOSJI_BASE_URL`.
use crate::admin::AiEngineSettings;
use crate::error::AppError;
use crate::nexabot::VideoRequest;
use crate::state::AppState;
use axum::http::StatusCode;
use base64::Engine as _;
use serde_json::{json, Value};
use std::time::Duration;

pub const VALID_MODELS: [&str; 4] = [
    "weavy_kling_26_std",
    "weavy_kling_26_pro",
    "weavy_kling_30_std",
    "weavy_kling_30_pro",
];

pub const VIDEO_MAX_DATA_URI: usize = 30 * 1024 * 1024;

pub fn enabled(state: &AppState) -> bool {
    !state.cfg.josji_base.is_empty()
}

pub fn valid_model(model_id: &str) -> bool {
    VALID_MODELS.contains(&model_id)
}

pub fn is_video_data_uri(s: &str) -> bool {
    let Some(rest) = s.strip_prefix("data:video/") else { return false };
    let Some((kind, b64)) = rest.split_once(";base64,") else { return false };
    matches!(kind, "mp4" | "quicktime" | "webm")
        && !b64.is_empty()
        && b64.trim_end_matches('=').bytes().all(|c| c.is_ascii_alphanumeric() || c == b'+' || c == b'/')
}

pub fn is_http_url(s: &str) -> bool {
    s.starts_with("https://") || s.starts_with("http://")
}

fn decode_data_uri(s: &str, is_video: bool) -> Result<(Vec<u8>, &'static str, &'static str), AppError> {
    if is_video {
        let rest = s.strip_prefix("data:video/").ok_or_else(|| AppError::bad_request("Video referensi harus MP4, MOV, atau WEBM."))?;
        let (kind, b64) = rest.split_once(";base64,").ok_or_else(|| AppError::bad_request("Format video referensi tidak valid."))?;
        let (mime, ext) = match kind {
            "quicktime" => ("video/quicktime", "mov"),
            "webm" => ("video/webm", "webm"),
            "mp4" => ("video/mp4", "mp4"),
            _ => return Err(AppError::bad_request("Video referensi harus MP4, MOV, atau WEBM.")),
        };
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(b64)
            .map_err(|_| AppError::bad_request("Data video referensi tidak valid."))?;
        Ok((bytes, mime, ext))
    } else {
        let rest = s.strip_prefix("data:image/").ok_or_else(|| AppError::bad_request("Foto acuan harus JPG, PNG, atau WEBP."))?;
        let (kind, b64) = rest.split_once(";base64,").ok_or_else(|| AppError::bad_request("Format foto acuan tidak valid."))?;
        let (mime, ext) = match kind {
            "png" => ("image/png", "png"),
            "webp" => ("image/webp", "webp"),
            "jpeg" => ("image/jpeg", "jpg"),
            _ => return Err(AppError::bad_request("Foto acuan harus JPG, PNG, atau WEBP.")),
        };
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(b64)
            .map_err(|_| AppError::bad_request("Data foto acuan tidak valid."))?;
        Ok((bytes, mime, ext))
    }
}

fn map_error(status: u16, body: &str) -> AppError {
    let detail = serde_json::from_str::<Value>(body)
        .ok()
        .and_then(|v| v["detail"].as_str().map(str::to_string))
        .unwrap_or_default();
    tracing::warn!(status, detail = %detail, body = %body.chars().take(400).collect::<String>(), "josji menolak");
    match status {
        // Pool akun Weavy habis = urusan admin, bukan kesalahan pengguna: pesan umum, penyedia lain dicoba.
        400 if detail.contains("Weavy") || detail.contains("akun") => {
            AppError::new(StatusCode::BAD_GATEWAY, "Mesin Kling sedang penuh. Kredit dikembalikan, coba lagi sebentar lagi.").retryable()
        }
        400 => AppError::bad_request(if detail.is_empty() { "Permintaan ditolak oleh mesin Josji." } else { &detail }),
        413 => AppError::bad_request("Ukuran file terlalu besar untuk mesin Josji."),
        _ => AppError::new(StatusCode::BAD_GATEWAY, "Mesin Josji sedang sibuk atau belum siap. Coba lagi sebentar lagi.").retryable(),
    }
}

/// Unggah data URI ke `/api/upload` Josji agar menjadi URL CDN publik.
pub async fn upload_data_uri(state: &AppState, data_uri: &str, is_video: bool) -> Result<String, AppError> {
    if !enabled(state) {
        return Err(AppError::unavailable("Mesin Josji belum dikonfigurasi."));
    }
    let (bytes, mime, ext) = decode_data_uri(data_uri, is_video)?;
    let filename = format!("media.{ext}");
    let part = reqwest::multipart::Part::bytes(bytes)
        .file_name(filename)
        .mime_str(mime)
        .map_err(|_| AppError::internal())?;
    let form = reqwest::multipart::Form::new().part("file", part);
    let url = format!("{}/api/upload", state.cfg.josji_base);
    let res = state
        .http
        .post(&url)
        .timeout(Duration::from_secs(120))
        .multipart(form)
        .send()
        .await
        .map_err(|err| {
            tracing::warn!(error = %err, "upload ke josji gagal");
            AppError::new(StatusCode::BAD_GATEWAY, "Gagal menghubungi mesin Josji.").retryable()
        })?;
    let status = res.status().as_u16();
    let text = res.text().await.unwrap_or_default();
    if status >= 400 {
        return Err(map_error(status, &text));
    }
    let json: Value = serde_json::from_str(&text).map_err(|_| AppError::new(StatusCode::BAD_GATEWAY, "Respon Josji tidak valid."))?;
    json["url"]
        .as_str()
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .ok_or_else(|| AppError::new(StatusCode::BAD_GATEWAY, "URL hasil unggahan Josji kosong."))
}

async fn ensure_media_url(state: &AppState, input: &str, is_video: bool) -> Result<String, AppError> {
    let trimmed = input.trim();
    if is_http_url(trimmed) {
        return Ok(trimmed.to_string());
    }
    upload_data_uri(state, trimmed, is_video).await
}

pub async fn submit_motion_control(
    state: &AppState,
    image: &str,
    video: &str,
    prompt: &str,
    model_id: &str,
    keep_sound: bool,
    orientation: &str,
) -> Result<String, AppError> {
    if !enabled(state) {
        return Err(AppError::unavailable("Mesin Josji belum dikonfigurasi."));
    }
    let model = if valid_model(model_id) { model_id } else { "weavy_kling_26_std" };
    let orient = if orientation == "image" { "image" } else { "video" };
    let (image_url, video_url) = tokio::try_join!(
        ensure_media_url(state, image, false),
        ensure_media_url(state, video, true),
    )?;
    let url = format!("{}/api/generate", state.cfg.josji_base);
    let res = state
        .http
        .post(&url)
        .timeout(Duration::from_secs(60))
        .json(&json!({
            "model_id": model,
            "image_url": image_url,
            "video_url": video_url,
            "prompt": prompt,
            "keep_original_sound": keep_sound,
            "character_orientation": orient,
        }))
        .send()
        .await
        .map_err(|err| {
            tracing::warn!(error = %err, "kirim generate ke josji gagal");
            AppError::new(StatusCode::BAD_GATEWAY, "Gagal menghubungi mesin Josji.").retryable()
        })?;
    let status = res.status().as_u16();
    let text = res.text().await.unwrap_or_default();
    if status >= 400 {
        return Err(map_error(status, &text));
    }
    let json: Value = serde_json::from_str(&text).map_err(|_| AppError::new(StatusCode::BAD_GATEWAY, "Respon Josji tidak valid."))?;
    json["prediction_id"]
        .as_str()
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .ok_or_else(|| AppError::new(StatusCode::BAD_GATEWAY, "ID job Josji tidak ditemukan."))
}

/// Kirim video jualan standar ke Josji (memerlukan minimal 1 foto acuan + video referensi gerakan).
pub async fn submit_video(
    state: &AppState,
    req: &VideoRequest,
    motion_video: Option<&str>,
    settings: &AiEngineSettings,
) -> Result<String, AppError> {
    let image = req
        .media
        .first()
        .map(String::as_str)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| AppError::bad_request("Mesin Josji membutuhkan minimal 1 foto acuan."))?;
    let video = motion_video
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or_else(|| {
            let def = settings.default_motion_video_url.trim();
            (!def.is_empty()).then_some(def)
        })
        .ok_or_else(|| AppError::unavailable("Video referensi gerakan default untuk Josji belum diatur admin."))?;
    submit_motion_control(
        state,
        image,
        video,
        &req.prompt,
        &settings.josji_model,
        settings.keep_original_sound,
        &settings.character_orientation,
    )
    .await
}

pub enum VideoStatus {
    Processing,
    Done,
    Failed { error: String },
}

pub async fn video_status(state: &AppState, prediction_id: &str) -> Result<VideoStatus, AppError> {
    let url = format!("{}/api/status/{}", state.cfg.josji_base, urlencoding::encode(prediction_id));
    let res = state
        .http
        .get(&url)
        .timeout(Duration::from_secs(20))
        .send()
        .await
        .map_err(|_| AppError::new(StatusCode::BAD_GATEWAY, "Gagal memeriksa status Josji.").retryable())?;
    let status = res.status().as_u16();
    let text = res.text().await.unwrap_or_default();
    if status >= 400 {
        return Err(map_error(status, &text));
    }
    let json: Value = serde_json::from_str(&text).map_err(|_| AppError::new(StatusCode::BAD_GATEWAY, "Respon status Josji tidak valid."))?;
    match json["status"].as_str().unwrap_or("") {
        "SUCCESS" => Ok(VideoStatus::Done),
        "FAILED" => {
            let error = json["error_message"]
                .as_str()
                .or_else(|| json["error"].as_str())
                .filter(|s| !s.is_empty())
                .unwrap_or("Video gagal dibuat di mesin Josji.")
                .to_string();
            Ok(VideoStatus::Failed { error })
        }
        _ => Ok(VideoStatus::Processing),
    }
}

pub async fn open_video(state: &AppState, prediction_id: &str, range: Option<&str>) -> Result<reqwest::Response, AppError> {
    let url = format!("{}/api/status/{}", state.cfg.josji_base, urlencoding::encode(prediction_id));
    let res = state
        .http
        .get(&url)
        .timeout(Duration::from_secs(20))
        .send()
        .await
        .map_err(|_| AppError::new(StatusCode::BAD_GATEWAY, "Gagal mengambil tautan video Josji."))?;
    let status = res.status().as_u16();
    let text = res.text().await.unwrap_or_default();
    if status >= 400 {
        return Err(map_error(status, &text));
    }
    let json: Value = serde_json::from_str(&text).map_err(|_| AppError::new(StatusCode::BAD_GATEWAY, "Respon status Josji tidak valid."))?;
    let target = if let Some(local) = json["local_output_url"]
        .as_str()
        .or_else(|| json["local_file"].as_str())
        .filter(|s| !s.is_empty())
    {
        if local.starts_with('/') {
            format!("{}{}", state.cfg.josji_base, local)
        } else {
            format!("{}/{}", state.cfg.josji_base, local)
        }
    } else if let Some(out) = json["signed_url"]
        .as_str()
        .or_else(|| json["output_url"].as_str())
        .filter(|s| !s.is_empty())
    {
        out.to_string()
    } else {
        return Err(AppError::not_found("File video Josji belum tersedia."));
    };

    let mut req = state.http.get(&target).timeout(Duration::from_secs(120));
    if let Some(r) = range {
        req = req.header("range", r);
    }
    let stream = req
        .send()
        .await
        .map_err(|_| AppError::new(StatusCode::BAD_GATEWAY, "Gagal mengunduh video dari Josji."))?;
    if !stream.status().is_success() && stream.status() != StatusCode::PARTIAL_CONTENT {
        return Err(AppError::new(StatusCode::BAD_GATEWAY, "Video Josji tidak dapat diakses."));
    }
    Ok(stream)
}

/// Ringkasan koneksi & akun Josji untuk halaman Admin.
pub async fn status_summary(state: &AppState) -> Value {
    if !enabled(state) {
        return json!({ "configured": false, "online": false });
    }
    let health_url = format!("{}/health", state.cfg.josji_base);
    let acc_url = format!("{}/api/accounts", state.cfg.josji_base);
    let (h_res, a_res) = tokio::join!(
        state.http.get(&health_url).timeout(Duration::from_secs(3)).send(),
        state.http.get(&acc_url).timeout(Duration::from_secs(3)).send(),
    );
    let online = matches!(h_res, Ok(r) if r.status().is_success());
    let mut accounts_count = 0usize;
    let mut active_accounts = 0usize;
    let mut total_credits: i64 = 0;
    if let Ok(r) = a_res {
        if r.status().is_success() {
            if let Ok(v) = r.json::<Value>().await {
                if let Some(arr) = v["accounts"].as_array() {
                    accounts_count = arr.len();
                    for a in arr {
                        let active = a["enabled"].as_i64().map(|n| n != 0).unwrap_or_else(|| a["enabled"].as_bool().unwrap_or(false));
                        if active {
                            active_accounts += 1;
                            let cr = a["available_credits"]
                                .as_f64()
                                .or_else(|| a["credits"].as_f64())
                                .unwrap_or(0.0);
                            total_credits += cr.round() as i64;
                        }
                    }
                }
            }
        }
    }
    json!({
        "configured": true,
        "online": online,
        "accountsCount": accounts_count,
        "activeAccounts": active_accounts,
        "totalCredits": total_credits,
    })
}

async fn call_admin_json(state: &AppState, method: reqwest::Method, path: &str, body: Option<Value>, timeout_secs: u64) -> Result<Value, AppError> {
    if !enabled(state) {
        return Err(AppError::unavailable("Mesin Josji belum dikonfigurasi (JOSJI_BASE_URL kosong)."));
    }
    let url = format!("{}{}", state.cfg.josji_base, path);
    let mut req = state.http.request(method, &url).timeout(Duration::from_secs(timeout_secs));
    if let Some(b) = body {
        req = req.json(&b);
    }
    let res = req.send().await.map_err(|err| {
        tracing::warn!(error = %err, path, "gagal menghubungi josji admin api");
        AppError::new(StatusCode::BAD_GATEWAY, "Gagal menghubungi server Josji.")
    })?;
    let status = res.status().as_u16();
    let text = res.text().await.unwrap_or_default();
    if status >= 400 {
        return Err(map_error(status, &text));
    }
    serde_json::from_str(&text).map_err(|_| AppError::new(StatusCode::BAD_GATEWAY, "Respon server Josji tidak valid."))
}

pub async fn list_accounts(state: &AppState) -> Result<Value, AppError> {
    call_admin_json(state, reqwest::Method::GET, "/api/accounts", None, 15).await
}

pub async fn bulk_add_accounts(state: &AppState, tokens: &str, allowed_models: &str) -> Result<Value, AppError> {
    call_admin_json(
        state,
        reqwest::Method::POST,
        "/api/accounts/bulk-add",
        Some(json!({ "tokens": tokens, "allowed_models": allowed_models })),
        120,
    )
    .await
}

pub async fn check_accounts(state: &AppState, account_id: Option<&str>) -> Result<Value, AppError> {
    let body = match account_id.map(str::trim).filter(|s| !s.is_empty()) {
        Some(id) => json!({ "account_id": id }),
        None => json!({}),
    };
    call_admin_json(state, reqwest::Method::POST, "/api/accounts/check", Some(body), 120).await
}

pub async fn delete_account(state: &AppState, account_id: &str) -> Result<Value, AppError> {
    call_admin_json(
        state,
        reqwest::Method::POST,
        "/api/accounts/delete",
        Some(json!({ "account_id": account_id })),
        20,
    )
    .await
}

pub async fn cleanup_accounts(state: &AppState) -> Result<Value, AppError> {
    call_admin_json(state, reqwest::Method::POST, "/api/accounts/cleanup", Some(json!({})), 30).await
}
