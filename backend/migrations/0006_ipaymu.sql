-- BCA Virtual Account lewat iPaymu (akun yang sama dengan akbaralatas.com).
-- gateway   = gerbang yang memproses pesanan. Untuk 'ipaymu', charge_id = nomor transaksi iPaymu (TransactionId).
ALTER TABLE orders
    ADD COLUMN gateway TEXT NOT NULL DEFAULT 'midtrans' CHECK (gateway IN ('midtrans', 'ipaymu'));
