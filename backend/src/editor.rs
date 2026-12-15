//! Editor video di dashboard (tampilan ala aplikasi edit di HP). Pratinjau berjalan di browser; server hanya bekerja
//! saat pengguna menekan Ekspor, memakai mesin render yang sama dengan MCP (edit.rs, 1 kredit per hasil).
//!
//! - POST /api/edit/render          timeline (EditSpec) → mulai render
//! - GET  /api/edit/jobs/{id}       status render (id = bagian hex dari "edit-…")
//! - POST /api/edit/uploads?name=…  unggah musik/foto/video dari perangkat (maks 50 MB) → source "upload-<hex>"
//! - GET  /api/edit/uploads/{id}    putar ulang unggahan di pratinjau (mendukung Range)
use crate::auth::CurrentUser;
use crate::credits;
use crate::edit::{self, EditSpec};
use crate::error::{ApiResult, AppError};
use crate::state::AppState;
use axum::body::Body;
use axum::extract::{Path, Query, State};
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::Response;
use axum::Json;
use futures_util::StreamExt;
use serde::Deserialize;
use serde_json::{json, Value};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt};

pub const MAX_UPLOAD_BYTES: usize = 50 * 1024 * 1024;
/// Total unggahan satu akun yang disimpan bersamaan.
const USER_QUOTA_BYTES: u64 = 400 * 1024 * 1024;
/// Potongan maksimal per permintaan Range (pemutar meminta lanjutan sendiri).
const RANGE_CHUNK: u64 = 4 * 1024 * 1024;

pub async fn render(State(state): State<AppState>, CurrentUser(user): CurrentUser, Json(body): Json<Value>) -> ApiResult<Json<Value>> {
    let spec: EditSpec = serde_json::from_value(body).map_err(|_| AppError::bad_request("Timeline tidak valid. Muat ulang editor lalu coba lagi."))?;
    let started = edit::start(&state, &user, spec).await?;
    let balance = credits::balance(&state.db, user.id).await?;
    Ok(Json(json!({
        "ok": true,
        "id": started.job_id,
        "videoId": started.video_id,
        "creditCost": edit::EDIT_CREDITS,
        "credits": balance.to_json(),
    })))
}

pub async fn job_status(State(state): State<AppState>, CurrentUser(user): CurrentUser, Path(id): Path<String>) -> ApiResult<Json<Value>> {
    let id = id.strip_prefix("edit-").unwrap_or(&id);
    if !crate::nexabot::valid_job_id(id) {
        return Err(AppError::not_found("Video tidak ditemukan."));
    }
    let mut status = edit::status(&state, user.id, id).await?;
    status["ok"] = json!(true);
    Ok(Json(status))
}

#[derive(Deserialize)]
pub struct UploadQuery {
    name: Option<String>,
}

/// Jenis file dari beberapa byte pertamanya (bukan dari nama/Content-Type kiriman browser).
fn sniff(head: &[u8]) -> Option<(&'static str, &'static str)> {
    let at = |i: usize, sig: &[u8]| head.len() >= i + sig.len() && &head[i..i + sig.len()] == sig;
    Some(if at(0, b"\x89PNG") {
        ("image", "image/png")
    } else if at(0, b"\xFF\xD8\xFF") {
        ("image", "image/jpeg")
    } else if at(0, b"RIFF") && at(8, b"WEBP") {
        ("image", "image/webp")
    } else if at(0, b"RIFF") && at(8, b"WAVE") {
        ("audio", "audio/wav")
    } else if at(0, b"ID3") || (head.len() > 1 && head[0] == 0xFF && head[1] & 0xE0 == 0xE0 && head[1] & 0x06 != 0) {
        ("audio", "audio/mpeg")
    } else if head.len() > 1 && head[0] == 0xFF && head[1] & 0xF6 == 0xF0 {
        ("audio", "audio/aac")
    } else if at(0, b"OggS") {
        ("audio", "audio/ogg")
    } else if at(0, b"fLaC") {
        ("audio", "audio/flac")
    } else if at(4, b"ftypM4A") {
        ("audio", "audio/mp4")
    } else if at(4, b"ftypqt") {
        ("video", "video/quicktime")
    } else if at(4, b"ftyp") {
        ("video", "video/mp4")
    } else if at(0, b"\x1A\x45\xDF\xA3") {
        ("video", "video/webm")
    } else {
        return None;
    })
}

