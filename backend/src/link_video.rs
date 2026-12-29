//! Video dari link produk: tempel link -> data & foto produk terbaca -> AI menulis naskah -> video (link_render.rs).
//! Dua jalur: langsung (`direct`, sekali klik sampai jadi video) atau pengguna membaca naskahnya dulu.
//! Aturan (pembaca halaman, penulis naskah, hitungan detik) ada di shared/link/*.ts dan dijalankan lewat director-core,
//! sama dengan Office AI. Di sini: unduh halaman & foto, simpan, batas pemakaian, dan panggilan ke 9Router.
//! Sengaja tidak menembus captcha/anti-bot marketplace: bila ditahan, pengguna mengisi sendiri.
use crate::auth::{CurrentUser, User};
use crate::error::{ApiResult, AppError};
use crate::mcp::{self, GetRules};
use crate::state::AppState;
use crate::{credits, director, link_render, nexabot, video_route};
use axum::Json;
use axum::body::Body;
use axum::extract::{Path, State};
use axum::http::header;
use axum::response::Response;
use base64::Engine;
use chrono::{DateTime, Utc};
use serde_json::{Value, json};
use std::time::Duration;

/// true = semua pengguna yang punya akses; false = hanya admin. Frontend membacanya dari /api/config.
pub const OPEN: bool = true;
/// AI boleh menulis naskah paling banyak sekian kali per produk (gratis). Edit tangan tidak dibatasi.
const MAX_SCRIPTS: i32 = 5;
const SCRIPT_ATTEMPTS: usize = 3;
const MAX_PHOTOS: usize = 4;
/// Keinginan pengguna (opsional) untuk videonya, mis. "presenter berhijab, di dapur".
const MAX_WISH: usize = 300;
/// Halaman produk TikTok Shop ±130-180 KB; sisanya dipotong.
const MAX_PAGE_BYTES: usize = 3 * 1024 * 1024;
/// Batas badan permintaan unggah foto (foto maks 4 MB dalam base64).
pub const UPLOAD_LIMIT: usize = 6 * 1024 * 1024;
pub const CLEANUP_QUERY: &str = "DELETE FROM link_projects WHERE updated_at < now() - interval '7 days'";

/// Sama dengan MARKET_HOSTS di shared/link/product-url.ts. Dicek ulang di tiap pengalihan.
const MARKET_HOSTS: [&str; 7] = ["tiktok.com", "tokopedia.com", "tokopedia.link", "shopee.co.id", "shope.ee", "shp.ee", "shopee.com"];

fn is_market_host(host: &str) -> bool {
    let host = host.to_ascii_lowercase();
    MARKET_HOSTS.iter().any(|d| host == *d || host.strip_suffix(d).is_some_and(|rest| rest.ends_with('.')))
}

const PAGE_RULES: GetRules = GetRules {
    user_agent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
    allow_host: is_market_host,
    max_redirects: 6,
    timeout: Duration::from_secs(15),
};

pub(crate) async fn guard(state: &AppState, user: &User) -> ApiResult<()> {
    if !OPEN && !user.is_admin {
        return Err(AppError::not_found("Fitur ini belum dibuka."));
    }
    if !credits::has_access(&state.db, user).await? {
        return Err(AppError::no_access());
    }
    Ok(())
}

// ---------------------------------------------------------------- Data

#[derive(sqlx::FromRow)]
pub(crate) struct ProjectRow {
    pub id: i64,
    source_url: String,
    marketplace: String,
    pub product: Value,
    pub settings: Value,
    pub script: Option<Value>,
    script_count: i32,
    pub status: String,
    error: Option<String>,
    pub job_id: Option<i64>,
    attempt: i16,
    quality: Option<Value>,
}

/// Video terakhir satu produk (tabel gen_jobs), untuk layar proses dan hasil.
#[derive(sqlx::FromRow)]
struct JobRow {
    state: String,
    error: Option<String>,
    params: Option<Value>,
    engine: String,
    upstream_id: Option<String>,
    finished: bool,
    expires_at: Option<DateTime<Utc>>,
    snapgen_running: bool,
    submitting: bool,
    created_at: DateTime<Utc>,
}

