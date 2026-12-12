-- Gambar kecil (JPEG ±10-25 KB) tiap video untuk halaman Proyek Saya, supaya daftar video tidak perlu mengunduh
-- videonya. Ikut terhapus bersama barisnya setelah 72 jam.
ALTER TABLE job_files ADD COLUMN thumb BYTEA;
ALTER TABLE job_files ALTER COLUMN thumb SET STORAGE EXTERNAL;