fn user_usage(user_id: i64) -> u64 {
    let prefix = format!("u{user_id}-");
    std::fs::read_dir(edit::uploads_dir())
        .map(|rd| {
            rd.flatten()
                .filter(|e| e.file_name().to_string_lossy().starts_with(&prefix))
                .filter_map(|e| e.metadata().ok())
                .map(|m| m.len())
                .sum()
        })
        .unwrap_or(0)
}

fn clean_name(raw: Option<&str>) -> String {
    let name: String = raw.unwrap_or("file").chars().filter(|c| !c.is_control()).take(120).collect();
    let name = name.trim();
    if name.is_empty() { "file".into() } else { name.to_string() }
}

pub async fn upload(
    State(state): State<AppState>,
    CurrentUser(user): CurrentUser,
    Query(q): Query<UploadQuery>,
    body: Body,
) -> ApiResult<Json<Value>> {
    if !edit::available().await {
        return Err(AppError::unavailable("Fitur edit video belum tersedia di server ini."));
    }
    if !credits::has_access(&state.db, &user).await? {
        return Err(AppError::no_access());
    }
    if !state.limiter.check(&format!("edit-upload:{}", user.id), 40, Duration::from_secs(3600)) {
        return Err(AppError::too_many("Terlalu banyak unggahan. Tunggu sebentar."));
    }
    if user_usage(user.id) > USER_QUOTA_BYTES {
        return Err(AppError::bad_request("Ruang unggahan editor penuh (400 MB). Tunggu file lama terhapus otomatis (48 jam)."));
    }
    let dir = edit::uploads_dir();
    tokio::fs::create_dir_all(&dir).await.map_err(|_| AppError::internal())?;
    let id = crate::util::random_hex(8);
    let path = edit::upload_path(user.id, &id);
    let tmp = path.with_extension("part");
    let saved = async {
        let mut file = tokio::fs::File::create(&tmp).await.map_err(|_| AppError::internal())?;
        let mut stream = body.into_data_stream();
        let mut head: Vec<u8> = Vec::with_capacity(16);
        let mut total = 0usize;
        while let Some(chunk) = stream.next().await {
            let chunk = chunk.map_err(|_| AppError::bad_request("Unggahan terputus. Coba lagi."))?;
            total += chunk.len();
            if total > MAX_UPLOAD_BYTES {
                return Err(AppError::bad_request("File terlalu besar (maks 50 MB)."));
            }
            if head.len() < 16 {
                head.extend(chunk.iter().take(16 - head.len()));
            }
            file.write_all(&chunk).await.map_err(|_| AppError::internal())?;
        }
        file.flush().await.map_err(|_| AppError::internal())?;
        if total == 0 {
            return Err(AppError::bad_request("File kosong."));
        }
        let (kind, mime) = sniff(&head).ok_or_else(|| AppError::bad_request("Format file tidak didukung. Pakai MP3/M4A/WAV, JPG/PNG/WEBP, atau MP4/MOV/WEBM."))?;
        let info = edit::probe(&tmp).await.map_err(|_| AppError::bad_request("File tidak bisa dibaca. Coba file lain."))?;
        // Video tanpa gambar (mis. rekaman suara .mp4) diperlakukan sebagai audio.
        let kind = if kind == "video" && !info.has_video { "audio" } else { kind };
        if (kind == "audio" && !info.has_audio) || (kind != "audio" && !info.has_video) {
            return Err(AppError::bad_request("File tidak berisi suara/gambar yang bisa dipakai."));
        }
        if kind != "image" && info.duration.is_none_or(|d| d < 0.3) {
            return Err(AppError::bad_request("Durasi file tidak terbaca atau terlalu pendek."));
        }
        Ok((kind, mime, info, total))
    }
    .await;
    let (kind, mime, info, size) = match saved {
        Ok(v) => v,
        Err(e) => {
            let _ = tokio::fs::remove_file(&tmp).await;
            return Err(e);
        }
    };
    let name = clean_name(q.name.as_deref());
    let meta = json!({ "mime": mime, "kind": kind, "name": name });
    tokio::fs::write(path.with_extension("meta"), meta.to_string()).await.map_err(|_| AppError::internal())?;
    tokio::fs::rename(&tmp, &path).await.map_err(|_| AppError::internal())?;
    Ok(Json(json!({
        "ok": true,
        "source": format!("upload-{id}"),
        "kind": kind,
        "mime": mime,
        "name": name,
        "size": size,
        "durationS": info.duration,
        "width": info.width,
        "height": info.height,
    })))
}

