use crate::config::Config;
use crate::director::DirectorHandle;
use crate::util::RateLimiter;
use sqlx::PgPool;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Instant;

#[derive(Clone)]
pub struct AppState {
    pub cfg: Arc<Config>,
    pub db: PgPool,
    pub http: reqwest::Client,
    pub director: DirectorHandle,
    pub limiter: Arc<RateLimiter>,
    /// Status job Nexabot disimpan 3 detik supaya beberapa tab yang mengecek bersamaan cukup 1 panggilan.
    pub job_cache: Arc<Mutex<HashMap<String, (Instant, serde_json::Value)>>>,
    /// Paket kredit (dari tabel packages).
    pub packages: crate::credits::PackageCache,
    /// Pixel iklan (Meta) yang aktif, dari app_settings 'tracking'.
    pub tracking: crate::admin::TrackingCache,
    /// Saldo Nexabot terakhir (dicek paling sering tiap 60 detik untuk dashboard admin).
    pub nexabot_balance: Arc<Mutex<Option<(Instant, f64)>>>,
}
