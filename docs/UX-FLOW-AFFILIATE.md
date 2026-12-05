# Alur UX: Avatar & Produk Sendiri untuk Affiliate

Tujuan: affiliate bisa memakai **avatar sendiri** dan **foto produk sendiri**, termasuk produk yang **dipakai di badan**
(kaos, hijab, sepatu, dll.), lalu cukup **unggah 2 foto yang sama di Google Flow dan tempel prompt**.

Prinsip: satu layar = satu pertanyaan, maksimal 2–3 pilihan per baris keputusan (Hick), daftar jenis pakaian 9 item (Miller),
detail lanjutan disembunyikan (progressive disclosure). Bahasa sehari-hari, tanpa istilah teknis.

## Diagram alur

```
 [Buat Video] ─────────────────────────────────────────────────────────────────────────────┐
     │                                                                                      │
     ▼                                                                                      │
 LANGKAH 1 · Isi data                                                                       │
 ┌──────────────────────────────────────────────┐                                           │
 │ Nama produk  ................................ │                                           │
 │ Foto produk  [ + Unggah foto ]  (disarankan) │──(tidak ada foto)──► catatan "hanya mirip" │
 │ Produknya:  ( Dipegang/ditunjukkan | Dipakai )│                                           │
 │      └─ Dipakai ► Dipakai di mana? 9 chip     │                                           │
 │ Kelebihan (chip)                              │                                           │
 └──────────────────────────────────────────────┘                                           │
     │ Lanjut                                                                               │
     ▼                                                                                      │
 LANGKAH 2 · Gaya video & orangnya                                                          │
 ┌──────────────────────────────────────────────┐                                           │
 │ Cara jualan (3 kartu) · Gaya video (kartu)   │                                           │
 │ Siapa yang tampil?                           │                                           │
 │  ( Foto avatar sendiri | Karakter jadi | Tulis ciri )                                    │
 │     └─ Foto avatar ► [ + Unggah foto ] + Suara: Cewek / Cowok                             │
 └──────────────────────────────────────────────┘                                           │
     │ Lanjut                                                                               │
     ▼                                                                                      │
 LANGKAH 3 · Ukuran & buat ──► [Buat Panduan] ──► PANDUAN GOOGLE FLOW (proyek)              │
                                                     │                                      │
   1. Buka Google Flow                               │                                      │
   2. Unggah foto  ◄── thumbnail avatar + produk, tombol "Unduh foto" per foto              │
   3. Buat gambar {nama} memakai produk (hanya bila perlu, gratis)                           │
   4..n. Adegan: pilih gambar/foto tadi ► tempel prompt ► klik panah                         │
   Terakhir: Unduh & gabungkan ─────────────────────────────────────────────────────────────┘
```

## Layar

| Layar | Pertanyaan utama | Komponen baru |
|---|---|---|
| Langkah 1 | "Apa yang mau kamu iklankan?" | `PhotoPicker` (foto produk), segmen *Dipegang / Dipakai*, 9 chip bagian badan |
| Langkah 2 | "Siapa yang tampil?" | 3 pilihan sumber orang, `PhotoPicker` (avatar), segmen suara Cewek/Cowok |
| Panduan · Unggah foto | "Foto mana yang diunggah ke Flow?" | Thumbnail foto dari sistem + tombol **Unduh foto** (dipakai bila fotonya tidak ada di HP) |
| Panduan · Gambar memakai produk | "Bikin satu gambar acuan" | Prompt khusus: avatar memakai produk dari foto |
| Panduan · Adegan | "Tempel dan klik" | Bahan yang dipilih ditulis dengan nama yang sama dengan langkah unggah |

### Jenis "Dipakai di badan" (9)
Atasan (kaos, kemeja, jaket) · Bawahan (celana, rok) · Dress / gamis · Hijab · Topi · Sepatu / sandal · Tas · Jam tangan /
perhiasan · Kacamata.

### Kombinasi dan langkah Flow yang muncul

| Orangnya | Produk dipakai? | Langkah gambar | Bahan tiap adegan |
|---|---|---|---|
| Foto avatar | Tidak | — | foto avatar + foto produk |
| Foto avatar | Ya | gambar avatar memakai produk (dari 2 foto) | gambar tadi + foto produk |
| Karakter jadi / tulis ciri | Tidak | gambar karakter (seperti sekarang) | gambar karakter + foto produk |
| Karakter jadi / tulis ciri | Ya | gambar karakter memakai produk (dari foto produk) | gambar tadi + foto produk |

Gambar "memakai produk" dibuat **sekali**, lalu dipakai di semua adegan. Ini cara paling stabil agar warna, potongan, dan
sablon baju sama di setiap adegan.

## Kasus khusus

- **Foto belum diunggah**: alur tetap jalan. Produk = "dibuat AI, hanya mirip". Avatar foto tanpa foto → pilihan kembali ke Karakter jadi.
- **File bukan gambar / terlalu besar**: ditolak dengan pesan singkat. Foto otomatis diperkecil (sisi terpanjang 1600 px, JPEG),
  latar transparan PNG diisi putih.
- **Dibuka di perangkat lain**: foto disimpan di browser ini saja. Panduan menampilkan "Foto ada di perangkat tempat kamu membuat
  proyek. Pakai foto aslinya dari galeri."
- **Flow menolak foto wajah**: tips di langkah unggah: pakai foto avatar buatan AI atau wajah sendiri; hindari foto artis/orang lain.
- **Mode "Iklan ala TV"** (tanpa orang): pilihan avatar disembunyikan; produk dipakai tidak berlaku.
- **Konten biasa** (bukan iklan): pilihan jenis produk disembunyikan.
