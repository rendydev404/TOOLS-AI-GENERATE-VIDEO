-- Detail tiap generate supaya admin bisa melihat apa yang dibuat pengguna (prompt, ukuran, durasi, dsb.).
-- prompt     = teks yang dikirim ke AI (NULL untuk job sebelum kolom ini ada).
-- params     = pengaturan generate: mode, aspect, durationS, resolution, refs (jumlah foto acuan).
-- result_url = tautan hasil dari Nexabot bila ada (foto); video diputar lewat proxy admin selama file masih ada.
ALTER TABLE gen_jobs
    ADD COLUMN prompt     TEXT,
    ADD COLUMN params     JSONB,
    ADD COLUMN result_url TEXT;

-- Daftar generate semua pengguna di dashboard admin (urut terbaru).
CREATE INDEX gen_jobs_recent_idx ON gen_jobs (id DESC);
