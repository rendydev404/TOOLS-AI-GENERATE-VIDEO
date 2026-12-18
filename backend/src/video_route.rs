//! Pengalih penyedia video. Model selalu Omni; yang berganti hanya penyedianya:
//!   Nexabot Omni (utama, ±54 dtk, Rp300) -> SnapGen Omni (cadangan, ±2-3 menit, ±Rp2.000 per 8 dtk).
//!
//! Aturan pindah (tanpa jeda):
//! - Nexabot menolak / tidak menjawab saat dikirim -> langsung dikirim ke SnapGen dalam permintaan yang sama.
//! - Job Nexabot gagal -> dikirim ke SnapGen pada pengecekan itu juga (pengecekan tiap 3 detik).
//! - Selama SnapGen mengerjakan, Nexabot dicoba sekali lagi bersamaan (murah dan biasanya lebih cepat).
//! - Job Nexabot belum selesai setelah `video_stall_secs` (normalnya 95% selesai < 80 dtk) -> SnapGen ikut mengerjakan,
//!   Nexabot tetap dipantau, yang selesai duluan dipakai.
//! - Nexabot gagal untuk 2 video berbeda dalam 5 menit -> video berikutnya langsung ke SnapGen sampai Nexabot pulih.
//! - SnapGen gagal -> dicoba sekali lagi, lalu Nexabot sekali lagi. Semua habis = gagal & kredit dikembalikan.
//!
//! Motion Control (purpose 'motion') punya urutan sendiri: Omni dulu (Nexabot `r2v` -> SnapGen edit video -> Kling Josji)
//! atau Kling dulu (Josji -> Nexabot -> SnapGen), tergantung pilihan pengguna. Bahan & prompt disiapkan `motion.rs`.
//!
//! Hanya `watcher` yang mengecek ke penyedia; halaman & MCP membaca status dari database, jadi banyak tab yang terbuka
//! tidak menambah panggilan API. Semua perpindahan dikunci lewat UPDATE bersyarat supaya tidak ada kiriman ganda.
use crate::admin;
use crate::error::AppError;
use crate::josji;
use crate::nexabot::{self, Engine, VideoRequest};
use crate::snapgen;
use crate::state::AppState;
use serde_json::{json, Value};
use std::collections::{HashSet, VecDeque};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const TICK: Duration = Duration::from_secs(3);
/// Batas pengecekan bersamaan ke penyedia.
const MAX_PARALLEL: usize = 12;
const MAX_NEXABOT_TRIES: i16 = 2;
const MAX_SNAPGEN_TRIES: i16 = 2;
const MAX_JOSJI_TRIES: i16 = 2;
/// SnapGen dianggap macet setelah ini (uji 12 Des 2026: 99 dan 187 dtk).
const SNAPGEN_STALL_SECS: i64 = 8 * 60;
const JOSJI_STALL_SECS: i64 = 10 * 60;
/// Batas total satu video, lebih pendek dari batas tunggu browser (20 menit).
const GIVE_UP_SECS: i64 = 16 * 60;
/// Motion Control Omni (`r2v`) normalnya ±6 menit: lebih lama dari ini = SnapGen ikut mengerjakan.
const MOTION_STALL_SECS: i64 = 9 * 60;
/// Motion Control boleh lebih lama (r2v ±6 menit + cadangan), tetap di bawah batas tunggu browser (20 menit).
const MOTION_GIVE_UP_SECS: i64 = 19 * 60;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Provider {
    Nexabot,
    Snapgen,
    Josji,
}

impl Provider {
    pub fn as_str(self) -> &'static str {
        match self {
            Provider::Nexabot => "nexabot",
            Provider::Snapgen => "snapgen",
            Provider::Josji => "josji",
        }
    }
}

// ---------------------------------------------------------------- Kesehatan Nexabot

/// Kegagalan Nexabot terakhir (bukan karena isi prompt) per video. Dikosongkan begitu ada video yang selesai.
static NEXABOT_FAILS: Mutex<VecDeque<(Instant, i64)>> = Mutex::new(VecDeque::new());
const BREAKER_WINDOW: Duration = Duration::from_secs(5 * 60);
const BREAKER_FAILS: usize = 2;

/// Dihitung per video: satu video yang gagal berkali-kali belum berarti Nexabot sedang mati.
fn breaker_open(fails: &mut VecDeque<(Instant, i64)>, now: Instant) -> bool {
    while fails.front().is_some_and(|(t, _)| now.duration_since(*t) > BREAKER_WINDOW) {
        fails.pop_front();
    }
    fails.iter().map(|(_, job)| job).collect::<HashSet<_>>().len() >= BREAKER_FAILS
}

fn nexabot_unhealthy() -> bool {
    breaker_open(&mut NEXABOT_FAILS.lock().unwrap_or_else(|e| e.into_inner()), Instant::now())
}

fn nexabot_ok() {
    NEXABOT_FAILS.lock().unwrap_or_else(|e| e.into_inner()).clear();
}

fn nexabot_failed(job_id: i64) {
    let mut f = NEXABOT_FAILS.lock().unwrap_or_else(|e| e.into_inner());
    f.push_back((Instant::now(), job_id));
    if f.len() > 20 {
        f.pop_front();
    }
}

// ---------------------------------------------------------------- Keputusan

