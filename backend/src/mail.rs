//! Kirim email transaksi (lunas, lupa password, notifikasi admin) lewat SMTP — sama dengan akbaralatas.com
//! (Resend SMTP, pengirim info@akbaralatas.com). Tampilan HTML diadaptasi dari lib/mail.js Member Area:
//! putih, satu warna aksen, garis tipis, tabel + gaya inline supaya rapi di Gmail, Outlook, dan HP.
//! Tanpa SMTP_HOST, isi email ditulis ke log (untuk pengembangan).
use crate::state::AppState;
use lettre::message::{header, Mailbox, MultiPart};
use lettre::transport::smtp::authentication::Credentials;
use lettre::{AsyncSmtpTransport, AsyncTransport, Message, Tokio1Executor};

pub const APP_NAME: &str = "UGC Marketing";

/// Isi email. Selain heading & lines, semua opsional.
#[derive(Default, Clone, Debug)]
pub struct Email {
    pub heading: String,
    pub preheader: String,
    pub lines: Vec<String>,
    /// Rincian pesanan: (label, nilai).
    pub summary: Vec<(String, String)>,
    /// Tombol: (label, url). Tombol pertama tampil sebagai tombol utama.
    pub buttons: Vec<(String, String)>,
    pub note: String,
}

const BG: &str = "#F4F5F7";
const CARD: &str = "#FFFFFF";
const INK: &str = "#111827";
const BODY: &str = "#374151";
const MUTED: &str = "#6B7280";
const LINE: &str = "#E5E7EB";
const ACCENT: &str = "#1D4ED8";
const FONT: &str = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif";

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
    let style = if primary {
        format!("background:{ACCENT};border:1px solid {ACCENT};color:#ffffff")
    } else {
        format!("background:#ffffff;border:1px solid #D1D5DB;color:{INK}")
    };
    let cell_bg = if primary { ACCENT } else { "#ffffff" };
    format!(
        "<table role=\"presentation\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\" style=\"margin:0\"><tr><td style=\"border-radius:6px;background:{cell_bg}\">\
<a href=\"{url}\" target=\"_blank\" style=\"display:inline-block;padding:12px 20px;border-radius:6px;font-family:{FONT};font-size:15px;font-weight:600;line-height:20px;text-decoration:none;{style}\">{label}</a></td></tr></table>",
        url = esc(url),
        label = esc(label),
    )
}

/// Teks polos + HTML dari isi email.
pub fn render(e: &Email) -> (String, String) {
    let mut text = vec![e.heading.clone(), String::new()];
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

    let p = |t: &str| format!("<p style=\"margin:0 0 16px;font-family:{FONT};font-size:15px;line-height:24px;color:{BODY}\">{}</p>", esc(t));
    let divider = format!("<tr><td style=\"padding:0 32px\"><div style=\"height:1px;line-height:1px;font-size:0;background:{LINE}\">&nbsp;</div></td></tr>");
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
                    "<tr><td style=\"padding:8px 0;{top}font-family:{FONT};font-size:14px;line-height:20px;color:{MUTED}\">{}</td>\
<td align=\"right\" style=\"padding:8px 0;{top}font-family:{FONT};font-size:14px;line-height:20px;font-weight:500;color:{INK}\">{}</td></tr>",
                    esc(k),
                    esc(v)
                )
            })
            .collect();
        format!(
            "{divider}<tr><td style=\"padding:24px 32px\"><div style=\"margin:0 0 12px;font-family:{FONT};font-size:12px;font-weight:600;letter-spacing:.04em;text-transform:uppercase;color:{MUTED}\">Rincian pesanan</div>\
<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\">{rows}</table></td></tr>"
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
        let fallback: String = e
            .buttons
            .iter()
            .map(|(l, u)| format!("{}: <a href=\"{}\" style=\"color:{ACCENT};word-break:break-all\">{}</a>", esc(l), esc(u), esc(u)))
            .collect::<Vec<_>>()
            .join("<br>");
        format!(
            "{divider}<tr><td style=\"padding:24px 32px\">{list}</td></tr>\
{divider}<tr><td style=\"padding:20px 32px 28px;font-family:{FONT};font-size:12px;line-height:18px;color:{MUTED}\">Tombol tidak berfungsi? Salin tautan berikut ke browser:<br>{fallback}</td></tr>"
        )
    };
    let tail = if e.buttons.is_empty() { "<tr><td style=\"padding:0 0 16px\"></td></tr>" } else { "" };
    let note = if e.note.is_empty() { String::new() } else { format!("{}<br>", esc(&e.note)) };
    let pre = if e.preheader.is_empty() { e.lines.first().cloned().unwrap_or_else(|| e.heading.clone()) } else { e.preheader.clone() };
    let html = format!(
        "<!doctype html><html lang=\"id\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><meta name=\"color-scheme\" content=\"light\"><title>{heading}</title></head>\
<body style=\"margin:0;padding:0;background:{BG}\">\
<div style=\"display:none;max-height:0;overflow:hidden;opacity:0\">{pre}</div>\
<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\" style=\"background:{BG}\"><tr><td align=\"center\" style=\"padding:32px 12px\">\
<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\" style=\"max-width:560px\">\
<tr><td style=\"padding:0 4px 16px;font-family:{FONT};font-size:16px;font-weight:700;letter-spacing:-.2px;color:{INK}\">{app}</td></tr>\
<tr><td><table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\" style=\"background:{CARD};border:1px solid {LINE};border-radius:8px\">\
<tr><td style=\"padding:32px 32px 8px\"><h1 style=\"margin:0 0 16px;font-family:{FONT};font-size:22px;line-height:30px;font-weight:600;color:{INK}\">{heading}</h1>{lines}</td></tr>\
{summary}{buttons}{tail}</table></td></tr>\
<tr><td style=\"padding:20px 4px 0;font-family:{FONT};font-size:12px;line-height:18px;color:{MUTED}\">{note}&copy; {app} · akbaralatas.com</td></tr>\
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
    let (text, html) = render(email);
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
        assert!(html.contains("Rincian pesanan"));
        assert!(!html.contains("<Ani>"));
    }
}