pub(crate) async fn load(state: &AppState, user_id: i64, id: i64) -> ApiResult<ProjectRow> {
    sqlx::query_as(
        "SELECT id, source_url, marketplace, product, settings, script, script_count, status, error, job_id, attempt, quality \
         FROM link_projects WHERE id = $1 AND user_id = $2",
    )
    .bind(id)
    .bind(user_id)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| AppError::not_found("Produk tidak ditemukan. Tempel ulang linknya."))
}

pub(crate) async fn view(state: &AppState, user_id: i64, id: i64) -> ApiResult<Json<Value>> {
    link_render::settle(&state.db, Some(id)).await?;
    let p = load(state, user_id, id).await?;
    let video = match p.job_id {
        Some(job_id) => video_view(state, &p, job_id).await?,
        None => Value::Null,
    };
    let photos: Vec<(i64, String)> =
        sqlx::query_as("SELECT id, origin FROM link_files WHERE project_id = $1 ORDER BY id").bind(id).fetch_all(&state.db).await?;
    Ok(Json(json!({
        "ok": true,
        "project": {
            "id": p.id,
            "link": p.source_url,
            "marketplace": p.marketplace,
            "product": p.product,
            "settings": p.settings,
            "script": p.script,
            "scriptsLeft": (MAX_SCRIPTS - p.script_count).max(0),
            "status": p.status,
            "error": p.error,
            "photos": photos.iter().filter(|(_, o)| o != "ai").map(|(id, origin)| json!({ "id": id, "origin": origin })).collect::<Vec<_>>(),
            "aiPhotos": photos.iter().filter(|(_, o)| o == "ai").map(|(id, _)| id).collect::<Vec<_>>(),
            "video": video,
        }
    })))
}

/// Keadaan video terakhir: sedang dibuat, jadi, gagal, atau sudah dihapus (lewat 72 jam).
async fn video_view(state: &AppState, p: &ProjectRow, job_id: i64) -> ApiResult<Value> {
    let row: Option<JobRow> = sqlx::query_as(
        "SELECT j.state, j.error, j.params, j.engine, j.upstream_id, j.finished_at IS NOT NULL AS finished, f.expires_at, \
                r.snapgen_ref IS NOT NULL AS snapgen_running, r.submitting_at IS NOT NULL AS submitting, j.created_at \
         FROM gen_jobs j LEFT JOIN job_files f ON f.job_id = j.id AND f.expires_at > now() \
         LEFT JOIN video_routes r ON r.job_id = j.id WHERE j.id = $1",
    )
    .bind(job_id)
    .fetch_optional(&state.db)
    .await?;
    let Some(j) = row else { return Ok(Value::Null) };
    let st = match j.state.as_str() {
        "failed" => "failed",
        "done" if j.expires_at.is_some() => "done",
        "done" => "expired",
        _ => "processing",
    };
    let progress = match p.status.as_str() {
        "photos" => "Membuat foto produk…",
        "video" => video_route::progress_text(j.snapgen_running, j.submitting, j.finished),
        _ => "",
    };
    Ok(json!({
        "id": job_id,
        "state": st,
        "error": j.error,
        "progress": progress,
        "checking": j.finished,
        "attempt": p.attempt,
        "seconds": j.params.as_ref().and_then(|v| v["durationS"].as_f64()),
        "issues": p.quality.as_ref().map(|q| q["issues"].clone()).unwrap_or(json!([])),
        "startedAt": j.created_at,
        "expiresAt": j.expires_at,
        // Rujukan untuk editor ("omni-…").
        "ref": j.upstream_id.as_deref().filter(|u| st == "done" && crate::nexabot::valid_job_id(u)).map(|u| format!("{}-{u}", j.engine)),
    }))
}

fn busy() -> AppError {
    AppError::bad_request("Produk ini sedang diproses. Tunggu sampai selesai.")
}

/// Foto produk tidak boleh berubah selama dipakai membuat foto AI dan video.
fn photos_locked(p: &ProjectRow) -> ApiResult<()> {
    if matches!(p.status.as_str(), "photos" | "video") { Err(busy()) } else { Ok(()) }
}

