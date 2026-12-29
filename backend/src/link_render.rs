//! Video dari link produk, setelah naskah disetujui atau lewat jalur langsung (naskahnya di link_video.rs):
//!   5 kredit dipotong sekali -> 2 foto AI dari foto produk -> video Omni (video_route) -> cek ucapan, potong, subtitle
//!   -> diulang otomatis paling banyak sekali bila ucapannya bermasalah (biaya kita) -> Proyek Saya.
//! Aturan prompt, cek ucapan, dan subtitle ada di shared/link/*.ts (director-core), sama dengan Office AI.
//!
//! Satu video = satu baris gen_jobs (purpose 'link') dari awal sampai akhir, jadi kreditnya dipotong dan dikembalikan
//! sekali saja walau videonya diulang. Semua langkah tercatat di database: server yang dimuat ulang melanjutkannya.
use crate::auth::CurrentUser;
use crate::error::{ApiResult, AppError};
use crate::generate::{self, JobDetail};
use crate::link_video::{guard, load, view};
use crate::nexabot::{self, Engine, VideoRequest};
use crate::state::AppState;
use crate::{credits, edit, files, snapgen, speech, video_route, watermark};
use axum::Json;
use axum::extract::{Path, State};
use base64::Engine as _;
use serde_json::{Value, json};
use std::process::Stdio;
use std::sync::OnceLock;
use std::time::Duration;
use tokio::sync::Notify;

/// Harga satu video dari link: foto AI, video, cek ucapan, ulangan otomatis, dan subtitle.
pub const COST: i32 = 5;
const MAX_ATTEMPTS: i16 = 2;
/// Foto produk yang dikirim sebagai acuan foto AI, paling banyak. Produk banyak warna hanya foto pertama (`photoRefs`).
const PHOTO_REFS: i64 = 3;
/// Foto acuan video: Omni menerima paling banyak 5.
const VIDEO_REFS: i64 = 5;
/// Foto AI sebesar ini tidak perlu dikecilkan lagi sebelum dikirim.
const PHOTO_OK_BYTES: usize = 2 * 1024 * 1024;
const RENDER_TIMEOUT: Duration = Duration::from_secs(5 * 60);
/// Unduhan video gagal terus selama ini sejak selesai: file di Nexabot hilang di menit ke-30.
const GIVE_UP_MINUTES: i32 = 25;
/// Pengguna tidak memilih apa pun saat pembuat foto mati: dibatalkan dan kreditnya kembali.
const WAIT_HOURS: i32 = 24;

// ---------------------------------------------------------------- Setujui

/// POST { after }: potong 5 kredit dan mulai. `after` = id video terakhir yang dilihat pengguna (null = belum ada), jadi
/// klik ganda atau tab lama tidak pernah memotong kredit dua kali.
pub async fn approve(State(state): State<AppState>, CurrentUser(user): CurrentUser, Path(id): Path<i64>, Json(body): Json<Value>) -> ApiResult<Json<Value>> {
    guard(&state, &user).await?;
    start(&state, user.id, id, body["after"].as_i64(), "draft").await?;
    view(&state, user.id, id).await
}

fn no_credits() -> AppError {
    AppError::new(axum::http::StatusCode::PAYMENT_REQUIRED, format!("Kreditmu kurang. Satu video dari link butuh {COST} kredit.")).code("no_credits")
}

/// Jalur langsung: pastikan videonya memang bisa dibuat sebelum link dibaca dan naskah ditulis.
pub(crate) async fn ready(state: &AppState, user_id: i64) -> ApiResult<()> {
    if !state.cfg.generate_enabled() {
        return Err(AppError::unavailable("Pembuat video belum siap. Coba lagi nanti."));
    }
    if credits::balance(&state.db, user_id).await?.video < i64::from(COST) {
        return Err(no_credits());
    }
    if generate::active_jobs(state, user_id).await? >= state.cfg.max_active_jobs {
        return Err(AppError::too_many("Masih ada video yang diproses. Tunggu salah satu selesai dulu."));
    }
    Ok(())
}

pub(crate) async fn shop_photos(state: &AppState, id: i64) -> Result<i64, sqlx::Error> {
    sqlx::query_scalar("SELECT count(*) FROM link_files WHERE project_id = $1 AND origin <> 'ai'").bind(id).fetch_one(&state.db).await
}

