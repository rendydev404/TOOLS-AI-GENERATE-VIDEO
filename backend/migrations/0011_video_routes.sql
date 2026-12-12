-- Video dua penyedia: Nexabot Omni (utama) dan SnapGen Omni (cadangan). Satu baris per video: siapa yang sedang
-- mengerjakan, sudah berapa kali dicoba, dan foto acuannya (supaya bisa dikirim ulang ke penyedia lain; dikosongkan
-- begitu video selesai atau gagal).
CREATE TABLE video_routes (
    job_id          BIGINT      PRIMARY KEY REFERENCES gen_jobs (id) ON DELETE CASCADE,
    provider        TEXT        NOT NULL DEFAULT 'nexabot' CHECK (provider IN ('nexabot', 'snapgen')), -- penghasil video akhir
    nexabot_ref     TEXT,                              -- NULL = tidak sedang berjalan di Nexabot
    nexabot_at      TIMESTAMPTZ,
    nexabot_tries   SMALLINT    NOT NULL DEFAULT 0,
    snapgen_ref     TEXT,
    snapgen_at      TIMESTAMPTZ,
    snapgen_tries   SMALLINT    NOT NULL DEFAULT 0,
    snapgen_credits INTEGER     NOT NULL DEFAULT 0,    -- kredit SnapGen yang terpakai (untuk hitung biaya di admin)
    submitting_at   TIMESTAMPTZ,                       -- kunci: satu pengiriman dalam satu waktu
    last_error      TEXT,
    media           TEXT[]
);
-- Data URI foto tidak perlu dikompres lagi (JPEG/PNG sudah padat).
ALTER TABLE video_routes ALTER COLUMN media SET STORAGE EXTERNAL;

-- Video yang masih berjalan saat versi ini dipasang tetap dipantau, dan yang baru selesai tetap bisa diunduh.
INSERT INTO video_routes (job_id, nexabot_ref, nexabot_at, nexabot_tries)
SELECT id, upstream_id, created_at, 1 FROM gen_jobs
WHERE kind = 'video' AND engine = 'omni' AND state = 'processing' AND finished_at IS NULL
  AND upstream_id NOT LIKE 'pending-%' AND created_at > now() - interval '6 hours';