/// Potong ke `max` karakter (bukan byte) dan rapikan ujungnya.
fn clip(v: &Value, max: usize) -> String {
    v.as_str().unwrap_or_default().trim().chars().take(max).collect()
}

// ---------------------------------------------------------------- Baca link

/// Unduh halaman produk. Err = tidak terbaca (pengguna tetap bisa mengisi sendiri).
async fn fetch_page(url: &str) -> Result<(String, String), String> {
    let mut res = mcp::guarded_get(url, &PAGE_RULES).await?;
    let final_url = res.url().to_string();
    let mut buf = Vec::new();
    while let Some(chunk) = res.chunk().await.map_err(|_| "halaman terputus.".to_string())? {
        let room = MAX_PAGE_BYTES - buf.len();
        buf.extend_from_slice(&chunk[..chunk.len().min(room)]);
        if buf.len() >= MAX_PAGE_BYTES {
            break;
        }
    }
    Ok((String::from_utf8_lossy(&buf).into_owned(), final_url))
}

async fn read_page(state: &AppState, url: &str) -> ApiResult<Value> {
    let fetched = tokio::time::timeout(Duration::from_secs(25), fetch_page(url)).await.unwrap_or_else(|_| Err("terlalu lama.".into()));
    let (html, final_url) = fetched.unwrap_or_else(|err| {
        tracing::info!(error = %err, "halaman produk tidak terbuka");
        (String::new(), url.to_string())
    });
    let bytes = html.len();
    let page = state.director.call("readLinkPageJson", json!({ "html": html, "url": final_url })).await?;
    // Alamatnya sengaja tidak dicatat: link Bagikan memuat kode affiliate penggunanya.
    tracing::info!(status = %page["status"], bytes, photos = page["imageUrls"].as_array().map_or(0, Vec::len), "link produk dibaca");
    Ok(page)
}

/// Simpan foto bila kuota produk ini belum penuh. false = sudah penuh.
async fn save_photo(db: &sqlx::PgPool, project_id: i64, origin: &str, mime: &str, data: &[u8]) -> Result<bool, sqlx::Error> {
    let res = sqlx::query(
        "INSERT INTO link_files (project_id, origin, mime, data) SELECT $1, $2, $3, $4 \
         WHERE (SELECT count(*) FROM link_files WHERE project_id = $1 AND origin <> 'ai') < $5",
    )
    .bind(project_id)
    .bind(origin)
    .bind(mime)
    .bind(data)
    .bind(MAX_PHOTOS as i64)
    .execute(db)
    .await?;
    Ok(res.rows_affected() > 0)
}

async fn shop_photo(url: &str) -> Option<(&'static str, Vec<u8>)> {
    match tokio::time::timeout(Duration::from_secs(20), mcp::fetch_image(url)).await {
        Ok(Ok(photo)) => Some(photo),
        Ok(Err(err)) => {
            tracing::info!(error = %err, "foto produk dilewati");
            None
        }
        Err(_) => None,
    }
}