/// Keadaan satu video saat dicek, tanpa jaringan/database supaya mudah diuji.
#[derive(Clone, Copy, Debug)]
pub struct Situation {
    pub nexabot_running: bool,
    /// Umur kiriman Nexabot yang sedang berjalan (detik).
    pub nexabot_age: i64,
    pub nexabot_tries: i16,
    pub nexabot_enabled: bool,
    pub snapgen_running: bool,
    pub snapgen_tries: i16,
    pub snapgen_enabled: bool,
    pub josji_running: bool,
    pub josji_tries: i16,
    pub josji_enabled: bool,
    pub motion_only: bool,
    /// Motion Control: Kling (Josji) dicoba lebih dulu daripada Omni.
    pub motion_kling_first: bool,
    pub stall_secs: i64,
    /// Umur video sejak diminta (detik).
    pub age: i64,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Next {
    Wait,
    Send(Provider),
    GiveUp,
}

pub fn decide(s: Situation) -> Next {
    if s.age > if s.motion_only { MOTION_GIVE_UP_SECS } else { GIVE_UP_SECS } {
        return Next::GiveUp;
    }
    if s.motion_only {
        return decide_motion(s);
    }
    let can_snapgen = s.snapgen_enabled && s.snapgen_tries < MAX_SNAPGEN_TRIES;
    if s.snapgen_running {
        // Balapan: Nexabot dicoba lagi bersamaan, yang selesai duluan dipakai.
        return if s.nexabot_enabled && !s.nexabot_running && s.nexabot_tries < MAX_NEXABOT_TRIES {
            Next::Send(Provider::Nexabot)
        } else {
            Next::Wait
        };
    }
    if s.nexabot_running {
        // Macet: SnapGen ikut mengerjakan (sekali saja), Nexabot tetap dipantau.
        return if s.nexabot_age >= s.stall_secs && s.snapgen_enabled && s.snapgen_tries == 0 {
            Next::Send(Provider::Snapgen)
        } else {
            Next::Wait
        };
    }
    if s.josji_running {
        return Next::Wait;
    }
    if can_snapgen {
        Next::Send(Provider::Snapgen)
    } else if s.nexabot_enabled && s.nexabot_tries < MAX_NEXABOT_TRIES {
        Next::Send(Provider::Nexabot)
    } else if s.josji_enabled && s.josji_tries < MAX_JOSJI_TRIES {
        Next::Send(Provider::Josji)
    } else {
        Next::GiveUp
    }
}

/// Motion Control: satu penyedia bekerja dalam satu waktu (SnapGen mahal, jadi tidak dibalapkan), kecuali Nexabot macet.
/// Urutan: semua penyedia dicoba sekali dulu menurut pilihan pengguna, baru percobaan kedua.
fn decide_motion(s: Situation) -> Next {
    if s.nexabot_running || s.snapgen_running || s.josji_running {
        let nexa_stalled = s.nexabot_running && !s.snapgen_running && !s.josji_running && s.nexabot_age >= s.stall_secs;
        return if nexa_stalled && s.snapgen_enabled && s.snapgen_tries == 0 { Next::Send(Provider::Snapgen) } else { Next::Wait };
    }
    let order = if s.motion_kling_first {
        [Provider::Josji, Provider::Nexabot, Provider::Snapgen]
    } else {
        [Provider::Nexabot, Provider::Snapgen, Provider::Josji]
    };
    let slot = |p: Provider| match p {
        Provider::Nexabot => (s.nexabot_enabled, s.nexabot_tries, MAX_NEXABOT_TRIES),
        Provider::Snapgen => (s.snapgen_enabled, s.snapgen_tries, MAX_SNAPGEN_TRIES),
        Provider::Josji => (s.josji_enabled, s.josji_tries, MAX_JOSJI_TRIES),
    };
    for round in 0..2i16 {
        for p in order {
            let (enabled, tries, max) = slot(p);
            if enabled && tries <= round && tries < max {
                return Next::Send(p);
            }
        }
    }
    Next::GiveUp
}

/// Video panjang wajar lebih lama: +5 dtk batas macet per detik di atas 8.
fn stall_for(base: i64, duration_s: i64) -> i64 {
    base + (duration_s - 8).max(0) * 5
}

// ---------------------------------------------------------------- Kirim

struct Sent {
    reference: String,
    est_seconds: i64,
    credits: i32,
}

/// Satu permintaan Motion Control, sama untuk semua penyedia. Bahan sudah disiapkan `motion::prepare`.
#[derive(Clone, Debug)]
pub struct MotionReq {
    /// data:image/jpeg;base64,…
    pub image: String,
    /// data:video/mp4;base64,… (sudah dipotong & dirapikan)
    pub video: String,
    /// Prompt motion transfer untuk Omni.
    pub prompt: String,
    /// Tambahan dari pengguna (dipakai apa adanya oleh Kling).
    pub user_prompt: String,
    pub aspect: String,
    pub duration_s: i64,
    pub model_id: String,
    pub keep_sound: bool,
    /// "video" | "image"
    pub orientation: String,
}

impl MotionReq {
    /// Bangun ulang dari kolom job (dipakai saat kirim ulang ke penyedia lain).
    pub fn from_params(p: &Value, image: String, video: String, settings: &admin::AiEngineSettings) -> Self {
        let subject = crate::motion::Subject::parse(p["subject"].as_str());
        let scene = crate::motion::Scene::parse(p["orientation"].as_str());
        let user_prompt = p["userPrompt"].as_str().unwrap_or_default().to_string();
        MotionReq {
            image,
            video,
            prompt: crate::motion::build_prompt(subject, scene, &user_prompt),
            user_prompt,
            aspect: p["aspect"].as_str().unwrap_or("9:16").to_string(),
            duration_s: p["durationS"].as_i64().unwrap_or(8),
            model_id: p["modelId"].as_str().filter(|m| josji::valid_model(m)).unwrap_or(&settings.josji_model).to_string(),
            keep_sound: p["keepSound"].as_bool().unwrap_or(true),
            orientation: scene.as_str().to_string(),
        }
    }

