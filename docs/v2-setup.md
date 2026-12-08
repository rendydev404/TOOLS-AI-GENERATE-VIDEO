# UGC Marketing v2: arsitektur & setup

## Ringkas

| Bagian | Teknologi | Lokasi |
| --- | --- | --- |
| Frontend | React 19.3 + TypeScript 7 + Vite | `src/` |
| Mesin prompt (director) | TypeScript, satu sumber | `shared/` |
| Server | Rust (axum, sqlx, QuickJS) | `backend/` |
| Database | PostgreSQL | migrasi otomatis: `backend/migrations/` |
| Generate video/foto | Nexabot API | `backend/src/nexabot.rs` |
| Pembayaran | Midtrans Snap | `backend/src/payments.rs` |

Mesin director TypeScript dibundel ke `backend/js/director-core.js` (`npm run build:core`) dan dijalankan server
Rust lewat QuickJS untuk bagian AI (enrich & variasi). Aturan prompt cukup ditulis sekali.

## Aturan bisnis

- **Akses alat** (prompt & generate): pembeli Member Area, atau pernah membeli paket apa pun.
- **Kredit**: 1 kredit = 1 adegan video. Foto produk = 1 kredit. Gambar bahan video gratis s/d 10/hari.
- **Paket** (berlaku 30 hari, bukan langganan otomatis): Coba 60 kredit Rp79.000 · Laris 150 kredit Rp149.000 · Juragan 350 kredit Rp299.000 (Coba sengaja sama dengan harga UGC Marketing di Member Area, Rp79.000, tapi isinya ±12 video).
- **Pembeli Member Area**: bonus sekali 5 klip video + 5 gambar (dihitung terpisah, tanpa kedaluwarsa). Habis = tetap bisa susun prompt; generate lagi harus beli paket.
- **Generate gagal** (di Nexabot atau saat kirim) = kredit dikembalikan otomatis.
- File kode alat (chunk `tool-*`) hanya dikirim server ke pengguna yang punya akses.

## Jalankan lokal

```powershell
npm install
npm run dev        # Vite (5173) + server Rust (8787, butuh DATABASE_URL di .env)
npm test           # vitest
npm run test:server  # cargo test
```

Windows (toolchain GNU): MinGW harus di folder tanpa spasi (`D:\mingw64`), lihat `.cargo/config.toml`.
`DEV_MODE=true` membuat tombol "Bayar (uji)" saat Midtrans belum diisi. Jangan aktif di produksi.

## Checklist produksi (VPS 3)

> PENTING: workflow `.github/workflows/deploy.yml` men-deploy otomatis setiap push ke `main`.
> Server Rust butuh PostgreSQL + `DATABASE_URL`. Siapkan semua langkah di bawah SEBELUM push, atau situs mati.

1. **PostgreSQL** di VPS 3 (mis. `docker-compose.yml` repo ini, atau database Coolify). Isi `DATABASE_URL`.
2. **Env server** (lihat `.env.example`): `APP_URL` (domain publik), `NEXABOT_API_KEY`, `AI_*`, `MEMBER_SSO_SECRET`.
3. **Google OAuth**: Google Cloud Console -> APIs & Services -> Credentials -> Create OAuth client ID (Web application).
   Authorized JavaScript origins: `https://studioflow.akbaralatas.com` (dan `http://localhost:8787` untuk uji lokal).
   Authorized redirect URIs: `https://studioflow.akbaralatas.com/api/auth/google/callback` (dan `http://localhost:8787/api/auth/google/callback`).
   Isi `GOOGLE_CLIENT_ID` dan `GOOGLE_CLIENT_SECRET`. Tombol "Masuk/Daftar dengan Google" muncul otomatis setelah env terisi.
4. **Midtrans** (Core API, tampilan bayar sendiri seperti akbaralatas.com): isi `MIDTRANS_SERVER_KEY`,
   `MIDTRANS_SIGNATURE_KEY`, `MIDTRANS_IS_PRODUCTION=true` (kunci `Mid-server-…`). Di dashboard set Payment Notification URL
   `{APP_URL}/api/payments/midtrans/notify`. Satu akun Midtrans hanya punya satu Notification URL: kalau akun ini juga
   dipakai akbaralatas.com, notifikasi pesanan `UGC-…` harus diteruskan ke URL ini (atau cukup andalkan pengecekan status
   otomatis saat halaman Kredit terbuka, yang sudah berjalan tiap ±8 detik).
   Uji dulu dengan `MIDTRANS_IS_PRODUCTION=false` (sandbox). Pakai akun Midtrans yang sama dengan akbaralatas.com.
   Metode yang tampil sama dengan Member Area (QRIS + VA BNI/BRI/Mandiri/Permata/CIMB); BCA disembunyikan sampai
   `MIDTRANS_METODE_NONAKTIF` diisi `none` (samakan nilainya dengan env Member Area).
5. **SMTP** untuk email lupa password (`SMTP_*`).
6. **Member Area** (repo PANDUAN-PRODUK-DIGITAL): isi `UGC_APP_URL={APP_URL}` dan `MEMBER_SSO_SECRET` (sama persis).
   Tanpa keduanya, tombol di Member Area tetap membuka tool lama.
7. Perbarui `/opt/studioflow/redeploy.sh` di VPS 3 supaya container dijalankan dengan env di atas dan terhubung ke Postgres.

## Dashboard admin

- Buka `{APP_URL}/admin`. Email di `ADMIN_EMAILS` otomatis jadi admin saat masuk; admin lain bisa ditandai dari halaman Pengguna.
- Akun admin pertama bisa dibuat otomatis: isi `ADMIN_INITIAL_PASSWORD` bersama `ADMIN_EMAILS`. Akun hanya dibuat kalau belum ada,
  password akun yang sudah ada tidak pernah ditimpa. Setelah masuk, ganti password lalu kosongkan `ADMIN_INITIAL_PASSWORD`.
- Fitur: ringkasan KPI (omzet, untung bersih, biaya AI, konversi, saldo Nexabot, pesanan & video macet), kelola pengguna
  (tambah/ubah/hapus, ban/unban, tambah/kurangi kredit), harga & paket dengan hitungan untung langsung, pesanan, dan log aktivitas.
- Paket kredit sekarang disimpan di tabel `packages` (bukan di kode). Asumsi biaya untuk hitungan untung ada di `app_settings` (key `pricing`).
- Akun yang di-ban langsung keluar dari semua perangkat dan tidak bisa masuk lagi (email, Google, maupun SSO Member Area).

## Email

- SMTP sama dengan akbaralatas.com (Resend, pengirim `info@akbaralatas.com`): `SMTP_HOST=smtp.resend.com`, `SMTP_PORT=465`,
  `SMTP_USER=resend`, `SMTP_PASS` (ambil dari env Coolify akbaralatas), `MAIL_REPLY_TO`, `ADMIN_NOTIFY_EMAIL`.
- Email yang dikirim: "Pembayaran berhasil" (pembeli, saat paket lunas), "Penjualan baru UGC" (admin), dan "Atur password"
  (lupa password, link 60 menit sekali pakai). Tanpa `SMTP_HOST`, isi email hanya dicatat di log.
