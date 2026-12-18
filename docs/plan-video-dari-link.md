# Rencana Fitur: Video dari Link Produk

Status: **rencana, belum dikerjakan** (12 Des 2026)

Pengguna cukup menempel link produk TikTok Shop atau Shopee. Sistem mengambil data produk, membuat **foto produk dulu**, lalu membuat **video UGC** dari foto itu.

---

## 1. Inti temuan dari kode yang ada

Alur "foto dulu, baru video" **sudah ada**:

- `buildVideoGenerationPlan` (`shared/generate-plan.ts`) membuat gambar aset dulu (avatar & produk, dengan foto acuan lewat SnapGen), lalu video per adegan (i2v) dari gambar itu.
- Template `ugc-affiliate` (Review UGC) sudah ada.
- Generate foto: `POST /api/generate/image` (SnapGen + foto acuan, 1 kredit, ±3–4 menit).
- Generate video: `POST /api/generate/video` (1 kredit per adegan).
- Perapian prompt oleh AI: `POST /api/director/enrich` (9Router, dijalankan lewat QuickJS dari `shared/`).
- Pengaman SSRF untuk mengambil link publik sudah ada di `backend/src/mcp.rs` (`fetch_reference`).
- Runner generate (aset → adegan) berjalan di browser, proyek disimpan di IndexedDB (`src/lib/storage.ts`).

Yang **belum ada**:

1. Mengambil data produk dari link marketplace.
2. Merapikan data itu jadi isian wizard (`Answers`).
3. Satu halaman sederhana yang menjalankan semuanya dengan sekali klik.

---

## 2. Alur pengguna

```
Tempel link
  → Ambil produk (judul, harga, foto toko, deskripsi)
  → Pilih foto acuan (1–3) + avatar + gaya
  → [Buat foto produk]  ← 1 kredit, ±3–4 menit
  → Cek foto → "Lanjut ke video"
  → [Buat video UGC]    ← 1 kredit per adegan
  → Video jadi (di halaman Proyek)
```

---

## 3. Fase 0 — Uji ambil data (gratis, ±½ hari)

Risiko terbesar: Shopee dan TikTok Shop punya proteksi anti-bot yang kuat.

- Uji 10–15 link asli dari laptop **dan** dari VPS 3:
  - Shopee: `shopee.co.id/...-i.{shop}.{item}`, link pendek `id.shp.ee/...`
  - TikTok Shop: `shop-id.tokopedia.com/view/product/{id}`, `vt.tokopedia.com/...`, `tiktok.com/view/product/{id}`, `vt.tiktok.com/...`
- Catat data yang berhasil didapat: tag OG, JSON-LD, JSON yang tertanam di HTML (judul, harga, gambar, deskripsi).
- Kalau diblokir, pilihannya layanan scraper berbayar (mis. Apify). **Tidak dipakai tanpa izin + perkiraan biaya.**
- Apa pun hasilnya, selalu ada **cadangan manual**: kalau link gagal, form terbuka dengan isian yang sudah didapat, dan pengguna cukup mengunggah foto produk.

Hasil Fase 0 menentukan cara ambil data: langsung (gratis) atau scraper berbayar.

---

## 4. Fase 1 — Backend (Rust)

Modul baru: `backend/src/product_link.rs`

### 4.1 `POST /api/link/resolve`

Request:

```json
{ "url": "https://id.shp.ee/abc123" }
```

Response:

```json
{
  "ok": true,
  "product": {
    "platform": "shopee",
    "itemId": "12345678",
    "url": "https://shopee.co.id/...",
    "title": "Serum Wajah Niacinamide 10% 30ml",
    "rawTitle": "READY COD TERMURAH Serum Wajah Niacinamide 10% ...",
    "price": 49000,
    "currency": "IDR",
    "shop": "Toko Glow",
    "images": ["/api/link/image?u=...", "..."],
    "answers": {
      "product": "Serum Niacinamide 10%",
      "category": "kecantikan",
      "advantages": ["Bikin wajah cerah", "Tekstur ringan", "Cepat meresap"],
      "cta": "Cek keranjang kuning ya",
      "productUse": "hold",
      "templateId": "ugc-affiliate"
    },
    "cached": false
  }
}
```

Aturan:

- **Daftar domain yang diizinkan saja**: shopee.co.id, shp.ee, id.shp.ee, tokopedia.com, shop-id.tokopedia.com, vt.tokopedia.com, tiktok.com, vt.tiktok.com.
- Redirect diikuti **manual** (maks 5 lompatan). Setiap lompatan dicek ulang dengan daftar domain + pengaman SSRF yang sudah ada (IP publik saja).
- Link diubah ke bentuk tetap `(platform, item_id)` sebagai kunci cache.
- Batas waktu ambil: 10 detik. Ukuran HTML maks 3 MB.
- Butuh login + akses (`has_access`). **Tidak memotong kredit.**

### 4.2 Parser per platform

- Sumber data berurutan: JSON yang tertanam → JSON-LD → tag OG/meta.
- Hasil: judul, harga, deskripsi (dipotong ≤1.500 karakter), gambar (maks 6), nama toko.
- Uji unit memakai file HTML contoh yang disimpan di `backend/tests/fixtures/`.

### 4.3 Perapian oleh AI (gratis untuk pengguna)

