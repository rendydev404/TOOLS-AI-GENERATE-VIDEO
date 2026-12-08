//! Konfigurasi dari environment (.env dibaca otomatis bila ada). Semua kunci rahasia hanya di server.
use std::path::PathBuf;

#[derive(Clone, Debug)]
pub struct LlmConfig {
    pub endpoint: String,
    pub api_key: String,
    pub model: String,
    pub timeout_ms: u64,
}

#[derive(Clone, Debug)]
pub struct GoogleConfig {
    pub client_id: String,
    pub client_secret: String,
}

#[derive(Clone, Debug)]
pub struct MidtransConfig {
    pub server_key: String,
    /// Signature Secret Key (opsional): tanda tangan notifikasi diterima bila cocok dengan server key ATAU kunci ini.
    pub signature_key: Option<String>,
    pub production: bool,
    /// Khusus DEV_MODE: arahkan ke server Midtrans palsu untuk uji lokal (MIDTRANS_API_URL).
    pub api_override: Option<String>,
}

/// Metode bayar Midtrans yang didukung — sama dengan Member Area akbaralatas.com (lib/midtrans.js):
/// QRIS (bisa dipindai semua e-wallet & m-banking) dan Virtual Account bank. `snap` = kode `enabled_payments` di Snap.
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize)]
pub struct PaymentMethod {
    pub id: &'static str,
    pub name: &'static str,
    #[serde(skip)]
    pub snap: &'static str,
}

pub const PAYMENT_METHODS: [PaymentMethod; 7] = [
    PaymentMethod { id: "qris", name: "QRIS", snap: "other_qris" },
    PaymentMethod { id: "bca", name: "BCA Virtual Account", snap: "bca_va" },
    PaymentMethod { id: "bni", name: "BNI Virtual Account", snap: "bni_va" },
    PaymentMethod { id: "bri", name: "BRI Virtual Account", snap: "bri_va" },
    PaymentMethod { id: "mandiri", name: "Mandiri Bill Payment", snap: "echannel" },
    PaymentMethod { id: "permata", name: "Permata Virtual Account", snap: "permata_va" },
    PaymentMethod { id: "cimb", name: "CIMB Niaga Virtual Account", snap: "cimb_va" },
];

/// Metode yang tampil, dari env MIDTRANS_METODE_NONAKTIF (dipisah koma). Kosong = bawaan "bca" (belum aktif di akun
/// Midtrans, sama seperti Member Area); "none" = semua aktif.
pub fn active_payment_methods(disabled_env: &str) -> Vec<PaymentMethod> {
    let disabled: Vec<String> = if disabled_env.trim().is_empty() {
        vec!["bca".into()]
    } else {
        disabled_env.split(',').map(|x| x.trim().to_lowercase()).filter(|x| !x.is_empty() && x != "none").collect()
    };
    PAYMENT_METHODS.iter().copied().filter(|m| !disabled.iter().any(|d| d == m.id)).collect()
}

impl MidtransConfig {
    pub fn api_base(&self) -> &str {
        if let Some(url) = &self.api_override {
            return url;
        }
        if self.production {
            "https://api.midtrans.com"
        } else {
            "https://api.sandbox.midtrans.com"
        }
    }
}

#[derive(Clone, Debug)]
pub struct SmtpConfig {
    pub host: String,
    pub port: u16,
    pub user: String,
    pub pass: String,
    pub from: String,
    /// Alamat balasan (MAIL_REPLY_TO), mis. Gmail admin.
    pub reply_to: Option<String>,
}

#[derive(Clone, Debug)]
pub struct Config {
    pub port: u16,
    pub database_url: String,
    /// Alamat publik aplikasi, mis. https://studioflow.akbaralatas.com (tanpa garis miring di akhir).
    pub app_url: String,
    pub static_dir: PathBuf,
    pub cookie_secure: bool,
    /// Mode pengembangan: boleh "bayar pura-pura" untuk uji lokal. JANGAN aktif di produksi.
    pub dev_mode: bool,
    pub nexabot_key: String,
    pub nexabot_base: String,
    pub llm: Option<LlmConfig>,
    pub google: Option<GoogleConfig>,
    pub midtrans: Option<MidtransConfig>,
    /// Metode bayar yang ditampilkan di halaman Midtrans (urut sesuai tampilan).
    pub payment_methods: Vec<PaymentMethod>,
    /// Rahasia bersama dengan Member Area untuk tautan SSO & cek pembeli (HMAC-SHA256).
    pub member_secret: Option<String>,
    /// Alamat Member Area untuk cek pembeli lewat email, mis. https://akbaralatas.com
    pub member_area_url: Option<String>,
    /// Email yang otomatis jadi admin (ADMIN_EMAILS, dipisah koma, huruf kecil).
    pub admin_emails: Vec<String>,
    /// Penerima notifikasi "Penjualan baru" (ADMIN_NOTIFY_EMAIL).
    pub notify_email: Option<String>,
    pub smtp: Option<SmtpConfig>,
    pub free_asset_images_per_day: i64,
    pub max_active_jobs: i64,
}

fn env(key: &str) -> String {
    std::env::var(key).unwrap_or_default().trim().to_string()
}

fn env_or(key: &str, default: &str) -> String {
    let v = env(key);
    if v.is_empty() {
        default.to_string()
    } else {
        v
    }
}

fn env_num<T: std::str::FromStr>(key: &str, default: T) -> T {
    env(key).parse().unwrap_or(default)
}

fn nonempty(v: String) -> Option<String> {
    if v.is_empty() {
        None
    } else {
        Some(v)
    }
}