/// Potong kredit dan mulai. `from` = status produknya sekarang: 'draft' (naskah disetujui) atau 'writing' (jalur langsung,
/// jadi tidak pernah berhenti menunggu pilihan pengguna). Status atau `after` yang tidak cocok = tidak ada yang dimulai.
pub(crate) async fn start(state: &AppState, user_id: i64, id: i64, after: Option<i64>, from: &str) -> ApiResult<()> {
    if !state.cfg.generate_enabled() {
        return Err(AppError::unavailable("Pembuat video belum siap. Coba lagi nanti."));
    }
    let p = load(state, user_id, id).await?;
    if p.status != from || p.job_id != after {
        return Ok(());
    }
    let script = p.script.ok_or_else(|| AppError::bad_request("Naskahnya belum ada."))?;
    if shop_photos(state, id).await? == 0 {
        return Err(AppError::bad_request("Tambahkan minimal 1 foto produk dulu."));
    }
    let plan = state.director.call("planLinkVideoJson", json!({ "script": script, "settings": p.settings, "description": p.product["description"] })).await?;
    if generate::active_jobs(state, user_id).await? >= state.cfg.max_active_jobs {
        return Err(AppError::too_many("Masih ada video yang diproses. Tunggu salah satu selesai dulu."));
    }

    let mut tx = state.db.begin().await?;
    let claimed = sqlx::query(
        "UPDATE link_projects SET status = 'photos', photo_mode = 'ai', attempt = 1, quality = NULL, error = NULL, stage_at = now(), updated_at = now() \
         WHERE id = $1 AND status = $3 AND job_id IS NOT DISTINCT FROM $2",
    )
    .bind(id)
    .bind(after)
    .bind(from)
    .execute(&mut *tx)
    .await?;
    if claimed.rows_affected() == 0 {
        return Ok(());
    }
    let detail = JobDetail {
        prompt: plan["videoPrompt"].as_str().unwrap_or_default(),
        params: json!({
            "mode": "i2v", "aspect": "9:16", "durationS": plan["durationS"], "resolution": 720, "refs": 0,
            "title": p.product["title"], "imagePrompts": plan["imagePrompts"], "photoRefs": plan["photoRefs"], "project": id,
            "direct": from == "writing",
        }),
    };
    let job_id = generate::reserve_in(&mut tx, user_id, "video", "link", Engine::Omni.as_str(), COST, detail).await.map_err(|e| {
        if e.code == Some("no_credits") { no_credits() } else { e }
    })?;
    sqlx::query("UPDATE link_projects SET job_id = $2 WHERE id = $1").bind(id).bind(job_id).execute(&mut *tx).await?;
    sqlx::query("DELETE FROM link_files WHERE project_id = $1 AND origin = 'ai'").bind(id).execute(&mut *tx).await?;
    tx.commit().await?;
    tracing::info!(project = id, job = job_id, from, "video dari link dimulai");
    spawn_photos(state, id);
    Ok(())
}

/// POST { choice: "ai" | "fast" | "product" | "cancel" }: pilihan saat pembuat foto AI mati.
pub async fn choose_photos(
    State(state): State<AppState>,
    CurrentUser(user): CurrentUser,
    Path(id): Path<i64>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    guard(&state, &user).await?;
    let p = load(&state, user.id, id).await?;
    let choice = body["choice"].as_str().unwrap_or_default();
    if let ("photos_wait", Some(job_id)) = (p.status.as_str(), p.job_id) {
        match choice {
            "cancel" => {
                generate::fail_and_refund(&state, job_id, user.id, &format!("Dibatalkan. {COST} kredit sudah kembali.")).await?;
            }
            "ai" | "fast" | "product" => {
                let started = sqlx::query(
                    "UPDATE link_projects SET status = 'photos', photo_mode = $2, error = NULL, stage_at = now(), updated_at = now() \
                     WHERE id = $1 AND status = 'photos_wait'",
                )
                .bind(id)
                .bind(choice)
                .execute(&state.db)
                .await?;
                if started.rows_affected() > 0 {
                    spawn_photos(&state, id);
                }
            }
            _ => return Err(AppError::bad_request("Pilihan tidak dikenal.")),
        }
    }
    view(&state, user.id, id).await
}

// ---------------------------------------------------------------- Foto

#[derive(sqlx::FromRow)]
struct Run {
    user_id: i64,
    job_id: i64,
    photo_mode: String,
    prompt: Option<String>,
    params: Option<Value>,
}

/// Pekerjaan produk ini bila masih di langkah `status` dan videonya belum gagal/dibatalkan.
async fn running(state: &AppState, id: i64, status: &str) -> Result<Option<Run>, sqlx::Error> {
    sqlx::query_as(
        "SELECT p.user_id, j.id AS job_id, p.photo_mode, j.prompt, j.params FROM link_projects p JOIN gen_jobs j ON j.id = p.job_id \
         WHERE p.id = $1 AND p.status = $2 AND j.state = 'queued' AND j.refunded = FALSE",
    )
    .bind(id)
    .bind(status)
    .fetch_optional(&state.db)
    .await
}

