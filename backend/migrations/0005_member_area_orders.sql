-- Pesanan lunas dicatat ke admin akbaralatas.com (POST /api/ugc/order). NULL = belum tercatat, dicoba ulang tiap 5 menit.
ALTER TABLE orders ADD COLUMN member_synced_at TIMESTAMPTZ;
CREATE INDEX orders_member_unsynced_idx ON orders (paid_at) WHERE status = 'paid' AND member_synced_at IS NULL;
