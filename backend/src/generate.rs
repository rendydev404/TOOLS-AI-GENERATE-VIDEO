//! Endpoint generate video & foto. Kredit dipotong SEBELUM dikirim ke Nexabot (dalam transaksi yang sama dengan
//! pencatatan job), lalu dikembalikan otomatis bila pengiriman gagal atau job gagal di sisi Nexabot.
use crate::auth::{CurrentUser, User};
use crate::credits::{self, Scope, PHOTO_CREDITS, SCENE_CREDITS};
use crate::error::{ApiResult, AppError};
use crate::nexabot::{self, Engine};
use crate::snapgen;
use crate::state::AppState;
use axum::body::Body;
use axum::extract::{Path, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::Response;
use axum::Json;
use base64::Engine as _;
use serde_json::{json, Value};
use std::time::{Duration, Instant};

async fn require_access(state: &AppState, user: &User) -> ApiResult<()> {
    if !state.cfg.generate_enabled() {
        return Err(AppError::unavailable("Fitur generate segera hadir."));
    }
    if credits::has_access(&state.db, user).await? {
        Ok(())
    } else {
        Err(AppError::no_access())
    }
}

async fn free_assets_used_today(state: &AppState, user_id: i64) -> Result<i64, sqlx::Error> {
    sqlx::query_scalar(
        "SELECT COUNT(*) FROM gen_jobs WHERE user_id = $1 AND kind = 'image' AND purpose = 'asset' AND credits = 0 \
         AND created_at >= date_trunc('day', now() AT TIME ZONE 'Asia/Jakarta') AT TIME ZONE 'Asia/Jakarta'",
    )
    .bind(user_id)
    .fetch_one(&state.db)
    .await
}

pub(crate) async fn active_jobs(state: &AppState, user_id: i64) -> Result<i64, sqlx::Error> {
    sqlx::query_scalar(
        "SELECT COUNT(*) FROM gen_jobs WHERE user_id = $1 AND kind = 'video' AND state IN ('queued', 'processing') \
         AND created_at > now() - interval '30 minutes'",
    )
    .bind(user_id)
    .fetch_one(&state.db)
    .await
}

pub async fn status(State(state): State<AppState>, CurrentUser(user): CurrentUser) -> ApiResult<Json<Value>> {
    let balance = credits::balance(&state.db, user.id).await?;
    let used = free_assets_used_today(&state, user.id).await?;
    Ok(Json(json!({
        "ok": true,
        "enabled": state.cfg.generate_enabled(),
        "hasAccess": credits::has_access(&state.db, &user).await?,
        "costs": { "scene": SCENE_CREDITS, "photo": PHOTO_CREDITS, "asset": 0 },
        "balance": balance.total,
        "credits": balance.to_json(),
        "freeAssetImagesLeft": (state.cfg.free_asset_images_per_day - used).max(0),
        "activeJobs": active_jobs(&state, user.id).await?,
        "maxActiveJobs": state.cfg.max_active_jobs,
    })))
}

/// Apa yang diminta pengguna, disimpan bersama job supaya admin bisa melihatnya.
pub(crate) struct JobDetail<'a> {
    pub prompt: &'a str,
    pub params: Value,
}

/// Catat job + potong kredit dalam satu transaksi. Mengembalikan id baris job.
pub(crate) async fn reserve(state: &AppState, user_id: i64, kind: &str, purpose: &str, engine: &str, cost: i32, detail: JobDetail<'_>) -> ApiResult<i64> {
    let mut tx = state.db.begin().await?;
    let placeholder = format!("pending-{}", crate::util::random_hex(8));
    let job_id: i64 = sqlx::query_scalar(
        "INSERT INTO gen_jobs (user_id, kind, purpose, engine, upstream_id, credits, prompt, params) \
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id",
    )
    .bind(user_id)
    .bind(kind)
    .bind(purpose)
    .bind(engine)
    .bind(&placeholder)
    .bind(cost)
    .bind(detail.prompt)
    .bind(&detail.params)
    .fetch_one(&mut *tx)
    .await?;
    let note = if purpose == "edit" { "Edit video (MCP)" } else if kind == "video" { "Generate video adegan" } else if purpose == "photo" { "Generate foto produk" } else { "Generate gambar" };
    let scope = if kind == "video" { Scope::Video } else { Scope::Image };
    credits::spend(&mut tx, user_id, scope, cost, &format!("job:{job_id}"), note).await?;
    tx.commit().await?;
    Ok(job_id)
}