async fn photo_uris(state: &AppState, project: i64, ai: bool, limit: i64) -> Result<Vec<String>, sqlx::Error> {
    let rows: Vec<(String, Vec<u8>)> =
        sqlx::query_as("SELECT mime, data FROM link_files WHERE project_id = $1 AND (origin = 'ai') = $2 ORDER BY id LIMIT $3")
            .bind(project)
            .bind(ai)
            .bind(limit)
            .fetch_all(&state.db)
            .await?;
    Ok(rows.into_iter().map(|(mime, data)| format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(data))).collect())
}

fn spawn_photos(state: &AppState, id: i64) {
    let state = state.clone();
    tokio::spawn(async move {
        if let Err(error) = make_photos(&state, id).await {
            tracing::error!(project = id, %error, "tahap foto gagal dicatat");
        }
    });
}

/// Dua foto AI sekaligus. Satu saja jadi sudah cukup. Keduanya gagal: jalur langsung memakai foto tokonya, selain itu
/// pengguna memilih lanjutannya.
async fn make_photos(state: &AppState, id: i64) -> Result<(), sqlx::Error> {
    let Some(run) = running(state, id, "photos").await? else { return Ok(()) };
    let params = run.params.unwrap_or_default();
    let prompts: Vec<&str> = params["imagePrompts"].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
    if run.photo_mode != "product" && !prompts.is_empty() {
        let fast = run.photo_mode == "fast";
        let refs = if fast { vec![] } else { photo_uris(state, id, false, params["photoRefs"].as_i64().unwrap_or(PHOTO_REFS).clamp(1, PHOTO_REFS)).await? };
        let results = futures_util::future::join_all(prompts.iter().map(|prompt| make_photo(state, prompt, &refs, fast))).await;
        let mut made = vec![];
        let mut error = String::new();
        for r in results {
            match r {
                Ok(photo) => made.push(photo),
                Err(err) => {
                    tracing::warn!(project = id, error = %err.message, "foto AI gagal");
                    error = err.message;
                }
            }
        }
        if made.is_empty() && params["direct"] != json!(true) {
            sqlx::query("UPDATE link_projects SET status = 'photos_wait', error = $3, stage_at = now() WHERE id = $1 AND job_id = $2 AND status = 'photos'")
                .bind(id)
                .bind(run.job_id)
                .bind(if error == nexabot::BLOCKED_MSG { "Foto produknya ditolak filter keamanan AI." } else { "Pembuat foto AI sedang tidak tersedia." })
                .execute(&state.db)
                .await?;
            return Ok(());
        }
        let mut tx = state.db.begin().await?;
        sqlx::query("DELETE FROM link_files WHERE project_id = $1 AND origin = 'ai'").bind(id).execute(&mut *tx).await?;
        for (mime, data) in &made {
            sqlx::query("INSERT INTO link_files (project_id, origin, mime, data) VALUES ($1, 'ai', $2, $3)").bind(id).bind(mime).bind(data).execute(&mut *tx).await?;
        }
        tx.commit().await?;
    }
    // Hanya satu yang berhasil mengubah langkahnya, jadi videonya tidak mungkin terkirim dua kali.
    let claimed = sqlx::query("UPDATE link_projects SET status = 'video', stage_at = now(), updated_at = now() WHERE id = $1 AND job_id = $2 AND status = 'photos'")
        .bind(id)
        .bind(run.job_id)
        .execute(&state.db)
        .await?;
    if claimed.rows_affected() > 0 { submit(state, id).await } else { Ok(()) }
}

async fn make_photo(state: &AppState, prompt: &str, refs: &[String], fast: bool) -> Result<(&'static str, Vec<u8>), AppError> {
    let img = if fast {
        nexabot::image_fast(state, prompt, "9:16").await?
    } else if snapgen::enabled(state) {
        snapgen::image(state, prompt, "9:16", refs).await?
    } else {
        return Err(AppError::unavailable("Pembuat foto AI belum dipasang."));
    };
    if img.bytes.len() <= PHOTO_OK_BYTES {
        return Ok((img.mime, img.bytes));
    }
    match to_jpeg(&img.bytes).await {
        Ok(small) => Ok(("image/jpeg", small)),
        Err(error) => {
            tracing::warn!(%error, "foto AI tidak bisa dikecilkan, dipakai apa adanya");
            Ok((img.mime, img.bytes))
        }
    }
}

