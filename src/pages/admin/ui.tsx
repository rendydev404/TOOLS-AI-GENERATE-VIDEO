// Komponen kecil yang dipakai ulang di halaman admin (kartu, kartu KPI, modal, laci detail, isian, paginasi).
// Tombol, chip, tag, dan switch memakai primitif aplikasi (components/ui/Primitives).
import { useEffect, useRef, useState, type InputHTMLAttributes, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { Sparkline } from './charts';

export function Card({ title, action, children, className = '', pad = true }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string; pad?: boolean }) {
  return (
    <section className={`rounded-2xl border border-[var(--border-default)] bg-[var(--bg-surface)] ${pad ? 'p-5' : ''} ${className}`}>
      {(title || action) && (
        <div className={`flex items-center justify-between gap-3 ${pad ? 'mb-4' : 'px-5 pb-3 pt-5'}`}>
          {title && <h2 className="text-[15px] font-medium text-[var(--text-primary)]">{title}</h2>}
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

/** Kartu KPI: angka besar, garis kecil, dan perubahan dibanding periode sebelumnya. `strong` = kartu gelap utama. */
export function StatCard({
  label,
  value,
  change,
  trend,
  hint,
  strong = false,
}: {
  label: string;
  value: string;
  change?: number | null;
  trend?: number[];
  hint?: string;
  strong?: boolean;
}) {
  const up = (change ?? 0) >= 0;
  const changeColor = change == null ? 'var(--text-tertiary)' : up ? 'var(--success-fg)' : 'var(--danger-fg)';
  return (
    <div
      className={`flex min-h-[132px] flex-col rounded-2xl p-4 ${
        strong ? 'bg-[var(--card-strong)] text-[var(--card-strong-ink)]' : 'border border-[var(--border-default)] bg-[var(--bg-surface)]'
      }`}
    >
      <div className={`text-[12.5px] ${strong ? 'opacity-70' : 'text-[var(--text-secondary)]'}`}>{label}</div>
      <div className={`num mt-1 text-[26px] font-medium leading-tight ${strong ? '' : 'text-[var(--text-primary)]'}`}>{value}</div>
      <div className="mt-auto flex items-end gap-3 pt-3">
        {trend && trend.length > 1 && (
          <div className="min-w-0 flex-1" style={{ color: strong ? '#a897ff' : change == null ? 'var(--text-tertiary)' : changeColor }}>
            <Sparkline values={trend} height={strong ? 46 : 30} fill={strong} />
          </div>
        )}
        {change != null && (
          <div className="shrink-0 text-right text-[12px]" style={{ color: strong ? 'rgba(255,255,255,.8)' : changeColor }}>
            {up ? '↑' : '↓'} {Math.abs(change)}%
          </div>
        )}
      </div>
      {hint && <div className={`mt-1.5 truncate text-[11.5px] ${strong ? 'opacity-60' : 'text-[var(--text-tertiary)]'}`}>{hint}</div>}
    </div>
  );
}

export function Modal({ open, title, onClose, children, footer, width = 460 }: { open: boolean; title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; width?: number }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => e.target === e.currentTarget && onClose()}
      className="m-auto w-[calc(100%-24px)] rounded-3xl border border-[var(--border-default)] bg-[var(--bg-elevated)] p-0 text-[var(--text-primary)] backdrop:bg-black/50"
      style={{ maxWidth: width }}
    >
      {open && (
        <div className="p-5">
          <div className="mb-4 flex items-center justify-between gap-3">
            <h2 className="text-[17px] font-medium">{title}</h2>
            <button type="button" onClick={onClose} aria-label="Tutup" className="rounded-full p-1.5 text-[var(--text-secondary)] hover:bg-[var(--state-hover)]">
              <X size={18} />
            </button>
          </div>
          <div className="space-y-4">{children}</div>
          {footer && <div className="mt-5 flex flex-wrap justify-end gap-2">{footer}</div>}
        </div>
      )}
    </dialog>
  );
}

/** Laci dari kanan (desktop) / dari bawah (HP) untuk detail. */
export function Drawer({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [open, onClose]);
  return (
    <div className={`fixed inset-0 z-50 ${open ? '' : 'pointer-events-none'}`} aria-hidden={!open}>
      <div className={`absolute inset-0 bg-black/40 transition-opacity ${open ? 'opacity-100' : 'opacity-0'}`} onClick={onClose} />
      <aside
        role="dialog"
        aria-label={title}
        className={`absolute bottom-0 right-0 flex max-h-[88dvh] w-full flex-col overflow-hidden rounded-t-3xl border border-[var(--border-default)] bg-[var(--bg-elevated)] transition-transform duration-300 md:top-0 md:max-h-none md:w-[440px] md:rounded-none md:rounded-l-3xl ${
          open ? 'translate-x-0 translate-y-0' : 'translate-y-full md:translate-x-full md:translate-y-0'
        }`}
      >
        <div className="flex items-center justify-between gap-3 border-b border-[var(--border-soft)] px-5 py-4">
          <h2 className="truncate text-[16px] font-medium text-[var(--text-primary)]">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Tutup" className="rounded-full p-1.5 text-[var(--text-secondary)] hover:bg-[var(--state-hover)]">
            <X size={18} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-5">{open && children}</div>
      </aside>
    </div>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[12.5px] text-[var(--text-secondary)]">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-[12px] text-[var(--text-tertiary)]">{hint}</span>}
    </label>
  );
}

export function Input(props: InputHTMLAttributes<HTMLInputElement> & { prefix?: string; suffix?: string }) {
  const { prefix, suffix, className = '', ...rest } = props;
  return (
    <span className={`flex h-10 items-center gap-2 rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)] px-3 focus-within:border-[var(--accent)] ${className}`}>
      {prefix && <span className="text-[13px] text-[var(--text-tertiary)]">{prefix}</span>}
      <input {...rest} className="num h-full min-w-0 flex-1 bg-transparent text-[14px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-tertiary)]" />
      {suffix && <span className="shrink-0 text-[12.5px] text-[var(--text-tertiary)]">{suffix}</span>}
    </span>
  );
}

export function Pager({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (total === 0) return null;
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  return (
    <div className="flex items-center justify-between gap-3 px-1 pt-3 text-[12.5px] text-[var(--text-tertiary)]">
      <span className="num">
        {from}–{to} dari {total.toLocaleString('id-ID')}
      </span>
      <div className="flex gap-1">
        <button type="button" disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label="Sebelumnya" className="grid size-8 place-items-center rounded-lg border border-[var(--border-default)] text-[var(--text-secondary)] hover:bg-[var(--state-hover)] disabled:opacity-35">
          <ChevronLeft size={16} />
        </button>
        <button type="button" disabled={page >= pages} onClick={() => onPage(page + 1)} aria-label="Berikutnya" className="grid size-8 place-items-center rounded-lg border border-[var(--border-default)] text-[var(--text-secondary)] hover:bg-[var(--state-hover)] disabled:opacity-35">
          <ChevronRight size={16} />
        </button>
      </div>
    </div>
  );
}

export function Empty({ title, sub }: { title: string; sub?: string }) {
  return (
    <div className="py-12 text-center">
      <div className="text-[14px] text-[var(--text-primary)]">{title}</div>
      {sub && <div className="mt-1 text-[13px] text-[var(--text-tertiary)]">{sub}</div>}
    </div>
  );
}

export function Skeleton({ className = '' }: { className?: string }) {
  return <div className={`animate-pulse rounded-xl bg-[var(--bg-muted)] ${className}`} />;
}

/** Ambil ulang data secara berkala selama tab terlihat (dashboard "realtime" tanpa membebani server). */
export function useInterval(fn: () => void, ms: number) {
  const saved = useRef(fn);
  saved.current = fn;
  useEffect(() => {
    const id = setInterval(() => {
      if (!document.hidden) saved.current();
    }, ms);
    const onVis = () => !document.hidden && saved.current();
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [ms]);
}

/** Tunda nilai (mis. kotak cari) supaya tidak memanggil server tiap ketikan. */
export function useDebounced<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}

