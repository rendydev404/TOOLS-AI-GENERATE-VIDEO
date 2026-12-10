//! Invoice pembelian paket (desain "Klasik + stempel LUNAS" yang dipilih pengguna, 9 Des 2026).
//! GET /invoice/{id}?t=<token> -> halaman HTML siap cetak / simpan PDF. Token acak per pesanan (orders.invoice_token,
//! dibuat saat lunas) supaya tautan di email bisa dibuka tanpa login, tapi tidak bisa ditebak dari nomor pesanan.
use crate::config::find_method;
use crate::credits;
use crate::midtrans::PayInfo;
use crate::state::AppState;
use crate::util::ct_eq;
use axum::extract::{Path, Query, State};
use axum::http::{header, StatusCode};
use axum::response::{IntoResponse, Response};
use chrono::{DateTime, Datelike, Duration, Timelike, Utc};
use serde::Deserialize;

const BULAN: [&str; 12] = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];

fn wib(t: DateTime<Utc>) -> DateTime<Utc> {
    t + Duration::hours(7)
}
/// "9 Desember 2026"
pub fn tanggal(t: DateTime<Utc>) -> String {
    let d = wib(t);
    format!("{} {} {}", d.day(), BULAN[d.month0() as usize], d.year())
}
/// "9 Des 2026"
fn tanggal_pendek(t: DateTime<Utc>) -> String {
    let d = wib(t);
    format!("{} {} {}", d.day(), &BULAN[d.month0() as usize][..3], d.year())
}
/// "15.32 WIB"
pub fn jam(t: DateTime<Utc>) -> String {
    let d = wib(t);
    format!("{:02}.{:02} WIB", d.hour(), d.minute())
}

fn esc(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;").replace('\'', "&#39;")
}

pub fn rupiah(n: i64) -> String {
    let digits = n.abs().to_string();
    let mut out = String::new();
    for (i, c) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i) % 3 == 0 {
            out.push('.');
        }
        out.push(c);
    }
    format!("{}Rp{out}", if n < 0 { "-" } else { "" })
}

/// Alamat invoice (relatif). Dipakai halaman Kredit dan email (ditambah APP_URL).
pub fn path(order_id: &str, token: &str) -> String {
    format!("/invoice/{}?t={}", urlencoding::encode(order_id), urlencoding::encode(token))
}

/// Isi satu invoice.
pub struct Invoice {
    pub id: String,
    pub buyer_name: String,
    pub buyer_email: String,
    pub package_name: String,
    pub credits: i32,
    pub days: i64,
    pub amount: i64,
    pub method: String,
    pub reference: String,
    pub paid_at: DateTime<Utc>,
    pub expires_at: Option<DateTime<Utc>>,
}

type Row = (
    String,
    String,
    String,
    i32,
    i32,
    Option<String>,
    String,
    Option<String>,
    Option<sqlx::types::Json<PayInfo>>,
    Option<String>,
    Option<DateTime<Utc>>,
    Option<String>,
    String,
    String,
    Option<DateTime<Utc>>,
);

