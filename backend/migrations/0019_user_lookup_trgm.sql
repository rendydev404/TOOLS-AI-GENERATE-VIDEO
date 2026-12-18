-- Pencarian pengguna di admin (pemilih pengguna & daftar pengguna) memakai ILIKE '%kata%'.
-- Index trigram membuat pencarian "di tengah kata" tetap cepat walau penggunanya ribuan.
-- pg_trgm adalah ekstensi "trusted" (PG13+), jadi pemilik database boleh memasangnya.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX IF NOT EXISTS users_email_trgm_idx ON users USING gin (email gin_trgm_ops);
CREATE INDEX IF NOT EXISTS users_name_trgm_idx ON users USING gin (name gin_trgm_ops);
