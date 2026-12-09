-- Salinan file hasil generate (video & gambar) supaya admin bisa melihatnya walau file di Nexabot sudah dihapus
-- (video Omni hanya 30 menit). Disimpan 72 jam lalu dihapus otomatis oleh server (lihat files.rs).
CREATE TABLE job_files (
    job_id     BIGINT      PRIMARY KEY REFERENCES gen_jobs (id) ON DELETE CASCADE,
    mime       TEXT        NOT NULL,
    size       INTEGER     NOT NULL CHECK (size > 0),
    data       BYTEA       NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ NOT NULL
);
-- mp4/jpg/png sudah terkompresi: simpan apa adanya (tanpa kompresi TOAST) supaya potongan Range bisa dibaca
-- langsung tanpa membongkar seluruh file.
ALTER TABLE job_files ALTER COLUMN data SET STORAGE EXTERNAL;
CREATE INDEX job_files_expires_idx ON job_files (expires_at);