/// Ambil invoice pesanan yang LUNAS. `token` None = tanpa cek token (pemanggil sudah memeriksa pemiliknya).
pub async fn load(state: &AppState, order_id: &str, token: Option<&str>) -> Result<Option<Invoice>, sqlx::Error> {
    let row: Option<Row> = sqlx::query_as(
        "SELECT o.id, o.status, o.package_id, o.credits, o.amount_idr, o.pay_method, o.gateway, o.payment_type, o.pay_info, o.charge_id, \
                o.paid_at, o.invoice_token, u.name, u.email, g.expires_at \
         FROM orders o JOIN users u ON u.id = o.user_id LEFT JOIN credit_grants g ON g.order_id = o.id WHERE o.id = $1",
    )
    .bind(order_id)
    .fetch_optional(&state.db)
    .await?;
    let Some((id, status, package_id, credits_n, amount, pay_method, gateway, payment_type, pay_info, charge_id, paid_at, inv_token, name, email, expires_at)) = row
    else {
        return Ok(None);
    };
    let Some(paid_at) = paid_at.filter(|_| status == "paid") else { return Ok(None) };
    if let Some(t) = token {
        if !inv_token.as_deref().is_some_and(|saved| !t.is_empty() && ct_eq(saved, t)) {
            return Ok(None);
        }
    }
    let pkg = credits::find_package(&state.packages, &package_id);
    let days = expires_at.map(|e| ((e - paid_at).num_hours() as f64 / 24.0).round() as i64).unwrap_or_else(|| pkg.as_ref().map(|p| i64::from(p.days)).unwrap_or(30));
    let method = match payment_type.as_deref() {
        Some("test") => "Pesanan uji (tanpa pembayaran)".to_string(),
        Some("dev") => "Uji lokal".to_string(),
        _ => pay_method.as_deref().and_then(|m| find_method(m, &gateway)).map(|m| m.name.to_string()).unwrap_or_else(|| "-".into()),
    };
    let reference = pay_info.map(|p| p.0.trx).filter(|t| !t.is_empty()).or(charge_id).unwrap_or_else(|| "-".into());
    let buyer_name = if name.trim().is_empty() { email.split('@').next().unwrap_or("Pembeli").to_string() } else { name.trim().to_string() };
    Ok(Some(Invoice {
        id,
        buyer_name,
        buyer_email: email,
        package_name: format!("Paket {}", pkg.as_ref().map(|p| p.name.as_str()).unwrap_or(&package_id)),
        credits: credits_n,
        days,
        amount: i64::from(amount),
        method,
        reference,
        paid_at,
        expires_at,
    }))
}

const LOGO: &str = r##"<svg width="40" height="40" viewBox="0 0 40 40" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M14 13v-2a6 6 0 0 1 12 0v2" fill="none" stroke="#0f0f0f" stroke-width="3" stroke-linecap="round"/><path d="M7 13h26l-2.2 21.5a3 3 0 0 1-3 2.5H12.2a3 3 0 0 1-3-2.5z" fill="#ff0000"/><path d="M17 20.5v9l8-4.5z" fill="#fff"/><circle cx="31" cy="11" r="4.2" fill="#0f0f0f"/><path d="M29.3 11l1.2 1.2 2.2-2.4" fill="none" stroke="#fff" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>"##;