/// POST /api/link/projects { link?, wish?, direct? }. Tanpa link = produk kosong yang diisi sendiri.
/// `direct` = langsung sampai jadi video, tanpa berhenti untuk dicek. Data yang tidak terbaca tetap diminta dulu.
pub async fn create(State(state): State<AppState>, CurrentUser(user): CurrentUser, Json(body): Json<Value>) -> ApiResult<Json<Value>> {
    guard(&state, &user).await?;
    if !state.limiter.check(&format!("link-read:{}", user.id), 10, Duration::from_secs(60)) {
        return Err(AppError::too_many("Terlalu banyak link sekaligus. Tunggu 1 menit lalu coba lagi."));
    }
    let raw = body["link"].as_str().unwrap_or_default().trim();
    let direct = !raw.is_empty() && body["direct"] == json!(true);
    if direct {
        link_render::ready(&state, user.id).await?;
    }
    let mut url = String::new();
    let mut market = "tiktok".to_string();
    let mut product = json!({ "title": "", "description": "", "note": null });
    let mut images: Vec<String> = vec![];
    if !raw.is_empty() {
        let link = state.director.call("parseLinkJson", json!({ "link": raw })).await?;
        url = link["url"].as_str().unwrap_or_default().to_string();
        market = link["marketplace"].as_str().unwrap_or("tiktok").to_string();
        let page = read_page(&state, &url).await?;
        product = json!({ "title": clip(&page["title"], 300), "description": clip(&page["description"], 5000), "note": page["note"] });
        images = page["imageUrls"].as_array().into_iter().flatten().filter_map(|v| v.as_str().map(String::from)).take(MAX_PHOTOS).collect();
    }
    let photos = futures_util::future::join_all(images.iter().map(|u| shop_photo(u))).await;
    if !images.is_empty() && photos.iter().all(Option::is_none) {
        product["note"] = json!("Data produknya terbaca, tapi fotonya gagal diambil. Unggah foto produknya di bawah.");
    }
    let id: i64 = sqlx::query_scalar(
        "INSERT INTO link_projects (user_id, source_url, marketplace, product, settings) VALUES ($1, $2, $3, $4, $5) RETURNING id",
    )
    .bind(user.id)
    .bind(&url)
    .bind(&market)
    .bind(&product)
    .bind(json!({ "voice": "auto", "style": "ugc_review", "wish": clip(&body["wish"], MAX_WISH) }))
    .fetch_one(&state.db)
    .await?;
    for (mime, data) in photos.into_iter().flatten() {
        save_photo(&state.db, id, "shop", mime, &data).await?;
    }
    if direct {
        let p = load(&state, user.id, id).await?;
        if missing(&state, &p).await?.is_none()
            && let Err(err) = begin_script(&state, user.id, p, true).await
        {
            sqlx::query("UPDATE link_projects SET error = $2 WHERE id = $1").bind(id).bind(&err.message).execute(&state.db).await?;
        }
    }
    view(&state, user.id, id).await
}

/// Yang masih harus diisi pengguna sebelum videonya bisa dibuat. None = lengkap.
async fn missing(state: &AppState, p: &ProjectRow) -> ApiResult<Option<&'static str>> {
    if clip(&p.product["title"], 300).is_empty() {
        return Ok(Some("Isi nama produk dulu."));
    }
    Ok((link_render::shop_photos(state, p.id).await? == 0).then_some("Tambahkan minimal 1 foto produk dulu."))
}

/// POST /direct: naskah ditulis lalu videonya langsung dibuat (memotong kredit). Hanya bila naskahnya belum ada, jadi
/// klik ganda atau tab lama tidak membuat video kedua.
pub async fn direct(State(state): State<AppState>, CurrentUser(user): CurrentUser, Path(id): Path<i64>) -> ApiResult<Json<Value>> {
    guard(&state, &user).await?;
    let p = load(&state, user.id, id).await?;
    if p.status == "draft" && p.script.is_none() {
        if let Some(msg) = missing(&state, &p).await? {
            return Err(AppError::bad_request(msg));
        }
        link_render::ready(&state, user.id).await?;
        begin_script(&state, user.id, p, true).await?;
    }
    view(&state, user.id, id).await
}

pub async fn get(State(state): State<AppState>, CurrentUser(user): CurrentUser, Path(id): Path<i64>) -> ApiResult<Json<Value>> {
    guard(&state, &user).await?;
    view(&state, user.id, id).await
}

