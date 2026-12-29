//! Riwayat video milik akun untuk halaman Proyek Saya: semua video dari halaman Generate, Text to Video, dan MCP
//! (ChatGPT/Claude), dari perangkat mana pun. Filenya ada di job_files selama 72 jam lalu dihapus permanen oleh
//! `generate::reconcile_loop`; video yang filenya sudah dihapus tidak ditampilkan lagi.
use crate::auth::CurrentUser;
use crate::error::{ApiResult, AppError};
use crate::files;
use crate::state::AppState;
use crate::video_route::{dimensions, progress_text};
use axum::body::Body;
use axum::extract::{Path, Query, State};
use axum::http::{header, HeaderMap, HeaderValue};
use axum::response::Response;
use axum::Json;
use chrono::{DateTime, Utc};
use serde::Deserialize;
use serde_json::{json, Value};
use std::sync::OnceLock;
use std::time::Duration;
use tokio::sync::Semaphore;

const PAGE: i64 = 24;
const THUMB_WIDTH: u32 = 360;

#[derive(Deserialize)]
pub struct ListQuery {
    /// Halaman berikutnya: id video terakhir yang sudah ditampilkan.
    before: Option<i64>,
}

#[derive(sqlx::FromRow)]
struct Row {
    id: i64,
    engine: String,
    upstream_id: Option<String>,
    state: String,
    prompt: Option<String>,
    params: Option<Value>,
    error: Option<String>,
    created_at: DateTime<Utc>,
    finished: bool,
    snapgen_running: bool,
    submitting: bool,
    expires_at: Option<DateTime<Utc>>,
    size: Option<i32>,
    subtitles: Option<Value>,
}

/// Video akun ini yang masih tersimpan, sedang dibuat, atau gagal dalam 72 jam terakhir (terbaru dulu).
pub async fn list(State(state): State<AppState>, CurrentUser(user): CurrentUser, Query(q): Query<ListQuery>) -> ApiResult<Json<Value>> {
    // Rentang created_at membuat pencarian berhenti di indeks gen_jobs_user_idx (video disimpan paling lambat ±20 menit
    // setelah dibuat). Prompt dipotong di database supaya kiriman tetap kecil.
    let mut rows: Vec<Row> = sqlx::query_as(
        "SELECT j.id, j.engine, j.upstream_id, j.state, left(j.prompt, 1000) AS prompt, j.params, j.error, j.created_at, \
                j.finished_at IS NOT NULL AS finished, r.snapgen_ref IS NOT NULL AS snapgen_running, \
                r.submitting_at IS NOT NULL AS submitting, f.expires_at, f.size, f.subtitles \
         FROM gen_jobs j \
         LEFT JOIN job_files f ON f.job_id = j.id AND f.expires_at > now() \
         LEFT JOIN video_routes r ON r.job_id = j.id \
         WHERE j.user_id = $1 AND j.kind = 'video' AND j.created_at > now() - make_interval(hours => $2 + 2) \
           AND ($3::BIGINT IS NULL OR j.id < $3) \
           AND (f.job_id IS NOT NULL OR j.state IN ('queued', 'processing') \
                OR (j.state = 'failed' AND j.created_at > now() - make_interval(hours => $2))) \
         ORDER BY j.created_at DESC, j.id DESC LIMIT $4",
    )
    .bind(user.id)
    .bind(files::KEEP_HOURS)
    .bind(q.before)
    .bind(PAGE + 1)
    .fetch_all(&state.db)
    .await?;
    let has_more = rows.len() as i64 > PAGE;
    rows.truncate(PAGE as usize);
    let videos: Vec<Value> = rows
        .into_iter()
        .map(|r| {
            let params = r.params.unwrap_or_default();
            let (width, height) = match (params["width"].as_i64(), params["height"].as_i64()) {
                (Some(w), Some(h)) if w > 0 && h > 0 => (w, h),
                _ => dimensions(&params),
            };
            // 'processing' dengan salinan = sudah bisa ditonton (baru saja selesai disimpan).
            let ready = r.expires_at.is_some();
            let st = match r.state.as_str() {
                "failed" => "failed",
                _ if ready => "done",
                _ => "processing",
            };
            json!({
                "id": r.id,
                "kind": if r.engine == "edit" { "edit" } else { "video" },
                // Rujukan untuk editor & MCP ("omni-…", "veo-…", "edit-…").
                "ref": r.upstream_id.as_deref().filter(|u| crate::nexabot::valid_job_id(u) && matches!(r.engine.as_str(), "omni" | "veo" | "edit"))
                    .map(|u| format!("{}-{u}", r.engine)),
                "state": st,
                "title": params["title"].as_str(),
                "prompt": r.prompt,
                "error": if st == "failed" { r.error } else { None },
                "progress": if st != "processing" { None }
                    else if r.engine == "edit" { Some("Video sedang diedit…") }
                    else { Some(progress_text(r.snapgen_running, r.submitting, r.finished)) },
                "durationS": params["durationS"].as_f64(),
                "width": width,
                "height": height,
                "size": r.size,
                // Video dari link: subtitle yang masih bisa diubah di editor (di atas versi tanpa subtitle).
                "subtitles": r.subtitles,
                "createdAt": r.created_at,
                "expiresAt": r.expires_at,
            })
        })
        .collect();
    Ok(Json(json!({ "ok": true, "videos": videos, "hasMore": has_more, "keepHours": files::KEEP_HOURS })))
}

