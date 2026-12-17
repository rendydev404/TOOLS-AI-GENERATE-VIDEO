-- Tambah penyedia video Josji (Weavy Kling Motion Control) & penyimpanan video referensi gerakan.
ALTER TABLE video_routes DROP CONSTRAINT IF EXISTS video_routes_provider_check;
ALTER TABLE video_routes ADD CONSTRAINT video_routes_provider_check CHECK (provider IN ('nexabot', 'snapgen', 'josji'));

ALTER TABLE video_routes
    ADD COLUMN IF NOT EXISTS josji_ref TEXT,
    ADD COLUMN IF NOT EXISTS josji_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS josji_tries SMALLINT NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS josji_model TEXT,
    ADD COLUMN IF NOT EXISTS motion_video TEXT;

ALTER TABLE video_routes ALTER COLUMN motion_video SET STORAGE EXTERNAL;
