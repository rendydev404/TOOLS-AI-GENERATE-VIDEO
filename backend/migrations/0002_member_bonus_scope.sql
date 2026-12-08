-- Bonus pembeli Member Area diganti jadi 5 klip video + 5 gambar, dihitung terpisah.
-- scope NULL = kredit paket/admin yang bisa dipakai untuk apa saja; 'video' / 'image' = hanya untuk jenis itu.
ALTER TABLE credit_grants ADD COLUMN scope TEXT CHECK (scope IN ('video', 'image'));

-- Bonus lama (25 kredit bebas) → 5 klip video, dikurangi yang sudah terpakai.
UPDATE credit_grants
SET scope = 'video', amount = 5, remaining = GREATEST(0, 5 - (amount - remaining))
WHERE source = 'member_bonus';

ALTER TABLE credit_grants ADD CONSTRAINT credit_grants_member_scope CHECK (source <> 'member_bonus' OR scope IS NOT NULL);

DROP INDEX credit_grants_member_bonus_key;
CREATE UNIQUE INDEX credit_grants_member_bonus_key ON credit_grants (user_id, scope) WHERE source = 'member_bonus';

-- Pembeli lama juga dapat jatah 5 gambar.
WITH added AS (
    INSERT INTO credit_grants (user_id, source, scope, amount, remaining)
    SELECT user_id, 'member_bonus', 'image', 5, 5 FROM credit_grants WHERE source = 'member_bonus' AND scope = 'video'
    ON CONFLICT (user_id, scope) WHERE source = 'member_bonus' DO NOTHING
    RETURNING id, user_id
)
INSERT INTO credit_ledger (user_id, grant_id, delta, reason, ref, note)
SELECT user_id, id, 5, 'grant', 'member_bonus', 'Bonus pembeli Member Area (5 gambar)' FROM added;
