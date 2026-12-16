-- Paket mulai Rp25.000 (keputusan pemilik, 16 Des 2026). Tetap 3 paket dengan id yang sama, jadi pesanan lama tidak
-- terpengaruh (pesanan menyimpan kredit & harga saat dibeli). Harga per kredit makin murah di paket besar:
-- Coba Rp1.250, Laris Rp990, Juragan Rp830 per kredit.
INSERT INTO packages (id, name, credits, price_idr, days, highlight, tagline, active, sort) VALUES
    ('coba', 'Coba', 20, 25000, 30, FALSE, 'Cocok untuk mencoba', TRUE, 1),
    ('laris', 'Laris', 100, 99000, 30, TRUE, 'Paling banyak dipilih', TRUE, 2),
    ('juragan', 'Juragan', 300, 249000, 30, FALSE, 'Untuk jualan rutin tiap hari', TRUE, 3)
ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, credits = EXCLUDED.credits, price_idr = EXCLUDED.price_idr,
    days = EXCLUDED.days, highlight = EXCLUDED.highlight, tagline = EXCLUDED.tagline, active = EXCLUDED.active,
    sort = EXCLUDED.sort, updated_at = now();
