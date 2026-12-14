-- Video dari link produk, tahap foto & video. Setelah naskah disetujui: photos -> video -> kembali ke draft (selesai/gagal).
-- photos_wait = pembuat foto AI sedang mati, menunggu pengguna memilih (coba lagi, foto produk, gambar cepat, atau batal).
ALTER TABLE link_projects
    DROP CONSTRAINT link_projects_status_check,
    ADD CONSTRAINT link_projects_status_check CHECK (status IN ('draft', 'writing', 'photos', 'photos_wait', 'video')),
    ADD COLUMN job_id     BIGINT      REFERENCES gen_jobs (id) ON DELETE SET NULL, -- video terakhir produk ini (5 kredit)
    ADD COLUMN photo_mode TEXT        NOT NULL DEFAULT 'ai' CHECK (photo_mode IN ('ai', 'fast', 'product')),
    ADD COLUMN attempt    SMALLINT    NOT NULL DEFAULT 1,  -- 2 = diulang otomatis karena ucapannya bermasalah
    ADD COLUMN quality    JSONB,                           -- hasil cek ucapan video terakhir
    ADD COLUMN stage_at   TIMESTAMPTZ NOT NULL DEFAULT now();
CREATE INDEX link_projects_job_idx ON link_projects (job_id);
CREATE INDEX link_projects_running_idx ON link_projects (status, stage_at) WHERE status <> 'draft';

-- 'ai' = foto buatan AI untuk bahan video (tidak dihitung sebagai foto produk).
ALTER TABLE link_files
    DROP CONSTRAINT link_files_origin_check,
    ADD CONSTRAINT link_files_origin_check CHECK (origin IN ('shop', 'upload', 'ai'));

-- Video percobaan pertama, disimpan selama percobaan kedua berjalan. Yang terbaik dari keduanya yang diberikan.
CREATE TABLE link_takes (
    job_id  BIGINT           PRIMARY KEY REFERENCES gen_jobs (id) ON DELETE CASCADE,
    seconds DOUBLE PRECISION NOT NULL,
    quality JSONB            NOT NULL,
    data    BYTEA            NOT NULL
);
ALTER TABLE link_takes ALTER COLUMN data SET STORAGE EXTERNAL;

-- Batas tunggu video dihitung dari saat dikirim, bukan saat dipesan (foto AI bisa memakan beberapa menit lebih dulu).
ALTER TABLE video_routes ADD COLUMN started_at TIMESTAMPTZ;