/// Tandai gagal & kembalikan kredit (sekali saja).
pub(crate) async fn fail_and_refund(state: &AppState, job_id: i64, user_id: i64, error: &str) -> Result<i64, sqlx::Error> {
    let mut tx = state.db.begin().await?;
    let claimed: Option<i32> = sqlx::query_scalar(
        "UPDATE gen_jobs SET state = 'failed', error = $2, finished_at = COALESCE(finished_at, now()), refunded = TRUE \
         WHERE id = $1 AND refunded = FALSE RETURNING credits",
    )
    .bind(job_id)
    .bind(error)
    .fetch_optional(&mut *tx)
    .await?;
    let refunded = match claimed {
        Some(c) if c > 0 => credits::refund(&mut tx, user_id, &format!("job:{job_id}"), "Kredit dikembalikan (generate gagal)").await?,
        _ => 0,
    };
    tx.commit().await?;
    Ok(refunded)
}

pub async fn submit_video(State(state): State<AppState>, CurrentUser(user): CurrentUser, Json(body): Json<Value>) -> ApiResult<Json<Value>> {
    start_video(&state, &user, &body).await.map(Json)
}

/// Mulai satu video (dipakai halaman Generate dan MCP). Kredit dipotong dulu, dikembalikan bila pengiriman gagal.
pub(crate) async fn start_video(state: &AppState, user: &User, body: &Value) -> ApiResult<Value> {
    let state = state.clone();
    require_access(&state, user).await?;
    let req = nexabot::parse_video_request(body).map_err(AppError::bad_request)?;
    if active_jobs(&state, user.id).await? >= state.cfg.max_active_jobs {
        // Bisa jadi status di database sudah basi (video sudah selesai tapi belum dicek, atau kiriman terputus).
        // Segarkan dulu sebelum menolak.
        fail_orphans(&state, Some(user.id)).await?;
        refresh_active(&state, Some(user.id), state.cfg.max_active_jobs).await?;
        if active_jobs(&state, user.id).await? >= state.cfg.max_active_jobs {
            return Err(AppError::too_many("Masih ada video yang diproses. Tunggu salah satu selesai dulu."));
        }
    }
    let detail = JobDetail {
        prompt: &req.prompt,
        params: json!({
            "mode": req.mode, "aspect": req.aspect, "durationS": req.duration_s,
            "resolution": req.resolution, "refs": req.media.len(),
        }),
    };
    let job_id = reserve(&state, user.id, "video", "scene", req.engine.as_str(), SCENE_CREDITS, detail).await?;
    match nexabot::submit_video(&state, &req).await {
        Ok(sub) => {
            sqlx::query("UPDATE gen_jobs SET upstream_id = $2, state = 'processing' WHERE id = $1")
                .bind(job_id)
                .bind(&sub.job_id)
                .execute(&state.db)
                .await?;
            let balance = credits::balance(&state.db, user.id).await?;
            Ok(json!({
                "ok": true,
                "job": { "jobId": sub.job_id, "engine": req.engine.as_str(), "estSeconds": sub.est_seconds, "creditCost": SCENE_CREDITS },
                "balance": balance.total,
                "credits": balance.to_json(),
            }))
        }
        Err(err) => {
            // Batas waktu saat mengirim: job mungkin tetap jalan di Nexabot; kredit tetap dikembalikan ke pengguna
            // (risiko biaya ditanggung kita, bukan pengguna).
            fail_and_refund(&state, job_id, user.id, &err.message).await?;
            Err(err)
        }
    }
}

/// Simpan status terbaru dari Nexabot ke gen_jobs (gagal = kredit dikembalikan sekali). Video yang selesai di Nexabot
/// tetap 'processing' (finished_at terisi) sampai watermark-nya dihapus oleh `watermark::worker`.
async fn apply_status(state: &AppState, job_id: i64, user_id: i64, old_state: &str, refunded: bool, status: &Value) -> Result<(), sqlx::Error> {
    let new_state = status["state"].as_str().unwrap_or("processing");
    if new_state == old_state {
        return Ok(());
    }
    if new_state == "failed" {
        if !refunded {
            fail_and_refund(state, job_id, user_id, status["error"].as_str().unwrap_or("gagal")).await?;
        }
        return Ok(());
    }
    if new_state == "done" {
        let r = sqlx::query(
            "UPDATE gen_jobs SET state = 'processing', finished_at = now() WHERE id = $1 AND state IN ('queued', 'processing') AND finished_at IS NULL",
        )
        .bind(job_id)
        .execute(&state.db)
        .await?;
        if r.rows_affected() > 0 {
            crate::watermark::wake();
        }
        return Ok(());
    }
    sqlx::query("UPDATE gen_jobs SET state = $2 WHERE id = $1 AND finished_at IS NULL").bind(job_id).bind(new_state).execute(&state.db).await?;
    Ok(())
}

