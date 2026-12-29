-- Video dari link punya subtitle yang menyatu dengan gambarnya. Versi tanpa subtitle dan waktu tiap katanya disimpan di
-- samping hasil jadinya, supaya di editor gaya dan isi subtitlenya masih bisa diubah. Ikut terhapus setelah 72 jam.
ALTER TABLE job_files ADD COLUMN clean BYTEA, ADD COLUMN subtitles JSONB;
ALTER TABLE job_files ALTER COLUMN clean SET STORAGE EXTERNAL;
-- Percobaan pertama juga membawanya: kalau ulangannya kalah bagus, percobaan pertama yang diberikan.
ALTER TABLE link_takes ADD COLUMN clean BYTEA, ADD COLUMN subtitles JSONB;
ALTER TABLE link_takes ALTER COLUMN clean SET STORAGE EXTERNAL;
