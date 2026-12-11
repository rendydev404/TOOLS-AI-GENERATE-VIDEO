-- Koneksi AI agent (ChatGPT, Claude, dll.) lewat MCP di /mcp, dengan login OAuth 2.1 (PKCE + pendaftaran klien
-- otomatis). Semua token & kode disimpan sebagai hash SHA-256; yang mentah hanya dipegang aplikasi AI-nya.

-- Aplikasi AI yang mendaftar sendiri (RFC 7591). secret_hash NULL = klien publik (cukup PKCE).
CREATE TABLE oauth_clients (
    client_id     TEXT        PRIMARY KEY,
    secret_hash   BYTEA,
    name          TEXT        NOT NULL DEFAULT '',
    redirect_uris TEXT[]      NOT NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- Pertama kali diizinkan pengguna. Klien yang tidak pernah diizinkan dihapus setelah 7 hari.
    granted_at    TIMESTAMPTZ
);
CREATE INDEX oauth_clients_created_idx ON oauth_clients (created_at);

-- Izin yang diberikan pengguna ke satu aplikasi AI. Diputus dari halaman "Hubungkan AI" = hapus baris ini
-- (semua token ikut terhapus).
CREATE TABLE oauth_grants (
    id           BIGSERIAL   PRIMARY KEY,
    user_id      BIGINT      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    client_id    TEXT        NOT NULL REFERENCES oauth_clients (client_id) ON DELETE CASCADE,
    scope        TEXT        NOT NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_used_at TIMESTAMPTZ,
    CONSTRAINT oauth_grants_user_client_key UNIQUE (user_id, client_id)
);

-- Kode otorisasi sekali pakai (10 menit), terikat ke redirect_uri & PKCE code_challenge (S256).
CREATE TABLE oauth_codes (
    code_hash      BYTEA       PRIMARY KEY,
    grant_id       BIGINT      NOT NULL REFERENCES oauth_grants (id) ON DELETE CASCADE,
    redirect_uri   TEXT        NOT NULL,
    code_challenge TEXT        NOT NULL,
    expires_at     TIMESTAMPTZ NOT NULL
);
CREATE INDEX oauth_codes_expires_idx ON oauth_codes (expires_at);
CREATE INDEX oauth_codes_grant_idx ON oauth_codes (grant_id);

-- Access token (1 jam) & refresh token (90 hari sejak terakhir dipakai, diputar tiap refresh).
CREATE TABLE oauth_tokens (
    token_hash BYTEA       PRIMARY KEY,
    grant_id   BIGINT      NOT NULL REFERENCES oauth_grants (id) ON DELETE CASCADE,
    kind       TEXT        NOT NULL CHECK (kind IN ('access', 'refresh')),
    expires_at TIMESTAMPTZ NOT NULL,
    rotated_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX oauth_tokens_grant_idx ON oauth_tokens (grant_id);
CREATE INDEX oauth_tokens_expires_idx ON oauth_tokens (expires_at);

-- Tautan tonton/unduh video untuk dibagikan di chat AI (tanpa login). Dibuat saat pertama diminta.
ALTER TABLE gen_jobs ADD COLUMN share_token TEXT;
CREATE UNIQUE INDEX gen_jobs_share_token_key ON gen_jobs (share_token) WHERE share_token IS NOT NULL;