    fn omni_request(&self) -> VideoRequest {
        VideoRequest {
            engine: Engine::Omni,
            mode: "r2v".into(),
            prompt: self.prompt.clone(),
            aspect: self.aspect.clone(),
            duration_s: self.duration_s,
            resolution: 720,
            media: vec![self.video.clone(), self.image.clone()],
        }
    }
}

async fn send_motion(state: &AppState, job_id: i64, provider: Provider, m: &MotionReq) -> Result<Sent, AppError> {
    match provider {
        Provider::Nexabot => match nexabot::submit_video(state, &m.omni_request()).await {
            Ok(s) => Ok(Sent { reference: s.job_id, est_seconds: s.est_seconds.max(300), credits: 0 }),
            Err(err) => {
                if err.status != axum::http::StatusCode::BAD_REQUEST {
                    nexabot_failed(job_id);
                }
                Err(err)
            }
        },
        Provider::Snapgen => snapgen::submit_motion(state, m).await.map(|s| Sent { reference: s.uuid, est_seconds: 240, credits: s.credits }),
        Provider::Josji => josji::submit_motion_control(state, &m.image, &m.video, &m.user_prompt, &m.model_id, m.keep_sound, &m.orientation)
            .await
            .map(|id| Sent { reference: id, est_seconds: 180, credits: 0 }),
    }
}

async fn send_to(
    state: &AppState,
    job_id: i64,
    provider: Provider,
    req: &VideoRequest,
    motion_video: Option<&str>,
    settings: &admin::AiEngineSettings,
) -> Result<Sent, AppError> {
    match provider {
        Provider::Nexabot => match nexabot::submit_video(state, req).await {
            Ok(s) => Ok(Sent { reference: s.job_id, est_seconds: s.est_seconds, credits: 0 }),
            Err(err) => {
                // 400 = isi permintaan, bukan gangguan layanan.
                if err.status != axum::http::StatusCode::BAD_REQUEST {
                    nexabot_failed(job_id);
                }
                Err(err)
            }
        },
        Provider::Snapgen => snapgen::submit_video(state, req).await.map(|s| Sent { reference: s.uuid, est_seconds: 150, credits: s.credits }),
        Provider::Josji => josji::submit_video(state, req, motion_video, settings)
            .await
            .map(|id| Sent { reference: id, est_seconds: 180, credits: 0 }),
    }
}

async fn save_sent(state: &AppState, job_id: i64, provider: Provider, sent: &Sent) -> Result<(), sqlx::Error> {
    let sql = match provider {
        Provider::Nexabot => {
            "UPDATE video_routes SET nexabot_ref = $2, nexabot_at = now(), provider = 'nexabot', submitting_at = NULL, \
             snapgen_credits = snapgen_credits + $3 WHERE job_id = $1"
        }
        Provider::Snapgen => {
            "UPDATE video_routes SET snapgen_ref = $2, snapgen_at = now(), submitting_at = NULL, \
             provider = CASE WHEN nexabot_ref IS NULL AND josji_ref IS NULL THEN 'snapgen' ELSE provider END, \
             snapgen_credits = snapgen_credits + $3 WHERE job_id = $1"
        }
        Provider::Josji => {
            "UPDATE video_routes SET josji_ref = $2, josji_at = now(), provider = 'josji', submitting_at = NULL \
             WHERE job_id = $1 AND $3 >= 0"
        }
    };
    sqlx::query(sql).bind(job_id).bind(&sent.reference).bind(sent.credits).execute(&state.db).await?;
    Ok(())
}

/// ID publik video (dipakai di URL & video_id MCP): heksadesimal, sama bentuknya untuk semua penyedia.
fn public_id(provider: Provider, reference: &str) -> String {
    match provider {
        Provider::Nexabot => reference.to_string(),
        Provider::Snapgen => reference.replace('-', "").to_lowercase(),
        Provider::Josji => crate::util::random_hex(16),
    }
}

pub struct Started {
    pub public_id: String,
    pub est_seconds: i64,
}

fn build_order(
    settings: &admin::AiEngineSettings,
    has_media: bool,
    nexa_ok: bool,
    snap_ok: bool,
    josji_ok: bool,
    nexa_unhealthy: bool,
) -> Vec<Provider> {
    let can_josji = josji_ok && has_media && !settings.default_motion_video_url.trim().is_empty();
    let mut out = Vec::with_capacity(3);
    match settings.mode.as_str() {
        "josji" => {
            if josji_ok {
                out.push(Provider::Josji);
            }
        }
        "hybrid" => {
            if settings.primary == "josji" {
                if can_josji {
                    out.push(Provider::Josji);
                }
                if nexa_ok && !nexa_unhealthy {
                    out.push(Provider::Nexabot);
                }
                if snap_ok {
                    out.push(Provider::Snapgen);
                }
                if nexa_ok && nexa_unhealthy {
                    out.push(Provider::Nexabot);
                }
            } else {
                if nexa_ok && !nexa_unhealthy {
                    out.push(Provider::Nexabot);
                }
                if can_josji {
                    out.push(Provider::Josji);
                }
                if snap_ok {
                    out.push(Provider::Snapgen);
                }
                if nexa_ok && nexa_unhealthy {
                    out.push(Provider::Nexabot);
                }
            }
        }
        _ => {
            if nexa_ok && (!snap_ok || !nexa_unhealthy) {
                out.push(Provider::Nexabot);
            }
            if snap_ok {
                out.push(Provider::Snapgen);
            }
            if nexa_ok && snap_ok && nexa_unhealthy {
                out.push(Provider::Nexabot);
            }
        }
    }
    out
}

/// Kirim video baru. Penyedia pertama gagal = langsung penyedia berikutnya, tanpa jeda.
pub async fn start(state: &AppState, job_id: i64, req: &VideoRequest) -> Result<Started, AppError> {
    let settings = admin::load_ai_engine(state).await.unwrap_or_default();
    let nexa_ok = !state.cfg.nexabot_key.is_empty();
    let snap_ok = snapgen::enabled(state);
    let josji_ok = josji::enabled(state);
    let order = build_order(&settings, !req.media.is_empty(), nexa_ok, snap_ok, josji_ok, nexabot_unhealthy());
    if order.is_empty() {
        return Err(AppError::unavailable("Mesin AI video belum dikonfigurasi."));
    }
    let keep_media = (snap_ok || josji_ok) && !req.media.is_empty();
    // Sudah ada barisnya = video yang sama dibuat ulang (video dari link produk): mulai dari awal lagi.
    sqlx::query(
        "INSERT INTO video_routes (job_id, provider, media, submitting_at, started_at) VALUES ($1, $2, $3, now(), now()) \
         ON CONFLICT (job_id) DO UPDATE SET provider = EXCLUDED.provider, media = EXCLUDED.media, submitting_at = now(), started_at = now(), \
           nexabot_ref = NULL, nexabot_at = NULL, nexabot_tries = 0, snapgen_ref = NULL, snapgen_at = NULL, snapgen_tries = 0, \
           josji_ref = NULL, josji_at = NULL, josji_tries = 0, josji_model = NULL, motion_video = NULL, last_error = NULL",
    )
        .bind(job_id)
        .bind(order[0].as_str())
        .bind(keep_media.then_some(&req.media))
        .execute(&state.db)
        .await?;
    let mut last = AppError::internal();
    for (i, &provider) in order.iter().enumerate() {
        let tries = match provider {
            Provider::Nexabot => "UPDATE video_routes SET nexabot_tries = nexabot_tries + 1 WHERE job_id = $1",
            Provider::Snapgen => "UPDATE video_routes SET snapgen_tries = snapgen_tries + 1 WHERE job_id = $1",
            Provider::Josji => "UPDATE video_routes SET josji_tries = josji_tries + 1 WHERE job_id = $1",
        };
        sqlx::query(tries).bind(job_id).execute(&state.db).await?;
        let t0 = Instant::now();
        match send_to(state, job_id, provider, req, None, &settings).await {
            Ok(sent) => {
                let id = public_id(provider, &sent.reference);
                save_sent(state, job_id, provider, &sent).await?;
                sqlx::query("UPDATE gen_jobs SET upstream_id = $2, state = 'processing' WHERE id = $1")
                    .bind(job_id)
                    .bind(&id)
                    .execute(&state.db)
                    .await?;
                if i > 0 {
                    tracing::warn!(job = job_id, provider = provider.as_str(), "video dialihkan ke penyedia cadangan");
                }
                return Ok(Started { public_id: id, est_seconds: sent.est_seconds });
            }
            Err(err) => {
                tracing::warn!(job = job_id, provider = provider.as_str(), ms = t0.elapsed().as_millis() as u64, error = %err.message, "kirim video gagal");
                last = err;
            }
        }
    }
    Err(last)
}

/// Penyedia yang boleh dipakai Motion Control, urut sesuai pilihan pengguna.
pub fn motion_order(kling_first: bool, nexa_ok: bool, snap_ok: bool, josji_ok: bool, nexa_unhealthy: bool) -> Vec<Provider> {
    let mut omni = Vec::with_capacity(2);
    if nexa_ok && !nexa_unhealthy {
        omni.push(Provider::Nexabot);
    }
    if snap_ok {
        omni.push(Provider::Snapgen);
    }
    if nexa_ok && nexa_unhealthy {
        omni.push(Provider::Nexabot);
    }
    let mut out = Vec::with_capacity(3);
    if kling_first && josji_ok {
        out.push(Provider::Josji);
    }
    out.extend(omni);
    if !kling_first && josji_ok {
        out.push(Provider::Josji);
    }
    out
}

/// Boleh pakai SnapGen untuk Motion Control (±54 kredit SnapGen ≈ Rp4.500 per video, jadi bisa dimatikan admin).
pub fn motion_snapgen_ok(state: &AppState, settings: &admin::AiEngineSettings) -> bool {
    snapgen::enabled(state) && settings.motion_snapgen_backup
}

/// Kirim video Motion Control. Penyedia pertama gagal = langsung penyedia berikutnya, tanpa jeda.
pub async fn start_motion(state: &AppState, job_id: i64, m: &MotionReq, kling_first: bool, audio: Option<&[u8]>) -> Result<Started, AppError> {
    let settings = admin::load_ai_engine(state).await.unwrap_or_default();
    let order = motion_order(
        kling_first,
        !state.cfg.nexabot_key.is_empty(),
        motion_snapgen_ok(state, &settings),
        josji::enabled(state),
        // Pengaman Nexabot dihitung dari video biasa yang "lambat" (>95 dtk); r2v memang lebih lama. Motion tetap
        // ke Nexabot dulu (±Rp300) daripada langsung SnapGen (±Rp4.500).
        false,
    );
    if order.is_empty() {
        return Err(AppError::unavailable("Mesin Motion Control belum dikonfigurasi."));
    }
    sqlx::query(
        "INSERT INTO video_routes (job_id, provider, media, motion_video, motion_audio, josji_model, submitting_at, started_at) \
         VALUES ($1, $2, $3, $4, $5, $6, now(), now()) \
         ON CONFLICT (job_id) DO UPDATE SET provider = EXCLUDED.provider, media = EXCLUDED.media, motion_video = EXCLUDED.motion_video, \
           motion_audio = EXCLUDED.motion_audio, josji_model = EXCLUDED.josji_model, submitting_at = now(), started_at = now(), \
           nexabot_ref = NULL, nexabot_at = NULL, nexabot_tries = 0, snapgen_ref = NULL, snapgen_at = NULL, snapgen_tries = 0, \
           josji_ref = NULL, josji_at = NULL, josji_tries = 0, last_error = NULL",
    )
    .bind(job_id)
    .bind(order[0].as_str())
    .bind(vec![m.image.clone()])
    .bind(&m.video)
    .bind(audio.filter(|_| m.keep_sound))
    .bind(&m.model_id)
    .execute(&state.db)
    .await?;

    let mut last = AppError::internal();
    for (i, &provider) in order.iter().enumerate() {
        sqlx::query(tries_sql(provider)).bind(job_id).execute(&state.db).await?;
        let t0 = Instant::now();
        match send_motion(state, job_id, provider, m).await {
            Ok(sent) => {
                let id = public_id(provider, &sent.reference);
                save_sent(state, job_id, provider, &sent).await?;
                sqlx::query("UPDATE gen_jobs SET upstream_id = $2, state = 'processing' WHERE id = $1")
                    .bind(job_id)
                    .bind(&id)
                    .execute(&state.db)
                    .await?;
                tracing::info!(job = job_id, provider = provider.as_str(), fallback = i > 0, "motion control dikirim");
                return Ok(Started { public_id: id, est_seconds: sent.est_seconds });
            }
            Err(err) => {
                tracing::warn!(job = job_id, provider = provider.as_str(), ms = t0.elapsed().as_millis() as u64, error = %err.message, "kirim motion control gagal");
                // Ditolak karena isi (filter keamanan / file tidak valid): penyedia lain biasanya menolak juga, tapi tetap dicoba.
                last = err;
            }
        }
    }
    Err(last)
}

fn tries_sql(provider: Provider) -> &'static str {
    match provider {
        Provider::Nexabot => "UPDATE video_routes SET nexabot_tries = nexabot_tries + 1 WHERE job_id = $1",
        Provider::Snapgen => "UPDATE video_routes SET snapgen_tries = snapgen_tries + 1 WHERE job_id = $1",
        Provider::Josji => "UPDATE video_routes SET josji_tries = josji_tries + 1 WHERE job_id = $1",
    }
}

