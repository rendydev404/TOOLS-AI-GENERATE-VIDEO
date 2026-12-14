// Foto bukti transfer pencairan komisi. Dipakai affiliate (dashboardnya) dan admin (riwayat pencairan).
import { useEffect, useRef, useState } from 'react';
import { ExternalLink, X } from 'lucide-react';
import { API_BASE } from '@/lib/session';

export function ProofDialog({ payoutId, title, lines, onClose }: { payoutId: number; title: string; lines: string[]; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const src = `${API_BASE}/affiliate/payouts/${payoutId}/proof`;
  useEffect(() => ref.current?.showModal(), []);
  return (
    <dialog
      ref={ref}
      aria-label="Bukti transfer"
      onClose={onClose}
      onClick={(e) => e.target === e.currentTarget && onClose()}
      className="m-auto max-h-[calc(100dvh-24px)] w-[calc(100%-24px)] max-w-[440px] overflow-y-auto rounded-3xl border border-[var(--border-default)] bg-[var(--bg-elevated)] p-0 text-[var(--text-primary)] backdrop:bg-black/60"
    >
      <div className="p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="tnum text-[18px] font-medium">{title}</h2>
            {lines.filter(Boolean).map((l) => (
              <p key={l} className="mt-0.5 break-words text-[13.5px] text-[var(--text-secondary)]">
                {l}
              </p>
            ))}
          </div>
          <button type="button" onClick={onClose} aria-label="Tutup" className="rounded-full p-1.5 text-[var(--text-secondary)] hover:bg-[var(--state-hover)]">
            <X size={18} />
          </button>
        </div>
        {state === 'error' ? (
          <p className="mt-4 rounded-2xl bg-[var(--bg-muted)] px-4 py-10 text-center text-[13.5px] text-[var(--text-secondary)]">Foto bukti tidak bisa dimuat. Tutup lalu buka lagi.</p>
        ) : (
          <>
            <img
              src={src}
              alt="Foto bukti transfer"
              onLoad={() => setState('ready')}
              onError={() => setState('error')}
              className={`mt-4 max-h-[60dvh] w-full rounded-2xl bg-[var(--bg-muted)] object-contain ${state === 'loading' ? 'h-64 animate-pulse' : ''}`}
            />
            <a href={src} target="_blank" rel="noopener" className="mt-3 inline-flex items-center gap-1.5 text-[13.5px] font-medium text-[var(--accent-fg)] hover:underline">
              Buka ukuran penuh <ExternalLink size={14} />
            </a>
          </>
        )}
      </div>
    </dialog>
  );
}
