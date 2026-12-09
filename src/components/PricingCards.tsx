// Paket kredit di halaman Kredit. Tiap kartu hanya memuat yang membedakan paket (harga, jumlah kredit, harga per video,
// hemat berapa), sedangkan fitur yang sama untuk semua paket ditulis sekali di bawah kartu supaya mudah dibandingkan.
import { Check, Sparkles } from 'lucide-react';
import { formatRupiah, type Package } from '@/lib/session';

/** Fitur yang didapat semua paket (dulu diulang di tiap kartu). */
const INCLUDED = [
  'Naskah & prompt jualan tanpa batas',
  'Gambar karakter & produk gratis, pakai foto sendiri juga bisa',
  'Kredit bebas dipakai untuk video AI atau foto produk',
  'Gagal generate? Kredit balik otomatis',
];

export function PricingCards({
  packages,
  onSelect,
  busyId,
  sceneCredits = 1,
  photoCredits = 1,
}: {
  packages: Package[];
  onSelect: (pkg: Package) => void;
  busyId?: string | null;
  /** Kredit per video AI dan per foto produk (dari konfigurasi server). */
  sceneCredits?: number;
  photoCredits?: number;
}) {
  // Hemat dihitung dari harga per kredit paket termahal per kreditnya, dibulatkan ke bawah supaya tidak melebih-lebihkan.
  const maxPerCredit = Math.max(...packages.map((p) => p.priceIdr / Math.max(1, p.credits)));
  return (
    <div>
      <div className="grid gap-4 md:grid-cols-3">
        {packages.map((p) => {
          const videos = Math.floor(p.credits / Math.max(1, sceneCredits));
          const photos = Math.floor(p.credits / Math.max(1, photoCredits));
          const perVideo = Math.round(p.priceIdr / Math.max(1, videos) / 10) * 10;
          const save = Math.floor((1 - p.priceIdr / Math.max(1, p.credits) / maxPerCredit) * 100);
          return (
            <div
              key={p.id}
              className={`relative flex flex-col rounded-3xl border p-6 transition-colors ${
                p.highlight
                  ? 'border-[var(--accent-fg)] bg-[var(--bg-elevated)]'
                  : 'border-[var(--border-default)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)]'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-[16px] font-medium text-[var(--text-primary)]">{p.name}</div>
                  <div className="mt-0.5 text-[13px] text-[var(--text-tertiary)]">{p.tagline}</div>
                </div>
                {p.highlight && (
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--accent)] px-2.5 py-1 text-[12px] font-medium text-white">
                    <Sparkles size={12} /> Paling laris
                  </span>
                )}
              </div>

              <div className="mt-5 font-display text-[34px] font-medium leading-none tracking-tight text-[var(--text-primary)]">{formatRupiah(p.priceIdr)}</div>
              <div className="mt-2 text-[13px] text-[var(--text-tertiary)]">sekali bayar · berlaku {p.days} hari</div>

              <div className="mt-5 rounded-2xl bg-[var(--bg-subtle)] p-4">
                <div className="flex items-baseline gap-1.5">
                  <span className="font-display text-[26px] font-medium leading-none text-[var(--text-primary)]">{p.credits}</span>
                  <span className="text-[14px] text-[var(--text-secondary)]">kredit</span>
                </div>
                <div className="mt-1.5 text-[13.5px] leading-snug text-[var(--text-secondary)]">
                  = <b className="font-medium text-[var(--text-primary)]">{videos} video AI</b> atau {photos} foto produk
                </div>
                <div className="mt-3 flex min-h-[35px] flex-wrap items-center gap-2 border-t border-[var(--border-soft)] pt-3 text-[13px]">
                  <span className="text-[var(--text-secondary)]">
                    ±<span className="font-medium text-[var(--text-primary)]">{formatRupiah(perVideo)}</span> per video
                  </span>
                  {save >= 5 && (
                    <span className="rounded-full bg-[var(--success-soft)] px-2 py-0.5 text-[12px] font-medium text-[var(--success-fg)]">Hemat {save}%</span>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={() => onSelect(p)}
                disabled={Boolean(busyId)}
                className={`mt-6 inline-flex h-11 items-center justify-center rounded-full text-[14px] font-medium transition-colors focus-visible:outline-none focus-visible:shadow-[var(--focus-ring)] disabled:opacity-50 ${
                  p.highlight
                    ? 'bg-[var(--brand-primary)] text-[var(--text-on-brand)] hover:bg-[var(--brand-hover)]'
                    : 'border border-[var(--border-strong)] text-[var(--text-primary)] hover:bg-[var(--state-hover)]'
                }`}
              >
                {busyId === p.id ? 'Menyiapkan pembayaran…' : `Pilih ${p.name}`}
              </button>
            </div>
          );
        })}
      </div>

      <div className="mt-4 rounded-3xl border border-[var(--border-default)] p-5 md:px-6">
        <div className="text-[13.5px] font-medium text-[var(--text-primary)]">Semua paket sudah termasuk</div>
        <ul className="mt-3 grid gap-x-6 gap-y-2.5 text-[13.5px] text-[var(--text-secondary)] sm:grid-cols-2">
          {INCLUDED.map((t) => (
            <li key={t} className="flex gap-2">
              <Check size={16} className="mt-0.5 shrink-0 text-[var(--success-fg)]" />
              <span>{t}</span>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-[12.5px] text-[var(--text-tertiary)]">1 video AI berdurasi 5–8 detik. Sambung beberapa video jadi iklan sepanjang yang kamu mau.</p>
      </div>
    </div>
  );
}
