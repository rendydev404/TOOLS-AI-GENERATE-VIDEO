//! Kirim email transaksi (terima kasih, lupa password, notifikasi admin) lewat SMTP yang sama dengan akbaralatas.com
//! (Resend SMTP, pengirim info@akbaralatas.com). Tampilan memakai design system UGC Marketing (meniru Google Flow):
//! latar hitam, kartu abu gelap bersudut 24px, garis tipis, tombol pil putih, font Google Sans, bobot 400/500.
//! Semua gaya inline + tabel supaya rapi di Gmail, Apple Mail, Outlook, dan HP. Tanpa SMTP_HOST, isi email ditulis ke log.
use crate::state::AppState;
use lettre::message::{header, Mailbox, MultiPart};
use lettre::transport::smtp::authentication::Credentials;
use lettre::{AsyncSmtpTransport, AsyncTransport, Message, Tokio1Executor};

pub const APP_NAME: &str = "UGC Marketing";

/// Isi email. Selain heading & lines, semua opsional.
#[derive(Default, Clone, Debug)]
pub struct Email {
    /// Label kecil di atas judul (mis. "Pembayaran berhasil"), tampil sebagai pil hijau.
    pub badge: String,
    pub heading: String,
    pub preheader: String,
    pub lines: Vec<String>,
    /// Rincian: (label, nilai).
    pub summary: Vec<(String, String)>,
    /// Tombol: (label, url). Tombol pertama = pil putih (utama), sisanya pil bergaris.
    pub buttons: Vec<(String, String)>,
    pub note: String,
    /// Logo (PNG). Kosong = diisi otomatis {APP_URL}/email/logo.png saat dikirim; tanpa itu tampil tanda huruf "U".
    pub logo_url: String,
}

// Token warna dari src/index.css (versi solid, karena warna transparan tidak konsisten di klien email).
const CANVAS: &str = "#000000";
const SURFACE: &str = "#161718";
const SUBTLE: &str = "#1F2021";
const LINE: &str = "#2C2D2F";
const STRONG: &str = "#45474A";
const INK: &str = "#FFFFFF";
const BODY: &str = "#C4C7CA";
const MUTED: &str = "#8E9196";
const ACCENT: &str = "#A8C7FA";
const SUCCESS: &str = "#6DD58C";
const FONT: &str = "'Google Sans','Google Sans Text',Roboto,-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif";

fn esc(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            _ => out.push(c),
        }
    }
    out
}

fn button_html(label: &str, url: &str, primary: bool) -> String {
    let (bg, color, border) = if primary { (INK, "#111111", INK) } else { (SURFACE, INK, STRONG) };
    format!(
        "<table role=\"presentation\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\" style=\"margin:0\"><tr><td bgcolor=\"{bg}\" style=\"border-radius:999px;background:{bg};border:1px solid {border}\">\
<a href=\"{url}\" target=\"_blank\" style=\"display:inline-block;padding:13px 26px;border-radius:999px;font-family:{FONT};font-size:15px;font-weight:500;line-height:20px;color:{color};text-decoration:none\">{label}</a></td></tr></table>",
        url = esc(url),
        label = esc(label),
    )
}

