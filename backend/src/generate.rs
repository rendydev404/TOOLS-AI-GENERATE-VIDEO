//! Endpoint generate video & foto. Kredit dipotong SEBELUM dikirim ke Nexabot (dalam transaksi yang sama dengan
//! pencatatan job), lalu dikembalikan otomatis bila pengiriman gagal atau job gagal di sisi Nexabot.
use crate::auth::{CurrentUser, User};
use crate::credits::{self, Scope, PHOTO_CREDITS, SCENE_CREDITS};
use crate::error::{ApiResult, AppError};
use crate::nexabot::{self, Engine};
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

async fn active_jobs(state: &AppState, user_id: i64) -> Result<i64, sqlx::Error> {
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

/// Catat job + potong kredit dalam satu transaksi. Mengembalikan id baris job.
async fn reserve(state: &AppState, user_id: i64, kind: &str, purpose: &str, engine: &str, cost: i32) -> ApiResult<i64> {
    let mut tx = state.db.begin().await?;
    let placeholder = format!("pending-{}", crate::util::random_hex(8));
    let job_id: i64 = sqlx::query_scalar(
        "INSERT INTO gen_jobs (user_id, kind, purpose, engine, upstream_id, credits) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id",
    )
    .bind(user_id)
    .bind(kind)
    .bind(purpose)
    .bind(engine)
    .bind(&placeholder)
    .bind(cost)
    .fetch_one(&mut *tx)
    .await?;
    let note = if kind == "video" { "Generate video adegan" } else if purpose == "photo" { "Generate foto produk" } else { "Generate gambar" };
    let scope = if kind == "video" { Scope::Video } else { Scope::Image };
    credits::spend(&mut tx, user_id, scope, cost, &format!("job:{job_id}"), note).await?;
    tx.commit().await?;
    Ok(job_id)
}

/// Tandai gagal & kembalikan kredit (sekali saja).
async fn fail_and_refund(state: &AppState, job_id: i64, user_id: i64, error: &str) -> Result<i64, sqlx::Error> {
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
    require_access(&state, &user).await?;
    let req = nexabot::parse_video_request(&body).map_err(AppError::bad_request)?;
    if active_jobs(&state, user.id).await? >= state.cfg.max_active_jobs {
        return Err(AppError::too_many("Masih ada video yang diproses. Tunggu salah satu selesai dulu."));
    }
    let job_id = reserve(&state, user.id, "video", "scene", req.engine.as_str(), SCENE_CREDITS).await?;
    match nexabot::submit_video(&state, &req).await {
        Ok(sub) => {
            sqlx::query("UPDATE gen_jobs SET upstream_id = $2, state = 'processing' WHERE id = $1")
                .bind(job_id)
                .bind(&sub.job_id)
                .execute(&state.db)
                .await?;
            let balance = credits::balance(&state.db, user.id).await?;
            Ok(Json(json!({
                "ok": true,
                "job": { "jobId": sub.job_id, "engine": req.engine.as_str(), "estSeconds": sub.est_seconds, "creditCost": SCENE_CREDITS },
                "balance": balance.total,
                "credits": balance.to_json(),
            })))
        }
        Err(err) => {
            // Batas waktu saat mengirim: job mungkin tetap jalan di Nexabot; kredit tetap dikembalikan ke pengguna
            // (risiko biaya ditanggung kita, bukan pengguna).
            fail_and_refund(&state, job_id, user.id, &err.message).await?;
            Err(err)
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
    let job = owned_job(&state, user.id, engine, &id).await?;
    let cache_key = format!("{}:{}", engine.as_str(), id);
    if let Some((at, cached)) = state.job_cache.lock().unwrap_or_else(|e| e.into_inner()).get(&cache_key).cloned() {
        if at.elapsed() < Duration::from_secs(3) {
            return Ok(Json(json!({ "ok": true, "job": cached })));
        }
    }
    let status = nexabot::job_status(&state, engine, &id).await?;
    let new_state = status["state"].as_str().unwrap_or("processing").to_string();
    if new_state != job.state {
        if new_state == "failed" && !job.refunded {
            fail_and_refund(&state, job.id, user.id, status["error"].as_str().unwrap_or("gagal")).await?;
        } else {
            sqlx::query("UPDATE gen_jobs SET state = $2, finished_at = CASE WHEN $2 IN ('done','failed') THEN now() ELSE finished_at END WHERE id = $1")
                .bind(job.id)
                .bind(&new_state)
                .execute(&state.db)
                .await?;
        }
    }
    {
        let mut cache = state.job_cache.lock().unwrap_or_else(|e| e.into_inner());
        if cache.len() > 5000 {
            cache.retain(|_, (at, _)| at.elapsed() < Duration::from_secs(60));
        }
        cache.insert(cache_key, (Instant::now(), status.clone()));
    }
    Ok(Json(json!({ "ok": true, "job": status })))
}

pub async fn job_file(
    State(state): State<AppState>,
    CurrentUser(user): CurrentUser,
    Path((engine, id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Response> {
    let engine = Engine::parse(&engine).ok_or_else(|| AppError::bad_request("ID video tidak valid."))?;
    owned_job(&state, user.id, engine, &id).await?;
    let range = headers.get(header::RANGE).and_then(|v| v.to_str().ok());
    let upstream = nexabot::open_file(&state, engine, &id, range).await?;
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

pub async fn generate_image(State(state): State<AppState>, CurrentUser(user): CurrentUser, Json(body): Json<Value>) -> ApiResult<Json<Value>> {
    require_access(&state, &user).await?;
    let req = nexabot::parse_image_request(&body).map_err(AppError::bad_request)?;
    if !state.limiter.check(&format!("image:{}", user.id), 8, Duration::from_secs(60)) {
        return Err(AppError::too_many("Terlalu cepat. Tunggu sebentar lalu coba lagi."));
    }
    let purpose = if body.get("purpose").and_then(|v| v.as_str()) == Some("asset") { "asset" } else { "photo" };
    // Gambar bahan video (karakter/produk) gratis sampai batas harian; foto produk = 1 kredit.
    let cost = if purpose == "asset" && free_assets_used_today(&state, user.id).await? < state.cfg.free_asset_images_per_day {
        0
    } else {
        PHOTO_CREDITS
    };
    let fast = req.images.is_empty() && matches!(req.aspect.as_str(), "1:1" | "16:9" | "9:16" | "auto");
    let engine = if fast { "img-fast" } else { "img-pro" };
    let job_id = reserve(&state, user.id, "image", purpose, engine, cost).await?;
    let result = if fast { nexabot::image_fast(&state, &req.prompt, &req.aspect).await } else { nexabot::image_pro(&state, &req).await };
    match result {
        Ok(img) => {
            sqlx::query("UPDATE gen_jobs SET upstream_id = $2, state = 'done', finished_at = now() WHERE id = $1")
                .bind(job_id)
                .bind(format!("img-{job_id}"))
                .execute(&state.db)
                .await?;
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
