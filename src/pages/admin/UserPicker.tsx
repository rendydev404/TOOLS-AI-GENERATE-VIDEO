// Pemilih pengguna untuk filter (combobox ARIA). Pencarian di server, hemat & cepat:
// - debounce 250 ms, request lama dibatalkan (AbortController) supaya hasil tidak tertukar,
// - hasil per kata kunci di-cache di memori (ketik ulang / hapus huruf tidak memanggil server lagi),
// - maksimal 8 hasil, endpoint ringan /admin/users/lookup (index trigram di server),
// - keyboard: ↑ ↓ pilih, Enter pakai, Esc tutup; klik di luar menutup.
import { useEffect, useId, useRef, useState } from 'react';
import { Check, ChevronDown, Loader2, Search, User, X } from 'lucide-react';
import { adminApi, type UserLookup } from './api';

const cache = new Map<string, UserLookup[]>();

function initials(u: Pick<UserLookup, 'name' | 'email'>) {
  const s = (u.name || u.email).trim();
  return s.slice(0, 1).toUpperCase();
}

function Avatar({ u, size = 28 }: { u: UserLookup; size?: number }) {
  const [broken, setBroken] = useState(false);
  if (u.avatarUrl && !broken) {
    return <img src={u.avatarUrl} alt="" onError={() => setBroken(true)} className="shrink-0 rounded-full object-cover" style={{ width: size, height: size }} />;
  }
  return (
    <span className="grid shrink-0 place-items-center rounded-full bg-[var(--accent-soft)] text-[12px] font-medium text-[var(--accent-fg)]" style={{ width: size, height: size }}>
      {initials(u)}
    </span>
  );
}

/** Tebalkan bagian teks yang cocok dengan kata kunci. */
function Mark({ text, q }: { text: string; q: string }) {
  const i = q ? text.toLowerCase().indexOf(q.toLowerCase()) : -1;
  if (i < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, i)}
      <mark className="rounded-[3px] bg-[var(--accent-soft)] px-px text-[var(--accent-fg)]">{text.slice(i, i + q.length)}</mark>
      {text.slice(i + q.length)}
    </>
  );
}

