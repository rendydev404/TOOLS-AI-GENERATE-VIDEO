-- Skema awal UGC Marketing v2: akun, sesi, kredit, pesanan paket, dan job generate.
-- Kredit disimpan sebagai bilangan bulat (1 kredit = 1 adegan video).

CREATE TABLE users (
    id                BIGSERIAL PRIMARY KEY,
    email             TEXT        NOT NULL,
    name              TEXT        NOT NULL DEFAULT '',
    password_hash     TEXT,                       -- NULL = belum pernah set password (Google / SSO Member Area)
    google_sub        TEXT        UNIQUE,
    avatar_url        TEXT,
    member_area_buyer BOOLEAN     NOT NULL DEFAULT FALSE,
    member_checked_at TIMESTAMPTZ,
    is_admin          BOOLEAN     NOT NULL DEFAULT FALSE,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT users_email_len CHECK (char_length(email) BETWEEN 3 AND 254)
);
CREATE UNIQUE INDEX users_email_lower_key ON users (lower(email));

-- Token sesi disimpan sebagai hash SHA-256; cookie berisi token mentah.
CREATE TABLE sessions (
    token_hash BYTEA       PRIMARY KEY,
    user_id    BIGINT      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ NOT NULL,
    user_agent TEXT        NOT NULL DEFAULT '',
    ip         TEXT        NOT NULL DEFAULT ''
);
CREATE INDEX sessions_user_idx ON sessions (user_id);
CREATE INDEX sessions_expires_idx ON sessions (expires_at);

CREATE TABLE password_resets (
    token_hash BYTEA       PRIMARY KEY,
    user_id    BIGINT      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ NOT NULL,
    used_at    TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX password_resets_user_idx ON password_resets (user_id);

-- Tautan SSO dari Member Area hanya boleh dipakai sekali.
CREATE TABLE sso_nonces (
    nonce      TEXT        PRIMARY KEY,
    expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX sso_nonces_expires_idx ON sso_nonces (expires_at);

-- Pesanan paket kredit (Midtrans Snap).
CREATE TABLE orders (
    id           TEXT        PRIMARY KEY,
    user_id      BIGINT      NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
    package_id   TEXT        NOT NULL,
    credits      INTEGER     NOT NULL CHECK (credits > 0),
    amount_idr   INTEGER     NOT NULL CHECK (amount_idr > 0),
    status       TEXT        NOT NULL DEFAULT 'pending'
                 CHECK (status IN ('pending', 'paid', 'expired', 'failed', 'cancelled')),
    snap_token   TEXT,
    redirect_url TEXT,
    payment_type TEXT,
    paid_at      TIMESTAMPTZ,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX orders_user_idx ON orders (user_id, created_at DESC);
CREATE INDEX orders_paid_user_idx ON orders (user_id) WHERE status = 'paid';

-- Jatah kredit. Dipakai mulai dari yang paling cepat kedaluwarsa (bonus Member Area tidak kedaluwarsa).
CREATE TABLE credit_grants (
    id         BIGSERIAL   PRIMARY KEY,
    user_id    BIGINT      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    source     TEXT        NOT NULL CHECK (source IN ('member_bonus', 'package', 'admin')),
    package_id TEXT,
    order_id   TEXT        REFERENCES orders (id),
    amount     INTEGER     NOT NULL CHECK (amount > 0),
    remaining  INTEGER     NOT NULL CHECK (remaining >= 0 AND remaining <= amount),
    expires_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX credit_grants_member_bonus_key ON credit_grants (user_id) WHERE source = 'member_bonus';
CREATE UNIQUE INDEX credit_grants_order_key ON credit_grants (order_id) WHERE order_id IS NOT NULL;
CREATE INDEX credit_grants_active_idx ON credit_grants (user_id, expires_at) WHERE remaining > 0;

-- Riwayat setiap perubahan kredit (untuk ditampilkan & audit).
CREATE TABLE credit_ledger (
    id         BIGSERIAL   PRIMARY KEY,
    user_id    BIGINT      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    grant_id   BIGINT      REFERENCES credit_grants (id) ON DELETE SET NULL,
    delta      INTEGER     NOT NULL,
    reason     TEXT        NOT NULL CHECK (reason IN ('grant', 'spend', 'refund')),
    ref        TEXT        NOT NULL DEFAULT '',
    note       TEXT        NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX credit_ledger_user_idx ON credit_ledger (user_id, id DESC);
CREATE INDEX credit_ledger_ref_idx ON credit_ledger (ref) WHERE reason = 'spend';

-- Job generate di Nexabot. Pemilik dicatat supaya pengguna lain tidak bisa melihat/mengunduh hasilnya.
CREATE TABLE gen_jobs (
    id          BIGSERIAL   PRIMARY KEY,
    user_id     BIGINT      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    kind        TEXT        NOT NULL CHECK (kind IN ('video', 'image')),
    purpose     TEXT        NOT NULL DEFAULT '',
    engine      TEXT        NOT NULL,
    upstream_id TEXT        NOT NULL,
    credits     INTEGER     NOT NULL DEFAULT 0 CHECK (credits >= 0),
    state       TEXT        NOT NULL DEFAULT 'queued'
                CHECK (state IN ('queued', 'processing', 'done', 'failed')),
    error       TEXT,
    refunded    BOOLEAN     NOT NULL DEFAULT FALSE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    finished_at TIMESTAMPTZ,
    CONSTRAINT gen_jobs_upstream_key UNIQUE (engine, upstream_id)
);
CREATE INDEX gen_jobs_user_idx ON gen_jobs (user_id, created_at DESC);
CREATE INDEX gen_jobs_active_idx ON gen_jobs (user_id) WHERE state IN ('queued', 'processing');