/// PATCH: { product?: { title, description }, settings?: { voice, style, wish }, marketplace? (hanya tanpa link) }.
pub async fn update(
    State(state): State<AppState>,
    CurrentUser(user): CurrentUser,
    Path(id): Path<i64>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    guard(&state, &user).await?;
    let p = load(&state, user.id, id).await?;
    let mut product = p.product;
    if body["product"].is_object() {
        let title = clip(&body["product"]["title"], 300);
        if title.is_empty() {
            return Err(AppError::bad_request("Isi nama produk dulu."));
        }
        product["title"] = json!(title);
        product["description"] = json!(clip(&body["product"]["description"], 5000));
    }
    let mut settings = p.settings;
    if let Some(v) = body["settings"]["voice"].as_str().filter(|v| matches!(*v, "auto" | "female" | "male")) {
        settings["voice"] = json!(v);
    }
    if let Some(v) = body["settings"]["style"].as_str().filter(|v| matches!(*v, "ugc_review" | "product_showcase" | "unboxing")) {
        settings["style"] = json!(v);
    }
    if body["settings"]["wish"].is_string() {
        settings["wish"] = json!(clip(&body["settings"]["wish"], MAX_WISH));
    }
    let market = match body["marketplace"].as_str() {
        Some(m @ ("tiktok" | "shopee")) if p.source_url.is_empty() => m.to_string(),
        _ => p.marketplace,
    };
    let res = sqlx::query(
        "UPDATE link_projects SET product = $3, settings = $4, marketplace = $5, updated_at = now() \
         WHERE id = $1 AND user_id = $2 AND status = 'draft'",
    )
    .bind(id)
    .bind(user.id)
    .bind(&product)
    .bind(&settings)
    .bind(&market)
    .execute(&state.db)
    .await?;
    if res.rows_affected() == 0 {
        return Err(busy());
    }
    view(&state, user.id, id).await
}

// ---------------------------------------------------------------- Foto

/// POST { photo: "data:image/...;base64,..." }
pub async fn add_photo(
    State(state): State<AppState>,
    CurrentUser(user): CurrentUser,
    Path(id): Path<i64>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    guard(&state, &user).await?;
    photos_locked(&load(&state, user.id, id).await?)?;
    let bytes = body["photo"]
        .as_str()
        .and_then(|s| s.split_once(";base64,"))
        .and_then(|(_, b64)| base64::engine::general_purpose::STANDARD.decode(b64).ok())
        .ok_or_else(|| AppError::bad_request("Foto tidak terbaca. Coba foto lain."))?;
    if bytes.len() > mcp::REF_MAX_BYTES {
        return Err(AppError::bad_request("Fotonya terlalu besar. Maksimal 4 MB."));
    }
    let mime = nexabot::sniff_image(&bytes).ok_or_else(|| AppError::bad_request("Foto harus JPG, PNG, atau WEBP."))?;
    if !save_photo(&state.db, id, "upload", mime, &bytes).await? {
        return Err(AppError::bad_request(format!("Maksimal {MAX_PHOTOS} foto. Hapus salah satu dulu.")));
    }
    view(&state, user.id, id).await
}

pub async fn delete_photo(
    State(state): State<AppState>,
    CurrentUser(user): CurrentUser,
    Path((id, photo)): Path<(i64, i64)>,
) -> ApiResult<Json<Value>> {
    guard(&state, &user).await?;
    photos_locked(&load(&state, user.id, id).await?)?;
    sqlx::query("DELETE FROM link_files WHERE id = $1 AND project_id = $2 AND origin <> 'ai'").bind(photo).bind(id).execute(&state.db).await?;
    view(&state, user.id, id).await
}

pub async fn photo(
    State(state): State<AppState>,
    CurrentUser(user): CurrentUser,
    Path((id, photo)): Path<(i64, i64)>,
) -> ApiResult<Response> {
    let (mime, data): (String, Vec<u8>) = sqlx::query_as(
        "SELECT f.mime, f.data FROM link_files f JOIN link_projects p ON p.id = f.project_id \
         WHERE f.id = $1 AND p.id = $2 AND p.user_id = $3",
    )
    .bind(photo)
    .bind(id)
    .bind(user.id)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| AppError::not_found("Foto tidak ditemukan."))?;
    Response::builder()
        .header(header::CONTENT_TYPE, mime)
        .header(header::CACHE_CONTROL, "private, max-age=604800, immutable")
        .body(Body::from(data))
        .map_err(|_| AppError::internal())
}

// ---------------------------------------------------------------- Naskah

/// POST: AI menulis naskah di latar belakang. Halaman memantau `status` lewat GET.
pub async fn write_script(State(state): State<AppState>, CurrentUser(user): CurrentUser, Path(id): Path<i64>) -> ApiResult<Json<Value>> {
    guard(&state, &user).await?;
    let p = load(&state, user.id, id).await?;
    if p.status == "draft" {
        begin_script(&state, user.id, p, false).await?;
    }
    view(&state, user.id, id).await
}