async fn to_jpeg(bytes: &[u8]) -> Result<Vec<u8>, String> {
    let dir = temp_dir("foto").await?;
    let result = async {
        tokio::fs::write(dir.join("in"), bytes).await.map_err(|e| e.to_string())?;
        let args = ["-i", "in", "-frames:v", "1", "-vf", "scale='min(1080,iw)':-2", "-q:v", "3", "-c:v", "mjpeg", "-f", "image2", "out.jpg"];
        ffmpeg(&args, &dir).await?;
        tokio::fs::read(dir.join("out.jpg")).await.map_err(|e| e.to_string())
    }
    .await;
    let _ = tokio::fs::remove_dir_all(&dir).await;
    result
}

// ---------------------------------------------------------------- Video

/// Kirim video ke penyedia. Dipakai juga untuk ulangan otomatis dan setelah server dimuat ulang.
async fn submit(state: &AppState, id: i64) -> Result<(), sqlx::Error> {
    let Some(run) = running(state, id, "video").await? else { return Ok(()) };
    let params = run.params.unwrap_or_default();
    let mut media = photo_uris(state, id, true, VIDEO_REFS).await?;
    if media.is_empty() {
        // Produk banyak warna: tetap satu foto saja, supaya warnanya tidak campur.
        let limit = if params["photoRefs"] == json!(1) { 1 } else { VIDEO_REFS };
        media = photo_uris(state, id, false, limit).await?;
    }
    sqlx::query("UPDATE gen_jobs SET params = params || jsonb_build_object('refs', $2::INT) WHERE id = $1")
        .bind(run.job_id)
        .bind(media.len() as i32)
        .execute(&state.db)
        .await?;
    let req = VideoRequest {
        engine: Engine::Omni,
        mode: "i2v".into(),
        prompt: run.prompt.unwrap_or_default(),
        aspect: "9:16".into(),
        duration_s: params["durationS"].as_f64().unwrap_or(15.0) as i64,
        resolution: 720,
        media,
    };
    if let Err(err) = video_route::start(state, run.job_id, &req).await {
        tracing::warn!(project = id, job = run.job_id, error = %err.message, "video dari link gagal dikirim");
        if !rescue(state, run.job_id).await? {
            generate::fail_and_refund(state, run.job_id, run.user_id, &err.message).await?;
        }
        video_route::release_media(state, run.job_id).await?;
    }
    Ok(())
}

fn spawn_submit(state: &AppState, id: i64) {
    let state = state.clone();
    tokio::spawn(async move {
        if let Err(error) = submit(&state, id).await {
            tracing::error!(project = id, %error, "pengiriman video gagal dicatat");
        }
    });
}

// ---------------------------------------------------------------- Pekerja: menyelesaikan video yang sudah jadi

fn notify() -> &'static Notify {
    static N: OnceLock<Notify> = OnceLock::new();
    N.get_or_init(Notify::new)
}

/// Dipanggil video_route saat penyedia melaporkan videonya jadi.
pub fn wake() {
    notify().notify_one();
}

#[derive(sqlx::FromRow)]
struct Finished {
    job_id: i64,
    user_id: i64,
    upstream_id: String,
    project: i64,
    attempt: i16,
    script: Option<Value>,
    settings: Value,
    title: Option<String>,
    stale: bool,
}

/// Satu video dalam satu waktu: transkripsi dan encode memakan CPU.
pub async fn worker(state: AppState) {
    if !state.cfg.generate_enabled() {
        return;
    }
    resume(&state, true).await;
    let mut swept = std::time::Instant::now();
    loop {
        let rows: Result<Vec<Finished>, _> = sqlx::query_as(
            "SELECT j.id AS job_id, j.user_id, j.upstream_id, p.id AS project, p.attempt, p.script, p.settings, p.product->>'title' AS title, \
                    j.finished_at < now() - make_interval(mins => $1) AS stale \
             FROM gen_jobs j JOIN link_projects p ON p.job_id = j.id \
             WHERE j.purpose = 'link' AND j.state = 'processing' AND j.finished_at IS NOT NULL ORDER BY j.finished_at LIMIT 10",
        )
        .bind(GIVE_UP_MINUTES)
        .fetch_all(&state.db)
        .await;
        match rows {
            Ok(rows) => {
                for row in rows {
                    let (job, user_id, stale) = (row.job_id, row.user_id, row.stale);
                    let Err(error) = finish(&state, row).await else { continue };
                    tracing::warn!(job, %error, "video dari link belum bisa diselesaikan, dicoba lagi");
                    if stale && !rescue(&state, job).await.unwrap_or(false) {
                        let msg = "Videonya gagal diambil dari server AI. Kredit dikembalikan, silakan coba lagi.";
                        if let Err(err) = generate::fail_and_refund(&state, job, user_id, msg).await {
                            tracing::warn!(job, error = %err, "kembalikan kredit gagal");
                        }
                    }
                }
            }
            Err(err) => tracing::warn!(error = %err, "cek video dari link gagal"),
        }
        if swept.elapsed() > Duration::from_secs(60) {
            swept = std::time::Instant::now();
            resume(&state, false).await;
        }
        let _ = tokio::time::timeout(Duration::from_secs(15), notify().notified()).await;
    }
}

