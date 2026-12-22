-- Kredit dari produk "VideoJualan" di dalam paket akbaralatas.com (Member Area). member_ref = nomor baris pesanan di sana;
-- unik, jadi satu pembelian hanya bisa memberi kredit satu kali walau tombolnya dibuka berkali-kali.
ALTER TABLE credit_grants ADD COLUMN member_ref TEXT;
CREATE UNIQUE INDEX credit_grants_member_ref_key ON credit_grants (member_ref) WHERE member_ref IS NOT NULL;
