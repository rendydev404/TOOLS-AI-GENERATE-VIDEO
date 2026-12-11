//! Server MCP (Model Context Protocol) di /mcp: AI agent seperti ChatGPT dan Claude bisa membuat video jualan
//! atas nama pengguna. Transport "Streamable HTTP" tanpa sesi: setiap POST berisi satu pesan JSON-RPC dan dijawab
//! JSON biasa (tanpa SSE), jadi ringan dan aman saat server di-restart/di-deploy.
//! Login lewat OAuth 2.1 (lihat oauth.rs); pengguna cukup menempel alamat {APP_URL}/mcp di aplikasi AI-nya.
use crate::auth::User;
use crate::credits::{self, SCENE_CREDITS};
use crate::error::AppError;
use crate::generate;
use crate::nexabot::{self, Engine};
use crate::oauth;
use crate::state::AppState;
use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{Html, IntoResponse, Response};
use axum::Json;
use base64::Engine as _;
use serde_json::{json, Value};
use std::net::IpAddr;
use std::time::{Duration, Instant};

const PROTOCOL_VERSIONS: [&str; 4] = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const MAX_WAIT_SECS: u64 = 45;
const MAX_REFS: usize = 5;
const REF_MAX_BYTES: usize = 4 * 1024 * 1024;

const INSTRUCTIONS: &str = "Video Jualan makes short AI promo videos for products (UGC / affiliate style, Indonesian market) \
and charges the user's Video Jualan credits: 1 credit per video, refunded automatically if generation fails.

Workflow:
1. If unsure the user has credits, call cek_saldo.
2. Write the video prompt yourself, following the guide in the buat_video description. Before spending credits, show the user \
a short plan (what happens in the shot, the spoken line, aspect ratio, duration) and get a yes.
3. Call buat_video. It returns a video_id right away; generation takes about 1-3 minutes.
4. Call cek_video with wait_seconds=45, repeating until state is done or failed. Each call already waits on the server, so \
don't call it in a tight loop.
5. Give the user the watch/download link (valid 72 hours, ask them to download it).
For a multi-scene ad, make one video per scene (each costs 1 credit). Reply in the user's language (usually Indonesian).";

const BUAT_VIDEO_DESC: &str = "Start generating ONE short AI video (one continuous shot, 3-15 s) from a text prompt, optionally \
with reference photos of the product and/or a person. Costs 1 Video Jualan credit (refunded automatically if it fails). Returns \
video_id immediately; then call cek_video.

How to write the prompt (English, max 1000 characters; the model weighs the beginning most, so essentials first):
1. Format & style, e.g. 'Casual unedited vertical 9:16 smartphone UGC video, one continuous 8-second shot.'
2. Subject: who + product, e.g. 'A friendly Indonesian woman in her 20s holds a jar of spicy cassava chips, label facing the camera.' \
With reference photos, refer to them by order: 'The person from image 1 (same face and outfit) holds the product from image 2 exactly as shown.'
3. Action: one simple continuous action (taste, show, apply, unbox...).
4. Speech: 'She looks into the lens and speaks casual Indonesian with accurate lip sync, starting right away and finishing before the end: \"<line in Indonesian>\"'. \
Keep the line to about 2.5 words per second of video (8 s = about 18 words). Or: 'No speech; natural ambient sound only.'
5. Setting and light in a few words, then: 'No subtitles, captions or on-screen text; the product label stays exactly as printed. Avoid CGI look, warped hands.'";

