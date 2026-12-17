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

/// Gerbang yang memproses satu metode bayar.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Gateway {
    Midtrans,
    Ipaymu,
}

impl Gateway {
    /// Nilai kolom orders.gateway.
    pub fn as_str(self) -> &'static str {
        match self {
            Gateway::Midtrans => "midtrans",
            Gateway::Ipaymu => "ipaymu",
        }
    }
}

/// Metode bayar yang didukung — sama dengan Member Area akbaralatas.com (lib/metode-bayar.js):
/// QRIS (bisa dipindai semua e-wallet & m-banking) dan Virtual Account bank. `snap` = kode `enabled_payments` di Snap,
/// `channel` = (paymentMethod, paymentChannel) Direct Payment iPaymu.
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PaymentMethod {
    pub id: &'static str,
    pub name: &'static str,
    #[serde(skip)]
    pub snap: &'static str,
    #[serde(skip)]
    pub gateway: Gateway,
    #[serde(skip)]
    pub channel: (&'static str, &'static str),
    /// iPaymu mewajibkan nomor HP: halaman Kredit menanyakan nomor WhatsApp pembeli sebelum membuat kode bayar.
    pub needs_phone: bool,
}

const fn midtrans(id: &'static str, name: &'static str, snap: &'static str) -> PaymentMethod {
    PaymentMethod { id, name, snap, gateway: Gateway::Midtrans, channel: ("", ""), needs_phone: false }
}

const fn ipaymu(id: &'static str, name: &'static str, method: &'static str, channel: &'static str) -> PaymentMethod {
    PaymentMethod { id, name, snap: "", gateway: Gateway::Ipaymu, channel: (method, channel), needs_phone: true }
}

pub const PAYMENT_METHODS: [PaymentMethod; 8] = [
    midtrans("qris", "QRIS", "other_qris"),
    // GoPay: di HP langsung membuka aplikasi Gojek/GoPay (deeplink), di laptop berupa kode QR. Kode berlaku 15 menit.
    midtrans("gopay", "GoPay", "gopay"),
    midtrans("bca", "BCA Virtual Account", "bca_va"),
    midtrans("bni", "BNI Virtual Account", "bni_va"),
    midtrans("bri", "BRI Virtual Account", "bri_va"),
    midtrans("mandiri", "Mandiri Bill Payment", "echannel"),
    midtrans("permata", "Permata Virtual Account", "permata_va"),
    midtrans("cimb", "CIMB Niaga Virtual Account", "cimb_va"),
];

/// Metode lewat iPaymu (akun yang sama dengan akbaralatas.com). Metode dengan id yang sama dengan Midtrans
/// menggantikan versi Midtrans-nya. Kanal e-wallet belum aktif di akun iPaymu (dicek 9 Des 2026); kalau sudah aktif,
/// cukup tambahkan di sini, mis. ipaymu("dana", "DANA", "ewallet", "dana").
pub const IPAYMU_METHODS: [PaymentMethod; 1] = [ipaymu("bca", "BCA Virtual Account", "va", "bca")];

/// Cari definisi metode dari kolom orders (pay_method + gateway).
pub fn find_method(id: &str, gateway: &str) -> Option<PaymentMethod> {
    let list: &[PaymentMethod] = if gateway == Gateway::Ipaymu.as_str() { &IPAYMU_METHODS } else { &PAYMENT_METHODS };
    list.iter().copied().find(|m| m.id == id)
}

/// Metode Midtrans yang tampil, dari env MIDTRANS_METODE_NONAKTIF (dipisah koma). Kosong = bawaan "bca" (belum aktif
/// di akun Midtrans, sama seperti Member Area); "none" = semua aktif.
pub fn active_payment_methods(disabled_env: &str) -> Vec<PaymentMethod> {
    let disabled: Vec<String> = if disabled_env.trim().is_empty() {
        vec!["bca".into()]
    } else {
        disabled_env.split(',').map(|x| x.trim().to_lowercase()).filter(|x| !x.is_empty() && x != "none").collect()
    };
    PAYMENT_METHODS.iter().copied().filter(|m| !disabled.iter().any(|d| d == m.id)).collect()
}

