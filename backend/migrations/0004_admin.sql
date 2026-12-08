-- Dashboard admin: ban pengguna, paket & asumsi biaya diatur dari database, catatan aksi admin, dan indeks untuk KPI.

ALTER TABLE users
    ADD COLUMN banned_at     TIMESTAMPTZ,
    ADD COLUMN banned_reason TEXT;
CREATE INDEX users_created_idx ON users (created_at);

-- Paket kredit (sebelumnya konstanta di kode). Pesanan menyimpan kredit & harga saat dibeli, jadi mengubah paket
-- tidak mengubah pesanan yang sudah ada.
CREATE TABLE packages (
    id         TEXT        PRIMARY KEY CHECK (id ~ '^[a-z0-9-]{2,30}$'),
    name       TEXT        NOT NULL CHECK (char_length(name) BETWEEN 1 AND 40),
    credits    INTEGER     NOT NULL CHECK (credits BETWEEN 1 AND 100000),
    price_idr  INTEGER     NOT NULL CHECK (price_idr BETWEEN 1000 AND 100000000),
    days       INTEGER     NOT NULL CHECK (days BETWEEN 1 AND 3650),
    highlight  BOOLEAN     NOT NULL DEFAULT FALSE,
    tagline    TEXT        NOT NULL DEFAULT '',
    active     BOOLEAN     NOT NULL DEFAULT TRUE,
    sort       INTEGER     NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO packages (id, name, credits, price_idr, days, highlight, tagline, sort) VALUES
    ('coba', 'Coba', 60, 79000, 30, FALSE, 'Cocok untuk mencoba', 1),
    ('laris', 'Laris', 150, 149000, 30, TRUE, 'Paling banyak dipilih', 2),
    ('juragan', 'Juragan', 350, 299000, 30, FALSE, 'Untuk jualan rutin tiap hari', 3);

-- Pengaturan bebas (JSON). 'pricing' = asumsi biaya untuk hitungan untung di dashboard.
CREATE TABLE app_settings (
    key        TEXT        PRIMARY KEY,
    value      JSONB       NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE admin_audit (
    id         BIGSERIAL   PRIMARY KEY,
    admin_id   BIGINT      REFERENCES users (id) ON DELETE SET NULL,
    action     TEXT        NOT NULL,
    target     TEXT        NOT NULL DEFAULT '',
    detail     JSONB       NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX admin_audit_created_idx ON admin_audit (created_at DESC);

-- KPI per tanggal.
CREATE INDEX orders_paid_at_idx ON orders (paid_at) WHERE status = 'paid';
CREATE INDEX gen_jobs_created_idx ON gen_jobs (created_at);