fn tools() -> Value {
    json!([
        {
            "name": "cek_saldo",
            "title": "Cek saldo kredit",
            "description": "Show the user's Video Jualan account: remaining credits, whether video generation is unlocked, cost per video, \
how many videos are still processing, and where to buy more credits.",
            "inputSchema": { "type": "object", "properties": {}, "additionalProperties": false },
            "annotations": { "title": "Cek saldo kredit", "readOnlyHint": true, "openWorldHint": false }
        },
        {
            "name": "buat_video",
            "title": "Buat video",
            "description": BUAT_VIDEO_DESC,
            "inputSchema": {
                "type": "object",
                "properties": {
                    "prompt": { "type": "string", "minLength": 10, "maxLength": 1500,
                        "description": "Video prompt in English written with the guide above. Max 1000 characters for model omni, 1500 for veo." },
                    "aspect_ratio": { "type": "string", "enum": ["9:16", "16:9"], "default": "9:16",
                        "description": "9:16 vertical (TikTok, Reels, Shorts) or 16:9 horizontal." },
                    "duration_seconds": { "type": "integer", "minimum": 3, "maximum": 15, "default": 8,
                        "description": "Length in seconds. omni: 3-15. veo without photos: 4, 6 or 8 (veo with photos is always 8)." },
                    "reference_images": { "type": "array", "maxItems": MAX_REFS, "items": { "type": "string" },
                        "description": "Optional photos the video must match (product, person). Each item is a direct public image link (https, JPG/PNG/WEBP) or a data:image/...;base64 URI. Refer to them in the prompt as image 1, image 2, ... in this order. omni: up to 5, veo: up to 3." },
                    "model": { "type": "string", "enum": ["omni", "veo"], "default": "omni",
                        "description": "omni (default, best for talking UGC) or veo." },
                    "resolution": { "type": "integer", "enum": [720, 1080], "default": 720 }
                },
                "required": ["prompt"],
                "additionalProperties": false
            },
            "annotations": { "title": "Buat video", "readOnlyHint": false, "destructiveHint": false, "idempotentHint": false, "openWorldHint": true }
        },
        {
            "name": "cek_video",
            "title": "Cek status video",
            "description": "Check a video started with buat_video. Set wait_seconds (up to 45) to wait on the server until it finishes. \
When done, returns a link to watch and download the MP4 (valid 72 hours). If it failed, the credit has already been refunded.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "video_id": { "type": "string", "description": "The video_id returned by buat_video or daftar_video, e.g. omni-1a2b3c4d5e6f." },
                    "wait_seconds": { "type": "integer", "minimum": 0, "maximum": MAX_WAIT_SECS, "default": MAX_WAIT_SECS,
                        "description": "Wait up to this many seconds for the video to finish before answering." }
                },
                "required": ["video_id"],
                "additionalProperties": false
            },
            "annotations": { "title": "Cek status video", "readOnlyHint": true, "openWorldHint": false }
        },
        {
            "name": "daftar_video",
            "title": "Daftar video",
            "description": "List the user's recent videos (newest first) with status, prompt summary and watch link for finished ones \
(links last 72 hours). Includes videos made in the Video Jualan web app.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "limit": { "type": "integer", "minimum": 1, "maximum": 20, "default": 10 },
                    "offset": { "type": "integer", "minimum": 0, "default": 0, "description": "Skip this many videos (pagination)." }
                },
                "additionalProperties": false
            },
            "annotations": { "title": "Daftar video", "readOnlyHint": true, "openWorldHint": false }
        }
    ])
}

// ---------------------------------------------------------------- HTTP

fn unauthorized(state: &AppState, invalid_token: bool) -> Response {
    let mut challenge = format!("Bearer resource_metadata=\"{}\", scope=\"{}\"", oauth::resource_metadata_url(state), oauth::SCOPE);
    if invalid_token {
        challenge.push_str(", error=\"invalid_token\", error_description=\"Token tidak berlaku. Hubungkan ulang.\"");
    }
    let mut res = (StatusCode::UNAUTHORIZED, Json(json!({ "error": "unauthorized", "error_description": "Hubungkan akun Video Jualan dulu." })))
        .into_response();
    if let Ok(v) = HeaderValue::from_str(&challenge) {
        res.headers_mut().insert(header::WWW_AUTHENTICATE, v);
    }
    res
}

fn rpc_error(id: &Value, code: i64, message: &str) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } })
}