/// Batas umur baris job yang masih memakai ID sementara (`pending-…`). Lebih lama dari batas waktu kirim ke Nexabot
/// (video 120 dtk, gambar pro 540 dtk), jadi baris seperti ini pasti terputus (mis. server restart saat deploy).
const ORPHAN_VIDEO_MINUTES: i32 = 5;
const ORPHAN_IMAGE_MINUTES: i32 = 15;

#[derive(sqlx::FromRow)]
struct ActiveRow {
    id: i64,
    user_id: i64,
    engine: String,
    upstream_id: String,
    state: String,
    refunded: bool,
}

/// Tandai gagal + kembalikan kredit untuk job yang tidak pernah sampai ke Nexabot.
async fn fail_orphans(state: &AppState, user: Option<i64>) -> Result<usize, sqlx::Error> {
    let rows: Vec<(i64, i64)> = sqlx::query_as(
        "SELECT id, user_id FROM gen_jobs WHERE state = 'queued' AND refunded = FALSE AND upstream_id LIKE 'pending-%' \
         AND ($1::BIGINT IS NULL OR user_id = $1) \
         AND created_at < now() - make_interval(mins => CASE WHEN kind = 'video' THEN $2 ELSE $3 END) \
         ORDER BY id LIMIT 200",
    )
    .bind(user)
    .bind(ORPHAN_VIDEO_MINUTES)
    .bind(ORPHAN_IMAGE_MINUTES)
    .fetch_all(&state.db)
    .await?;
    for (id, user_id) in &rows {
        fail_and_refund(state, *id, *user_id, "Terputus sebelum sampai ke layanan AI. Kredit dikembalikan.").await?;
    }
    Ok(rows.len())
}

/// Cek ke Nexabot status video yang di database masih queued/processing, supaya status tetap benar walau browser
/// pengguna sudah ditutup (biasanya status hanya diperbarui saat halaman Generate mengecek).
async fn refresh_active(state: &AppState, user: Option<i64>, limit: i64) -> Result<(), sqlx::Error> {
    let rows = sqlx::query_as::<_, ActiveRow>(
        "SELECT id, user_id, engine, upstream_id, state, refunded FROM gen_jobs \
         WHERE kind = 'video' AND state IN ('queued', 'processing') AND finished_at IS NULL AND upstream_id NOT LIKE 'pending-%' \
         AND ($1::BIGINT IS NULL OR user_id = $1) \
         AND created_at > now() - interval '6 hours' AND created_at < now() - interval '30 seconds' \
         ORDER BY created_at LIMIT $2",
    )
    .bind(user)
    .bind(limit)
    .fetch_all(&state.db)
    .await?;
    for row in rows {
        let Some(engine) = Engine::parse(&row.engine) else { continue };
        match nexabot::job_status(state, engine, &row.upstream_id).await {
            Ok(status) => apply_status(state, row.id, row.user_id, &row.state, row.refunded, &status).await?,
            Err(err) => tracing::warn!(job = row.id, error = ?err.message, "cek status video berkala gagal"),
        }
    }
    Ok(())
}

/// Tiap menit: bereskan job yang terputus dan perbarui status video yang masih berjalan.
pub async fn reconcile_loop(state: AppState) {
    if !state.cfg.generate_enabled() {
        return;
    }
    let mut tick = tokio::time::interval(Duration::from_secs(60));
    loop {
        tick.tick().await;
        match fail_orphans(&state, None).await {
            Ok(n) if n > 0 => tracing::warn!(jobs = n, "job terputus ditandai gagal, kredit dikembalikan"),
            Ok(_) => {}
            Err(err) => tracing::warn!(error = %err, "bereskan job terputus gagal"),
        }
        if let Err(err) = refresh_active(&state, None, 100).await {
            tracing::warn!(error = %err, "cek video berjalan gagal");
        }
        // Salinan video (sudah tanpa watermark) dibuat oleh watermark::worker; di sini buang yang lewat 72 jam.
        match crate::files::purge(&state.db).await {
            Ok(n) if n > 0 => tracing::info!(files = n, "salinan hasil lewat 72 jam dihapus"),
            Ok(_) => {}
            Err(err) => tracing::warn!(error = %err, "hapus salinan lama gagal"),
        }
    }
}

