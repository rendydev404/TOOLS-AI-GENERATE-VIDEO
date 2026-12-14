// Kartu ajakan ke halaman affiliate (dipakai di Kredit & Pengaturan). Tidak tampil selama program ditutup admin.
import { Link } from 'react-router-dom';
import { ChevronRight, HandCoins } from 'lucide-react';
import { useSession } from '@/lib/session';

export const pct = (n: number) => `${n.toLocaleString('id-ID', { maximumFractionDigits: 2 })}%`;

export function AffiliateBanner() {
  const { config } = useSession();
  const rate = config?.affiliateRatePct;
  if (rate == null) return null;
  return (
    <Link
      to="/affiliate"
      className="flex items-center gap-3.5 rounded-2xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-5 transition-colors hover:bg-[var(--state-hover)]"
    >
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[var(--brand-soft)]">
        <HandCoins size={19} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15.5px] font-medium text-[var(--text-primary)]">Ajak teman, dapat komisi {pct(rate)}</span>
        <span className="mt-0.5 block text-[13.5px] text-[var(--text-secondary)]">Bagikan linkmu dan dapat bagian dari paket yang mereka beli.</span>
      </span>
      <ChevronRight size={18} className="shrink-0 text-[var(--text-tertiary)]" />
    </Link>
  );
}
