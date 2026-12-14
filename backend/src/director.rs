//! Mesin director (TypeScript, dibundel ke js/director-core.js) dijalankan di QuickJS pada satu thread khusus,
//! jadi aturan prompt hanya ada satu sumber. Rust hanya memanggil gateway LLM (9Router) di antaranya.
use crate::auth::CurrentUser;
use crate::credits;
use crate::error::{ApiResult, AppError};
use crate::state::AppState;
use axum::extract::State;
use axum::Json;
use rquickjs::{Context, Function, Object, Runtime};
use serde_json::{json, Value};
use std::sync::mpsc;
use std::time::Duration;
use tokio::sync::oneshot;

const CORE_JS: &str = include_str!("../js/director-core.js");

type Job = (&'static str, String, oneshot::Sender<Result<String, String>>);

#[derive(Clone)]
pub struct DirectorHandle {
    tx: mpsc::Sender<Job>,
}

impl DirectorHandle {
    /// Jalankan QuickJS di thread sendiri (Runtime QuickJS tidak boleh berpindah thread).
    pub fn spawn() -> anyhow::Result<Self> {
        let (tx, rx) = mpsc::channel::<Job>();
        let (ready_tx, ready_rx) = mpsc::channel::<Result<(), String>>();
        std::thread::Builder::new().name("director-js".into()).stack_size(8 * 1024 * 1024).spawn(move || {
            let setup = || -> Result<(Runtime, Context), String> {
                let rt = Runtime::new().map_err(|e| e.to_string())?;
                rt.set_memory_limit(96 * 1024 * 1024);
                rt.set_max_stack_size(4 * 1024 * 1024);
                let ctx = Context::full(&rt).map_err(|e| e.to_string())?;
                ctx.with(|ctx| ctx.eval::<(), _>(CORE_JS).map_err(|e| format!("gagal memuat director-core.js: {e}")))?;
                Ok((rt, ctx))
            };
            let (_rt, ctx) = match setup() {
                Ok(v) => {
                    let _ = ready_tx.send(Ok(()));
                    v
                }
                Err(e) => {
                    let _ = ready_tx.send(Err(e));
                    return;
                }
            };
            for (func, input, reply) in rx {
                let out = ctx.with(|ctx| -> Result<String, String> {
                    let core: Object = ctx.globals().get("UgcCore").map_err(|e| e.to_string())?;
                    let f: Function = core.get(func).map_err(|e| e.to_string())?;
                    f.call::<_, String>((input,)).map_err(|e| e.to_string())
                });
                let _ = reply.send(out);
            }
        })?;
        ready_rx.recv().map_err(|e| anyhow::anyhow!(e))?.map_err(|e| anyhow::anyhow!(e))?;
        Ok(Self { tx })
    }

    /// Panggil fungsi JSON di director-core. Hasil { ok: false, error } diteruskan sebagai 400.
    pub async fn call(&self, func: &'static str, input: Value) -> ApiResult<Value> {
        let (reply_tx, reply_rx) = oneshot::channel();
        self.tx.send((func, input.to_string(), reply_tx)).map_err(|_| AppError::internal())?;
        let raw = reply_rx.await.map_err(|_| AppError::internal())?.map_err(|e| {
            tracing::error!(error = %e, func, "director-core gagal");
            AppError::internal()
        })?;
        let v: Value = serde_json::from_str(&raw).map_err(|_| AppError::internal())?;
        if v["ok"] == json!(false) {
            return Err(AppError::bad_request(v["error"].as_str().unwrap_or("Data tidak valid.").to_string()));
        }
        Ok(v)
    }
}

/// Panggil gateway LLM (format OpenAI chat completions). Mengembalikan isi teks jawaban.
/// `json_only` = minta jawaban berupa objek JSON (didukung 9Router).
pub(crate) async fn call_llm(state: &AppState, system: &str, user: &str, temperature: f64, json_only: bool) -> Result<String, String> {
    let llm = state.cfg.llm.clone().ok_or("no_gateway")?;
    let mut body = json!({
        "model": llm.model,
        // 9Router membalas dalam bentuk stream (SSE) bila tidak diminta lain; kita butuh satu JSON utuh.
        "stream": false,
        "temperature": temperature,
        "messages": [{ "role": "system", "content": system }, { "role": "user", "content": user }],
    });
    if json_only {
        body["response_format"] = json!({ "type": "json_object" });
    }
    let mut req = state.http.post(&llm.endpoint).timeout(Duration::from_millis(llm.timeout_ms)).json(&body);
    if !llm.api_key.is_empty() {
        req = req.bearer_auth(&llm.api_key);
    }
    let res = req.send().await.map_err(|e| e.to_string())?;
    if !res.status().is_success() {
        return Err(format!("HTTP {}", res.status()));
    }
    let data: Value = res.json().await.map_err(|e| e.to_string())?;
    Ok(data["choices"][0]["message"]["content"].as_str().unwrap_or_default().to_string())
}

async fn require_access(state: &AppState, user: &crate::auth::User) -> ApiResult<()> {
    if credits::has_access(&state.db, user).await? {
        Ok(())
    } else {
        Err(AppError::no_access())
    }
}

pub async fn enrich(State(state): State<AppState>, CurrentUser(user): CurrentUser, Json(body): Json<Value>) -> ApiResult<Json<Value>> {
    require_access(&state, &user).await?;
    if !state.limiter.check(&format!("enrich:{}", user.id), 20, Duration::from_secs(60)) {
        return Err(AppError::too_many("Terlalu banyak permintaan. Coba lagi dalam beberapa detik."));
    }
    let prepared = state
        .director
        .call("prepareEnrichJson", json!({ "templateId": body["templateId"], "answers": body["answers"] }))
        .await?;
    let base_pack = prepared["basePack"].clone();
    if state.cfg.llm.is_none() {
        return Ok(Json(json!({ "pack": base_pack, "enriched": false, "fallbackReason": "no_gateway_configured" })));
    }
    let system = prepared["system"].as_str().unwrap_or_default();
    let user_prompt = prepared["user"].as_str().unwrap_or_default();
    let raw = match call_llm(&state, system, user_prompt, 0.55, false).await {
        Ok(r) => r,
        Err(e) => {
            tracing::warn!(error = %e, "LLM enrich gagal, pakai paket offline");
            return Ok(Json(json!({ "pack": base_pack, "enriched": false, "fallbackReason": "upstream_error" })));
        }
    };
    let finished = state
        .director
        .call("finishEnrichJson", json!({ "answers": body["answers"], "basePack": base_pack, "raw": raw }))
        .await?;
    Ok(Json(json!({ "pack": finished["pack"], "enriched": finished["enriched"], "fallbackReason": finished["fallbackReason"] })))
}

pub async fn variation(State(state): State<AppState>, CurrentUser(user): CurrentUser, Json(body): Json<Value>) -> ApiResult<Json<Value>> {
    require_access(&state, &user).await?;
    if !state.limiter.check(&format!("variation:{}", user.id), 30, Duration::from_secs(60)) {
        return Err(AppError::too_many("Terlalu banyak permintaan. Coba lagi sebentar."));
    }
    let input = json!({ "scene": body["scene"], "bible": body["bible"], "answers": body["answers"], "seed": body["seed"] });
    let prepared = state.director.call("prepareVariationJson", input.clone()).await?;
    let offline = prepared["offline"].clone();
    if state.cfg.llm.is_none() {
        return Ok(Json(json!({ "scene": offline, "source": "offline" })));
    }
    let raw = match call_llm(&state, prepared["system"].as_str().unwrap_or_default(), prepared["user"].as_str().unwrap_or_default(), 0.55, false).await {
        Ok(r) => r,
        Err(_) => return Ok(Json(json!({ "scene": offline, "source": "offline" }))),
    };
    let mut fin_input = input;
    fin_input["offline"] = offline;
    fin_input["raw"] = json!(raw);
    let finished = state.director.call("finishVariationJson", fin_input).await?;
    Ok(Json(json!({ "scene": finished["scene"], "source": finished["source"] })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn director_core_jalan_di_quickjs() {
        let d = DirectorHandle::spawn().expect("QuickJS siap");
        let answers = json!({
            "product": "Kopi Susu", "hasPhoto": false, "advantages": ["Manis pas"], "cta": "Pesan sekarang",
            "videoStyle": "real-live", "vibe": "hangat", "music": "santai", "cast": "product", "voice": "none",
            "durationS": 15, "aspect": "9:16", "quality": "seimbang"
        });
        let t0 = std::time::Instant::now();
        let p = d.call("prepareEnrichJson", json!({ "templateId": "iklan-sinematik-produk", "answers": answers })).await;
        let p = match p {
            Ok(v) => v,
            Err(_) => d.call("prepareEnrichJson", json!({ "templateId": "edukasi-tips", "answers": answers })).await.expect("template ada"),
        };
        assert!(p["system"].as_str().unwrap().contains("STRICT OUTPUT SCHEMA"));
        assert!(p["basePack"]["scenes"].as_array().unwrap().len() >= 2);
        println!("prepareEnrich di QuickJS: {:?}", t0.elapsed());
        let fin = d.call("finishEnrichJson", json!({ "answers": answers, "basePack": p["basePack"], "raw": "bukan json" })).await.unwrap();
        assert_eq!(fin["enriched"], json!(false));
        let bad = d.call("prepareEnrichJson", json!({ "templateId": "tidak-ada", "answers": answers })).await;
        assert!(bad.is_err());
    }
}
