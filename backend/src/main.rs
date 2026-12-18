//! UGC Marketing server (Rust): API + penyajian frontend. Database PostgreSQL.
#![recursion_limit = "256"] // skema JSON tool edit_video (mcp.rs) memakai makro json! yang dalam
mod admin;
mod affiliate;
mod auth;
mod config;
mod credits;
mod director;
mod edit;
mod editor;
mod error;
mod files;
mod generate;
mod google;
mod link_render;
mod link_video;
mod mail;
mod mcp;
mod member;
mod invoice;
mod ipaymu;
mod josji;
mod midtrans;
mod motion;
mod nexabot;
mod notify;
mod oauth;
mod snapgen;
mod speech;
mod payments;
mod state;
mod util;
mod video_route;
mod videos;
mod watermark;
mod web;

use axum::extract::{DefaultBodyLimit, State};
use axum::routing::{delete, get, patch, post, put};
use axum::{middleware, Json, Router};
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tower_http::compression::CompressionLayer;
use tower_http::services::{ServeDir, ServeFile};

async fn health(State(state): State<state::AppState>) -> Json<Value> {
    let db_ok = sqlx::query_scalar::<_, i32>("SELECT 1").fetch_one(&state.db).await.is_ok();
    Json(json!({
        "ok": db_ok,
        "version": env!("CARGO_PKG_VERSION"),
        "llmAvailable": state.cfg.llm.is_some(),
        "generateAvailable": state.cfg.generate_enabled(),
        "photoGenAvailable": state.cfg.generate_enabled(),
        "photoFastOnly": state.cfg.photo_fast_only && !snapgen::enabled(&state),
        "provider": null,
        "model": if state.cfg.llm.is_some() { "active" } else { "local" },
    }))
}