/// `direct` = begitu naskahnya jadi, videonya langsung dibuat tanpa menunggu persetujuan.
async fn begin_script(state: &AppState, user_id: i64, p: ProjectRow, direct: bool) -> ApiResult<()> {
    let id = p.id;
    if state.cfg.llm.is_none() {
        return Err(AppError::unavailable("Penulis naskah belum siap. Coba lagi nanti."));
    }
    if clip(&p.product["title"], 300).is_empty() {
        return Err(AppError::bad_request("Isi nama produk dulu."));
    }
    if p.script_count >= MAX_SCRIPTS {
        return Err(AppError::bad_request(format!("Naskah produk ini sudah dibuat {MAX_SCRIPTS} kali. Ubah langsung tulisannya.")));
    }
    if !state.limiter.check(&format!("link-script:{user_id}"), 30, Duration::from_secs(3600)) {
        return Err(AppError::too_many("Terlalu banyak naskah dalam 1 jam. Istirahat sebentar lalu coba lagi."));
    }
    // Klik dobel: hanya satu yang berhasil mengubah status, yang lain ikut memantau.
    let started = sqlx::query(
        "UPDATE link_projects SET status = 'writing', error = NULL, script_count = script_count + 1, updated_at = now() \
         WHERE id = $1 AND status = 'draft' AND script_count < $2",
    )
    .bind(id)
    .bind(MAX_SCRIPTS)
    .execute(&state.db)
    .await?;
    if started.rows_affected() > 0 {
        let s = state.clone();
        let after = p.job_id;
        tokio::spawn(async move {
            // Ditulis di task tersendiri: bila panik sekalipun, statusnya tetap dilepas di sini.
            let inner = s.clone();
            let work = tokio::spawn(async move { tokio::time::timeout(Duration::from_secs(180), compose(&inner, &p)).await });
            let result = match work.await {
                Ok(Ok(r)) => r,
                _ => Err("Penulis naskah terlalu lama menjawab. Coba lagi.".to_string()),
            };
            let saved = match result {
                Ok(script) if direct => finish_direct(&s, user_id, id, after, script).await,
                result => finish_script(&s.db, id, result).await,
            };
            if let Err(err) = saved {
                tracing::error!(error = %err, id, "naskah gagal disimpan");
            }
        });
    }
    Ok(())
}

/// Jalur langsung: statusnya tetap 'writing' sampai videonya mulai, jadi halaman tidak sempat berhenti di layar naskah.
async fn finish_direct(state: &AppState, user_id: i64, id: i64, after: Option<i64>, script: Value) -> Result<(), sqlx::Error> {
    sqlx::query("UPDATE link_projects SET script = $2, updated_at = now() WHERE id = $1 AND status = 'writing'")
        .bind(id)
        .bind(script)
        .execute(&state.db)
        .await?;
    if let Err(err) = link_render::start(state, user_id, id, after, "writing").await {
        tracing::warn!(id, error = %err.message, "video langsung belum bisa dimulai");
        sqlx::query("UPDATE link_projects SET status = 'draft', error = $2, updated_at = now() WHERE id = $1 AND status = 'writing'")
            .bind(id)
            .bind(err.message)
            .execute(&state.db)
            .await?;
    }
    Ok(())
}

async fn finish_script(db: &sqlx::PgPool, id: i64, result: Result<Value, String>) -> Result<(), sqlx::Error> {
    let query = match result {
        Ok(script) => sqlx::query("UPDATE link_projects SET script = $2, status = 'draft', updated_at = now() WHERE id = $1 AND status = 'writing'")
            .bind(id)
            .bind(script),
        // Gagal tidak mengurangi jatah.
        Err(msg) => sqlx::query(
            "UPDATE link_projects SET error = $2, status = 'draft', script_count = greatest(script_count - 1, 0), updated_at = now() \
             WHERE id = $1 AND status = 'writing'",
        )
        .bind(id)
        .bind(msg),
    };
    query.execute(db).await.map(|_| ())
}