/// Baca file .env sederhana (KUNCI=nilai). Variabel yang sudah ada di environment tidak ditimpa.
pub fn load_dotenv() {
    for path in [".env", "../.env"] {
        let Ok(text) = std::fs::read_to_string(path) else { continue };
        for line in text.lines() {
            let line = line.trim();
            if line.is_empty() || line.starts_with('#') {
                continue;
            }
            let Some((k, v)) = line.split_once('=') else { continue };
            let k = k.trim();
            let v = v.trim().trim_matches('"').trim_matches('\'');
            if std::env::var_os(k).is_none() {
                // SAFETY: dipanggil sekali di awal main(), sebelum thread lain berjalan.
                unsafe { std::env::set_var(k, v) };
            }
        }
        break;
    }
}

fn chat_completions_url(raw: &str) -> String {
    let clean = raw.trim().trim_end_matches('/');
    if clean.is_empty() || !(clean.starts_with("http://") || clean.starts_with("https://")) {
        return String::new();
    }
    if clean.ends_with("/chat/completions") {
        clean.to_string()
    } else if clean.ends_with("/v1") {
        format!("{clean}/chat/completions")
    } else {
        format!("{clean}/v1/chat/completions")
    }
}

impl Config {
    pub fn from_env() -> anyhow::Result<Self> {
        let database_url = env("DATABASE_URL");
        anyhow::ensure!(!database_url.is_empty(), "DATABASE_URL belum diisi");
        let port = env_num("PORT", 8787u16);
        let app_url = env_or("APP_URL", &format!("http://localhost:{port}")).trim_end_matches('/').to_string();

        let llm_endpoint = chat_completions_url(&env("AI_BASE_URL"));
        let llm_model = env("AI_MODEL");
        let llm = (!llm_endpoint.is_empty() && !llm_model.is_empty()).then(|| LlmConfig {
            endpoint: llm_endpoint,
            api_key: env("AI_API_KEY"),
            model: llm_model,
            timeout_ms: env_num("AI_TIMEOUT_MS", 45_000u64),
        });

        let google = match (nonempty(env("GOOGLE_CLIENT_ID")), nonempty(env("GOOGLE_CLIENT_SECRET"))) {
            (Some(client_id), Some(client_secret)) => Some(GoogleConfig { client_id, client_secret }),
            _ => None,
        };
        let dev_mode = env("DEV_MODE") == "true";
        let midtrans = nonempty(env("MIDTRANS_SERVER_KEY")).map(|server_key| MidtransConfig {
            server_key,
            signature_key: nonempty(env("MIDTRANS_SIGNATURE_KEY")),
            production: env("MIDTRANS_IS_PRODUCTION") == "true",
            api_override: if dev_mode { nonempty(env("MIDTRANS_API_URL")).map(|u| u.trim_end_matches('/').to_string()) } else { None },
        });
        let smtp = nonempty(env("SMTP_HOST")).map(|host| SmtpConfig {
            host,
            port: env_num("SMTP_PORT", 587u16),
            user: env("SMTP_USER"),
            pass: env("SMTP_PASS"),
            from: env_or("SMTP_FROM", "UGC Marketing <info@akbaralatas.com>"),
            reply_to: nonempty(env("MAIL_REPLY_TO")),
        });

        Ok(Self {
            port,
            database_url,
            cookie_secure: app_url.starts_with("https://"),
            app_url,
            static_dir: PathBuf::from(env_or("STATIC_DIR", "dist/client")),
            dev_mode,
            nexabot_key: env("NEXABOT_API_KEY"),
            nexabot_base: env_or("NEXABOT_BASE_URL", "https://nexabot.id").trim_end_matches('/').to_string(),
            llm,
            google,
            midtrans,
            payment_methods: active_payment_methods(&env("MIDTRANS_METODE_NONAKTIF")),
            member_secret: nonempty(env("MEMBER_SSO_SECRET")),
            member_area_url: nonempty(env("MEMBER_AREA_URL")).map(|u| u.trim_end_matches('/').to_string()),
            notify_email: nonempty(env("ADMIN_NOTIFY_EMAIL")),
            admin_emails: env("ADMIN_EMAILS").split(',').map(|e| e.trim().to_lowercase()).filter(|e| e.contains('@')).collect(),
            smtp,
            free_asset_images_per_day: env_num("FREE_ASSET_IMAGES_PER_DAY", 10i64),
            max_active_jobs: env_num("NEXABOT_MAX_ACTIVE_JOBS", 6i64),
        })
    }

    pub fn generate_enabled(&self) -> bool {
        !self.nexabot_key.is_empty()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn metode_bayar_sama_dengan_member_area() {
        let ids = |v: Vec<PaymentMethod>| v.iter().map(|m| m.id).collect::<Vec<_>>();
        assert_eq!(ids(active_payment_methods("")), vec!["qris", "bni", "bri", "mandiri", "permata", "cimb"]);
        assert_eq!(ids(active_payment_methods("none")).len(), 7);
        assert_eq!(ids(active_payment_methods(" BCA , cimb")), vec!["qris", "bni", "bri", "mandiri", "permata"]);
        assert_eq!(active_payment_methods("")[0].snap, "other_qris");
    }

    use super::chat_completions_url;

    #[test]
    fn llm_url_dirapikan() {
        assert_eq!(chat_completions_url("https://r.test/v1/"), "https://r.test/v1/chat/completions");
        assert_eq!(chat_completions_url("https://r.test"), "https://r.test/v1/chat/completions");
        assert_eq!(chat_completions_url("https://r.test/v1/chat/completions"), "https://r.test/v1/chat/completions");
        assert_eq!(chat_completions_url("r.test"), "");
    }
}