fn api_router() -> Router<state::AppState> {
    Router::new()
        .route("/api/health", get(health))
        .route("/api/config", get(payments::public_config))
        // Akun
        .route("/api/auth/register", post(auth::register))
        .route("/api/auth/login", post(auth::login))
        .route("/api/auth/logout", post(auth::logout))
        .route("/api/auth/me", get(auth::me))
        .route("/api/auth/forgot", post(auth::forgot))
        .route("/api/auth/reset", post(auth::reset))
        .route("/api/auth/google", get(google::start))
        .route("/api/auth/google/callback", get(google::callback))
        .route("/api/auth/member-sso", get(member::sso))
        .route("/api/me/member-check", post(auth::member_check))
        // Kredit & pembayaran
        .route("/api/credits", get(payments::credit_history))
        .route("/api/orders", get(payments::list_orders).post(payments::create_order))
        .route("/api/orders/{id}", get(payments::get_order))
        .route("/api/orders/{id}/qr", get(payments::order_qr))
        .route("/api/orders/{id}/dev-pay", post(payments::dev_pay))
        .route("/api/payments/midtrans/notify", post(payments::midtrans_notify))
        .route("/api/payments/ipaymu/notify", post(payments::ipaymu_notify))
        // Invoice pembelian (HTML siap cetak), tautan bertoken dari email & halaman Kredit
        .route("/invoice/{id}", get(invoice::page))
        .route("/api/admin/invoices", get(invoice::admin_list))
        // Affiliate: tautan referral, halaman affiliate, dan kelola di dashboard admin
        .route("/r/{code}", get(affiliate::visit))
        .route("/api/affiliate", get(affiliate::dashboard))
        .route("/api/affiliate/join", post(affiliate::join))
        .route("/api/affiliate/bank", put(affiliate::save_bank))
        .route("/api/affiliate/commissions", get(affiliate::commissions))
        .route("/api/affiliate/payouts", post(affiliate::request_payout))
        .route("/api/affiliate/payouts/{id}/proof", get(affiliate::payout_proof))
        .route("/api/admin/affiliate", get(affiliate::admin_summary).put(affiliate::put_settings))
        .route("/api/admin/affiliate/members", get(affiliate::admin_list))
        .route("/api/admin/affiliate/members/{id}", patch(affiliate::admin_update))
        .route("/api/admin/affiliate/commissions", get(affiliate::admin_commissions))
        .route("/api/admin/affiliate/commissions/{id}/void", post(affiliate::admin_void))
        .route("/api/admin/affiliate/payouts", get(affiliate::admin_payouts))
        .route("/api/admin/affiliate/payouts/{id}/pay", post(affiliate::admin_pay).layer(DefaultBodyLimit::max(affiliate::MAX_PROOF_BYTES)))
        .route("/api/admin/affiliate/payouts/{id}/reject", post(affiliate::admin_reject))
        // Notifikasi di dalam aplikasi
        .route("/api/notifications", get(notify::list))
        .route("/api/notifications/unread", get(notify::unread_count))
        .route("/api/notifications/read", post(notify::mark_read))
        // Dashboard admin
        .route("/api/admin/overview", get(admin::overview))
        .route("/api/admin/users", get(admin::list_users).post(admin::create_user))
        .route("/api/admin/users/lookup", get(admin::lookup_users))
        .route("/api/admin/users/{id}", get(admin::get_user).patch(admin::update_user).delete(admin::delete_user))
        .route("/api/admin/users/{id}/ban", post(admin::ban_user))
        .route("/api/admin/users/{id}/unban", post(admin::unban_user))
        .route("/api/admin/users/{id}/credits", post(admin::adjust_credits))
        .route("/api/admin/orders", get(admin::list_orders))
        .route("/api/admin/orders/test", post(admin::create_test_order))
        .route("/api/admin/packages", get(admin::get_packages).put(admin::put_packages))
        .route("/api/admin/pricing", get(admin::get_pricing).put(admin::put_pricing))
        .route("/api/admin/ai-engine", get(admin::get_ai_engine).put(admin::put_ai_engine))
        .route("/api/admin/josji/accounts", get(admin::josji_list_accounts))
        .route("/api/admin/josji/accounts/bulk-add", post(admin::josji_bulk_add))
        .route("/api/admin/josji/accounts/check", post(admin::josji_check_accounts))
        .route("/api/admin/josji/accounts/delete", post(admin::josji_delete_account))
        .route("/api/admin/josji/accounts/cleanup", post(admin::josji_cleanup_accounts))
        .route("/api/admin/tracking", get(admin::get_tracking).put(admin::put_tracking))
        .route("/api/admin/audit", get(admin::list_audit))
        .route("/api/admin/jobs", get(admin::list_jobs))
        .route("/api/admin/jobs/{id}/file", get(admin::job_file))
        // Prompt (AI)
        .route("/api/director/enrich", post(director::enrich))
        .route("/api/director/variation", post(director::variation))
        // Generate
        // Riwayat video akun (Proyek Saya)
        .route("/api/videos", get(videos::list))
        .route("/api/videos/{id}/file", get(videos::file))
        .route("/api/videos/{id}/thumb", get(videos::thumb))
        .route("/api/generate/status", get(generate::status))
        .route("/api/generate/video", post(generate::submit_video).layer(DefaultBodyLimit::max(24 * 1024 * 1024)))
        .route("/api/generate/motion", post(generate::submit_motion).layer(DefaultBodyLimit::max(36 * 1024 * 1024)))
        .route("/api/generate/image", post(generate::generate_image).layer(DefaultBodyLimit::max(24 * 1024 * 1024)))
        .route("/api/generate/jobs/{engine}/{id}", get(generate::job_status))
        .route("/api/generate/jobs/{engine}/{id}/file", get(generate::job_file))
        // Video dari link produk
        .route("/api/link/projects", post(link_video::create))
        .route("/api/link/projects/{id}", get(link_video::get).patch(link_video::update))
        .route("/api/link/projects/{id}/photos", post(link_video::add_photo).layer(DefaultBodyLimit::max(link_video::UPLOAD_LIMIT)))
        .route("/api/link/projects/{id}/photos/{photo}", get(link_video::photo).delete(link_video::delete_photo))
        .route("/api/link/projects/{id}/script", post(link_video::write_script).put(link_video::save_script))
        .route("/api/link/projects/{id}/video", post(link_render::approve))
        .route("/api/link/projects/{id}/photo-choice", post(link_render::choose_photos))
        // Editor video di dashboard (pratinjau di browser, render di server saat ekspor).
        .route("/api/edit/render", post(editor::render).layer(DefaultBodyLimit::max(512 * 1024)))
        .route("/api/edit/jobs/{id}", get(editor::job_status))
        .route("/api/edit/uploads", post(editor::upload).layer(DefaultBodyLimit::max(editor::MAX_UPLOAD_BYTES + 64 * 1024)))
        .route("/api/edit/uploads/{id}", get(editor::upload_file))
        // AI agent (ChatGPT, Claude, …) lewat MCP + OAuth 2.1. Pengguna cukup menempel {APP_URL}/mcp.
        .route("/mcp", get(mcp::handle_get).post(mcp::handle_post).layer(DefaultBodyLimit::max(24 * 1024 * 1024)))
        .route("/v/{token}", get(mcp::shared_video))
        .route("/.well-known/oauth-protected-resource", get(oauth::protected_resource_metadata))
        .route("/.well-known/oauth-protected-resource/mcp", get(oauth::protected_resource_metadata))
        .route("/.well-known/oauth-authorization-server", get(oauth::authorization_server_metadata))
        .route("/.well-known/oauth-authorization-server/mcp", get(oauth::authorization_server_metadata))
        .route("/.well-known/openid-configuration", get(oauth::authorization_server_metadata))
        .route("/oauth/register", post(oauth::register))
        .route("/oauth/authorize", get(oauth::authorize_page).post(oauth::authorize_submit))
        .route("/oauth/switch", post(oauth::switch_account))
        .route("/oauth/token", post(oauth::token))
        .route("/oauth/revoke", post(oauth::revoke))
        .route("/api/mcp/connections", get(oauth::list_connections))
        .route("/api/mcp/connections/{client_id}", delete(oauth::delete_connection))
}

