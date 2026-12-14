use crate::config::Config;
use crate::director::DirectorHandle;
use crate::util::RateLimiter;
use sqlx::PgPool;
use std::sync::{Arc, Mutex};
use std::time::Instant;

#[derive(Clone)]
pub struct AppState {
    pub cfg: Arc<Config>,
    pub db: PgPool,
    pub http: reqwest::Client,
    pub director: DirectorHandle,
    pub limiter: Arc<RateLimiter>,
    /// Paket kredit (dari tabel packages).
    pub packages: crate::credits::PackageCache,
    /// Pixel iklan (Meta) yang aktif, dari app_settings 'tracking'.
    pub tracking: crate::admin::TrackingCache,
    /// Aturan program affiliate, dari app_settings 'affiliate'.
    pub affiliate: crate::affiliate::AffiliateCache,
    /// Saldo Nexabot terakhir (dicek paling sering tiap 60 detik untuk dashboard admin).
    pub nexabot_balance: Arc<Mutex<Option<(Instant, f64)>>>,
}