/// Server dimuat ulang saat naskah ditulis: lepaskan supaya pengguna bisa mencoba lagi.
pub async fn recover(db: &sqlx::PgPool) {
    let res = sqlx::query(
        "UPDATE link_projects SET status = 'draft', script_count = greatest(script_count - 1, 0), \
         error = 'Penulisan naskah sempat terputus. Coba lagi.' WHERE status = 'writing'",
    )
    .execute(db)
    .await;
    if let Err(err) = res {
        tracing::warn!(error = %err, "naskah yang terputus gagal dilepas");
    }
}

const SCRIPT_FAILED: &str = "Naskah belum berhasil dibuat. Coba lagi.";

/// Pesan dari mesin director: kesalahan isian boleh dibaca pengguna, sisanya pesan umum.
fn engine_error(e: AppError) -> String {
    if e.status.is_client_error() { e.message } else { SCRIPT_FAILED.to_string() }
}

/// Minta naskah ke 9Router, periksa, ulangi dengan umpan balik. Bila semua meleset, pakai yang paling mendekati.
async fn compose(state: &AppState, p: &ProjectRow) -> Result<Value, String> {
    let input = json!({ "product": p.product, "marketplace": p.marketplace, "settings": p.settings, "previous": p.script });
    let prepared = state.director.call("prepareLinkScriptJson", input).await.map_err(engine_error)?;
    let plan = &prepared["plan"];
    let (system, user) = (plan["system"].as_str().unwrap_or_default(), plan["user"].as_str().unwrap_or_default());
    let mut feedback = String::new();
    let mut best: Option<(f64, Value)> = None;
    for attempt in 1..=SCRIPT_ATTEMPTS {
        let ask = if feedback.is_empty() { user.to_string() } else { format!("{user}\n\n{feedback}") };
        let raw = match director::call_llm(state, system, &ask, 0.8, true).await {
            Ok(r) => r,
            Err(err) => {
                tracing::warn!(error = %err, attempt, "penulis naskah tidak menjawab");
                continue;
            }
        };
        let review = state.director.call("reviewLinkScriptJson", json!({ "raw": raw, "plan": plan })).await.map_err(engine_error)?;
        let score = review["score"].as_f64().unwrap_or(1000.0);
        if review["candidate"].is_object() && best.as_ref().is_none_or(|(s, _)| score < *s) {
            best = Some((score, review["candidate"].clone()));
        }
        if score == 0.0 {
            break;
        }
        tracing::info!(attempt, problem = %review["problem"], "naskah perlu dibuat ulang");
        feedback = review["feedback"].as_str().unwrap_or_default().to_string();
    }
    let (_, candidate) = best.ok_or(SCRIPT_FAILED)?;
    let done = state.director.call("finalizeLinkScriptJson", json!({ "candidate": candidate, "plan": plan })).await.map_err(engine_error)?;
    Ok(done["script"].clone())
}

/// PUT { hook, voiceover, cta, caption, hashtags }: suntingan pengguna. Arahan adegan & foto dari AI tetap.
pub async fn save_script(
    State(state): State<AppState>,
    CurrentUser(user): CurrentUser,
    Path(id): Path<i64>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    guard(&state, &user).await?;
    let mut script = load(&state, user.id, id).await?.script.ok_or_else(|| AppError::bad_request("Naskahnya belum ada."))?;
    for (key, max) in [("hook", 400), ("voiceover", 800), ("cta", 400), ("caption", 2000)] {
        script[key] = json!(clip(&body[key], max));
    }
    if ["hook", "voiceover"].iter().any(|k| script[*k] == json!("")) {
        return Err(AppError::bad_request("Pembuka dan isi naskah tidak boleh kosong."));
    }
    let tags: Vec<String> = body["hashtags"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|v| clip(v, 60).replace([' ', '#'], ""))
        .filter(|t| !t.is_empty())
        .take(12)
        .map(|t| format!("#{t}"))
        .collect();
    script["hashtags"] = json!(tags);
    let res = sqlx::query("UPDATE link_projects SET script = $3, updated_at = now() WHERE id = $1 AND user_id = $2 AND status = 'draft'")
        .bind(id)
        .bind(user.id)
        .bind(&script)
        .execute(&state.db)
        .await?;
    if res.rows_affected() == 0 {
        return Err(busy());
    }
    view(&state, user.id, id).await
}