async fn cleanup_loop(db: sqlx::PgPool) {
    let mut tick = tokio::time::interval(Duration::from_secs(3600));
    loop {
        tick.tick().await;
        for q in [
            "DELETE FROM sessions WHERE expires_at < now()",
            "DELETE FROM sso_nonces WHERE expires_at < now()",
            "DELETE FROM password_resets WHERE expires_at < now() - interval '1 day'",
            "UPDATE orders SET status = 'expired', updated_at = now() WHERE status = 'pending' AND created_at < now() - interval '1 day'",
            notify::CLEANUP_QUERY,
            link_video::CLEANUP_QUERY,
        ]
        .into_iter()
        .chain(oauth::CLEANUP_QUERIES)
        {
            if let Err(err) = sqlx::query(q).execute(&db).await {
                tracing::warn!(error = %err, "pembersihan berkala gagal");
            }
        }
    }
}

/// Sambung ke PostgreSQL, dicoba ulang sampai ±60 detik (database bisa belum siap saat server/kontainer baru menyala).
async fn connect_db(url: &str) -> anyhow::Result<sqlx::PgPool> {
    let max = std::env::var("DATABASE_MAX_CONNECTIONS").ok().and_then(|v| v.parse().ok()).filter(|n| *n > 0).unwrap_or(10);
    let mut attempt = 0u32;
    loop {
        attempt += 1;
        let res = sqlx::postgres::PgPoolOptions::new()
            .max_connections(max)
            .min_connections(1)
            .acquire_timeout(Duration::from_secs(5))
            .connect(url)
            .await;
        match res {
            Ok(pool) => {
                tracing::info!(attempt, "tersambung ke database");
                return Ok(pool);
            }
            Err(err) if attempt < 12 => {
                tracing::warn!(attempt, error = %err, "database belum siap, coba lagi 5 detik");
                tokio::time::sleep(Duration::from_secs(5)).await;
            }
            Err(err) => return Err(anyhow::anyhow!("tidak bisa tersambung ke database: {err}")),
        }
    }
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    // Dipakai CI: mesin baca link & naskah berjalan di QuickJS, tanpa database.
    if std::env::args().any(|a| a == "--selftest-link") {
        let msg = link_video::selftest().await.map_err(|e| anyhow::anyhow!("selftest link gagal: {e}"))?;
        println!("{msg}");
        let d = director::DirectorHandle::spawn()?;
        let sample = std::env::args().skip_while(|a| a != "--selftest-link").nth(1);
        let msg = link_render::selftest(&d, sample.as_deref()).await.map_err(|e| anyhow::anyhow!("selftest video link gagal: {e}"))?;
        println!("{msg}");
        return Ok(());
    }
    // Dipakai CI: pastikan ffmpeg di image mendukung semua filter edit video, tanpa database.
    if std::env::args().any(|a| a == "--selftest-edit") {
        let wm = async {
            let dir = std::env::temp_dir().join(format!("vj-wm-selftest-{}", util::random_hex(4)));
            tokio::fs::create_dir_all(&dir).await.map_err(|e| e.to_string())?;
            let out = watermark::selftest(&dir).await;
            let _ = tokio::fs::remove_dir_all(&dir).await;
            out
        };
        match edit::selftest().await {
            Ok(msg) => {
                println!("{msg}");
                match wm.await {
                    Ok(msg) => println!("{msg}"),
                    Err(err) => {
                        eprintln!("selftest hapus watermark gagal:\n{err}");
                        std::process::exit(1);
                    }
                }
                return Ok(());
            }
            Err(err) => {
                eprintln!("selftest edit gagal:\n{err}");
                std::process::exit(1);
            }
        }
    }
    config::load_dotenv();
    tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| "ugc_server=info,tower_http=warn".into()))
        .init();
    // ring dipilih (bukan aws-lc-rs) supaya bisa dikompilasi di Windows tanpa cmake/nasm.
    #[allow(deprecated)]
    rustls::crypto::ring::default_provider().install_default().map_err(|_| anyhow::anyhow!("rustls provider"))?;

    tracing::info!(version = env!("CARGO_PKG_VERSION"), "server mulai");
    let cfg = config::Config::from_env()?;
    let db = connect_db(&cfg.database_url).await?;
    sqlx::migrate!("./migrations").run(&db).await?;
    tracing::info!("migrasi database selesai");
    let packages = credits::load_packages(&db).await?;
    let tracking = admin::load_tracking(&db).await?;
    let affiliate = affiliate::load_settings(&db).await?;
    admin::bootstrap_admins(&db, &cfg.admin_emails, &std::env::var("ADMIN_INITIAL_PASSWORD").unwrap_or_default()).await?;

    let http = reqwest::Client::builder().user_agent("ugc-marketing-server").connect_timeout(Duration::from_secs(5)).build()?;
    let director = director::DirectorHandle::spawn()?;
    tracing::info!("mesin director siap");
    let static_dir = cfg.static_dir.clone();
    let port = cfg.port;
    tracing::info!(
        app_url = %cfg.app_url, llm = cfg.llm.is_some(), generate = cfg.generate_enabled(),
        google = cfg.google.is_some(), midtrans = cfg.midtrans.is_some(), ipaymu = cfg.ipaymu.is_some(), dev = cfg.dev_mode, "konfigurasi dimuat"
    );

    let state = state::AppState {
        cfg: Arc::new(cfg),
        db: db.clone(),
        http,
        director,
        limiter: Arc::new(util::RateLimiter::new()),
        packages: Arc::new(std::sync::RwLock::new(packages)),
        tracking: Arc::new(std::sync::RwLock::new(tracking)),
        affiliate: Arc::new(std::sync::RwLock::new(affiliate)),
        nexabot_balance: Arc::new(Mutex::new(None)),
    };
    if snapgen::enabled(&state) {
        let s = state.clone();
        tokio::spawn(async move {
            match snapgen::balance(&s).await {
                Some(credit) => tracing::info!(credit, "snapgen (cadangan video) siap"),
                None => tracing::error!("snapgen tidak bisa dihubungi atau kuncinya salah: video tanpa cadangan"),
            }
        });
    }
    // Render edit yang terputus karena restart/deploy: kredit dikembalikan.
    edit::recover(&state).await;
    link_video::recover(&state.db).await;
    tokio::spawn(async { edit::available().await });
    tokio::spawn(edit::cache_janitor());
    tokio::spawn(cleanup_loop(db));
    tokio::spawn(payments::reconcile_loop(state.clone()));
    tokio::spawn(generate::reconcile_loop(state.clone()));
    tokio::spawn(video_route::watcher(state.clone()));
    tokio::spawn(watermark::worker(state.clone()));
    tokio::spawn(link_render::worker(state.clone()));
    tokio::spawn(member::order_sync_loop(state.clone()));
    // Siapkan hash palsu sekarang supaya login dengan email tak terdaftar sama cepatnya sejak permintaan pertama.
    tokio::task::spawn_blocking(|| auth::dummy_hash().len());

    // `fallback` (bukan not_found_service) supaya rute SPA seperti /masuk dijawab 200, bukan 404.
    let spa = ServeDir::new(&static_dir).fallback(ServeFile::new(static_dir.join("index.html")));
    let app = api_router()
        .fallback_service(spa)
        .layer(middleware::from_fn_with_state(state.clone(), web::asset_guard))
        .layer(middleware::from_fn_with_state(state.clone(), web::origin_guard))
        .layer(middleware::from_fn(web::security_headers))
        .layer(middleware::from_fn(web::public_cors))
        .layer(DefaultBodyLimit::max(2 * 1024 * 1024))
        .layer(CompressionLayer::new())
        .with_state(state);

    let listener = tokio::net::TcpListener::bind(("0.0.0.0", port)).await?;
    tracing::info!("Video Jualan server di http://0.0.0.0:{port}");
    axum::serve(listener, app).with_graceful_shutdown(shutdown_signal()).await?;
    tracing::info!("server berhenti dengan rapi");
    Ok(())
}

/// Ctrl+C, atau SIGTERM dari `docker stop` saat deploy. Tanpa SIGTERM, proses PID 1 di kontainer diabaikan lalu
/// dibunuh paksa setelah masa tenggang, sehingga permintaan generate yang sedang dikirim ke Nexabot terputus
/// (kredit sudah terpotong, job tak pernah terkirim). Dengan ini permintaan yang sedang jalan diselesaikan dulu.
async fn shutdown_signal() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };
    #[cfg(unix)]
    let term = async {
        match tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
            Ok(mut s) => {
                s.recv().await;
            }
            Err(_) => std::future::pending::<()>().await,
        }
    };
    #[cfg(not(unix))]
    let term = std::future::pending::<()>();
    tokio::select! {
        _ = ctrl_c => {},
        _ = term => {},
    }
    tracing::info!("sinyal berhenti diterima, menyelesaikan permintaan yang sedang berjalan");
}