export function UserPicker({ value, onChange }: { value: number | undefined; onChange: (id: number | undefined) => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [items, setItems] = useState<UserLookup[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [active, setActive] = useState(0);
  const [selected, setSelected] = useState<UserLookup | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const listId = useId();

  // Label pengguna terpilih saat halaman dibuka dari tautan ?user=ID.
  useEffect(() => {
    if (!value) return setSelected(null);
    if (selected?.id === value) return;
    const ac = new AbortController();
    adminApi
      .lookupUsers({ id: value }, ac.signal)
      .then((u) =>
        setSelected(
          u[0] ?? {
            id: value,
            email: `#${value}`,
            name: '',
            avatarUrl: null,
            jobs: 0,
          },
        ),
      )
      .catch(() => undefined);
    return () => ac.abort();
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps

  // Cari (debounce + batalkan request lama + cache).
  useEffect(() => {
    if (!open) return;
    const key = q.trim().toLowerCase();
    const hit = cache.get(key);
    if (hit) {
      setItems(hit);
      setLoading(false);
      setError(false);
      setActive(0);
      return;
    }
    setLoading(true);
    const ac = new AbortController();
    const t = setTimeout(
      () => {
        adminApi
          .lookupUsers({ q: key || undefined, limit: 8 }, ac.signal)
          .then((u) => {
            cache.set(key, u);
            setItems(u);
            setError(false);
            setActive(0);
          })
          .catch(() => !ac.signal.aborted && setError(true))
          .finally(() => !ac.signal.aborted && setLoading(false));
      },
      key ? 250 : 0,
    );
    return () => {
      clearTimeout(t);
      ac.abort();
    };
  }, [q, open]);

  // Tutup saat klik di luar.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open]);

  useEffect(() => {
    if (open) requestAnimationFrame(() => input.current?.focus());
    else setQ('');
  }, [open]);

  // Jaga opsi aktif tetap terlihat saat navigasi keyboard.
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const pick = (u: UserLookup | null) => {
    setSelected(u);
    onChange(u?.id);
    setOpen(false);
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((a) => Math.min(a + 1, items.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (items[active]) pick(items[active]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
    }
  };

  const label = selected ? selected.name || selected.email : 'Semua pengguna';

  return (
    <div ref={box} className="relative min-w-0">
      <div
        className={`flex h-10 w-full items-center rounded-full border transition ${
          value ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-fg)]' : 'border-[var(--border-default)] bg-[var(--bg-subtle)] text-[var(--text-primary)]'
        }`}
      >
        <button
          type="button"
          aria-haspopup="listbox"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          className="flex h-full min-w-0 flex-1 items-center gap-2 pl-1.5 pr-3 text-left text-[14px]"
        >
          {selected ? (
            <Avatar u={selected} size={28} />
          ) : (
            <span className="grid size-7 shrink-0 place-items-center rounded-full bg-[var(--state-hover)] text-[var(--text-secondary)]">
              <User size={15} />
            </span>
          )}
          <span className="min-w-0 flex-1 truncate sm:max-w-[180px]">{label}</span>
          {!value && <ChevronDown size={16} className={`shrink-0 text-[var(--text-tertiary)] transition-transform ${open ? 'rotate-180' : ''}`} />}
        </button>
        {value && (
          <button type="button" aria-label="Hapus filter pengguna" onClick={() => pick(null)} className="mr-1.5 grid size-7 place-items-center rounded-full hover:bg-black/10">
            <X size={15} />
          </button>
        )}
      </div>

      {open && (
        <div className="absolute inset-x-0 top-12 z-30 overflow-hidden sm:right-auto sm:w-[360px] rounded-2xl border border-[var(--border-default)] bg-[var(--bg-elevated)] shadow-[0_18px_50px_-15px_rgba(0,0,0,0.35)]">
          <div className="flex items-center gap-2 border-b border-[var(--border-soft)] px-3.5">
            <Search size={16} className="shrink-0 text-[var(--text-tertiary)]" />
            <input
              ref={input}
              role="combobox"
              aria-expanded
              aria-controls={listId}
              aria-autocomplete="list"
              aria-activedescendant={items[active] ? `${listId}-${items[active].id}` : undefined}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={onKey}
              placeholder="Cari nama atau email pengguna"
              className="h-11 min-w-0 flex-1 bg-transparent text-[14px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-tertiary)]"
            />
            {loading && <Loader2 size={15} className="shrink-0 animate-spin text-[var(--text-tertiary)]" />}
          </div>

          <div className="px-3.5 pb-1 pt-2.5 text-[11.5px] font-medium uppercase tracking-wide text-[var(--text-tertiary)]">{q.trim() ? 'Hasil pencarian' : 'Baru generate'}</div>
          <ul ref={list} id={listId} role="listbox" className="max-h-[320px] overflow-y-auto px-1.5 pb-1.5">
            {error ? (
              <li className="px-3 py-6 text-center text-[13px] text-[var(--danger-fg)]">Gagal memuat. Coba ketik lagi.</li>
            ) : items.length === 0 && !loading ? (
              <li className="px-3 py-6 text-center text-[13px] text-[var(--text-tertiary)]">
                {q.trim() ? `Tidak ada pengguna cocok dengan “${q.trim()}”.` : 'Belum ada yang generate.'}
              </li>
            ) : (
              items.map((u, i) => (
                <li
                  key={u.id}
                  id={`${listId}-${u.id}`}
                  data-i={i}
                  role="option"
                  aria-selected={i === active}
                  onPointerMove={() => setActive(i)}
                  onClick={() => pick(u)}
                  className={`flex cursor-pointer items-center gap-3 rounded-xl px-2.5 py-2 ${i === active ? 'bg-[var(--state-hover)]' : ''}`}
                >
                  <Avatar u={u} size={32} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13.5px] text-[var(--text-primary)]">
                      <Mark text={u.name || u.email.split('@')[0]} q={q.trim()} />
                    </div>
                    <div className="truncate text-[12px] text-[var(--text-tertiary)]">
                      <Mark text={u.email} q={q.trim()} />
                    </div>
                  </div>
                  <span className="num shrink-0 text-[11.5px] text-[var(--text-tertiary)]">{u.jobs} hasil</span>
                  {u.id === value && <Check size={15} className="shrink-0 text-[var(--accent-fg)]" />}
                </li>
              ))
            )}
          </ul>
        </div>
      )}
    </div>
  );
}