/// Lanjutkan yang terputus (server dimuat ulang, atau tugasnya hilang), batalkan pilihan foto yang ditinggal lama.
async fn resume(state: &AppState, startup: bool) {
    let work = async {
        settle(&state.db, None).await?;
        let photos: Vec<i64> = sqlx::query_scalar(
            "UPDATE link_projects SET stage_at = now() WHERE status = 'photos' AND ($1 OR stage_at < now() - interval '20 minutes') RETURNING id",
        )
        .bind(startup)
        .fetch_all(&state.db)
        .await?;
        for id in photos {
            tracing::info!(project = id, "tahap foto dilanjutkan");
            spawn_photos(state, id);
        }
        let videos: Vec<i64> = sqlx::query_scalar(
            "UPDATE link_projects p SET stage_at = now() FROM gen_jobs j WHERE j.id = p.job_id AND p.status = 'video' AND j.state = 'queued' \
             AND j.upstream_id LIKE 'pending-%' AND ($1 OR p.stage_at < now() - interval '6 minutes') RETURNING p.id",
        )
        .bind(startup)
        .fetch_all(&state.db)
        .await?;
        for id in videos {
            tracing::info!(project = id, "pengiriman video dilanjutkan");
            spawn_submit(state, id);
        }
        let left: Vec<(i64, i64)> = sqlx::query_as(
            "SELECT job_id, user_id FROM link_projects WHERE status = 'photos_wait' AND job_id IS NOT NULL AND stage_at < now() - make_interval(hours => $1)",
        )
        .bind(WAIT_HOURS)
        .fetch_all(&state.db)
        .await?;
        for (job, user_id) in left {
            generate::fail_and_refund(state, job, user_id, "Dibatalkan otomatis karena fotonya tidak dipilih. Kredit sudah kembali.").await?;
        }
        settle(&state.db, None).await
    };
    if let Err(error) = work.await {
        tracing::warn!(%error, "melanjutkan video dari link gagal");
    }
}

/// Video yang gagal (di langkah mana pun) melepaskan produknya, jadi naskahnya bisa diubah dan dicoba lagi.
pub async fn settle(db: &sqlx::PgPool, id: Option<i64>) -> Result<(), sqlx::Error> {
    sqlx::query(
        "UPDATE link_projects p SET status = 'draft', error = j.error, updated_at = now() FROM gen_jobs j \
         WHERE j.id = p.job_id AND j.state = 'failed' AND p.status IN ('photos', 'photos_wait', 'video') AND ($1::BIGINT IS NULL OR p.id = $1)",
    )
    .bind(id)
    .execute(db)
    .await
    .map(|_| ())
}

struct Take {
    bytes: Vec<u8>,
    seconds: f64,
    quality: Value,
    /// Tanpa subtitle, beserta waktu katanya: di editor gaya dan isi subtitlenya masih bisa diubah.
    clean: Option<(Vec<u8>, Value)>,
}

/// Lolos dulu, lalu masalah paling sedikit, lalu yang lebih panjang (sama dengan Office AI).
fn better(a: &Take, b: &Take) -> bool {
    let rank = |t: &Take| (if t.quality["passed"] == true { 0.0 } else { 1.0 }, t.quality["score"].as_f64().unwrap_or(99.0), -t.seconds);
    rank(a) < rank(b)
}

/// Unduh, bersihkan, cek ucapan, potong, pasang subtitle, lalu serahkan atau ulangi. Err = dicoba lagi nanti.
async fn finish(state: &AppState, row: Finished) -> Result<(), String> {
    let dir = temp_dir("video").await?;
    let result = finish_in(state, &row, &dir).await;
    let _ = tokio::fs::remove_dir_all(&dir).await;
    result
}