async fn owned(state: &AppState, user_id: i64, id: i64) -> ApiResult<()> {
    let found: Option<i32> = sqlx::query_scalar("SELECT 1 FROM gen_jobs WHERE id = $1 AND user_id = $2 AND kind = 'video'")
        .bind(id)
        .bind(user_id)
        .fetch_optional(&state.db)
        .await?;
    found.map(|_| ()).ok_or_else(gone)
}

fn gone() -> AppError {
    AppError::not_found("Video ini sudah dihapus (lewat 72 jam) atau belum selesai.")
}

#[derive(Deserialize)]
pub struct FileQuery {
    /// 1 = versi tanpa subtitle, untuk editor (hanya video dari link).
    clean: Option<u8>,
}

pub async fn file(
    State(state): State<AppState>,
    CurrentUser(user): CurrentUser,
    Path(id): Path<i64>,
    Query(q): Query<FileQuery>,
    headers: HeaderMap,
) -> ApiResult<Response> {
    owned(&state, user.id, id).await?;
    let part = if q.clean == Some(1) { files::Part::Clean } else { files::Part::Final };
    let mut res = files::serve(&state, id, part, &headers).await?.ok_or_else(gone)?;
    if let Ok(v) = HeaderValue::from_str(&format!("inline; filename=\"video-jualan-{id}.mp4\"")) {
        res.headers_mut().insert(header::CONTENT_DISPOSITION, v);
    }
    Ok(res)
}

pub async fn thumb(State(state): State<AppState>, CurrentUser(user): CurrentUser, Path(id): Path<i64>) -> ApiResult<Response> {
    owned(&state, user.id, id).await?;
    let jpeg = match read_thumb(&state, id).await? {
        Some(Some(b)) => b,
        // Video dari sebelum fitur ini (atau pembuatannya gagal): dibuat sekali sekarang, lalu tersimpan.
        Some(None) => create_thumb(&state, id).await.ok_or_else(gone)?,
        None => return Err(gone()),
    };
    Response::builder()
        .header(header::CONTENT_TYPE, "image/jpeg")
        .header(header::CONTENT_LENGTH, jpeg.len())
        .header(header::CACHE_CONTROL, "private, max-age=259200, immutable")
        .body(Body::from(jpeg))
        .map_err(|_| AppError::internal())
}

/// None = video tidak ada; Some(None) = video ada tapi belum punya gambar kecil.
async fn read_thumb(state: &AppState, id: i64) -> Result<Option<Option<Vec<u8>>>, sqlx::Error> {
    sqlx::query_scalar("SELECT thumb FROM job_files WHERE job_id = $1 AND expires_at > now()").bind(id).fetch_optional(&state.db).await
}

/// Ambil gambar kecil dari file video di disk lalu simpan. Gagal = dilewati (dibuat lagi saat dilihat).
pub async fn save_thumb(state: &AppState, job_id: i64, video: &std::path::Path) -> Option<Vec<u8>> {
    let run = |seek: &'static str| {
        crate::edit::ffmpeg_cmd()
            .args(["-hide_banner", "-loglevel", "error", "-threads", "1", "-ss", seek, "-i"])
            .arg(video)
            .args(["-an", "-frames:v", "1", "-vf", &format!("scale={THUMB_WIDTH}:-2"), "-q:v", "5", "-f", "image2", "-c:v", "mjpeg", "pipe:1"])
            .stdin(std::process::Stdio::null())
            .kill_on_drop(true)
            .output()
    };
    // Detik ke-1 biasanya lebih mewakili isi video daripada frame pertama.
    for seek in ["1", "0"] {
        let out = tokio::time::timeout(Duration::from_secs(20), run(seek)).await;
        if let Ok(Ok(o)) = out {
            if o.status.success() && o.stdout.starts_with(&[0xff, 0xd8]) {
                if let Err(err) = sqlx::query("UPDATE job_files SET thumb = $2 WHERE job_id = $1").bind(job_id).bind(&o.stdout).execute(&state.db).await {
                    tracing::warn!(job = job_id, error = %err, "simpan gambar kecil gagal");
                }
                return Some(o.stdout);
            }
        }
    }
    tracing::warn!(job = job_id, "gambar kecil video tidak bisa dibuat");
    None
}

async fn create_thumb(state: &AppState, id: i64) -> Option<Vec<u8>> {
    // Satu per satu: halaman pertama bisa meminta puluhan gambar sekaligus, server hanya punya 0,75 CPU.
    static SLOT: OnceLock<Semaphore> = OnceLock::new();
    let _slot = SLOT.get_or_init(|| Semaphore::new(1)).acquire().await.ok()?;
    if let Ok(Some(Some(b))) = read_thumb(state, id).await {
        return Some(b);
    }
    let path = std::env::temp_dir().join(format!("vj-thumb-{id}-{}.mp4", crate::util::random_hex(4)));
    let copied = files::copy_to_file(&state.db, id, files::Part::Final, &path).await;
    let out = if matches!(copied, Ok(true)) { save_thumb(state, id, &path).await } else { None };
    let _ = tokio::fs::remove_file(&path).await;
    out
}
