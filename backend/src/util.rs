//! Utilitas kecil: token acak, hash, HMAC, base64url, IP klien, pembatas laju.
use axum::http::HeaderMap;
use base64::Engine;
use hmac::{Hmac, KeyInit, Mac};
use sha2::{Digest, Sha256, Sha512};
use std::collections::{HashMap, VecDeque};
use std::sync::Mutex;
use std::time::{Duration, Instant};

pub const B64URL: base64::engine::GeneralPurpose = base64::engine::general_purpose::URL_SAFE_NO_PAD;

/// Token acak 32 byte (256 bit) dalam base64url.
pub fn random_token() -> String {
    B64URL.encode(rand::random::<[u8; 32]>())
}

pub fn random_hex(bytes: usize) -> String {
    let mut out = String::with_capacity(bytes * 2);
    for _ in 0..bytes {
        out.push_str(&format!("{:02x}", rand::random::<u8>()));
    }
    out
}

pub fn sha256(data: &[u8]) -> Vec<u8> {
    Sha256::digest(data).to_vec()
}

pub fn sha512_hex(data: &[u8]) -> String {
    hex::encode(Sha512::digest(data))
}

pub fn hmac_sha256(key: &[u8], data: &[u8]) -> Vec<u8> {
    let mut mac = <Hmac<Sha256> as KeyInit>::new_from_slice(key).expect("HMAC menerima kunci berapa pun panjangnya");
    mac.update(data);
    mac.finalize().into_bytes().to_vec()
}

/// Bandingkan HMAC dengan waktu konstan.
pub fn hmac_verify(key: &[u8], data: &[u8], sig: &[u8]) -> bool {
    let mut mac = <Hmac<Sha256> as KeyInit>::new_from_slice(key).expect("HMAC menerima kunci berapa pun panjangnya");
    mac.update(data);
    mac.verify_slice(sig).is_ok()
}

/// Perbandingan string waktu-konstan (untuk tanda tangan heksadesimal).
pub fn ct_eq(a: &str, b: &str) -> bool {
    let (a, b) = (a.as_bytes(), b.as_bytes());
    if a.len() != b.len() {
        return false;
    }
    a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

/// IP klien. Di produksi aplikasi berada di belakang reverse proxy (Coolify/Traefik) yang mengisi X-Forwarded-For.
pub fn client_ip(headers: &HeaderMap) -> String {
    headers
        .get("x-forwarded-for")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.split(',').next())
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
        .or_else(|| headers.get("x-real-ip").and_then(|v| v.to_str().ok()).map(|v| v.trim().to_string()))
        .unwrap_or_else(|| "local".to_string())
}

pub fn user_agent(headers: &HeaderMap) -> String {
    headers
        .get(axum::http::header::USER_AGENT)
        .and_then(|v| v.to_str().ok())
        .map(|v| v.chars().take(200).collect())
        .unwrap_or_default()
}

pub fn normalize_email(raw: &str) -> Option<String> {
    let email = raw.trim().to_lowercase();
    let valid = email.len() <= 254
        && !email.contains(char::is_whitespace)
        && email
            .split_once('@')
            .map(|(local, domain)| !local.is_empty() && domain.contains('.') && !domain.starts_with('.') && !domain.ends_with('.'))
            .unwrap_or(false);
    valid.then_some(email)
}

/// Pembatas laju sederhana di memori: maksimal `limit` kejadian per `window` untuk setiap kunci.
pub struct RateLimiter {
    hits: Mutex<HashMap<String, VecDeque<Instant>>>,
}

impl RateLimiter {
    pub fn new() -> Self {
        Self { hits: Mutex::new(HashMap::new()) }
    }

    /// true = boleh lanjut.
    pub fn check(&self, key: &str, limit: usize, window: Duration) -> bool {
        let now = Instant::now();
        let mut map = self.hits.lock().unwrap_or_else(|e| e.into_inner());
        if map.len() > 50_000 {
            map.retain(|_, q| q.back().is_some_and(|t| now.duration_since(*t) < Duration::from_secs(3600)));
        }
        let q = map.entry(key.to_string()).or_default();
        while q.front().is_some_and(|t| now.duration_since(*t) >= window) {
            q.pop_front();
        }
        if q.len() >= limit {
            return false;
        }
        q.push_back(now);
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn email_divalidasi() {
        assert_eq!(normalize_email("  Budi@Mail.COM "), Some("budi@mail.com".into()));
        assert_eq!(normalize_email("budi@mail"), None);
        assert_eq!(normalize_email("bu di@mail.com"), None);
        assert_eq!(normalize_email("@mail.com"), None);
    }

    #[test]
    fn hmac_cocok() {
        let sig = hmac_sha256(b"k", b"data");
        assert!(hmac_verify(b"k", b"data", &sig));
        assert!(!hmac_verify(b"k", b"datA", &sig));
        assert!(ct_eq("abc", "abc"));
        assert!(!ct_eq("abc", "abd"));
    }

    #[test]
    fn limiter_membatasi() {
        let l = RateLimiter::new();
        assert!(l.check("a", 2, Duration::from_secs(60)));
        assert!(l.check("a", 2, Duration::from_secs(60)));
        assert!(!l.check("a", 2, Duration::from_secs(60)));
        assert!(l.check("b", 2, Duration::from_secs(60)));
        assert_eq!(random_token().len(), 43);
        assert_eq!(random_hex(4).len(), 8);
    }
}