// ---------------------------------------------------------------- Pantau

#[derive(sqlx::FromRow)]
struct Row {
    id: i64,
    user_id: i64,
    purpose: String,
    upstream_id: String,
    prompt: Option<String>,
    params: Option<Value>,
    nexabot_ref: Option<String>,
    nexabot_tries: i16,
    snapgen_ref: Option<String>,
    snapgen_tries: i16,
    josji_ref: Option<String>,
    josji_tries: i16,
    motion_video: Option<String>,
    last_error: Option<String>,
    nexabot_age: i64,
    snapgen_age: i64,
    josji_age: i64,
    age: i64,
}

/// Tiap 3 detik: satu tugas per video berjalan (yang masih dicek dari putaran sebelumnya dilewati).
pub async fn watcher(state: AppState) {
    if !state.cfg.generate_enabled() {
        return;
    }
    let busy: Arc<Mutex<HashSet<i64>>> = Arc::default();
    let slots = Arc::new(tokio::sync::Semaphore::new(MAX_PARALLEL));
    let mut tick = tokio::time::interval(TICK);
    tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    loop {
        tick.tick().await;
        let rows: Vec<Row> = match sqlx::query_as(
            "SELECT j.id, j.user_id, j.purpose, j.upstream_id, j.prompt, j.params, \
                    r.nexabot_ref, r.nexabot_tries, r.snapgen_ref, r.snapgen_tries, r.josji_ref, r.josji_tries, r.motion_video, r.last_error, \
                    COALESCE(EXTRACT(EPOCH FROM now() - r.nexabot_at), 0)::BIGINT AS nexabot_age, \
                    COALESCE(EXTRACT(EPOCH FROM now() - r.snapgen_at), 0)::BIGINT AS snapgen_age, \
                    COALESCE(EXTRACT(EPOCH FROM now() - r.josji_at), 0)::BIGINT AS josji_age, \
                    EXTRACT(EPOCH FROM now() - COALESCE(r.started_at, j.created_at))::BIGINT AS age \
             FROM gen_jobs j JOIN video_routes r ON r.job_id = j.id \
             WHERE j.state IN ('queued', 'processing') AND j.kind = 'video' AND j.finished_at IS NULL AND j.upstream_id NOT LIKE 'pending-%' \
               AND (r.submitting_at IS NULL OR r.submitting_at < now() - interval '3 minutes') \
             ORDER BY j.id LIMIT 200",
        )
        .fetch_all(&state.db)
        .await
        {
            Ok(r) => r,
            Err(err) => {
                tracing::warn!(error = %err, "baca video berjalan gagal");
                continue;
            }
        };
        for row in rows {
            if !busy.lock().unwrap_or_else(|e| e.into_inner()).insert(row.id) {
                continue;
            }
            let (state, busy, slots) = (state.clone(), busy.clone(), slots.clone());
            tokio::spawn(async move {
                let id = row.id;
                let _slot = slots.acquire_owned().await;
                if let Err(err) = check(&state, row).await {
                    tracing::warn!(job = id, error = %err, "pantau video gagal");
                }
                busy.lock().unwrap_or_else(|e| e.into_inner()).remove(&id);
            });
        }
    }
}