/// Daftar metode di popup bayar, urut seperti katalog Midtrans. Metode iPaymu menggantikan metode Midtrans ber-id sama
/// (BCA lewat iPaymu tetap tampil walau BCA Midtrans dinonaktifkan).
pub fn payment_methods(disabled_env: &str, midtrans_on: bool, ipaymu_on: bool) -> Vec<PaymentMethod> {
    let midtrans_list = if midtrans_on { active_payment_methods(disabled_env) } else { Vec::new() };
    let ipaymu_list: &[PaymentMethod] = if ipaymu_on { &IPAYMU_METHODS } else { &[] };
    let mut out: Vec<PaymentMethod> = PAYMENT_METHODS
        .iter()
        .filter_map(|m| ipaymu_list.iter().find(|i| i.id == m.id).or_else(|| midtrans_list.iter().find(|x| x.id == m.id)).copied())
        .collect();
    out.extend(ipaymu_list.iter().filter(|i| !PAYMENT_METHODS.iter().any(|m| m.id == i.id)).copied());
    out
}

#[derive(Clone, Debug)]
pub struct IpaymuConfig {
    pub va: String,
    pub api_key: String,
    pub production: bool,
    /// Khusus DEV_MODE: arahkan ke server iPaymu palsu untuk uji lokal (IPAYMU_API_URL).
    pub api_override: Option<String>,
}