/// GET /mcp: server ini tidak membuka aliran SSE (semua jawaban langsung di POST). Dibuka di browser → panduan singkat.
pub async fn handle_get(State(state): State<AppState>, headers: HeaderMap) -> Response {
    let accept = headers.get(header::ACCEPT).and_then(|v| v.to_str().ok()).unwrap_or_default();
    if accept.contains("text/html") && !accept.contains("text/event-stream") {
        let body = format!(
            "<div class=\"card\"><h1>Alamat MCP Video Jualan</h1><p class=\"sub\">Alamat ini bukan untuk dibuka di browser. \
             Tempel di ChatGPT, Claude, atau aplikasi AI lain yang mendukung MCP:</p><p class=\"sub\"><b>{}</b></p>\
             <a class=\"btn\" href=\"/fitur-mcp\">Lihat panduan</a></div>",
            oauth::mcp_url(&state)
        );
        return Html(oauth::page("Alamat MCP", &body)).into_response();
    }
    (StatusCode::METHOD_NOT_ALLOWED, [(header::ALLOW, "POST")], "Gunakan POST (MCP Streamable HTTP).").into_response()
}

pub async fn handle_post(State(state): State<AppState>, headers: HeaderMap, body: Bytes) -> Response {
    let user = match oauth::user_from_bearer(&state, &headers).await {
        Ok(Ok(u)) => u,
        Ok(Err(invalid)) => return unauthorized(&state, invalid),
        Err(err) => {
            tracing::error!(error = %err, "cek token MCP gagal");
            return (StatusCode::SERVICE_UNAVAILABLE, Json(rpc_error(&Value::Null, -32603, "Server sibuk, coba lagi."))).into_response();
        }
    };
    if !state.limiter.check(&format!("mcp:{}", user.id), 240, Duration::from_secs(60)) {
        return (StatusCode::TOO_MANY_REQUESTS, Json(rpc_error(&Value::Null, -32000, "Terlalu banyak permintaan. Tunggu sebentar."))).into_response();
    }
    let Ok(msg) = serde_json::from_slice::<Value>(&body) else {
        return (StatusCode::BAD_REQUEST, Json(rpc_error(&Value::Null, -32700, "Parse error"))).into_response();
    };
    // Batch (versi protokol lama) tetap dilayani satu per satu.
    if let Value::Array(items) = msg {
        let mut out = Vec::new();
        for item in &items {
            if let Some(res) = handle_message(&state, &user, item).await {
                out.push(res);
            }
        }
        return if out.is_empty() { StatusCode::ACCEPTED.into_response() } else { Json(Value::Array(out)).into_response() };
    }
    match handle_message(&state, &user, &msg).await {
        Some(res) => Json(res).into_response(),
        None => StatusCode::ACCEPTED.into_response(),
    }
}

/// None = notifikasi / jawaban dari klien (tidak perlu dibalas).
async fn handle_message(state: &AppState, user: &User, msg: &Value) -> Option<Value> {
    let method = msg.get("method").and_then(|m| m.as_str())?;
    let id = msg.get("id").filter(|v| !v.is_null())?.clone();
    let params = msg.get("params").cloned().unwrap_or(Value::Null);
    let result = match method {
        "initialize" => {
            let wanted = params["protocolVersion"].as_str().unwrap_or_default();
            let version = PROTOCOL_VERSIONS.iter().find(|v| **v == wanted).copied().unwrap_or(PROTOCOL_VERSIONS[0]);
            json!({
                "protocolVersion": version,
                "capabilities": { "tools": { "listChanged": false } },
                "serverInfo": {
                    "name": "video-jualan",
                    "title": "Video Jualan",
                    "version": env!("CARGO_PKG_VERSION"),
                    "websiteUrl": state.cfg.app_url,
                },
                "instructions": INSTRUCTIONS,
            })
        }
        "ping" => json!({}),
        "tools/list" => json!({ "tools": tools() }),
        "tools/call" => {
            let name = params["name"].as_str().unwrap_or_default();
            let args = params.get("arguments").cloned().unwrap_or_else(|| json!({}));
            let started = Instant::now();
            let result = call_tool(state, user, name, &args).await;
            tracing::info!(user = user.id, tool = name, ms = started.elapsed().as_millis() as u64, ok = result.is_ok(), "tool MCP");
            match result {
                Ok(r) => r,
                Err(ToolError::Unknown) => return Some(rpc_error(&id, -32602, &format!("Tool tidak dikenal: {name}"))),
                Err(ToolError::Message(m)) => tool_error(&m),
            }
        }
        "resources/list" => json!({ "resources": [] }),
        "resources/templates/list" => json!({ "resourceTemplates": [] }),
        "prompts/list" => json!({ "prompts": [] }),
        _ => return Some(rpc_error(&id, -32601, &format!("Method tidak didukung: {method}"))),
    };
    Some(json!({ "jsonrpc": "2.0", "id": id, "result": result }))
}

