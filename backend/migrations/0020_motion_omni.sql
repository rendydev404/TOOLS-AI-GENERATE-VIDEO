-- Motion Control lewat Omni (Nexabot r2v / SnapGen edit video): suara asli video referensi disimpan sementara
-- untuk ditempel ke hasil, lalu dihapus begitu video selesai diproses.
ALTER TABLE video_routes ADD COLUMN IF NOT EXISTS motion_audio BYTEA;
ALTER TABLE video_routes ALTER COLUMN motion_audio SET STORAGE EXTERNAL;