#[derive(sqlx::FromRow)]
struct JobRow {
    id: i64,
    state: String,
    refunded: bool,
}

async fn owned_job(state: &AppState, user_id: i64, engine: Engine, upstream: &str) -> ApiResult<JobRow> {
    if !nexabot::valid_job_id(upstream) {
        return Err(AppError::bad_request("ID video tidak valid."));
    }
    sqlx::query_as::<_, JobRow>("SELECT id, state, refunded FROM gen_jobs WHERE user_id = $1 AND engine = $2 AND upstream_id = $3")
        .bind(user_id)
        .bind(engine.as_str())
        .bind(upstream)
        .fetch_optional(&state.db)
        .await?
        .ok_or_else(|| AppError::not_found("Video tidak ditemukan."))
}

pub async fn job_status(
    State(state): State<AppState>,
    CurrentUser(user): CurrentUser,
    Path((engine, id)): Path<(String, String)>,
) -> ApiResult<Json<Value>> {
    let engine = Engine::parse(&engine).ok_or_else(|| AppError::bad_request("ID video tidak valid."))?;
    Ok(Json(json!({ "ok": true, "job": job_status_for(&state, user.id, engine, &id).await? })))
}

/// Status terbaru satu video milik pengguna (cache 3 detik), sekaligus disimpan ke gen_jobs.
pub(crate) async fn job_status_for(state: &AppState, user_id: i64, engine: Engine, id: &str) -> ApiResult<Value> {
    let job = owned_job(state, user_id, engine, id).await?;
    let cache_key = format!("{}:{}", engine.as_str(), id);
    if let Some((at, cached)) = state.job_cache.lock().unwrap_or_else(|e| e.into_inner()).get(&cache_key).cloned() {
        if at.elapsed() < Duration::from_secs(3) {
            return Ok(cached);
        }
    }
    let mut status = nexabot::job_status(state, engine, id).await?;
    apply_status(state, job.id, user_id, &job.state, job.refunded, &status).await?;
    if status["state"] == "done" && job.state != "done" {
        // Nexabot selesai, watermark sedang dihapus: pengguna baru melihat video setelah bersih.
        let ready: bool = sqlx::query_scalar("SELECT state = 'done' FROM gen_jobs WHERE id = $1").bind(job.id).fetch_one(&state.db).await?;
        if !ready {
            status["state"] = json!("processing");
            status["progress"] = json!("Menyiapkan video final…");
        }
    }
    {
        let mut cache = state.job_cache.lock().unwrap_or_else(|e| e.into_inner());
        if cache.len() > 5000 {
            cache.retain(|_, (at, _)| at.elapsed() < Duration::from_secs(60));
        }
        cache.insert(cache_key, (Instant::now(), status.clone()));
    }
    Ok(status)
}