async fn finish_in(state: &AppState, row: &Finished, dir: &std::path::Path) -> Result<(), String> {
    let db = |e: sqlx::Error| e.to_string();
    let t0 = std::time::Instant::now();
    let res = video_route::open_file(state, row.job_id, Engine::Omni, &row.upstream_id, None).await.map_err(|e| e.message)?;
    edit::stream_to_file(res, &dir.join("in.mp4")).await?;
    let clean = match watermark::clean_file(&dir.join("in.mp4"), dir).await {
        Ok(watermark::Outcome::Cleaned { .. }) => "out.mp4",
        Ok(watermark::Outcome::Untouched { reason }) => {
            tracing::info!(job = row.job_id, %reason, "video dipakai apa adanya");
            "in.mp4"
        }
        Err(error) => {
            tracing::error!(job = row.job_id, %error, "hapus watermark gagal, video asli dipakai");
            "in.mp4"
        }
    };
    let seconds = edit::probe(&dir.join(clean)).await?.duration.ok_or("durasi video tidak terbaca")?;
    let heard = speech::listen(&dir.join(clean), dir).await;
    let input = json!({
        "script": row.script, "settings": row.settings, "title": row.title, "seconds": seconds,
        "transcript": heard.transcript, "silenceStart": heard.silence_start, "quiet": heard.quiet,
    });
    let plan = state.director.call("finishLinkVideoJson", input).await.map_err(|e| e.message)?;
    let mut take = Take { bytes: vec![], seconds: plan["seconds"].as_f64().unwrap_or(seconds), quality: plan["quality"].clone(), clean: None };
    let file = match render(dir, clean, &plan).await {
        Ok(Some(file)) => {
            if plan["ass"].is_string() {
                let bytes = tokio::fs::read(dir.join(clean)).await.map_err(|e| e.to_string())?;
                take.clean = Some((bytes, json!({ "cutAt": plan["cutAt"], "durationS": seconds, "items": plan["cues"] })));
            }
            file
        }
        Ok(None) => clean,
        Err(error) => {
            tracing::error!(job = row.job_id, %error, "potong & subtitle gagal, video dipakai utuh");
            take.seconds = seconds;
            clean
        }
    };
    take.bytes = tokio::fs::read(dir.join(file)).await.map_err(|e| e.to_string())?;
    tracing::info!(
        job = row.job_id, attempt = row.attempt, passed = %take.quality["passed"], score = %take.quality["score"], issues = %take.quality["issues"],
        heard = %take.quality["heard"], source = seconds, voice_end = %plan["voiceEnd"], seconds = take.seconds, took = t0.elapsed().as_secs(), "video dari link dicek"
    );

    let checked = take.quality["checked"] == true;
    if checked && take.quality["passed"] != true && row.attempt < MAX_ATTEMPTS {
        return repeat(state, row, &take).await.map_err(db);
    }
    let best = match first_take(state, row.job_id).await.map_err(db)? {
        Some(first) if better(&first, &take) => first,
        _ => take,
    };
    if best.quality["silent"] == true {
        let msg = "Presenternya tidak berbicara di videonya. Kredit dikembalikan, silakan coba lagi.";
        generate::fail_and_refund(state, row.job_id, row.user_id, msg).await.map_err(db)?;
        return Ok(());
    }
    deliver(state, row.job_id, best).await.map_err(db)
}

/// Simpan percobaan ini, lalu kirim ulang tanpa memotong kredit lagi.
async fn repeat(state: &AppState, row: &Finished, take: &Take) -> Result<(), sqlx::Error> {
    let mut tx = state.db.begin().await?;
    sqlx::query("INSERT INTO link_takes (job_id, seconds, quality, data, clean, subtitles) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (job_id) DO NOTHING")
        .bind(row.job_id)
        .bind(take.seconds)
        .bind(&take.quality)
        .bind(&take.bytes)
        .bind(take.clean.as_ref().map(|c| &c.0))
        .bind(take.clean.as_ref().map(|c| &c.1))
        .execute(&mut *tx)
        .await?;
    sqlx::query("UPDATE gen_jobs SET state = 'queued', finished_at = NULL, upstream_id = $2 WHERE id = $1 AND state = 'processing'")
        .bind(row.job_id)
        .bind(format!("pending-{}", crate::util::random_hex(8)))
        .execute(&mut *tx)
        .await?;
    sqlx::query("UPDATE link_projects SET attempt = attempt + 1, stage_at = now(), updated_at = now() WHERE id = $1").bind(row.project).execute(&mut *tx).await?;
    tx.commit().await?;
    spawn_submit(state, row.project);
    Ok(())
}

async fn first_take(state: &AppState, job_id: i64) -> Result<Option<Take>, sqlx::Error> {
    type Row = (f64, Value, Vec<u8>, Option<Vec<u8>>, Option<Value>);
    let row: Option<Row> =
        sqlx::query_as("SELECT seconds, quality, data, clean, subtitles FROM link_takes WHERE job_id = $1").bind(job_id).fetch_optional(&state.db).await?;
    Ok(row.map(|(seconds, quality, bytes, clean, subs)| Take { bytes, seconds, quality, clean: clean.zip(subs) }))
}

