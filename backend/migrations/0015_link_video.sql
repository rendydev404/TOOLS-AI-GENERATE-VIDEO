-- Video dari link produk: satu baris per produk yang ditempel. Naskah disetujui dulu sebelum kredit dipakai.
CREATE TABLE link_projects (
    id           BIGSERIAL   PRIMARY KEY,
    user_id      BIGINT      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    source_url   TEXT        NOT NULL DEFAULT '',   -- '' = diisi sendiri tanpa link
    marketplace  TEXT        NOT NULL CHECK (marketplace IN ('tiktok', 'shopee')),
    product      JSONB       NOT NULL,              -- { title, description, note }
    settings     JSONB       NOT NULL,              -- { voice: auto|female|male, style }
    script       JSONB,
    script_count INTEGER     NOT NULL DEFAULT 0,    -- berapa kali AI menulis naskah (dibatasi)
    status       TEXT        NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'writing')),
    error        TEXT,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX link_projects_user_idx ON link_projects (user_id, id DESC);
CREATE INDEX link_projects_updated_idx ON link_projects (updated_at);

-- Foto produk (dari toko atau unggahan). Ikut terhapus bersama produknya.
CREATE TABLE link_files (
    id         BIGSERIAL   PRIMARY KEY,
    project_id BIGINT      NOT NULL REFERENCES link_projects (id) ON DELETE CASCADE,
    origin     TEXT        NOT NULL CHECK (origin IN ('shop', 'upload')),
    mime       TEXT        NOT NULL,
    data       BYTEA       NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE link_files ALTER COLUMN data SET STORAGE EXTERNAL;
CREATE INDEX link_files_project_idx ON link_files (project_id, id);