// ---------------------------------------------------------------- Tools

enum ToolError {
    Unknown,
    Message(String),
}

impl From<AppError> for ToolError {
    fn from(err: AppError) -> Self {
        ToolError::Message(err.message)
    }
}

impl From<sqlx::Error> for ToolError {
    fn from(err: sqlx::Error) -> Self {
        tracing::error!(error = %err, "database error (MCP)");
        ToolError::Message("Terjadi kesalahan di server. Coba lagi.".into())
    }
}

type ToolResult = Result<Value, ToolError>;

fn tool_ok(text: String, data: Value) -> Value {
    json!({ "content": [{ "type": "text", "text": text }], "structuredContent": data, "isError": false })
}

fn tool_error(message: &str) -> Value {
    json!({ "content": [{ "type": "text", "text": message }], "isError": true })
}

async fn call_tool(state: &AppState, user: &User, name: &str, args: &Value) -> ToolResult {
    match name {
        "cek_saldo" => cek_saldo(state, user).await,
        "buat_video" => buat_video(state, user, args).await,
        "cek_video" => cek_video(state, user, args).await,
        "daftar_video" => daftar_video(state, user, args).await,
        _ => Err(ToolError::Unknown),
    }
}

fn buy_url(state: &AppState) -> String {
    format!("{}/kredit", state.cfg.app_url)
}

/// Pesan error dari alur generate, dilengkapi langkah lanjut untuk kasus kredit/akses.
fn explain(state: &AppState, err: AppError) -> ToolError {
    let hint = match err.code {
        Some("no_access") | Some("no_credits") => format!(" Beli paket kredit di {} lalu coba lagi.", buy_url(state)),
        _ => String::new(),
    };
    ToolError::Message(format!("{}{hint}", err.message))
}

async fn cek_saldo(state: &AppState, user: &User) -> ToolResult {
    let balance = credits::balance(&state.db, user.id).await?;
    let has_access = credits::has_access(&state.db, user).await?;
    let active = generate::active_jobs(state, user.id).await?;
    let enabled = state.cfg.generate_enabled();
    let videos_left = balance.video / i64::from(SCENE_CREDITS);
    let mut text = format!(
        "Akun: {}\nSisa kredit: {} (cukup untuk {} video, 1 kredit per video)\nVideo sedang diproses: {}/{}",
        user.email, balance.total, videos_left, active, state.cfg.max_active_jobs
    );
    if let Some(exp) = balance.next_expiry {
        text.push_str(&format!("\n{} kredit berlaku sampai {}", balance.expiring_amount, exp.format("%d-%m-%Y")));
    }
    if !enabled {
        text.push_str("\nFitur generate sedang tidak tersedia.");
    } else if !has_access || videos_left == 0 {
        text.push_str(&format!("\nBeli paket kredit di {}", buy_url(state)));
    }
    Ok(tool_ok(
        text,
        json!({
            "email": user.email,
            "credits": balance.total,
            "videoCredits": balance.video,
            "creditsPerVideo": SCENE_CREDITS,
            "canGenerate": enabled && has_access && videos_left > 0,
            "activeVideos": active,
            "maxActiveVideos": state.cfg.max_active_jobs,
            "nextExpiry": balance.next_expiry,
            "buyCreditsUrl": buy_url(state),
        }),
    ))
}

fn video_id(engine: &str, upstream: &str) -> String {
    format!("{engine}-{upstream}")
}

fn parse_video_id(raw: &str) -> Option<(Engine, &str)> {
    let (engine, id) = raw.trim().split_once(['-', ':', '/'])?;
    let engine = Engine::parse(engine)?;
    nexabot::valid_job_id(id).then_some((engine, id))
}