async fn deliver(state: &AppState, job_id: i64, take: Take) -> Result<(), sqlx::Error> {
    files::save(&state.db, job_id, "video/mp4", &take.bytes).await?;
    if let Some((clean, subtitles)) = &take.clean {
        files::save_clean(&state.db, job_id, clean, subtitles).await?;
    }
    let mut tx = state.db.begin().await?;
    sqlx::query(
        "UPDATE gen_jobs SET state = 'done', finished_at = COALESCE(finished_at, now()), params = params || jsonb_build_object('durationS', $2::FLOAT8) \
         WHERE id = $1 AND state IN ('queued', 'processing')",
    )
    .bind(job_id)
    .bind((take.seconds * 10.0).round() / 10.0)
    .execute(&mut *tx)
    .await?;
    sqlx::query("UPDATE link_projects SET status = 'draft', quality = $2, error = NULL, updated_at = now() WHERE job_id = $1")
        .bind(job_id)
        .bind(&take.quality)
        .execute(&mut *tx)
        .await?;
    sqlx::query("DELETE FROM link_takes WHERE job_id = $1").bind(job_id).execute(&mut *tx).await?;
    tx.commit().await?;
    if let Ok(dir) = temp_dir("sampul").await {
        let file = dir.join("video.mp4");
        if tokio::fs::write(&file, &take.bytes).await.is_ok() {
            crate::videos::save_thumb(state, job_id, &file).await;
        }
        let _ = tokio::fs::remove_dir_all(&dir).await;
    }
    Ok(())
}

/// Ulangan otomatis gagal total: berikan percobaan pertama. false = tidak ada, kreditnya harus dikembalikan.
pub async fn rescue(state: &AppState, job_id: i64) -> Result<bool, sqlx::Error> {
    match first_take(state, job_id).await? {
        Some(take) if take.quality["silent"] != true => {
            tracing::warn!(job = job_id, "ulangan gagal, percobaan pertama yang diberikan");
            deliver(state, job_id, take).await?;
            Ok(true)
        }
        _ => Ok(false),
    }
}

// ---------------------------------------------------------------- ffmpeg

async fn temp_dir(kind: &str) -> Result<std::path::PathBuf, String> {
    let dir = std::env::temp_dir().join(format!("vj-link-{kind}-{}", crate::util::random_hex(6)));
    tokio::fs::create_dir_all(&dir).await.map_err(|e| e.to_string())?;
    Ok(dir)
}

async fn ffmpeg(args: &[&str], dir: &std::path::Path) -> Result<(), String> {
    let run = edit::ffmpeg_cmd()
        .args(["-hide_banner", "-loglevel", "error", "-y"])
        .args(args)
        .current_dir(dir)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .output();
    let out = tokio::time::timeout(RENDER_TIMEOUT, run).await.map_err(|_| "ffmpeg terlalu lama".to_string())?.map_err(|e| format!("ffmpeg: {e}"))?;
    if out.status.success() {
        return Ok(());
    }
    Err(String::from_utf8_lossy(&out.stderr).lines().rev().take(5).collect::<Vec<_>>().join(" | "))
}

/// Potong tepat setelah kalimat penutup dan tempel subtitle dalam satu kali encode. None = tidak ada yang perlu diubah.
async fn render(dir: &std::path::Path, input: &str, plan: &Value) -> Result<Option<&'static str>, String> {
    let cut = plan["cutAt"].as_f64();
    let ass = plan["ass"].as_str();
    if cut.is_none() && ass.is_none() {
        return Ok(None);
    }
    let mut args: Vec<String> = vec!["-threads".into(), "1".into(), "-i".into(), input.into()];
    if let Some(ass) = ass {
        tokio::fs::write(dir.join("subs.ass"), ass).await.map_err(|e| e.to_string())?;
        edit::copy_ass_fonts(dir).await?;
        args.extend(["-vf".into(), "ass=subs.ass:fontsdir=fonts".into()]);
    }
    if let Some(end) = cut {
        // Fade tipis supaya ujung suaranya tidak berbunyi "tek".
        let fade = (end / 2.0).min(0.08);
        args.extend(["-t".into(), format!("{end:.2}"), "-af".into(), format!("afade=t=out:st={:.2}:d={fade:.2}", end - fade)]);
        args.extend(["-c:a".into(), "aac".into(), "-b:a".into(), "160k".into()]);
    } else {
        args.extend(["-c:a".into(), "copy".into()]);
    }
    for a in ["-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p", "-threads", "2", "-movflags", "+faststart", "final.mp4"] {
        args.push(a.into());
    }
    ffmpeg(&args.iter().map(String::as_str).collect::<Vec<_>>(), dir).await?;
    Ok(Some("final.mp4"))
}