/// Cek semua penyedia untuk satu video, lalu selesaikan / pindahkan / gagalkan.
async fn check(state: &AppState, mut row: Row) -> Result<(), sqlx::Error> {
    let (nexa, snap, josji_res) = tokio::join!(
        async {
            match row.nexabot_ref.as_deref() {
                Some(r) => Some(nexabot::job_status(state, Engine::Omni, r).await),
                None => None,
            }
        },
        async {
            match row.snapgen_ref.as_deref() {
                Some(r) => Some(snapgen::video_status(state, r).await),
                None => None,
            }
        },
        async {
            match row.josji_ref.as_deref() {
                Some(r) => Some(josji::video_status(state, r).await),
                None => None,
            }
        }
    );

    if let Some(Ok(s)) = &nexa {
        match s["state"].as_str() {
            Some("done") => {
                nexabot_ok();
                return finish(state, row.id, Provider::Nexabot).await;
            }
            Some("failed") => {
                let error = s["error"].as_str().unwrap_or("Video gagal dibuat.").to_string();
                tracing::warn!(job = row.id, %error, age = row.nexabot_age, "video gagal di Nexabot");
                let blocked = error == nexabot::BLOCKED_MSG;
                if !blocked {
                    nexabot_failed(row.id);
                }
                clear_ref(state, &mut row, Provider::Nexabot, &error, blocked).await?;
            }
            _ => {}
        }
    } else if let Some(Err(err)) = &nexa {
        // Gangguan sesaat saat mengecek tidak menggagalkan job; hasilnya hilang (404/410) = gagal.
        if err.status == axum::http::StatusCode::NOT_FOUND || err.status == axum::http::StatusCode::GONE {
            clear_ref(state, &mut row, Provider::Nexabot, &err.message, false).await?;
        }
    }

    match &snap {
        Some(Ok(snapgen::VideoStatus::Done { credits, .. })) => {
            if let Some(c) = credits {
                sqlx::query("UPDATE video_routes SET snapgen_credits = $2 WHERE job_id = $1").bind(row.id).bind(c).execute(&state.db).await?;
            }
            return finish(state, row.id, Provider::Snapgen).await;
        }
        Some(Ok(snapgen::VideoStatus::Failed { error, blocked })) => {
            tracing::warn!(job = row.id, %error, age = row.snapgen_age, "video gagal di SnapGen");
            clear_ref(state, &mut row, Provider::Snapgen, error, *blocked).await?;
        }
        _ if row.snapgen_ref.is_some() && row.snapgen_age > SNAPGEN_STALL_SECS => {
            tracing::warn!(job = row.id, "video macet di SnapGen");
            clear_ref(state, &mut row, Provider::Snapgen, "Server AI sedang penuh. Kredit dikembalikan, coba lagi sebentar lagi.", false).await?;
        }
        _ => {}
    }

    match &josji_res {
        Some(Ok(josji::VideoStatus::Done)) => {
            return finish(state, row.id, Provider::Josji).await;
        }
        Some(Ok(josji::VideoStatus::Failed { error })) => {
            tracing::warn!(job = row.id, %error, age = row.josji_age, "video gagal di Josji");
            clear_ref(state, &mut row, Provider::Josji, error, false).await?;
        }
        _ if row.josji_ref.is_some() && row.josji_age > JOSJI_STALL_SECS => {
            tracing::warn!(job = row.id, "video macet di Josji");
            clear_ref(state, &mut row, Provider::Josji, "Mesin Josji terlalu lama merespons. Kredit dikembalikan, coba lagi.", false).await?;
        }
        _ => {}
    }

    let settings = admin::load_ai_engine(state).await.unwrap_or_default();
    let motion_only = row.purpose == "motion";
    let params = row.params.clone().unwrap_or_default();
    // Motion Control dari sebelum ada jalur Omni hanya untuk Kling.
    let motion_omni = motion_only && params["motionEngine"].as_str() == Some("omni");
    let refs = params["refs"].as_u64().unwrap_or(0);
    let (allow_nexa, allow_snap, allow_josji) = if motion_only {
        (
            motion_omni && !state.cfg.nexabot_key.is_empty(),
            motion_omni && motion_snapgen_ok(state, &settings),
            josji::enabled(state),
        )
    } else {
        (
            !state.cfg.nexabot_key.is_empty() && settings.mode != "josji",
            snapgen::enabled(state) && settings.mode != "josji",
            josji::enabled(state)
                && (settings.mode == "josji" || settings.mode == "hybrid")
                && refs > 0
                && !settings.default_motion_video_url.trim().is_empty(),
        )
    };

    let duration = params["durationS"].as_i64().unwrap_or(8);
    let stall_secs = if motion_only { MOTION_STALL_SECS } else { stall_for(state.cfg.video_stall_secs, duration) };
    // Diputar sampai tidak ada yang perlu dikirim lagi, supaya perpindahan tidak menunggu putaran berikutnya.
    // Pasti berhenti: tiap kiriman menambah jumlah percobaan yang ada batasnya.
    loop {
        let next = decide(Situation {
            nexabot_running: row.nexabot_ref.is_some(),
            nexabot_age: row.nexabot_age,
            nexabot_tries: row.nexabot_tries,
            nexabot_enabled: allow_nexa,
            snapgen_running: row.snapgen_ref.is_some(),
            snapgen_tries: row.snapgen_tries,
            snapgen_enabled: allow_snap,
            josji_running: row.josji_ref.is_some(),
            josji_tries: row.josji_tries,
            josji_enabled: allow_josji,
            motion_only,
            motion_kling_first: motion_only && params["motionEngine"].as_str() != Some("omni"),
            stall_secs,
            age: row.age,
        });
        match next {
            Next::Wait => return Ok(()),
            Next::Send(provider) => {
                if provider == Provider::Snapgen && row.nexabot_ref.is_some() {
                    nexabot_failed(row.id);
                    tracing::warn!(job = row.id, age = row.nexabot_age, "Nexabot lambat, SnapGen ikut mengerjakan");
                }
                if !resend(state, &mut row, provider).await? {
                    return Ok(());
                }
            }
            Next::GiveUp => {
                // Video dari link yang sedang diulang: percobaan pertamanya masih ada, jadi itu yang diberikan.
                if crate::link_render::rescue(state, row.id).await? {
                    return release_media(state, row.id).await;
                }
                let error = row.last_error.as_deref().unwrap_or("Server AI sedang penuh. Kredit dikembalikan, coba lagi sebentar lagi.");
                crate::generate::fail_and_refund(state, row.id, row.user_id, error).await?;
                return release_media(state, row.id).await;
            }
        }
    }
}