pub async fn job_file(
    State(state): State<AppState>,
    CurrentUser(user): CurrentUser,
    Path((engine, id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Response> {
    let engine = Engine::parse(&engine).ok_or_else(|| AppError::bad_request("ID video tidak valid."))?;
    let job = owned_job(&state, user.id, engine, &id).await?;
    // Salinan bersih (tanpa watermark) di database; video lama tanpa salinan diputar langsung dari Nexabot.
    if let Some(res) = crate::files::serve(&state, job.id, &headers).await? {
        return Ok(res);
    }
    stream_video(&state, engine, &id, &headers).await
}

/// Teruskan file video dari Nexabot ke browser (mendukung Range supaya bisa di-seek). Dipakai juga oleh admin.
pub async fn stream_video(state: &AppState, engine: Engine, id: &str, headers: &HeaderMap) -> ApiResult<Response> {
    let range = headers.get(header::RANGE).and_then(|v| v.to_str().ok());
    let upstream = nexabot::open_file(state, engine, id, range).await?;
    let status = if upstream.status().as_u16() == 206 { StatusCode::PARTIAL_CONTENT } else { StatusCode::OK };
    let mut res = Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "video/mp4")
        .header(header::CACHE_CONTROL, "private, no-store")
        .header(header::CONTENT_DISPOSITION, format!("inline; filename=\"video-{id}.mp4\""));
    for h in [header::CONTENT_LENGTH, header::CONTENT_RANGE, header::ACCEPT_RANGES] {
        if let Some(v) = upstream.headers().get(&h) {
            if let Ok(v) = HeaderValue::from_bytes(v.as_bytes()) {
                res = res.header(h, v);
            }
        }
    }
    res.body(Body::from_stream(upstream.bytes_stream())).map_err(|_| AppError::internal())
}

#[derive(Debug, PartialEq)]
enum ImageRoute<'a> {
    /// Nexabot `mode: img`: ±20 dtk, tanpa foto acuan, hanya 1:1/16:9/9:16 (ukuran yang dipakai dibawa).
    Fast(&'a str),
    /// Nexabot /api/v1/image (Nano Banana Pro, foto acuan). Sedang mati sejak 10 Des 2026.
    Pro,
    /// SnapGenAI Nano Banana Pro dengan foto acuan, ±3–4 menit.
    SnapGen,
}

/// Pilih jalur gambar. Dengan SnapGen aktif: Foto Produk dan semua gambar berfoto acuan lewat SnapGen; bahan video
/// tanpa acuan tetap lewat jalur cepat. Tanpa SnapGen: aturan lama (Foto Produk jalur cepat selama `photo_fast_only`).
fn image_route<'a>(purpose: &str, no_refs: bool, aspect: &'a str, photo_fast_only: bool, snapgen: bool) -> ImageRoute<'a> {
    let fast_aspect = matches!(aspect, "1:1" | "16:9" | "9:16" | "auto");
    if snapgen {
        return if purpose == "asset" && no_refs && fast_aspect { ImageRoute::Fast(aspect) } else { ImageRoute::SnapGen };
    }
    if purpose == "photo" && photo_fast_only {
        return ImageRoute::Fast(if fast_aspect { aspect } else { "1:1" });
    }
    if no_refs && fast_aspect { ImageRoute::Fast(aspect) } else { ImageRoute::Pro }
}

/// Ukuran untuk jalur cepat saat SnapGen gagal (cadangan): ukuran lain dibulatkan ke 1:1 / 9:16.
fn fast_fallback_aspect(aspect: &str) -> &'static str {
    match aspect {
        "16:9" | "5:4" | "3:2" => "16:9",
        "9:16" | "4:5" | "2:3" => "9:16",
        _ => "1:1",
    }
}