const CSS: &str = r#"
*{box-sizing:border-box}html{-webkit-print-color-adjust:exact;print-color-adjust:exact;-webkit-text-size-adjust:100%}
body{margin:0;background:#f1f3f8;color:#1b1d24;font:14px/1.55 "Google Sans Text","Google Sans",Roboto,system-ui,-apple-system,"Segoe UI",sans-serif;-webkit-font-smoothing:antialiased}
.mono{font-family:"Google Sans Code",ui-monospace,Menlo,Consolas,monospace}
.bar{max-width:820px;margin:24px auto 0;padding:0 4px;display:flex;justify-content:space-between;align-items:center;gap:12px}
.bar a,.bar button{display:inline-flex;align-items:center;gap:8px;height:40px;padding:0 18px;border-radius:999px;font:500 14px "Google Sans",system-ui,sans-serif;text-decoration:none;cursor:pointer}
.bar a{color:#1b1d24;border:1px solid #d8dce6;background:#fff}
.bar button{border:0;background:#1b1d24;color:#fff}
.bar a:hover{background:#f7f8fb}.bar button:hover{background:#2c2f39}
.bar svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.paper{position:relative;max-width:820px;margin:14px auto 40px;background:#fff;border-radius:16px;padding:0 0 40px;box-shadow:0 30px 60px -40px rgba(20,30,80,.35);overflow:hidden}
.strip{height:6px;background:#2b6ad2}
.inner{padding:44px 56px 0}
.top{display:flex;justify-content:space-between;gap:24px}
.brand{display:flex;gap:12px;align-items:center}
.brand b{display:block;font:600 19px/1.1 "Google Sans",sans-serif}
.brand span{display:block;font-size:12.5px;color:#6b6e78;margin-top:3px}
.from{text-align:right;font-size:13px;color:#5f616c;line-height:1.6}
.ttl{display:flex;justify-content:space-between;align-items:flex-end;margin-top:40px;padding-bottom:22px;border-bottom:2px solid #1b1d24}
.ttl h1{margin:0;font:600 40px/1 "Google Sans",sans-serif;letter-spacing:.06em;text-transform:uppercase}
.ttl .meta{text-align:right;font-size:13px;color:#5f616c;line-height:1.7}
.ttl .meta b{color:#1b1d24;font-weight:500}
.two{display:grid;grid-template-columns:1fr 1fr;gap:24px;margin-top:26px}
.lab{font-size:11px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:#2b6ad2;margin-bottom:8px}
.n{font:500 16px "Google Sans",sans-serif;overflow-wrap:anywhere}
.s{color:#5f616c;font-size:13.5px;overflow-wrap:anywhere}
.ok{color:#12805c}
table{width:100%;border-collapse:collapse;margin-top:30px}
th{background:#1b1d24;color:#fff;font-size:11px;letter-spacing:.07em;text-transform:uppercase;font-weight:500;text-align:left;padding:12px 16px}
th:first-child{border-radius:10px 0 0 10px}th:last-child{border-radius:0 10px 10px 0}
td{padding:18px 16px;border-bottom:1px solid #e6e8ef;vertical-align:top}
.r{text-align:right;white-space:nowrap}
td.no{color:#8a8d97}
.item{font:500 15px "Google Sans",sans-serif}
.ket{color:#6b6e78;font-size:13px;margin-top:3px}
.mob{display:none}
.bottom{display:grid;grid-template-columns:1fr 300px;gap:24px;margin-top:20px;align-items:start}
.stamp{display:flex;align-items:center;justify-content:center;min-height:130px}
.stamp i{font-style:normal;display:inline-block;padding:10px 24px;border:4px double #12805c;border-radius:10px;color:#12805c;font:600 30px/1 "Google Sans",sans-serif;letter-spacing:.18em;transform:rotate(-8deg);opacity:.9}
.rows div{display:flex;justify-content:space-between;gap:12px;padding:7px 0;font-size:13.5px;color:#5f616c}
.rows .t{margin-top:6px;padding:14px 16px;background:#eef3fd;border-radius:10px;color:#1b1d24;align-items:center}
.rows .t b{font:600 22px/1 "Google Sans",sans-serif;color:#1b4fae;white-space:nowrap}
.pay{margin-top:28px;padding:16px 18px;border:1px dashed #c9cfdc;border-radius:12px;display:grid;grid-template-columns:repeat(3,1fr);gap:16px;font-size:13.5px}
.pay .k{font-size:11.5px;color:#8a8d97;margin-bottom:3px}
.pay .v{overflow-wrap:anywhere}
.foot{margin-top:30px;text-align:center;font-size:12px;color:#8a8d97}
@media (max-width:640px){.bar{margin:12px auto 0;padding:0 12px}.paper{margin:10px 0 0;border-radius:0}.inner{padding:28px 22px 0}.top,.ttl{flex-direction:column;align-items:flex-start}.from,.ttl .meta{text-align:left}.ttl h1{font-size:32px}.two,.bottom,.pay{grid-template-columns:1fr}.stamp{min-height:90px}th.q,th.p,td.q,td.p,th.no,td.no{display:none}.mob{display:block;margin-top:6px;font-size:13px;color:#5f616c}}
@page{size:A4;margin:0}
@media print{body{background:#fff}.bar{display:none}.paper{margin:0;border-radius:0;box-shadow:none;max-width:none}}
"#;

pub fn render(inv: &Invoice, app_url: &str) -> String {
    let web = app_url.trim_start_matches("https://").trim_start_matches("http://");
    let harga = rupiah(inv.amount);
    let masa = match inv.expires_at {
        Some(e) => format!("{} kredit Video Jualan · berlaku {} hari ({} – {})", inv.credits, inv.days, tanggal_pendek(inv.paid_at), tanggal_pendek(e)),
        None => format!("{} kredit Video Jualan · berlaku {} hari", inv.credits, inv.days),
    };
    let dibayar = format!("{}, {}", tanggal(inv.paid_at), jam(inv.paid_at));
    format!(
        r#"<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>Invoice {id} · Video Jualan</title>
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Google+Sans:wght@400;500;600&family=Google+Sans+Text:wght@400;500;600&family=Google+Sans+Code:wght@400;500&display=swap">
<style>{css}</style></head><body>
<div class="bar">
  <a href="/kredit"><svg viewBox="0 0 24 24"><path d="M15 18l-6-6 6-6"/></svg>Ke halaman Kredit</a>
  <button type="button" onclick="window.print()"><svg viewBox="0 0 24 24"><path d="M12 4v11m0 0l-4-4m4 4l4-4M5 20h14"/></svg>Unduh PDF</button>
</div>
<div class="paper"><div class="strip"></div><div class="inner">
  <div class="top">
    <div class="brand">{logo}<div><b>Video Jualan</b><span>Ide konten, naskah &amp; video AI untuk jualan</span></div></div>
    <div class="from">{web}<br>info@akbaralatas.com</div>
  </div>
  <div class="ttl"><h1>Invoice</h1><div class="meta">No. <b class="mono">{id}</b><br>Tanggal <b>{tgl}</b></div></div>
  <div class="two">
    <div><div class="lab">Ditagihkan ke</div><div class="n">{nama}</div><div class="s">{email}</div></div>
    <div><div class="lab">Status pembayaran</div><div class="n ok">Lunas</div><div class="s">{dibayar}</div></div>
  </div>
  <table>
    <thead><tr><th class="no">No</th><th>Deskripsi</th><th class="r q">Jumlah</th><th class="r p">Harga</th><th class="r">Total</th></tr></thead>
    <tbody><tr><td class="mono no">01</td><td><div class="item">{paket}</div><div class="ket">{masa}</div><div class="mob">1 × {harga}</div></td><td class="r q">1</td><td class="r p">{harga}</td><td class="r">{harga}</td></tr></tbody>
  </table>
  <div class="bottom">
    <div class="stamp"><i>LUNAS</i></div>
    <div class="rows"><div><span>Subtotal</span><span>{harga}</span></div><div><span>Biaya layanan</span><span>Rp0</span></div><div class="t"><span>Total dibayar</span><b>{harga}</b></div></div>
  </div>
  <div class="pay"><div><div class="k">Metode pembayaran</div><div class="v">{metode}</div></div><div><div class="k">Dibayar pada</div><div class="v">{dibayar}</div></div><div><div class="k">Ref. transaksi</div><div class="v mono" style="font-size:12.5px">{ref_}</div></div></div>
  <div class="foot">Invoice ini dibuat otomatis oleh sistem dan sah tanpa tanda tangan. Pertanyaan? info@akbaralatas.com</div>
</div></div></body></html>"#,
        id = esc(&inv.id),
        css = CSS,
        logo = LOGO,
        web = esc(web),
        tgl = tanggal(inv.paid_at),
        nama = esc(&inv.buyer_name),
        email = esc(&inv.buyer_email),
        dibayar = dibayar,
        paket = esc(&inv.package_name),
        masa = esc(&masa),
        harga = harga,
        metode = esc(&inv.method),
        ref_ = esc(&inv.reference),
    )
}

// ---------------------------------------------------------------- admin: daftar & cari invoice

#[derive(Deserialize)]
pub struct AdminInvoiceQuery {
    #[serde(default)]
    q: String,
    page: Option<i64>,
}

const ADMIN_PAGE_SIZE: i64 = 20;

/// Pola ILIKE aman (escape % _ \), maksimal 80 karakter. Kosong = tanpa saring.
fn like_pattern(q: &str) -> String {
    let q: String = q.trim().chars().take(80).collect();
    if q.is_empty() {
        return String::new();
    }
    format!("%{}%", q.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_"))
}

type AdminRow = (String, DateTime<Utc>, String, i32, i32, Option<String>, String, Option<String>, Option<String>, String, String);

/// GET /api/admin/invoices?q=&page= : invoice semua pesanan lunas (terbaru dulu). Cari no. invoice, nama, atau email.
/// Jumlah & total nominal dihitung di database untuk hasil pencarian yang sama.
pub async fn admin_list(
    State(state): State<AppState>,
    _admin: crate::admin::AdminUser,
    Query(q): Query<AdminInvoiceQuery>,
) -> crate::error::ApiResult<axum::Json<serde_json::Value>> {
    let page = q.page.unwrap_or(1).clamp(1, 10_000);
    let pattern = like_pattern(&q.q);
    const WHERE: &str = "o.status = 'paid' AND ($1 = '' OR o.id ILIKE $1 OR u.email ILIKE $1 OR u.name ILIKE $1)";
    let rows: Vec<AdminRow> = sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "SELECT o.id, o.paid_at, o.package_id, o.credits, o.amount_idr, o.pay_method, o.gateway, o.payment_type, o.invoice_token, u.name, u.email          FROM orders o JOIN users u ON u.id = o.user_id WHERE {WHERE} AND o.paid_at IS NOT NULL          ORDER BY o.paid_at DESC, o.id DESC LIMIT $2 OFFSET $3"
    )))
    .bind(&pattern)
    .bind(ADMIN_PAGE_SIZE)
    .bind((page - 1) * ADMIN_PAGE_SIZE)
    .fetch_all(&state.db)
    .await?;
    let (total, revenue): (i64, i64) = sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "SELECT COUNT(*), COALESCE(SUM(o.amount_idr) FILTER (WHERE o.payment_type IS DISTINCT FROM 'test'), 0)::BIGINT          FROM orders o JOIN users u ON u.id = o.user_id WHERE {WHERE}"
    )))
    .bind(&pattern)
    .fetch_one(&state.db)
    .await?;
    let items: Vec<serde_json::Value> = rows
        .iter()
        .map(|r| {
            let pkg = credits::find_package(&state.packages, &r.2).map(|p| p.name).unwrap_or_else(|| r.2.clone());
            let method = match r.7.as_deref() {
                Some("test") => "Pesanan uji".to_string(),
                Some("dev") => "Uji lokal".to_string(),
                _ => r.5.as_deref().and_then(|m| find_method(m, &r.6)).map(|m| m.name.to_string()).unwrap_or_else(|| "-".into()),
            };
            serde_json::json!({
                "id": r.0,
                "paidAt": r.1,
                "packageName": pkg,
                "credits": r.3,
                "amountIdr": r.4,
                "method": method,
                "test": r.7.as_deref() == Some("test"),
                "buyerName": r.9,
                "email": r.10,
                "url": r.8.as_deref().map(|t| path(&r.0, t)),
            })
        })
        .collect();
    Ok(axum::Json(serde_json::json!({ "ok": true, "items": items, "total": total, "revenue": revenue, "page": page, "pageSize": ADMIN_PAGE_SIZE })))
}

fn not_found() -> Response {
    let html = r#"<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Invoice tidak ditemukan</title></head>
<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#000;color:#fff;font:15px/1.6 system-ui,sans-serif;text-align:center;padding:24px">
<div><h1 style="font-size:20px;font-weight:500;margin:0 0 6px">Invoice tidak ditemukan</h1><p style="margin:0 0 18px;color:#c4c7ca">Tautan sudah tidak berlaku atau pesanan belum lunas. Buka halaman Kredit untuk melihat semua invoice.</p>
<a href="/kredit" style="display:inline-block;padding:10px 20px;border-radius:999px;background:#fff;color:#111;text-decoration:none;font-weight:500">Ke halaman Kredit</a></div></body></html>"#;
    (StatusCode::NOT_FOUND, [(header::CONTENT_TYPE, "text/html; charset=utf-8"), (header::CACHE_CONTROL, "no-store")], html).into_response()
}

#[derive(Deserialize)]
pub struct InvoiceQuery {
    #[serde(default)]
    t: String,
}

pub async fn page(State(state): State<AppState>, Path(id): Path<String>, Query(q): Query<InvoiceQuery>) -> Response {
    if id.len() > 64 || q.t.is_empty() || q.t.len() > 128 {
        return not_found();
    }
    match load(&state, &id, Some(&q.t)).await {
        Ok(Some(inv)) => (
            [
                (header::CONTENT_TYPE, "text/html; charset=utf-8"),
                (header::CACHE_CONTROL, "private, no-store"),
                (header::HeaderName::from_static("x-robots-tag"), "noindex, nofollow"),
            ],
            render(&inv, &state.cfg.app_url),
        )
            .into_response(),
        Ok(None) => not_found(),
        Err(err) => {
            tracing::warn!(error = %err, "invoice gagal dimuat");
            (StatusCode::INTERNAL_SERVER_ERROR, "Invoice sedang tidak bisa dibuka. Coba lagi sebentar.").into_response()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn contoh() -> Invoice {
        let paid = DateTime::parse_from_rfc3339("2026-12-09T08:32:00Z").unwrap().with_timezone(&Utc);
        Invoice {
            id: "UGC-261209-A7F3C91E02".into(),
            buyer_name: "Rizky <Pratama>".into(),
            buyer_email: "rizky@contoh.com".into(),
            package_name: "Paket Laris".into(),
            credits: 150,
            days: 30,
            amount: 149_000,
            method: "GoPay".into(),
            reference: "c137d950-4c59".into(),
            paid_at: paid,
            expires_at: Some(paid + Duration::days(30)),
        }
    }

    #[test]
    fn pola_cari_aman() {
        assert_eq!(like_pattern("  "), "");
        assert_eq!(like_pattern("UGC-2612"), "%UGC-2612%");
        assert_eq!(like_pattern(r"50%_a\b"), r"%50\%\_a\\b%");
    }

    #[test]
    fn format_tanggal_rupiah() {
        let inv = contoh();
        assert_eq!(tanggal(inv.paid_at), "9 Desember 2026");
        assert_eq!(jam(inv.paid_at), "15.32 WIB");
        assert_eq!(rupiah(149_000), "Rp149.000");
        assert_eq!(rupiah(1_490_000), "Rp1.490.000");
        assert_eq!(path("UGC-1", "ab12"), "/invoice/UGC-1?t=ab12");
    }

    #[test]
    fn invoice_berisi_data_dan_aman() {
        let html = render(&contoh(), "https://studioflow.akbaralatas.com");
        assert!(html.contains("UGC-261209-A7F3C91E02") && html.contains("Rp149.000") && html.contains("LUNAS"));
        assert!(html.contains("150 kredit Video Jualan · berlaku 30 hari (9 Des 2026 – 8 Jan 2027)"));
        assert!(html.contains("studioflow.akbaralatas.com") && html.contains("GoPay") && html.contains("15.32 WIB"));
        // Nama pembeli di-escape
        assert!(html.contains("Rizky &lt;Pratama&gt;") && !html.contains("<Pratama>"));
        if let Ok(dir) = std::env::var("EMAIL_PREVIEW_DIR") {
            std::fs::write(format!("{dir}/invoice.html"), &html).unwrap();
        }
    }
}