/// Penyedia ini gagal untuk video ini: lepaskan referensinya, catat alasannya. Kredit SnapGen yang gagal tidak ditagih.
/// `blocked` = ditolak filter keamanan penyedia itu: mengirim ulang hal yang sama ke sana tidak berguna.
async fn clear_ref(state: &AppState, row: &mut Row, provider: Provider, error: &str, blocked: bool) -> Result<(), sqlx::Error> {
    let (sql, tries) = match provider {
        Provider::Nexabot => {
            row.nexabot_ref = None;
            if blocked {
                row.nexabot_tries = MAX_NEXABOT_TRIES;
            }
            ("UPDATE video_routes SET nexabot_ref = NULL, nexabot_tries = $3, last_error = $2 WHERE job_id = $1", row.nexabot_tries)
        }
        Provider::Snapgen => {
            row.snapgen_ref = None;
            if blocked {
                row.snapgen_tries = MAX_SNAPGEN_TRIES;
            }
            ("UPDATE video_routes SET snapgen_ref = NULL, snapgen_credits = 0, snapgen_tries = $3, last_error = $2 WHERE job_id = $1", row.snapgen_tries)
        }
        Provider::Josji => {
            row.josji_ref = None;
            if blocked {
                row.josji_tries = MAX_JOSJI_TRIES;
            }
            ("UPDATE video_routes SET josji_ref = NULL, josji_tries = $3, last_error = $2 WHERE job_id = $1", row.josji_tries)
        }
    };
    let error = sticky_error(row.last_error.as_deref(), error);
    sqlx::query(sql).bind(row.id).bind(error).bind(tries).execute(&state.db).await?;
    row.last_error = Some(error.to_string());
    Ok(())
}

/// Alasan gagal yang ditampilkan ke pengguna. "Ditolak filter keamanan" tidak ditimpa oleh kegagalan penyedia lain
/// sesudahnya, supaya pengguna tahu harus mengganti foto/prompt, bukan sekadar mencoba lagi.
fn sticky_error<'a>(prev: Option<&'a str>, new: &'a str) -> &'a str {
    if prev == Some(nexabot::BLOCKED_MSG) { nexabot::BLOCKED_MSG } else { new }
}

/// Kirim ulang ke `provider`. Kunci `submitting_at` + jumlah percobaan memastikan hanya satu pengirim.
/// false = sedang ditangani proses lain.
async fn resend(state: &AppState, row: &mut Row, provider: Provider) -> Result<bool, sqlx::Error> {
    let sql = match provider {
        Provider::Nexabot => {
            "UPDATE video_routes SET nexabot_tries = nexabot_tries + 1, submitting_at = now() \
             WHERE job_id = $1 AND nexabot_tries = $2 AND nexabot_ref IS NULL \
               AND (submitting_at IS NULL OR submitting_at < now() - interval '3 minutes') RETURNING media, motion_video"
        }
        Provider::Snapgen => {
            "UPDATE video_routes SET snapgen_tries = snapgen_tries + 1, submitting_at = now() \
             WHERE job_id = $1 AND snapgen_tries = $2 AND snapgen_ref IS NULL \
               AND (submitting_at IS NULL OR submitting_at < now() - interval '3 minutes') RETURNING media, motion_video"
        }
        Provider::Josji => {
            "UPDATE video_routes SET josji_tries = josji_tries + 1, submitting_at = now() \
             WHERE job_id = $1 AND josji_tries = $2 AND josji_ref IS NULL \
               AND (submitting_at IS NULL OR submitting_at < now() - interval '3 minutes') RETURNING media, motion_video"
        }
    };
    let tries = match provider {
        Provider::Nexabot => row.nexabot_tries,
        Provider::Snapgen => row.snapgen_tries,
        Provider::Josji => row.josji_tries,
    };
    let claimed: Option<(Option<Vec<String>>, Option<String>)> = sqlx::query_as(sql).bind(row.id).bind(tries).fetch_optional(&state.db).await?;
    let Some((media, motion_video)) = claimed else { return Ok(false) };
    let media = media.unwrap_or_default();
    match provider {
        Provider::Nexabot => row.nexabot_tries += 1,
        Provider::Snapgen => row.snapgen_tries += 1,
        Provider::Josji => row.josji_tries += 1,
    }

    let p = row.params.clone().unwrap_or_default();
    let refs = p["refs"].as_u64().unwrap_or(0) as usize;
    let settings = admin::load_ai_engine(state).await.unwrap_or_default();
    let result = if row.purpose == "motion" {
        match (media.first(), motion_video) {
            (Some(image), Some(video)) => {
                let m = MotionReq::from_params(&p, image.clone(), video, &settings);
                send_motion(state, row.id, provider, &m).await
            }
            _ => Err(AppError::new(axum::http::StatusCode::BAD_GATEWAY, "Server AI sedang penuh. Kredit dikembalikan, coba lagi sebentar lagi.")),
        }
    } else if refs != media.len() {
        // Foto acuan tidak tersimpan (video dari sebelum pembaruan ini): tanpa foto hasilnya pasti salah, jadi jangan kirim.
        Err(AppError::new(axum::http::StatusCode::BAD_GATEWAY, "Server AI sedang penuh. Kredit dikembalikan, coba lagi sebentar lagi."))
    } else {
        let req = VideoRequest {
            engine: Engine::Omni,
            mode: p["mode"].as_str().unwrap_or("t2v").to_string(),
            prompt: row.prompt.clone().unwrap_or_default(),
            aspect: p["aspect"].as_str().unwrap_or("9:16").to_string(),
            duration_s: p["durationS"].as_i64().unwrap_or(8),
            resolution: p["resolution"].as_i64().unwrap_or(720),
            media,
        };
        send_to(state, row.id, provider, &req, row.motion_video.as_deref(), &settings).await
    };
    match result {
        Ok(sent) => {
            tracing::info!(job = row.id, public = %row.upstream_id, provider = provider.as_str(), reference = %sent.reference, "video dikirim ke penyedia lain");
            save_sent(state, row.id, provider, &sent).await?;
            match provider {
                Provider::Nexabot => (row.nexabot_ref, row.nexabot_age) = (Some(sent.reference), 0),
                Provider::Snapgen => (row.snapgen_ref, row.snapgen_age) = (Some(sent.reference), 0),
                Provider::Josji => (row.josji_ref, row.josji_age) = (Some(sent.reference), 0),
            }
        }
        Err(err) => {
            tracing::warn!(job = row.id, provider = provider.as_str(), error = %err.message, "kirim ulang video gagal");
            let msg = sticky_error(row.last_error.as_deref(), &err.message).to_string();
            sqlx::query("UPDATE video_routes SET submitting_at = NULL, last_error = $2 WHERE job_id = $1")
                .bind(row.id)
                .bind(&msg)
                .execute(&state.db)
                .await?;
            row.last_error = Some(msg);
        }
    }
    Ok(true)
}

