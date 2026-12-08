// Tiga paket kredit. Dipakai di landing page (tombol ke daftar) dan halaman Kredit (tombol beli).
import { Check, Sparkles } from 'lucide-react';
import { formatRupiah, type Package } from '@/lib/session';

// Bahasa jualan: 1 kredit = 1 video AI (±5–8 detik, satu adegan). Durasi tetap ditulis kecil supaya jujur.
const VIDEO_CREDITS = 1;
const PHOTO_CREDITS = 1; // 1 foto produk (menu Foto Produk) = 1 kredit

export function PricingCards({
  packages,
  onSelect,
  busyId,
  ctaLabel = 'Pilih paket',
}: {
  packages: Package[];
  onSelect: (pkg: Package) => void;
  busyId?: string | null;
  ctaLabel?: string;
}) {
  return (
    <div className="grid gap-4 md:grid-cols-3">
      {packages.map((p) => {
        const videos = Math.floor(p.credits / VIDEO_CREDITS);
        const perVideo = Math.round(p.priceIdr / videos / 10) * 10;
        return (
          <div
            key={p.id}
            className={`relative flex flex-col rounded-3xl border p-6 ${
              p.highlight ? 'border-[var(--accent-fg)] bg-[var(--bg-elevated)]' : 'border-[var(--border-default)] bg-[var(--bg-surface)]'
            }`}
          >
            {p.highlight && (
              <span className="absolute -top-3 left-6 inline-flex items-center gap-1 rounded-full bg-[var(--accent)] px-3 py-1 text-[12px] font-medium text-white">
                <Sparkles size={12} /> Paling laris
              </span>
            )}
            <div className="text-[15px] font-medium text-[var(--text-primary)]">{p.name}</div>
            <div className="mt-0.5 text-[13px] text-[var(--text-tertiary)]">{p.tagline}</div>
            <div className="mt-4 font-display text-[34px] font-medium leading-none text-[var(--text-primary)]">{formatRupiah(p.priceIdr)}</div>
            <div className="mt-1.5 text-[13px] text-[var(--text-secondary)]">
              {p.credits} kredit · berlaku {p.days} hari
            </div>
            <ul className="mt-5 flex-1 space-y-2.5 text-[14px] text-[var(--text-secondary)]">
              <li className="flex gap-2">
                <Check size={16} className="mt-0.5 shrink-0 text-[var(--success-fg)]" />
                <span>
                  Bikin sampai <b className="font-medium text-[var(--text-primary)]">{videos} video AI</b>, cuma ±{formatRupiah(perVideo)}/video
                  <span className="mt-0.5 block text-[12.5px] text-[var(--text-tertiary)]">5–8 detik per video, sambung jadi iklan sepanjang yang kamu mau</span>
                </span>
              </li>
              <li className="flex gap-2">
                <Check size={16} className="mt-0.5 shrink-0 text-[var(--success-fg)]" />
                <span>Naskah & prompt jualan tanpa batas</span>
              </li>
              <li className="flex gap-2">
                <Check size={16} className="mt-0.5 shrink-0 text-[var(--success-fg)]" />
                <span>Gambar karakter & produk gratis, pakai foto sendiri juga bisa</span>
              </li>
              <li className="flex gap-2">
                <Check size={16} className="mt-0.5 shrink-0 text-[var(--success-fg)]" />
                <span>
                  Bebas tukar jadi <b className="font-medium text-[var(--text-primary)]">{Math.floor(p.credits / PHOTO_CREDITS)} foto produk</b> ala studio
                </span>
              </li>
              <li className="flex gap-2">
                <Check size={16} className="mt-0.5 shrink-0 text-[var(--success-fg)]" />
                <span>Gagal generate? Kredit balik otomatis</span>
              </li>
            </ul>
            <button
              type="button"
              onClick={() => onSelect(p)}
              disabled={Boolean(busyId)}
              className={`mt-6 inline-flex h-11 items-center justify-center rounded-full text-[14px] font-medium transition-colors disabled:opacity-50 ${
                p.highlight
                  ? 'bg-[var(--brand-primary)] text-[#111] hover:bg-[var(--brand-hover)]'
                  : 'border border-[var(--border-strong)] text-[var(--text-primary)] hover:bg-[var(--state-hover)]'
              }`}
            >
              {busyId === p.id ? 'Menyiapkan pembayaran…' : ctaLabel}
            </button>
          </div>
        );
      })}
    </div>
  );
}