impl IpaymuConfig {
    pub fn api_base(&self) -> &str {
        if let Some(url) = &self.api_override {
            return url;
        }
        if self.production {
            "https://my.ipaymu.com"
        } else {
            "https://sandbox.ipaymu.com"
        }
    }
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
    pub ipaymu: Option<IpaymuConfig>,
    /// Metode bayar yang ditampilkan di popup bayar (urut sesuai tampilan).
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
    /// Foto Produk lewat jalur cepat `mode: img` (tanpa foto acuan) selama /api/v1/image Nexabot macet (10 Des 2026).
    pub photo_fast_only: bool,
    /// SnapGenAI untuk gambar dengan foto acuan (Foto Produk, bahan video). Kosong = tidak dipakai.
    pub snapgen_key: String,
    pub snapgen_base: String,
    pub snapgen_model: String,
    /// Video Nexabot belum selesai setelah sekian detik = SnapGen ikut mengerjakan (normalnya 95% selesai < 80 dtk).
    pub video_stall_secs: i64,
    /// Josji Weavy Aggregator (server Python terpisah di VPS). Kosong = tidak dipakai.
    pub josji_base: String,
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
        let ipaymu = match (nonempty(env("IPAYMU_VA")), nonempty(env("IPAYMU_API_KEY"))) {
            (Some(va), Some(api_key)) => Some(IpaymuConfig {
                va,
                api_key,
                production: env("IPAYMU_PRODUCTION") == "true",
                api_override: if dev_mode { nonempty(env("IPAYMU_API_URL")).map(|u| u.trim_end_matches('/').to_string()) } else { None },
            }),
            _ => None,
        };
        // DEV_MODE tanpa Midtrans tetap menampilkan metode Midtrans (dibayar pura-pura).
        let payment_methods = payment_methods(&env("MIDTRANS_METODE_NONAKTIF"), midtrans.is_some() || dev_mode, ipaymu.is_some());
        let smtp = nonempty(env("SMTP_HOST")).map(|host| SmtpConfig {
            host,
            port: env_num("SMTP_PORT", 587u16),
            user: env("SMTP_USER"),
            pass: env("SMTP_PASS"),
            from: env_or("SMTP_FROM", "Video Jualan <info@akbaralatas.com>"),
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
            ipaymu,
            payment_methods,
            member_secret: nonempty(env("MEMBER_SSO_SECRET")),
            member_area_url: nonempty(env("MEMBER_AREA_URL")).map(|u| u.trim_end_matches('/').to_string()),
            notify_email: nonempty(env("ADMIN_NOTIFY_EMAIL")),
            admin_emails: env("ADMIN_EMAILS").split(',').map(|e| e.trim().to_lowercase()).filter(|e| e.contains('@')).collect(),
            smtp,
            free_asset_images_per_day: env_num("FREE_ASSET_IMAGES_PER_DAY", 10i64),
            max_active_jobs: env_num("NEXABOT_MAX_ACTIVE_JOBS", 6i64),
            photo_fast_only: !matches!(env("PHOTO_FAST_ONLY").to_lowercase().as_str(), "0" | "false" | "no" | "off"),
            snapgen_key: env("SNAPGEN_API_KEY"),
            snapgen_base: env_or("SNAPGEN_BASE_URL", "https://api.snapgen.ai").trim_end_matches('/').to_string(),
            snapgen_model: env_or("SNAPGEN_MODEL", "nano-banana-2.1"),
            video_stall_secs: env_or("VIDEO_STALL_SECS", "100").parse().unwrap_or(100).max(1),
            josji_base: env("JOSJI_BASE_URL").trim_end_matches('/').to_string(),
        })
    }

    pub fn generate_enabled(&self) -> bool {
        !self.nexabot_key.is_empty() || !self.josji_base.is_empty()
    }

    /// Ada gerbang pembayaran sungguhan (atau mode uji lokal).
    pub fn payments_enabled(&self) -> bool {
        self.midtrans.is_some() || self.ipaymu.is_some() || self.dev_mode
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn metode_bayar_sama_dengan_member_area() {
        let ids = |v: Vec<PaymentMethod>| v.iter().map(|m| m.id).collect::<Vec<_>>();
        assert_eq!(ids(active_payment_methods("")), vec!["qris", "gopay", "bni", "bri", "mandiri", "permata", "cimb"]);
        assert_eq!(ids(active_payment_methods("none")).len(), 8);
        assert_eq!(ids(active_payment_methods(" BCA , cimb, gopay")), vec!["qris", "bni", "bri", "mandiri", "permata"]);
        assert_eq!(active_payment_methods("")[0].snap, "other_qris");
    }

    #[test]
    fn bca_lewat_ipaymu_menggantikan_midtrans() {
        let ids = |v: &[PaymentMethod]| v.iter().map(|m| (m.id, m.gateway)).collect::<Vec<_>>();
        // Midtrans + iPaymu: BCA (iPaymu) tampil di urutan kedua walau BCA Midtrans nonaktif
        let both = payment_methods("", true, true);
        assert_eq!(both.iter().map(|m| m.id).collect::<Vec<_>>(), vec!["qris", "gopay", "bca", "bni", "bri", "mandiri", "permata", "cimb"]);
        assert_eq!(both[2].gateway, Gateway::Ipaymu);
        assert!(both[2].needs_phone && !both[0].needs_phone && !both[1].needs_phone);
        // BCA Midtrans diaktifkan pun tetap diganti iPaymu (tidak dobel)
        assert_eq!(payment_methods("none", true, true).iter().filter(|m| m.id == "bca").count(), 1);
        // Hanya iPaymu / hanya Midtrans
        assert_eq!(ids(&payment_methods("", false, true)), vec![("bca", Gateway::Ipaymu)]);
        assert_eq!(payment_methods("", true, false), active_payment_methods(""));
        assert_eq!(find_method("bca", "ipaymu").map(|m| m.channel), Some(("va", "bca")));
        assert_eq!(find_method("bca", "midtrans").map(|m| m.snap), Some("bca_va"));
        // Yang dikirim ke browser: id, name, needsPhone (tanpa kode gerbang)
        let v = serde_json::to_value(both[2]).unwrap();
        assert_eq!(v, serde_json::json!({ "id": "bca", "name": "BCA Virtual Account", "needsPhone": true }));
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