/// Video selesai di `provider`: catat pemenangnya, lalu `watermark::worker` mengunduh & menyimpannya.
async fn finish(state: &AppState, job_id: i64, provider: Provider) -> Result<(), sqlx::Error> {
    sqlx::query("UPDATE video_routes SET provider = $2, media = NULL, motion_video = NULL, submitting_at = NULL WHERE job_id = $1")
        .bind(job_id)
        .bind(provider.as_str())
        .execute(&state.db)
        .await?;
    let r = sqlx::query("UPDATE gen_jobs SET state = 'processing', finished_at = now() WHERE id = $1 AND state IN ('queued', 'processing') AND finished_at IS NULL")
        .bind(job_id)
        .execute(&state.db)
        .await?;
    if r.rows_affected() > 0 {
        tracing::info!(job = job_id, provider = provider.as_str(), "video selesai dibuat");
        crate::watermark::wake();
        crate::link_render::wake();
    }
    Ok(())
}

pub async fn release_media(state: &AppState, job_id: i64) -> Result<(), sqlx::Error> {
    sqlx::query("UPDATE video_routes SET media = NULL, motion_video = NULL, motion_audio = NULL, submitting_at = NULL WHERE job_id = $1").bind(job_id).execute(&state.db).await?;
    Ok(())
}

// ---------------------------------------------------------------- Dipakai halaman, MCP, admin

/// Teks progres dari keadaan rute (tanpa memanggil penyedia).
pub fn progress_text(snapgen_running: bool, submitting: bool, finished: bool) -> &'static str {
    if finished {
        "Menyiapkan video final…"
    } else if snapgen_running {
        "Server AI sedang penuh, mencoba lagi otomatis…"
    } else if submitting {
        "Mengirim ke AI…"
    } else {
        "AI sedang membuat video…"
    }
}

/// Buka file video dari penyedia yang menghasilkannya.
pub async fn open_file(state: &AppState, job_id: i64, engine: Engine, upstream: &str, range: Option<&str>) -> Result<reqwest::Response, AppError> {
    let route: Option<(String, Option<String>, Option<String>, Option<String>)> =
        sqlx::query_as("SELECT provider, nexabot_ref, snapgen_ref, josji_ref FROM video_routes WHERE job_id = $1").bind(job_id).fetch_optional(&state.db).await?;
    match route {
        Some((p, _, _, Some(pid))) if p == "josji" => josji::open_video(state, &pid, range).await,
        Some((p, _, Some(uuid), _)) if p == "snapgen" => snapgen::open_video(state, &uuid, range).await,
        Some((_, Some(id), _, _)) => nexabot::open_file(state, engine, &id, range).await,
        _ => nexabot::open_file(state, engine, upstream, range).await,
    }
}

/// Ukuran video dari permintaannya (kedua penyedia menghasilkan ukuran yang sama).
pub fn dimensions(params: &Value) -> (i64, i64) {
    let short = params["resolution"].as_i64().unwrap_or(720);
    let long = short * 16 / 9;
    if params["aspect"].as_str() == Some("16:9") { (long, short) } else { (short, long) }
}

