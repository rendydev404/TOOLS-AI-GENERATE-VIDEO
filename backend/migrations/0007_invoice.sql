-- Invoice pembelian: token acak per pesanan lunas untuk tautan /invoice/{id}?t=... (bisa dibuka dari email tanpa login).
ALTER TABLE orders ADD COLUMN invoice_token TEXT;
UPDATE orders SET invoice_token = replace(gen_random_uuid()::text, '-', '') WHERE status = 'paid' AND invoice_token IS NULL;