/// `ugc-server --selftest-link`: potong + subtitle di ffmpeg yang ada di image, dengan rencana dari director-core.
/// `sample` = video berbahasa Indonesia untuk mencoba pengenal suara yang sebenarnya.
pub async fn selftest(d: &crate::director::DirectorHandle, sample: Option<&str>) -> Result<String, String> {
    let dir = temp_dir("uji").await?;
    let result = async {
        let script = json!({
            "hook": "Mumpung lagi murah, sabun muka Kahf ini wajib kamu coba.",
            "voiceover": "Busanya lembut dan wajah langsung terasa segar.", "cta": "Langsung amankan di keranjang kuning ya.",
            "caption": "", "hashtags": [], "imagePrompts": ["a young woman in casual clothes holds the product"], "videoPrompt": "A young Indonesian man holds it.",
            "presenter": "male",
        });
        let plan = d.call("planLinkVideoJson", json!({ "script": script, "settings": { "voice": "auto" } })).await.map_err(|e| e.message)?;
        let prompt = plan["videoPrompt"].as_str().unwrap_or_default();
        if !prompt.contains("keranjang kuning") || prompt.chars().count() > 1500 || !plan["imagePrompts"][0].as_str().unwrap_or_default().contains("image 1 alone decides") {
            return Err(format!("rencana video salah: {plan}"));
        }
        // Ucapan tiruan: tiap kata 0,3 detik, lalu diam panjang di ujung video.
        let spoken = format!("{} {} {}", script["hook"].as_str().unwrap_or_default(), script["voiceover"].as_str().unwrap_or_default(), script["cta"].as_str().unwrap_or_default());
        let tokens: Vec<Value> = spoken.split_whitespace().enumerate().map(|(i, w)| json!({ "text": format!(" {w}"), "p": 0.95, "t_dtw": 50 + i * 32 })).collect();
        let transcript = json!({ "transcription": [{ "offsets": { "to": 300 + tokens.len() * 320 }, "tokens": tokens }] });
        let input = json!({ "script": script, "settings": { "voice": "auto" }, "title": "Kahf", "seconds": 12.0, "transcript": transcript, "silenceStart": null });
        let done = d.call("finishLinkVideoJson", input).await.map_err(|e| e.message)?;
        if done["quality"]["passed"] != true || !done["ass"].is_string() || !done["cues"][0]["words"][0]["text"].is_string() || done["cutAt"].as_f64().is_none() {
            return Err(format!("cek ucapan salah: {}", done["quality"]));
        }
        let src = ["-f", "lavfi", "-i", "color=c=0x3A5A7A:s=720x1280:r=24:d=12", "-f", "lavfi", "-i", "sine=d=12", "-c:v", "libx264", "-c:a", "aac", "-shortest", "in.mp4"];
        ffmpeg(&src, &dir).await?;
        let file = render(&dir, "in.mp4", &done).await?.ok_or("tidak ada yang dirender")?;
        let info = edit::probe(&dir.join(file)).await?;
        let (got, want) = (info.duration.unwrap_or(0.0), done["cutAt"].as_f64().unwrap_or(0.0));
        if (got - want).abs() > 0.2 || info.width != Some(720) || !info.has_audio {
            return Err(format!("hasil render salah: {got:.2} detik (harus {want:.2}), lebar {:?}", info.width));
        }
        let Some(sample) = sample else { return Ok(format!("potong & subtitle OK ({got:.1} detik)")) };
        let t0 = std::time::Instant::now();
        let heard = speech::listen(std::path::Path::new(sample), &dir).await;
        let secs = t0.elapsed().as_secs_f64();
        if let Some(error) = heard.error {
            return Err(format!("pengenal suara: {error}"));
        }
        let input = json!({ "script": script, "settings": null, "title": "uji", "seconds": 15.0, "transcript": heard.transcript, "silenceStart": heard.silence_start });
        let text = d.call("finishLinkVideoJson", input).await.map_err(|e| e.message)?["quality"]["heard"].as_str().unwrap_or_default().to_lowercase();
        if !text.contains("keranjang") {
            return Err(format!("pengenal suara salah dengar: \"{text}\""));
        }
        Ok(format!("potong & subtitle OK ({got:.1} detik), pengenal suara OK ({secs:.1} detik): {text}"))
    }
    .await;
    let _ = tokio::fs::remove_dir_all(&dir).await;
    result
}