/// Teks polos + HTML dari isi email.
pub fn render(e: &Email) -> (String, String) {
    let mut text = Vec::new();
    if !e.badge.is_empty() {
        text.push(e.badge.clone());
    }
    text.push(e.heading.clone());
    text.push(String::new());
    text.extend(e.lines.iter().cloned());
    if !e.summary.is_empty() {
        text.push(String::new());
        text.extend(e.summary.iter().map(|(k, v)| format!("{k}: {v}")));
    }
    if !e.buttons.is_empty() {
        text.push(String::new());
        text.extend(e.buttons.iter().map(|(l, u)| format!("{l}: {u}")));
    }
    if !e.note.is_empty() {
        text.push(String::new());
        text.push(e.note.clone());
    }
    text.push(String::new());
    text.push(format!("— {APP_NAME}"));
    let text = text.join("\n");

    let p = |t: &str| format!("<p style=\"margin:0 0 14px;font-family:{FONT};font-size:15px;line-height:24px;color:{BODY}\">{}</p>", esc(t));
    let logo = if e.logo_url.is_empty() {
        format!("<td width=\"36\" height=\"36\" align=\"center\" bgcolor=\"{INK}\" style=\"width:36px;height:36px;border-radius:10px;background:{INK};font-family:{FONT};font-size:17px;font-weight:600;color:#111111\">U</td>")
    } else {
        format!("<td width=\"36\" style=\"width:36px\"><img src=\"{}\" width=\"36\" height=\"36\" alt=\"\" style=\"display:block;width:36px;height:36px;border:0;border-radius:10px\"></td>", esc(&e.logo_url))
    };
    let badge = if e.badge.is_empty() {
        String::new()
    } else {
        format!(
            "<table role=\"presentation\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\" style=\"margin:0 0 20px\"><tr><td bgcolor=\"#13261A\" style=\"border-radius:999px;background:#13261A;padding:6px 12px 6px 10px;font-family:{FONT};font-size:12.5px;line-height:16px;font-weight:500;color:{SUCCESS}\">\
<span style=\"display:inline-block;width:7px;height:7px;border-radius:7px;background:{SUCCESS};margin-right:7px;vertical-align:1px\"></span>{}</td></tr></table>",
            esc(&e.badge)
        )
    };
    let summary = if e.summary.is_empty() {
        String::new()
    } else {
        let rows: String = e
            .summary
            .iter()
            .enumerate()
            .map(|(i, (k, v))| {
                let top = if i > 0 { format!("border-top:1px solid {LINE};") } else { String::new() };
                format!(
                    "<tr><td style=\"padding:10px 0;{top}font-family:{FONT};font-size:14px;line-height:20px;color:{MUTED}\">{}</td>\
<td align=\"right\" style=\"padding:10px 0;{top}font-family:{FONT};font-size:14px;line-height:20px;font-weight:500;color:{INK}\">{}</td></tr>",
                    esc(k),
                    esc(v)
                )
            })
            .collect();
        format!(
            "<tr><td class=\"px\" style=\"padding:6px 36px 4px\"><table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\" bgcolor=\"{SUBTLE}\" style=\"background:{SUBTLE};border-radius:16px\"><tr><td style=\"padding:8px 20px\">\
<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\">{rows}</table></td></tr></table></td></tr>"
        )
    };
    let buttons = if e.buttons.is_empty() {
        String::new()
    } else {
        let list: String = e
            .buttons
            .iter()
            .enumerate()
            .map(|(i, (l, u))| format!("<div style=\"margin:{} 0 0\">{}</div>", if i > 0 { "10px" } else { "0" }, button_html(l, u, i == 0)))
            .collect();
        format!("<tr><td class=\"px\" style=\"padding:18px 36px 8px\">{list}</td></tr>")
    };
    let fallback = if e.buttons.is_empty() {
        String::new()
    } else {
        let links = e
            .buttons
            .iter()
            .map(|(l, u)| format!("{}: <a href=\"{}\" style=\"color:{ACCENT};text-decoration:none;word-break:break-all\">{}</a>", esc(l), esc(u), esc(u)))
            .collect::<Vec<_>>()
            .join("<br>");
        format!("<tr><td class=\"px\" style=\"padding:20px 36px 0;font-family:{FONT};font-size:12px;line-height:18px;color:{MUTED}\">Tombol tidak bisa diklik? Buka tautan ini:<br>{links}</td></tr>")
    };
    let note = if e.note.is_empty() {
        String::new()
    } else {
        format!("<tr><td class=\"px\" style=\"padding:20px 36px 0\"><div style=\"height:1px;line-height:1px;font-size:0;background:{LINE}\">&nbsp;</div></td></tr>\
<tr><td class=\"px\" style=\"padding:16px 36px 0;font-family:{FONT};font-size:13px;line-height:20px;color:{MUTED}\">{}</td></tr>", esc(&e.note))
    };
    let pre = if e.preheader.is_empty() { e.lines.first().cloned().unwrap_or_else(|| e.heading.clone()) } else { e.preheader.clone() };
    let html = format!(
        "<!doctype html><html lang=\"id\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">\
<meta name=\"color-scheme\" content=\"dark\"><meta name=\"supported-color-schemes\" content=\"dark\"><title>{heading}</title>\
<link href=\"https://fonts.googleapis.com/css2?family=Google+Sans:wght@400;500&amp;display=swap\" rel=\"stylesheet\">\
<style>:root{{color-scheme:dark}}@media (max-width:600px){{.px{{padding-left:22px!important;padding-right:22px!important}}}}</style></head>\
<body bgcolor=\"{CANVAS}\" style=\"margin:0;padding:0;background:{CANVAS}\">\
<div style=\"display:none;max-height:0;overflow:hidden;opacity:0;color:{CANVAS}\">{pre}</div>\
<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\" bgcolor=\"{CANVAS}\" style=\"background:{CANVAS}\"><tr><td align=\"center\" style=\"padding:36px 12px 40px\">\
<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\" style=\"max-width:560px\">\
<tr><td style=\"padding:0 6px 20px\"><table role=\"presentation\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\"><tr>{logo}\
<td style=\"padding-left:12px;font-family:{FONT};font-size:17px;font-weight:500;letter-spacing:-.2px;color:{INK}\">{app}</td></tr></table></td></tr>\
<tr><td><table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\" bgcolor=\"{SURFACE}\" style=\"background:{SURFACE};border:1px solid {LINE};border-radius:24px\">\
<tr><td class=\"px\" style=\"padding:36px 36px 6px\">{badge}<h1 style=\"margin:0 0 14px;font-family:{FONT};font-size:26px;line-height:34px;font-weight:500;letter-spacing:-.3px;color:{INK}\">{heading}</h1>{lines}</td></tr>\
{summary}{buttons}{fallback}{note}<tr><td style=\"padding:0 0 32px\"></td></tr></table></td></tr>\
<tr><td style=\"padding:22px 6px 0;font-family:{FONT};font-size:12px;line-height:18px;color:{MUTED}\">&copy; {app} · akbaralatas.com</td></tr>\
</table></td></tr></table></body></html>",
        heading = esc(&e.heading),
        pre = esc(&pre),
        app = esc(APP_NAME),
        lines = e.lines.iter().map(|l| p(l)).collect::<String>(),
    );
    (text, html)
}