pub fn status_json(engine: &str, id: &str, st: &str, progress: &str, params: &Value, error: Option<&str>) -> Value {
    let (w, h) = dimensions(params);
    let mut out = json!({ "id": id, "engine": engine, "state": st, "progress": progress, "width": w, "height": h });
    if st == "failed" {
        let error = error.unwrap_or("Video gagal dibuat. Kredit dikembalikan otomatis, silakan coba lagi.");
        out["progress"] = json!("Video gagal dibuat.");
        out["error"] = json!(error);
        out["retryable"] = json!(error != nexabot::BLOCKED_MSG);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    const BASE: Situation = Situation {
        nexabot_running: true,
        nexabot_age: 20,
        nexabot_tries: 1,
        nexabot_enabled: true,
        snapgen_running: false,
        snapgen_tries: 0,
        snapgen_enabled: true,
        josji_running: false,
        josji_tries: 0,
        josji_enabled: false,
        motion_only: false,
        motion_kling_first: false,
        stall_secs: 100,
        age: 20,
    };

    #[test]
    fn nexabot_sehat_tidak_dialihkan() {
        assert_eq!(decide(BASE), Next::Wait);
        assert_eq!(decide(Situation { nexabot_age: 99, age: 99, ..BASE }), Next::Wait);
    }

    #[test]
    fn gagal_langsung_pindah_ke_snapgen() {
        assert_eq!(decide(Situation { nexabot_running: false, ..BASE }), Next::Send(Provider::Snapgen));
        // Tanpa SnapGen: Nexabot dicoba sekali lagi, lalu menyerah.
        let solo = Situation { nexabot_running: false, snapgen_enabled: false, ..BASE };
        assert_eq!(decide(solo), Next::Send(Provider::Nexabot));
        assert_eq!(decide(Situation { nexabot_tries: 2, ..solo }), Next::GiveUp);
    }

    #[test]
    fn macet_snapgen_ikut_sekali_saja() {
        let slow = Situation { nexabot_age: 100, age: 101, ..BASE };
        assert_eq!(decide(slow), Next::Send(Provider::Snapgen));
        assert_eq!(decide(Situation { snapgen_running: true, snapgen_tries: 1, ..slow }), Next::Wait);
        // SnapGen sudah gagal tapi Nexabot masih jalan: tunggu Nexabot, jangan bakar kredit SnapGen lagi.
        assert_eq!(decide(Situation { snapgen_tries: 1, ..slow }), Next::Wait);
        assert_eq!(decide(Situation { snapgen_enabled: false, ..slow }), Next::Wait);
        assert_eq!(stall_for(100, 8), 100);
        assert_eq!(stall_for(100, 15), 135);
    }

    #[test]
    fn urutan_habis_lalu_menyerah() {
        let dead = Situation { nexabot_running: false, ..BASE };
        // SnapGen berjalan: Nexabot dicoba sekali lagi bersamaan, setelah itu tinggal menunggu.
        let race = Situation { snapgen_running: true, snapgen_tries: 1, ..dead };
        assert_eq!(decide(race), Next::Send(Provider::Nexabot));
        assert_eq!(decide(Situation { nexabot_tries: 2, ..race }), Next::Wait);
        assert_eq!(decide(Situation { snapgen_tries: 1, ..dead }), Next::Send(Provider::Snapgen));
        assert_eq!(decide(Situation { snapgen_tries: 2, ..dead }), Next::Send(Provider::Nexabot));
        assert_eq!(decide(Situation { snapgen_tries: 2, nexabot_tries: 2, ..dead }), Next::GiveUp);
        assert_eq!(decide(Situation { age: GIVE_UP_SECS + 1, ..BASE }), Next::GiveUp);
        // Batas total harus di bawah batas tunggu browser (20 menit).
        const { assert!(GIVE_UP_SECS < 20 * 60) };
    }

    #[test]
    fn dua_gagal_dalam_lima_menit_membuka_jalur_cadangan() {
        let now = Instant::now() + BREAKER_WINDOW * 2;
        let mut f: VecDeque<(Instant, i64)> = [(now - Duration::from_secs(400), 1), (now - Duration::from_secs(10), 2)].into();
        assert!(!breaker_open(&mut f, now));
        f.push_back((now, 2));
        assert!(!breaker_open(&mut f, now), "video yang sama hanya dihitung sekali");
        f.push_back((now, 3));
        assert!(breaker_open(&mut f, now));
    }

    #[test]
    fn id_publik_dan_status() {
        let id = public_id(Provider::Snapgen, "7f9b79ac-f5f3-11f1-9c71-8ab7acb98aee");
        assert!(nexabot::valid_job_id(&id));
        let p = json!({ "aspect": "9:16", "resolution": 720 });
        let s = status_json("omni", &id, "failed", "", &p, Some(nexabot::BLOCKED_MSG));
        assert_eq!((s["retryable"].clone(), s["width"].clone(), s["height"].clone()), (json!(false), json!(720), json!(1280)));
    }

    const MOTION: Situation = Situation {
        nexabot_running: false,
        nexabot_age: 0,
        nexabot_tries: 0,
        nexabot_enabled: true,
        snapgen_running: false,
        snapgen_tries: 0,
        snapgen_enabled: true,
        josji_running: false,
        josji_tries: 0,
        josji_enabled: true,
        motion_only: true,
        motion_kling_first: false,
        stall_secs: MOTION_STALL_SECS,
        age: 30,
    };

    #[test]
    fn motion_omni_urutan_nexabot_snapgen_josji() {
        assert_eq!(decide(MOTION), Next::Send(Provider::Nexabot));
        let n1 = Situation { nexabot_tries: 1, ..MOTION };
        assert_eq!(decide(n1), Next::Send(Provider::Snapgen));
        let s1 = Situation { snapgen_tries: 1, ..n1 };
        assert_eq!(decide(s1), Next::Send(Provider::Josji));
        // Semua sudah sekali: percobaan kedua mulai dari Nexabot lagi.
        let j1 = Situation { josji_tries: 1, ..s1 };
        assert_eq!(decide(j1), Next::Send(Provider::Nexabot));
        let all = Situation { nexabot_tries: 2, snapgen_tries: 2, josji_tries: 2, ..MOTION };
        assert_eq!(decide(all), Next::GiveUp);
    }

    #[test]
    fn motion_kling_dulu_bila_dipilih() {
        let k = Situation { motion_kling_first: true, ..MOTION };
        assert_eq!(decide(k), Next::Send(Provider::Josji));
        assert_eq!(decide(Situation { josji_tries: 1, ..k }), Next::Send(Provider::Nexabot));
        // Video lama (Kling saja): Omni tidak diizinkan.
        let legacy = Situation { nexabot_enabled: false, snapgen_enabled: false, ..k };
        assert_eq!(decide(Situation { josji_tries: 1, ..legacy }), Next::Send(Provider::Josji));
        assert_eq!(decide(Situation { josji_tries: 2, ..legacy }), Next::GiveUp);
    }

    #[test]
    fn motion_satu_penyedia_bekerja_snapgen_ikut_bila_nexabot_macet() {
        let running = Situation { nexabot_running: true, nexabot_tries: 1, nexabot_age: 120, ..MOTION };
        assert_eq!(decide(running), Next::Wait);
        let stalled = Situation { nexabot_age: MOTION_STALL_SECS, ..running };
        assert_eq!(decide(stalled), Next::Send(Provider::Snapgen));
        assert_eq!(decide(Situation { snapgen_enabled: false, ..stalled }), Next::Wait);
        assert_eq!(decide(Situation { snapgen_running: true, snapgen_tries: 1, ..stalled }), Next::Wait);
        // Batas waktu motion lebih panjang dari video biasa.
        assert_eq!(decide(Situation { age: GIVE_UP_SECS + 10, ..running }), Next::Wait);
        assert_eq!(decide(Situation { age: MOTION_GIVE_UP_SECS + 1, ..running }), Next::GiveUp);
    }

    #[test]
    fn alasan_filter_keamanan_tidak_ditimpa() {
        let busy = "Server AI sedang penuh.";
        assert_eq!(sticky_error(Some(nexabot::BLOCKED_MSG), busy), nexabot::BLOCKED_MSG);
        assert_eq!(sticky_error(Some(busy), "lain"), "lain");
        assert_eq!(sticky_error(None, busy), busy);
    }

    #[test]
    fn urutan_motion() {
        use Provider::*;
        assert_eq!(motion_order(false, true, true, true, false), vec![Nexabot, Snapgen, Josji]);
        assert_eq!(motion_order(true, true, true, true, false), vec![Josji, Nexabot, Snapgen]);
        assert_eq!(motion_order(false, true, true, false, true), vec![Snapgen, Nexabot]);
        assert_eq!(motion_order(false, true, false, false, false), vec![Nexabot]);
        assert!(motion_order(true, false, false, false, false).is_empty());
    }
}
