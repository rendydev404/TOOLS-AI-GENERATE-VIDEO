-- Sistem affiliate: pengguna membagikan tautan /r/{kode}, akun baru dari tautan itu tercatat miliknya, dan setiap
-- pembelian akun tersebut memberi komisi. Persentase & aturan diatur admin (app_settings 'affiliate').

CREATE TABLE affiliates (
    user_id      BIGINT       PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
    code         TEXT         NOT NULL UNIQUE CHECK (code ~ '^[a-z0-9]{4,20}$'),
    rate_pct     NUMERIC(5,2) CHECK (rate_pct > 0 AND rate_pct <= 90),   -- NULL = ikut persentase umum
    active       BOOLEAN      NOT NULL DEFAULT TRUE,
    clicks       BIGINT       NOT NULL DEFAULT 0,
    -- Rekening / e-wallet tujuan pencairan.
    bank_name    TEXT         NOT NULL DEFAULT '',
    bank_account TEXT         NOT NULL DEFAULT '',
    bank_holder  TEXT         NOT NULL DEFAULT '',
    created_at   TIMESTAMPTZ  NOT NULL DEFAULT now()
);
CREATE INDEX affiliates_created_idx ON affiliates (created_at DESC, user_id DESC);

-- Affiliate yang membawa akun ini. Diisi sekali saat akun dibuat, tidak pernah berubah.
ALTER TABLE users ADD COLUMN referred_by BIGINT REFERENCES affiliates (user_id) ON DELETE SET NULL;
CREATE INDEX users_referred_by_idx ON users (referred_by) WHERE referred_by IS NOT NULL;

-- Pencairan: rekening disalin saat diminta supaya riwayat tidak berubah bila affiliate mengganti rekening.
CREATE TABLE affiliate_payouts (
    id           BIGSERIAL   PRIMARY KEY,
    affiliate_id BIGINT      NOT NULL REFERENCES affiliates (user_id) ON DELETE RESTRICT,
    amount_idr   BIGINT      NOT NULL CHECK (amount_idr > 0),
    status       TEXT        NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'paid', 'rejected')),
    bank_name    TEXT        NOT NULL,
    bank_account TEXT        NOT NULL,
    bank_holder  TEXT        NOT NULL,
    note         TEXT        NOT NULL DEFAULT '',
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    processed_at TIMESTAMPTZ
);
CREATE INDEX affiliate_payouts_affiliate_idx ON affiliate_payouts (affiliate_id, id DESC);
-- Hanya satu permintaan yang menunggu per affiliate.
CREATE UNIQUE INDEX affiliate_payouts_requested_key ON affiliate_payouts (affiliate_id) WHERE status = 'requested';

-- Foto bukti transfer, wajib saat admin menandai pencairan sudah dibayar (status 'paid' selalu punya bukti).
-- Tabel terpisah supaya daftar pencairan tidak ikut membaca isi gambarnya.
CREATE TABLE affiliate_payout_proofs (
    payout_id  BIGINT      PRIMARY KEY REFERENCES affiliate_payouts (id) ON DELETE CASCADE,
    mime       TEXT        NOT NULL,
    data       BYTEA       NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- JPG/PNG sudah terkompresi: simpan apa adanya.
ALTER TABLE affiliate_payout_proofs ALTER COLUMN data SET STORAGE EXTERNAL;

-- Satu komisi per pesanan lunas. Persentase & nominal disimpan saat terjadi: mengubah pengaturan tidak mengubah komisi lama.
CREATE TABLE affiliate_commissions (
    id           BIGSERIAL    PRIMARY KEY,
    affiliate_id BIGINT       NOT NULL REFERENCES affiliates (user_id) ON DELETE RESTRICT,
    order_id     TEXT         NOT NULL UNIQUE REFERENCES orders (id) ON DELETE RESTRICT,
    rate_pct     NUMERIC(5,2) NOT NULL,
    amount_idr   INTEGER      NOT NULL CHECK (amount_idr > 0),
    available_at TIMESTAMPTZ  NOT NULL,                                   -- mulai bisa dicairkan
    payout_id    BIGINT       REFERENCES affiliate_payouts (id) ON DELETE RESTRICT,
    voided_at    TIMESTAMPTZ,                                             -- dibatalkan admin (refund / curang)
    void_reason  TEXT         NOT NULL DEFAULT '',
    created_at   TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CHECK (voided_at IS NULL OR payout_id IS NULL)
);
CREATE INDEX affiliate_commissions_affiliate_idx ON affiliate_commissions (affiliate_id, id DESC);
CREATE INDEX affiliate_commissions_payout_idx ON affiliate_commissions (payout_id) WHERE payout_id IS NOT NULL;