// ---------------------------------------------------------------- Uji mandiri (ugc-server --selftest-link)

/// Jalankan mesin link di QuickJS (bukan Node) dengan halaman besar, dan cek daftar domain. Dipakai CI.
pub async fn selftest() -> Result<String, String> {
    for ok in ["tiktok.com", "www.tiktok.com", "vt.tokopedia.com", "S.SHOPEE.CO.ID", "shp.ee"] {
        if !is_market_host(ok) {
            return Err(format!("{ok} seharusnya boleh"));
        }
    }
    for bad in ["eviltiktok.com", "tiktok.com.evil.com", "localhost", "127.0.0.1", "", "com"] {
        if is_market_host(bad) {
            return Err(format!("{bad} seharusnya ditolak"));
        }
    }
    if mcp::guarded_get("https://example.com/", &PAGE_RULES).await.is_ok() {
        return Err("alamat di luar marketplace seharusnya ditolak".into());
    }
    let d = director::DirectorHandle::spawn().map_err(|e| e.to_string())?;
    let info = json!({ "loaderData": { "page": { "product_info": {
        "title": "Kahf Face Wash 50 ml",
        "images": [{ "url_list": ["https://p16-oec-sg.ibyteimg.com/a.webp"] }],
        "desc_blocks": [{ "type": "text", "text": "Sabun muka pria. ".repeat(200) }],
        "sold_count": 12345
    } } } });
    let html = format!(
        "<html><title>Produk</title><script id=\"__MODERN_ROUTER_DATA__\" type=\"application/json\">{info}</script>{}</html>",
        "<div class=\"isi\">produk lain</div>".repeat(40_000)
    );
    let t0 = std::time::Instant::now();
    let input = json!({ "html": html, "url": "https://www.tiktok.com/view/product/1" });
    let page = d.call("readLinkPageJson", input).await.map_err(|e| e.message)?;
    let read_ms = t0.elapsed().as_millis();
    if page["status"] != "ok" || page["title"] != "Kahf Face Wash 50 ml" || !page["description"].as_str().unwrap_or_default().contains("12.345") {
        return Err(format!("halaman salah baca: {}", page["status"]));
    }
    // Halaman sebesar batas unduhan tanpa data produk: kasus terberat bagi regex QuickJS.
    let filler = "<meta name=\"x\" content=\"y\"><script>a</script>";
    let t0 = std::time::Instant::now();
    let input = json!({ "html": filler.repeat(MAX_PAGE_BYTES / filler.len()), "url": "https://www.tokopedia.com/a/b" });
    let empty = d.call("readLinkPageJson", input).await.map_err(|e| e.message)?;
    let worst_ms = t0.elapsed().as_millis();
    if empty["status"] != "kosong" || !empty["note"].is_string() {
        return Err(format!("halaman kosong salah baca: {}", empty["status"]));
    }
    if worst_ms > 5000 {
        return Err(format!("pembaca halaman terlalu lambat: {worst_ms} ms"));
    }
    let input = json!({ "product": { "title": "Kahf", "description": "" }, "marketplace": "tiktok", "settings": { "voice": "auto" }, "previous": null });
    let p = d.call("prepareLinkScriptJson", input).await.map_err(|e| e.message)?;
    let review = d.call("reviewLinkScriptJson", json!({ "raw": "bukan json", "plan": p["plan"] })).await.map_err(|e| e.message)?;
    if !review["candidate"].is_null() || review["feedback"].as_str().unwrap_or_default().is_empty() {
        return Err("jawaban rusak seharusnya ditolak".into());
    }
    Ok(format!("selftest link lolos (halaman {} KB {read_ms} ms, halaman 3 MB {worst_ms} ms)", html.len() / 1024))
}

#[cfg(test)]
mod tests {
    #[tokio::test]
    async fn mesin_link_di_quickjs() {
        println!("{}", super::selftest().await.unwrap());
    }
}