async fn buat_video(state: &AppState, user: &User, args: &Value) -> ToolResult {
    let prompt = args["prompt"].as_str().unwrap_or_default();
    let refs: Vec<&str> = match &args["reference_images"] {
        Value::Null => vec![],
        Value::Array(a) => a.iter().filter_map(|v| v.as_str()).map(str::trim).filter(|s| !s.is_empty()).collect(),
        Value::String(s) if !s.trim().is_empty() => vec![s.trim()],
        _ => return Err(ToolError::Message("reference_images harus berupa daftar link gambar.".into())),
    };
    if refs.len() > MAX_REFS {
        return Err(ToolError::Message(format!("Maksimal {MAX_REFS} foto acuan.")));
    }
    let mut media = Vec::with_capacity(refs.len());
    for (i, r) in refs.iter().enumerate() {
        let uri = fetch_reference(r).await.map_err(|e| ToolError::Message(format!("Foto acuan ke-{}: {e}", i + 1)))?;
        media.push(Value::String(uri));
    }
    let body = json!({
        "engine": args["model"].as_str().unwrap_or("omni"),
        "mode": if media.is_empty() { "t2v" } else { "i2v" },
        "prompt": prompt,
        "aspect": args["aspect_ratio"].as_str().unwrap_or("9:16"),
        "durationS": args["duration_seconds"].as_f64().unwrap_or(8.0),
        "resolution": args["resolution"].as_i64().unwrap_or(720),
        "media": media,
    });
    let res = generate::start_video(state, user, &body).await.map_err(|e| explain(state, e))?;
    let job = &res["job"];
    let engine = job["engine"].as_str().unwrap_or("omni");
    let id = video_id(engine, job["jobId"].as_str().unwrap_or_default());
    let est = job["estSeconds"].as_i64().filter(|s| *s > 0).unwrap_or(120);
    let left = res["balance"].as_i64().unwrap_or_default();
    Ok(tool_ok(
        format!(
            "Video sedang dibuat. video_id: {id}\nPerkiraan selesai ±{est} detik. 1 kredit terpakai, sisa {left} kredit.\n\
             Panggil cek_video dengan video_id ini dan wait_seconds=45 sampai selesai."
        ),
        json!({ "videoId": id, "state": "processing", "estimatedSeconds": est, "creditCost": SCENE_CREDITS, "creditsLeft": left }),
    ))
}

/// Tautan tonton/unduh tanpa login (token acak, dibuat sekali per video).
async fn share_link(state: &AppState, user_id: i64, engine: Engine, upstream: &str) -> Result<Option<String>, sqlx::Error> {
    let token: Option<String> = sqlx::query_scalar(
        "UPDATE gen_jobs SET share_token = COALESCE(share_token, replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')) \
         WHERE user_id = $1 AND engine = $2 AND upstream_id = $3 AND kind = 'video' RETURNING share_token",
    )
    .bind(user_id)
    .bind(engine.as_str())
    .bind(upstream)
    .fetch_optional(&state.db)
    .await?;
    Ok(token.map(|t| format!("{}/v/{t}", state.cfg.app_url)))
}

async fn cek_video(state: &AppState, user: &User, args: &Value) -> ToolResult {
    let raw = args["video_id"].as_str().unwrap_or_default();
    let (engine, id) = parse_video_id(raw).ok_or_else(|| ToolError::Message("video_id tidak valid. Contoh: omni-1a2b3c4d5e6f.".into()))?;
    let wait = args["wait_seconds"].as_u64().unwrap_or(MAX_WAIT_SECS).min(MAX_WAIT_SECS);
    let deadline = Instant::now() + Duration::from_secs(wait);
    let status = loop {
        let status = generate::job_status_for(state, user.id, engine, id).await?;
        let st = status["state"].as_str().unwrap_or("processing");
        if st == "done" || st == "failed" || Instant::now() + Duration::from_secs(5) > deadline {
            break status;
        }
        tokio::time::sleep(Duration::from_secs(5)).await;
    };
    let vid = video_id(engine.as_str(), id);
    let st = status["state"].as_str().unwrap_or("processing");
    match st {
        "done" => {
            let link = share_link(state, user.id, engine, id).await?;
            let text = match &link {
                Some(l) => format!("Video selesai! Tonton & unduh: {l}\n(Tautan berlaku 72 jam. Sarankan pengguna mengunduhnya.)"),
                None => "Video selesai, tapi tautannya tidak bisa dibuat. Buka aplikasi Video Jualan.".to_string(),
            };
            Ok(tool_ok(text, json!({ "videoId": vid, "state": "done", "url": link, "width": status["width"], "height": status["height"] })))
        }
        "failed" => {
            let err = status["error"].as_str().unwrap_or("Video gagal dibuat.");
            let refund_note = if err.contains("dikembalikan") { "" } else { " Kredit sudah dikembalikan." };
            Ok(tool_ok(
                format!("Video gagal: {err}{refund_note}"),
                json!({ "videoId": vid, "state": "failed", "error": err, "refunded": true, "retryable": status["retryable"] }),
            ))
        }
        _ => {
            let progress = status["progress"].as_str().unwrap_or("AI sedang membuat video…");
            Ok(tool_ok(
                format!("Masih diproses: {progress} Panggil cek_video lagi (wait_seconds=45)."),
                json!({ "videoId": vid, "state": st, "progress": progress }),
            ))
        }
    }
}