pub async fn generate_image(State(state): State<AppState>, CurrentUser(user): CurrentUser, Json(body): Json<Value>) -> ApiResult<Json<Value>> {
    require_access(&state, &user).await?;
    let req = nexabot::parse_image_request(&body).map_err(AppError::bad_request)?;
    if !state.limiter.check(&format!("image:{}", user.id), 12, Duration::from_secs(60)) {
        return Err(AppError::too_many("Terlalu cepat. Tunggu sebentar lalu coba lagi."));
    }
    let purpose = if body.get("purpose").and_then(|v| v.as_str()) == Some("asset") { "asset" } else { "photo" };
    // Gambar bahan video (karakter/produk) gratis sampai batas harian; foto produk = 1 kredit.
    let cost = if purpose == "asset" && free_assets_used_today(&state, user.id).await? < state.cfg.free_asset_images_per_day {
        0
    } else {
        PHOTO_CREDITS
    };
    let route = image_route(purpose, req.images.is_empty(), &req.aspect, state.cfg.photo_fast_only, snapgen::enabled(&state));
    let engine = match route {
        ImageRoute::Fast(_) => "img-fast",
        ImageRoute::Pro => "img-pro",
        ImageRoute::SnapGen => "img-snapgen",
    };
    let detail = JobDetail { prompt: &req.prompt, params: json!({ "aspect": req.aspect, "refs": req.images.len() }) };
    let job_id = reserve(&state, user.id, "image", purpose, engine, cost, detail).await?;
    let result = match route {
        ImageRoute::Fast(aspect) => nexabot::image_fast(&state, &req.prompt, aspect).await,
        ImageRoute::Pro => nexabot::image_pro(&state, &req).await,
        ImageRoute::SnapGen => match snapgen::image(&state, &req.prompt, &req.aspect, &req.images).await {
            // Cadangan hanya tanpa foto acuan: dengan acuan, jalur cepat akan menghasilkan produk yang berbeda.
            Err(err) if err.retryable && req.images.is_empty() => {
                tracing::warn!(job = job_id, error = %err.message, "snapgen gagal, pindah ke jalur cepat");
                sqlx::query("UPDATE gen_jobs SET engine = 'img-fast' WHERE id = $1").bind(job_id).execute(&state.db).await?;
                nexabot::image_fast(&state, &req.prompt, fast_fallback_aspect(&req.aspect)).await
            }
            other => other,
        },
    };
    match result {
        Ok(img) => {
            sqlx::query("UPDATE gen_jobs SET upstream_id = $2, state = 'done', finished_at = now(), result_url = $3 WHERE id = $1")
                .bind(job_id)
                .bind(format!("img-{job_id}"))
                .bind(img.url.as_deref().filter(|u| u.starts_with("https://")))
                .execute(&state.db)
                .await?;
            if let Err(err) = crate::files::save(&state.db, job_id, img.mime, &img.bytes).await {
                tracing::warn!(job = job_id, error = %err, "simpan salinan gambar gagal");
            }
            let balance = credits::balance(&state.db, user.id).await?;
            Ok(Json(json!({
                "ok": true,
                "image": {
                    "mime": img.mime,
                    "base64": base64::engine::general_purpose::STANDARD.encode(&img.bytes),
                    "url": img.url, "width": img.width, "height": img.height,
                },
                "creditCost": cost,
                "balance": balance.total,
                "credits": balance.to_json(),
            })))
        }
        Err(err) => {
            fail_and_refund(&state, job_id, user.id, &err.message).await?;
            Err(err)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Job tanpa ID Nexabot baru boleh dianggap terputus setelah batas waktu kirim lewat; kalau tidak, kiriman yang
    /// masih berjalan bisa ikut ditandai gagal dan kreditnya dikembalikan dua kali (regresi 2026-12-09).
    #[test]
    fn photo_fast_only_routes_product_photos_to_fast_path() {
        assert_eq!(image_route("photo", false, "4:5", true, false), ImageRoute::Fast("1:1"));
        assert_eq!(image_route("photo", false, "9:16", true, false), ImageRoute::Fast("9:16"));
        assert_eq!(image_route("photo", false, "4:5", false, false), ImageRoute::Pro);
        // Bahan video dengan foto acuan (wajah/produk pengguna) tetap lewat Pro.
        assert_eq!(image_route("asset", false, "1:1", true, false), ImageRoute::Pro);
        assert_eq!(image_route("asset", true, "16:9", true, false), ImageRoute::Fast("16:9"));
    }

    #[test]
    fn snapgen_dipakai_untuk_foto_produk_dan_foto_acuan() {
        // Foto Produk selalu SnapGen, dengan atau tanpa foto acuan, apa pun PHOTO_FAST_ONLY.
        assert_eq!(image_route("photo", false, "4:5", true, true), ImageRoute::SnapGen);
        assert_eq!(image_route("photo", true, "1:1", true, true), ImageRoute::SnapGen);
        // Bahan video: berfoto acuan ke SnapGen, tanpa acuan tetap jalur cepat yang ±20 dtk.
        assert_eq!(image_route("asset", false, "1:1", true, true), ImageRoute::SnapGen);
        assert_eq!(image_route("asset", true, "9:16", true, true), ImageRoute::Fast("9:16"));
        assert_eq!(image_route("asset", true, "4:5", true, true), ImageRoute::SnapGen);
        assert_eq!(fast_fallback_aspect("4:5"), "9:16");
    }

    #[test]
    fn orphan_threshold_longer_than_submit_timeout() {
        assert!(ORPHAN_VIDEO_MINUTES as u64 * 60 > nexabot::VIDEO_SUBMIT_TIMEOUT_SECS + 60);
        assert!(ORPHAN_IMAGE_MINUTES as u64 * 60 > nexabot::IMAGE_SUBMIT_TIMEOUT_SECS + 60);
        // SnapGen: kirim (maks 90 dtk) + tunggu + unduh (maks 60 dtk) + cadangan jalur cepat (maks ±210 dtk).
        assert!(ORPHAN_IMAGE_MINUTES as u64 * 60 > snapgen::WAIT_SECS + 90 + 60 + 210);
    }
}
