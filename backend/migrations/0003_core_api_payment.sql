-- Pembayaran lewat Midtrans Core API dengan tampilan bayar sendiri (sama dengan Member Area akbaralatas.com).
-- pay_method  = metode pilihan pembeli (qris, bni, bri, mandiri, permata, cimb, bca).
-- pay_info    = data yang ditampilkan: nomor VA / kode Mandiri / alamat gambar QRIS (hanya dibaca server), batas bayar.
-- charge_id   = order_id transaksi Midtrans yang sedang berlaku. Kode QRIS yang habis dibuat ulang sebagai "<id>-R<n>".
ALTER TABLE orders
    ADD COLUMN pay_method     TEXT,
    ADD COLUMN pay_info       JSONB,
    ADD COLUMN charge_id      TEXT,
    ADD COLUMN charge_attempt INTEGER NOT NULL DEFAULT 1 CHECK (charge_attempt >= 1);

-- Pengecekan berkala pesanan yang menunggu (akun Midtrans dipakai bersama akbaralatas.com, notifikasinya ke sana).
CREATE INDEX orders_pending_idx ON orders (created_at) WHERE status = 'pending';