#[derive(sqlx::FromRow)]
struct ListRow {
    engine: String,
    upstream_id: String,
    state: String,
    prompt: Option<String>,
    params: Option<Value>,
    error: Option<String>,
    created_at: chrono::DateTime<chrono::Utc>,
    share_token: Option<String>,
}

async fn daftar_video(state: &AppState, user: &User, args: &Value) -> ToolResult {
    let limit = args["limit"].as_i64().unwrap_or(10).clamp(1, 20);
    let offset = args["offset"].as_i64().unwrap_or(0).clamp(0, 10_000);
    // Video selesai yang masih tersimpan (72 jam) diberi token tautan sekaligus dalam satu query.
    let rows = sqlx::query_as::<_, ListRow>(
        "WITH page AS ( \
             SELECT id FROM gen_jobs WHERE user_id = $1 AND kind = 'video' AND upstream_id NOT LIKE 'pending-%' \
             ORDER BY created_at DESC, id DESC LIMIT $2 OFFSET $3), \
         linked AS ( \
             UPDATE gen_jobs j SET share_token = replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '') \
             FROM page WHERE j.id = page.id AND j.state = 'done' AND j.share_token IS NULL \
               AND j.finished_at > now() - make_interval(hours => $4) \
             RETURNING j.id, j.share_token) \
         SELECT j.engine, j.upstream_id, j.state, j.prompt, j.params, j.error, j.created_at, \
                COALESCE(l.share_token, j.share_token) AS share_token \
         FROM gen_jobs j JOIN page ON page.id = j.id LEFT JOIN linked l ON l.id = j.id \
         ORDER BY j.created_at DESC, j.id DESC",
    )
    .bind(user.id)
    .bind(limit + 1)
    .bind(offset)
    .bind(crate::files::KEEP_HOURS)
    .fetch_all(&state.db)
    .await?;
    let has_more = rows.len() as i64 > limit;
    let mut lines = Vec::new();
    let mut items = Vec::new();
    for (i, r) in rows.into_iter().take(limit as usize).enumerate() {
        let id = video_id(&r.engine, &r.upstream_id);
        let summary: String = r.prompt.as_deref().unwrap_or_default().chars().take(110).collect();
        let link = r.share_token.as_ref().filter(|_| r.state == "done").map(|t| format!("{}/v/{t}", state.cfg.app_url));
        let when = r.created_at.with_timezone(&chrono::FixedOffset::east_opt(7 * 3600).expect("WIB")).format("%d-%m %H:%M WIB");
        let status = match r.state.as_str() {
            "done" => "selesai",
            "failed" => "gagal",
            _ => "diproses",
        };
        lines.push(format!(
            "{}. [{status}] {when} · {id}\n   {summary}{}",
            offset as usize + i + 1,
            link.as_ref().map(|l| format!("\n   {l}")).unwrap_or_default()
        ));
        items.push(json!({
            "videoId": id, "state": r.state, "createdAt": r.created_at, "prompt": summary, "url": link,
            "aspect": r.params.as_ref().and_then(|p| p.get("aspect")).cloned(),
            "durationSeconds": r.params.as_ref().and_then(|p| p.get("durationS")).cloned(),
            "error": r.error,
        }));
    }
    let text = if lines.is_empty() {
        "Belum ada video.".to_string()
    } else {
        let mut t = lines.join("\n");
        if has_more {
            t.push_str(&format!("\n\nMasih ada video lain: panggil daftar_video dengan offset={}.", offset + limit));
        }
        t
    };
    Ok(tool_ok(text, json!({ "videos": items, "hasMore": has_more, "nextOffset": has_more.then_some(offset + limit) })))
}

