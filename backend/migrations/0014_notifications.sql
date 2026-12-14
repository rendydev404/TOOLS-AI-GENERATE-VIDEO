-- Notifikasi di dalam aplikasi (lonceng). Dibuat server saat ada kejadian, dihapus otomatis setelah 90 hari.
CREATE TABLE notifications (
    id         BIGSERIAL   PRIMARY KEY,
    user_id    BIGINT      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    kind       TEXT        NOT NULL CHECK (kind IN ('commission', 'paid', 'rejected', 'request')),
    title      TEXT        NOT NULL,
    body       TEXT        NOT NULL DEFAULT '',
    link       TEXT        NOT NULL DEFAULT '',   -- alamat di dalam aplikasi, mis. /affiliate?bukti=12
    read_at    TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX notifications_user_idx ON notifications (user_id, id DESC);
CREATE INDEX notifications_unread_idx ON notifications (user_id) WHERE read_at IS NULL;

-- Mengirim notifikasi ke semua admin tanpa membaca seluruh tabel pengguna.
CREATE INDEX users_admin_idx ON users (id) WHERE is_admin;