/// Kirim satu email. Gagal = dicatat di log (tidak menggagalkan proses pemanggil).
pub async fn send(state: &AppState, to: &str, subject: &str, email: &Email) -> bool {
    let mut email = email.clone();
    if email.logo_url.is_empty() && state.cfg.app_url.starts_with("https://") {
        email.logo_url = format!("{}/email/logo.png", state.cfg.app_url);
    }
    let (text, html) = render(&email);
    let Some(smtp) = state.cfg.smtp.clone() else {
        tracing::info!(to, subject, body = %text, "SMTP belum diisi: email tidak dikirim (isi di log)");
        return false;
    };
    let (Ok(from), Ok(to_addr)) = (smtp.from.parse::<Mailbox>(), to.parse::<Mailbox>()) else {
        tracing::error!(to, "alamat email tidak valid");
        return false;
    };
    let mut builder = Message::builder().from(from).to(to_addr).subject(subject);
    if let Some(reply) = smtp.reply_to.as_deref().and_then(|r| r.parse::<Mailbox>().ok()) {
        builder = builder.reply_to(reply);
    }
    let msg = match builder.header(header::MIME_VERSION_1_0).multipart(MultiPart::alternative_plain_html(text, html)) {
        Ok(m) => m,
        Err(err) => {
            tracing::error!(error = %err, "email tidak bisa disusun");
            return false;
        }
    };
    let transport = if smtp.port == 465 {
        AsyncSmtpTransport::<Tokio1Executor>::relay(&smtp.host)
    } else {
        AsyncSmtpTransport::<Tokio1Executor>::starttls_relay(&smtp.host)
    };
    let mailer = match transport {
        Ok(b) => b
            .port(smtp.port)
            .credentials(Credentials::new(smtp.user.clone(), smtp.pass.clone()))
            .timeout(Some(std::time::Duration::from_secs(20)))
            .build(),
        Err(err) => {
            tracing::error!(error = %err, "SMTP tidak bisa disiapkan");
            return false;
        }
    };
    match mailer.send(msg).await {
        Ok(_) => true,
        Err(err) => {
            tracing::error!(error = %err, to, subject, "gagal mengirim email");
            false
        }
    }
}

/// Kirim di latar belakang (tidak menahan respons ke pengguna).
pub fn send_bg(state: &AppState, to: String, subject: String, email: Email) {
    let state = state.clone();
    tokio::spawn(async move {
        send(&state, &to, &subject, &email).await;
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn email_dirender_dan_di_escape() {
        let e = Email {
            heading: "Pembayaran berhasil".into(),
            lines: vec!["Halo <Ani> & kawan".into()],
            summary: vec![("Total bayar".into(), "Rp79.000".into())],
            buttons: vec![("Mulai bikin video".into(), "https://ugc.test/buat?a=1&b=2".into())],
            note: "Catatan".into(),
            ..Default::default()
        };
        let (text, html) = render(&e);
        assert!(text.contains("Total bayar: Rp79.000"));
        assert!(text.contains("Mulai bikin video: https://ugc.test/buat?a=1&b=2"));
        assert!(html.contains("Halo &lt;Ani&gt; &amp; kawan"));
        assert!(html.contains("href=\"https://ugc.test/buat?a=1&amp;b=2\""));
        assert!(html.contains(">U</td>"), "tanpa logo: tanda huruf");
        assert!(!html.contains("<Ani>"));
    }
}