// ---------------------------------------------------------------- Foto acuan dari link

fn is_public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            let o = v4.octets();
            !(v4.is_private()
                || v4.is_loopback()
                || v4.is_link_local()
                || v4.is_broadcast()
                || v4.is_documentation()
                || v4.is_unspecified()
                || v4.is_multicast()
                || o[0] == 0
                || (o[0] == 100 && (o[1] & 0xc0) == 64)
                || (o[0] == 192 && o[1] == 0 && o[2] == 0)
                || (o[0] == 198 && (o[1] & 0xfe) == 18)
                || o[0] >= 240)
        }
        IpAddr::V6(v6) => {
            if let Some(v4) = v6.to_ipv4_mapped() {
                return is_public_ip(IpAddr::V4(v4));
            }
            let s = v6.segments();
            !(v6.is_loopback()
                || v6.is_unspecified()
                || v6.is_multicast()
                || (s[0] & 0xfe00) == 0xfc00
                || (s[0] & 0xffc0) == 0xfe80
                || (s[0] == 0x2001 && s[1] == 0x0db8))
        }
    }
}

/// Unduh foto acuan dari link publik → data URI. Alamat jaringan internal ditolak (SSRF) dan IP yang sudah
/// dicek dipakai langsung untuk koneksi, jadi DNS tidak bisa diganti di tengah jalan.
async fn fetch_reference(raw: &str) -> Result<String, String> {
    if raw.starts_with("data:") {
        return Ok(raw.to_string());
    }
    let mut url = reqwest::Url::parse(raw).map_err(|_| "link tidak valid.".to_string())?;
    for _ in 0..4 {
        if !matches!(url.scheme(), "https" | "http") {
            return Err("link harus diawali https://".into());
        }
        let host = url.host_str().ok_or("link tidak valid.")?.to_string();
        let port = url.port_or_known_default().unwrap_or(443);
        let addrs: Vec<std::net::SocketAddr> = tokio::net::lookup_host((host.trim_matches(['[', ']']), port))
            .await
            .map_err(|_| "alamat gambar tidak ditemukan.".to_string())?
            .collect();
        if addrs.is_empty() || addrs.iter().any(|a| !is_public_ip(a.ip())) {
            return Err("alamat gambar tidak diizinkan.".into());
        }
        let client = reqwest::Client::builder()
            .user_agent("VideoJualan-MCP/1.0")
            .redirect(reqwest::redirect::Policy::none())
            .resolve_to_addrs(&host, &addrs)
            .connect_timeout(Duration::from_secs(8))
            .timeout(Duration::from_secs(25))
            .build()
            .map_err(|_| "gagal menyiapkan unduhan.".to_string())?;
        let mut res = client.get(url.clone()).send().await.map_err(|_| "gambar tidak bisa diunduh.".to_string())?;
        if res.status().is_redirection() {
            let next = res.headers().get(header::LOCATION).and_then(|v| v.to_str().ok()).ok_or("gambar tidak bisa diunduh.")?;
            url = url.join(next).map_err(|_| "gambar tidak bisa diunduh.".to_string())?;
            continue;
        }
        if !res.status().is_success() {
            return Err(format!("gambar tidak bisa diunduh (HTTP {}).", res.status().as_u16()));
        }
        if res.content_length().is_some_and(|n| n as usize > REF_MAX_BYTES) {
            return Err("gambar terlalu besar (maks 4 MB).".into());
        }
        let mut buf = Vec::new();
        while let Some(chunk) = res.chunk().await.map_err(|_| "unduhan gambar terputus.".to_string())? {
            if buf.len() + chunk.len() > REF_MAX_BYTES {
                return Err("gambar terlalu besar (maks 4 MB).".into());
            }
            buf.extend_from_slice(&chunk);
        }
        let mime = nexabot::sniff_image(&buf).ok_or("link bukan file gambar langsung (JPG/PNG/WEBP). Pakai link yang langsung membuka gambarnya.")?;
        return Ok(format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(&buf)));
    }
    Err("terlalu banyak pengalihan link.".into())
}