- Judul SEO yang panjang ("READY COD TERMURAH 2025 …") diringkas jadi: nama produk pendek (≤40 karakter), kategori, 3 keunggulan, CTA, jenis produk (dipegang / dipakai + bagian tubuh), template yang disarankan.
- Aturan prompt ditulis di `shared/link-director.ts` (`prepareLinkJson` / `finishLinkJson`), dijalankan di QuickJS seperti `enrich`.
- Cadangan offline (pembersihan teks biasa) kalau 9Router gagal.

### 4.4 Cache

Migrasi `0011_product_links.sql`:

```sql
CREATE TABLE product_links (
  id          BIGSERIAL PRIMARY KEY,
  platform    TEXT NOT NULL,
  item_id     TEXT NOT NULL,
  data        JSONB NOT NULL,
  fetched_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (platform, item_id)
);
```

- Berlaku 24 jam: link yang sama tidak diambil ulang.
- Query memakai kolom eksplisit dan kena index unik.

### 4.5 Proxy gambar `GET /api/link/image?u=...`

- Hanya untuk CDN marketplace (mis. `*.susercontent.com`, CDN TikTok/Tokopedia).
- Diperkecil ke ≤800 px, `Cache-Control: private, max-age=86400`.
- Diperlukan karena browser sering diblokir saat mengambil gambar marketplace langsung (hotlink / CORS).

### 4.6 Batas pemakaian

- 10 link per menit per pengguna (`state.limiter`).
- Maks 2 pengambilan bersamaan di server (semaphore), supaya hemat RAM/CPU VPS.

### 4.7 Kredit

Tidak ada jenis kredit baru:

- Foto produk: `/api/generate/image` = 1 kredit.
- Video: `/api/generate/video` = 1 kredit per adegan.
- Gagal = kredit kembali otomatis (mekanisme yang sudah ada).

---

## 5. Fase 2 — Frontend

Halaman baru `/dari-link` ("Video dari Link"), juga muncul sebagai kartu di halaman Mulai dan di menu.

1. **Tempel link → Ambil produk.**
   Muncul kartu produk: foto-foto toko (pilih 1–3 sebagai acuan), nama, harga, keunggulan (bisa diubah).
   Kalau gagal: pesan ramah + form manual (unggah foto + nama produk).
2. **Pilih avatar** (memakai pemilih avatar yang sudah ada di Mulai), gaya "Review UGC", durasi, rasio 9:16, suara.
   Biaya ditampilkan jelas, mis. *"1 kredit foto + 3 kredit video = 4 kredit, ±10 menit"*.
3. **Buat foto produk.**
   SnapGen membuat foto bersih dari foto toko: teks, label harga, dan watermark dihapus, produk tetap persis sama.
   Hasil disimpan sebagai `productPhotoId` (IndexedDB). Pengguna bisa "Buat ulang" (1 kredit) atau lanjut.
4. **Lanjut ke video.**
   Isian wizard (`Answers`) dibangun otomatis → `enrich` → rencana generate → Proyek baru → runner di halaman Proyek yang sudah ada (aset → adegan).

File yang disentuh (perkiraan):

- Baru: `src/pages/LinkPage.tsx`, `src/lib/productLink.ts`, `shared/link-director.ts`
- Diubah: `src/AppRoutes.tsx`, menu di `src/components/layout/`, kartu di `src/pages/MulaiPage.tsx`, `shared/core-entry.ts`

---

## 6. Fase 3 (nanti, opsional) — MCP

Tool MCP `buat_video_dari_link` supaya bisa dipakai dari ChatGPT / Claude / Gemini.
Untuk ini alur perlu dijalankan di server (worker + tabel status), karena sekarang runner-nya berjalan di browser.

---

## 7. Pengujian

- Uji unit parser (file HTML contoh), daftar domain, SSRF, redirect.
- Uji ujung ke ujung lokal dengan Nexabot dan SnapGen **tiruan** → tidak ada biaya.
- Ukur dan laporkan: waktu ambil link (pertama vs dari cache), ukuran respons, ukuran gambar proxy.
- Screenshot desktop (±1440 px) dan HP (±390 px) untuk setiap keadaan (kosong, memuat, berhasil, gagal, foto jadi, lanjut video) dikirim **sebelum push**.
- Generate asli (berbayar) hanya setelah izin + perkiraan biaya.

---

## 8. Risiko

| Risiko | Penanganan |
|---|---|
| Shopee/TikTok memblokir server | Fase 0 dulu; cadangan manual selalu ada; scraper berbayar hanya dengan izin |
| Struktur halaman marketplace berubah | Parser berlapis (JSON → JSON-LD → OG), log saat gagal, uji dengan file contoh |
| Foto toko penuh teks/harga/kolase | Langkah foto produk membersihkan; pengguna memilih foto acuan terbaik |
| SnapGen lambat (±3–4 menit) | Status progres jelas; berhenti setelah foto supaya bisa dicek |
| Hak cipta foto toko | Catatan di UI: gunakan link produk sendiri / produk affiliate |

---

## 9. Keputusan yang perlu dipilih (✅ = rekomendasi)

1. **Foto produk itu apa?**
   - ✅ Foto produk bersih dari foto toko. Avatar yang memegang produk dibuat di video.
   - Atau: langsung foto avatar memegang produk.
2. **Setelah foto jadi:**
   - ✅ Berhenti dulu untuk dicek, lalu klik "Lanjut ke video" (mencegah kredit video terbuang kalau produknya salah).
   - Atau: langsung lanjut otomatis.
3. **Cara ambil data:**
   - ✅ Coba langsung dulu (gratis, Fase 0). Scraper berbayar hanya kalau diblokir.