pub async fn upload_file(State(_state): State<AppState>, CurrentUser(user): CurrentUser, Path(id): Path<String>, headers: HeaderMap) -> ApiResult<Response> {
    let raw = format!("upload-{}", id.strip_prefix("upload-").unwrap_or(&id));
    let id = edit::parse_upload(&raw).ok_or_else(|| AppError::not_found("File tidak ditemukan."))?;
    let path = edit::upload_path(user.id, id);
    let gone = || AppError::not_found("File unggahan sudah terhapus (lewat 48 jam). Unggah ulang.");
    let meta: Value = tokio::fs::read(path.with_extension("meta")).await.ok().and_then(|b| serde_json::from_slice(&b).ok()).ok_or_else(gone)?;
    let mime = meta["mime"].as_str().unwrap_or("application/octet-stream").to_string();
    let mut file = tokio::fs::File::open(&path).await.map_err(|_| gone())?;
    let size = file.metadata().await.map_err(|_| gone())?.len();
    let range = headers.get(header::RANGE).and_then(|v| v.to_str().ok()).and_then(|r| parse_range(r, size));
    let (status, start, end) = match (headers.get(header::RANGE), range) {
        (Some(_), Some((s, e))) => (StatusCode::PARTIAL_CONTENT, s, e),
        (Some(_), None) => {
            return Response::builder()
                .status(StatusCode::RANGE_NOT_SATISFIABLE)
                .header(header::CONTENT_RANGE, format!("bytes */{size}"))
                .body(Body::empty())
                .map_err(|_| AppError::internal());
        }
        (None, _) => (StatusCode::OK, 0, size.saturating_sub(1)),
    };
    let len = end + 1 - start;
    let mut buf = vec![0u8; len as usize];
    file.seek(std::io::SeekFrom::Start(start)).await.map_err(|_| AppError::internal())?;
    file.read_exact(&mut buf).await.map_err(|_| AppError::internal())?;
    let mut res = Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, mime)
        .header(header::CONTENT_LENGTH, len)
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CACHE_CONTROL, "private, max-age=3600");
    if status == StatusCode::PARTIAL_CONTENT {
        res = res.header(header::CONTENT_RANGE, format!("bytes {start}-{end}/{size}"));
    }
    res.body(Body::from(buf)).map_err(|_| AppError::internal())
}

/// "bytes=a-b" / "bytes=a-" / "bytes=-n" → (awal, akhir) inklusif, dipotong ke ukuran file dan RANGE_CHUNK.
fn parse_range(h: &str, size: u64) -> Option<(u64, u64)> {
    if size == 0 {
        return None;
    }
    let (a, b) = h.strip_prefix("bytes=")?.split(',').next()?.trim().split_once('-')?;
    let (start, end) = if a.is_empty() {
        let n: u64 = b.parse().ok()?;
        (size.saturating_sub(n), size - 1)
    } else {
        let start: u64 = a.parse().ok()?;
        let end = if b.is_empty() { size - 1 } else { b.parse::<u64>().ok()?.min(size - 1) };
        (start, end)
    };
    (start <= end && start < size).then_some((start, end.min(start + RANGE_CHUNK - 1)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sniffs_common_formats() {
        assert_eq!(sniff(b"\x89PNG\r\n\x1a\n").map(|s| s.0), Some("image"));
        assert_eq!(sniff(b"ID3\x04\x00").map(|s| s.1), Some("audio/mpeg"));
        assert_eq!(sniff(b"\xFF\xFB\x90\x00").map(|s| s.1), Some("audio/mpeg"));
        assert_eq!(sniff(b"\x00\x00\x00\x20ftypM4A ").map(|s| s.0), Some("audio"));
        assert_eq!(sniff(b"\x00\x00\x00\x20ftypisom").map(|s| s.0), Some("video"));
        assert_eq!(sniff(b"RIFF\x00\x00\x00\x00WAVEfmt ").map(|s| s.1), Some("audio/wav"));
        assert_eq!(sniff(b"<html>"), None);
    }

    #[test]
    fn ranges() {
        assert_eq!(parse_range("bytes=0-", 100), Some((0, 99)));
        assert_eq!(parse_range("bytes=10-19", 100), Some((10, 19)));
        assert_eq!(parse_range("bytes=-10", 100), Some((90, 99)));
        assert_eq!(parse_range("bytes=100-", 100), None);
        assert_eq!(parse_range("bytes=0-", 10 * 1024 * 1024), Some((0, RANGE_CHUNK - 1)));
    }
}