// ---------------------------------------------------------------- Tautan tonton/unduh (/v/{token})

fn simple_page(status: StatusCode, title: &str, msg: &str) -> Response {
    oauth::error_page(status, title, msg)
}

pub async fn shared_video(State(state): State<AppState>, Path(token): Path<String>, headers: HeaderMap) -> Response {
    if token.len() != 64 || !token.bytes().all(|b| b.is_ascii_hexdigit()) {
        return simple_page(StatusCode::NOT_FOUND, "Video tidak ditemukan", "Tautan tidak valid.");
    }
    let row: Option<(i64, String, String, String)> = match sqlx::query_as(
        "SELECT id, engine, upstream_id, state FROM gen_jobs WHERE share_token = $1 AND kind = 'video'",
    )
    .bind(&token)
    .fetch_optional(&state.db)
    .await
    {
        Ok(r) => r,
        Err(err) => {
            tracing::error!(error = %err, "buka tautan video gagal");
            return simple_page(StatusCode::INTERNAL_SERVER_ERROR, "Terjadi kesalahan", "Coba lagi sebentar lagi.");
        }
    };
    let Some((job_id, engine, upstream, st)) = row else {
        return simple_page(StatusCode::NOT_FOUND, "Video tidak ditemukan", "Tautan tidak valid atau videonya sudah dihapus.");
    };
    if st != "done" {
        return simple_page(StatusCode::NOT_FOUND, "Video belum selesai", "Tunggu sebentar lalu buka lagi tautan ini.");
    }
    let mut res = match crate::files::serve(&state, job_id, &headers).await {
        Ok(Some(r)) => r,
        Ok(None) => {
            let Some(engine) = Engine::parse(&engine) else {
                return simple_page(StatusCode::NOT_FOUND, "Video tidak ditemukan", "Tautan tidak valid.");
            };
            match generate::stream_video(&state, engine, &upstream, &headers).await {
                Ok(r) => r,
                Err(_) => {
                    return simple_page(
                        StatusCode::GONE,
                        "Video sudah tidak tersedia",
                        "Video disimpan 72 jam setelah selesai. Buat ulang dari aplikasi AI kamu atau di Video Jualan.",
                    )
                }
            }
        }
        Err(_) => return simple_page(StatusCode::INTERNAL_SERVER_ERROR, "Terjadi kesalahan", "Coba lagi sebentar lagi."),
    };
    let h = res.headers_mut();
    if let Ok(v) = HeaderValue::from_str(&format!("inline; filename=\"video-jualan-{job_id}.mp4\"")) {
        h.insert(header::CONTENT_DISPOSITION, v);
    }
    h.insert("x-robots-tag", HeaderValue::from_static("noindex"));
    res
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ip_filter() {
        for bad in ["127.0.0.1", "10.0.0.5", "192.168.1.1", "172.16.0.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1"] {
            assert!(!is_public_ip(bad.parse().unwrap()), "{bad}");
        }
        for ok in ["8.8.8.8", "142.250.4.100", "2606:4700::6810:84e5"] {
            assert!(is_public_ip(ok.parse().unwrap()), "{ok}");
        }
    }

    #[test]
    fn video_ids() {
        assert_eq!(parse_video_id("omni-1a2b3c4d5e6f"), Some((Engine::Omni, "1a2b3c4d5e6f")));
        assert_eq!(parse_video_id(" veo:abcdef0123456789 "), Some((Engine::Veo, "abcdef0123456789")));
        assert_eq!(parse_video_id("omni-xyz"), None);
        assert_eq!(parse_video_id("sora-1a2b3c4d5e6f"), None);
        assert_eq!(video_id("omni", "abc"), "omni-abc");
    }

    #[test]
    fn tool_schemas_are_objects() {
        let t = tools();
        let names: Vec<&str> = t.as_array().unwrap().iter().map(|x| x["name"].as_str().unwrap()).collect();
        assert_eq!(names, ["cek_saldo", "buat_video", "cek_video", "daftar_video"]);
        assert!(t.as_array().unwrap().iter().all(|x| x["inputSchema"]["type"] == "object"));
    }
}
