// Pilih bank / e-wallet untuk pencairan komisi affiliate: dropdown bergaya aplikasi (bukan datalist bawaan browser)
// dengan logo resmi tiap bank. Nama di luar daftar tetap bisa diketik lewat "Bank / e-wallet lain".
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Landmark, PenLine } from 'lucide-react';

interface BankOption {
  name: string;
  /** File logo di public/bayar/<logo>.webp */
  logo: string;
  group: 'Bank' | 'E-wallet';
}

export const BANK_OPTIONS: BankOption[] = [
  { name: 'BCA', logo: 'bca', group: 'Bank' },
  { name: 'BRI', logo: 'bri', group: 'Bank' },
  { name: 'BNI', logo: 'bni', group: 'Bank' },
  { name: 'Mandiri', logo: 'mandiri', group: 'Bank' },
  { name: 'BSI', logo: 'bsi', group: 'Bank' },
  { name: 'CIMB Niaga', logo: 'cimb', group: 'Bank' },
  { name: 'Permata', logo: 'permata', group: 'Bank' },
  { name: 'SeaBank', logo: 'seabank', group: 'Bank' },
  { name: 'Bank Jago', logo: 'jago', group: 'Bank' },
  { name: 'DANA', logo: 'dana', group: 'E-wallet' },
  { name: 'GoPay', logo: 'gopay', group: 'E-wallet' },
  { name: 'OVO', logo: 'ovo', group: 'E-wallet' },
  { name: 'ShopeePay', logo: 'shopeepay', group: 'E-wallet' },
];

const OTHER = '__lain__';

export function bankOption(name: string): BankOption | undefined {
  const key = name.trim().toLowerCase();
  return BANK_OPTIONS.find((b) => b.name.toLowerCase() === key);
}

/** Logo resmi di kotak putih supaya terbaca di tema gelap. Bank di luar daftar memakai ikon gedung. */
export function BankLogo({ name, size = 'md' }: { name: string; size?: 'sm' | 'md' }) {
  const opt = bankOption(name);
  const box = size === 'sm' ? 'h-7 w-[56px] px-1' : 'h-8 w-[68px] px-1';
  if (!opt) {
    return (
      <span className={`flex shrink-0 items-center justify-center rounded-lg bg-[var(--bg-subtle)] text-[var(--text-secondary)] ${box}`}>
        <Landmark size={16} />
      </span>
    );
  }
  return (
    <span className={`flex shrink-0 items-center justify-center rounded-lg bg-white ${box}`}>
      <img
        src={`${import.meta.env.BASE_URL}bayar/${opt.logo}.webp`}
        alt=""
        loading="lazy"
        decoding="async"
        className="max-h-[76%] max-w-full object-contain"
      />
    </span>
  );
}

export function BankPicker({
  value,
  onChange,
  inputClass,
  labelId,
}: {
  value: string;
  onChange: (name: string) => void;
  inputClass: string;
  /** id elemen judul kolom, untuk aria-labelledby. */
  labelId?: string;
}) {
  const listId = useId();
  const known = bankOption(value);
  // Nilai tersimpan yang tidak ada di daftar = mode "bank lain" (kolom teks).
  const [other, setOther] = useState(() => value.trim() !== '' && !known);
  const [open, setOpenState] = useState(false);
  // Arah & tinggi daftar: buka ke atas bila ruang di bawah tombol tidak cukup.
  const [place, setPlace] = useState<{ up: boolean; maxH: number }>({ up: false, maxH: 360 });
  const items = [...BANK_OPTIONS.map((b) => b.name), OTHER];
  const current = other ? OTHER : known?.name;
  const [active, setActive] = useState(Math.max(0, items.indexOf(current ?? '')));
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const otherRef = useRef<HTMLInputElement>(null);

  const setOpen = (v: boolean) => {
    if (v && !open) {
      setActive(Math.max(0, items.indexOf(current ?? '')));
      const r = buttonRef.current?.getBoundingClientRect();
      if (r) {
        const below = window.innerHeight - r.bottom - 12;
        const above = r.top - 12;
        const up = below < 300 && above > below;
        setPlace({ up, maxH: Math.max(180, Math.min(360, (up ? above : below) - 8)) });
      }
    }
    setOpenState(v);
  };

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent | TouchEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpenState(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
    };
  }, [open]);

  // Opsi aktif selalu terlihat. Hanya daftar yang digulir (scrollIntoView ikut menggeser halaman).
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!open || !list) return;
    if (active === 0) {
      list.scrollTop = 0;
      return;
    }
    const el = list.querySelector<HTMLElement>(`[data-i="${active}"]`);
    if (!el) return;
    const top = el.offsetTop - 6;
    const bottom = el.offsetTop + el.offsetHeight + 6;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
  }, [open, active]);

  const pick = (item: string) => {
    setOpen(false);
    if (item === OTHER) {
      setOther(true);
      if (known) onChange('');
      window.setTimeout(() => otherRef.current?.focus(), 0);
    } else {
      setOther(false);
      onChange(item);
      buttonRef.current?.focus();
    }
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) return setOpen(true);
      setActive((i) => (i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (open) pick(items[active]);
      else setOpen(true);
    } else if (e.key === 'Escape' && open) {
      e.preventDefault();
      setOpen(false);
    } else if (e.key === 'Tab') {
      setOpen(false);
    } else if (open && e.key.length === 1 && /\S/.test(e.key)) {
      // Ketik huruf awal untuk loncat (mis. "o" -> OVO).
      const k = e.key.toLowerCase();
      const from = (active + 1) % items.length;
      const order = [...items.slice(from), ...items.slice(0, from)];
      const hit = order.find((n) => n !== OTHER && n.toLowerCase().startsWith(k));
      if (hit) setActive(items.indexOf(hit));
    }
  };

  const label = other ? 'Bank / e-wallet lain' : known?.name;
  const groups: BankOption['group'][] = ['Bank', 'E-wallet'];

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open ? `${listId}-${active}` : undefined}
        aria-labelledby={labelId ? `${labelId} ${listId}-value` : undefined}
        onClick={() => setOpen(!open)}
        onKeyDown={onKey}
        className={`flex h-11 w-full items-center gap-2.5 rounded-xl border bg-[var(--bg-subtle)] pl-1.5 pr-3 text-left text-[15px] text-[var(--text-primary)] outline-none transition-colors focus-visible:border-[var(--accent-fg)] ${
          open ? 'border-[var(--accent-fg)]' : 'border-[var(--border-default)] hover:border-[var(--border-strong)]'
        }`}
      >
        {label ? (
          other ? (
            <span className="flex h-8 w-[68px] shrink-0 items-center justify-center rounded-lg bg-[var(--bg-surface)] text-[var(--text-secondary)]">
              <PenLine size={16} />
            </span>
          ) : (
            <BankLogo name={label} />
          )
        ) : (
          <span className="flex h-8 w-[68px] shrink-0 items-center justify-center rounded-lg bg-[var(--bg-surface)] text-[var(--text-tertiary)]">
            <Landmark size={16} />
          </span>
        )}
        <span id={`${listId}-value`} className={`min-w-0 flex-1 truncate ${label ? '' : 'text-[var(--text-tertiary)]'}`}>{label ?? 'Pilih bank / e-wallet'}</span>
        <ChevronDown size={17} className={`shrink-0 text-[var(--text-secondary)] transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div
          ref={listRef}
          id={listId}
          role="listbox"
          aria-label="Bank / e-wallet"
          style={{ maxHeight: place.maxH }}
          className={`absolute left-0 z-40 w-full min-w-[260px] overflow-y-auto overscroll-contain rounded-2xl border border-[var(--border-soft)] bg-[var(--bg-elevated)] p-1.5 shadow-[var(--shadow-lg)] ${
            place.up ? 'bottom-[calc(100%+8px)]' : 'top-[calc(100%+8px)]'
          }`}
        >
          {groups.map((g) => (
            <div key={g} role="group" aria-label={g}>
              <div className="px-2.5 pb-1 pt-2 text-[11.5px] font-medium uppercase tracking-wide text-[var(--text-tertiary)]">{g}</div>
              {BANK_OPTIONS.filter((b) => b.group === g).map((b) => {
                const i = items.indexOf(b.name);
                const selected = current === b.name;
                return (
                  <div
                    key={b.name}
                    id={`${listId}-${i}`}
                    data-i={i}
                    role="option"
                    aria-selected={selected}
                    onMouseMove={() => active !== i && setActive(i)}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => pick(b.name)}
                    className={`flex cursor-pointer items-center gap-3 rounded-xl px-2 py-1.5 text-[14.5px] text-[var(--text-primary)] ${
                      active === i ? 'bg-[var(--state-hover)]' : ''
                    } ${selected ? 'font-medium' : ''}`}
                  >
                    <BankLogo name={b.name} />
                    <span className="min-w-0 flex-1 truncate">{b.name}</span>
                    {selected && <Check size={16} className="shrink-0 text-[var(--accent-fg)]" />}
                  </div>
                );
              })}
            </div>
          ))}
          <div className="mx-2 my-1.5 border-t border-[var(--border-soft)]" />
          <div
            id={`${listId}-${items.length - 1}`}
            data-i={items.length - 1}
            role="option"
            aria-selected={other}
            onMouseMove={() => active !== items.length - 1 && setActive(items.length - 1)}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => pick(OTHER)}
            className={`flex cursor-pointer items-center gap-3 rounded-xl px-2 py-1.5 text-[14.5px] text-[var(--text-primary)] ${
              active === items.length - 1 ? 'bg-[var(--state-hover)]' : ''
            }`}
          >
            <span className="flex h-8 w-[68px] shrink-0 items-center justify-center rounded-lg bg-[var(--bg-subtle)] text-[var(--text-secondary)]">
              <PenLine size={16} />
            </span>
            <span className="min-w-0 flex-1">
              Bank / e-wallet lain
              <span className="block text-[12px] text-[var(--text-tertiary)]">Ketik sendiri namanya</span>
            </span>
            {other && <Check size={16} className="shrink-0 text-[var(--accent-fg)]" />}
          </div>
        </div>
      )}

      {other && (
        <input
          ref={otherRef}
          required
          maxLength={30}
          aria-label="Nama bank / e-wallet"
          placeholder="Nama bank, mis. BTN"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className={`${inputClass} mt-2`}
        />
      )}
      {/* Wajib dipilih: input tersembunyi supaya validasi bawaan form tetap jalan. */}
      {!other && (
        <input
          tabIndex={-1}
          aria-hidden="true"
          required
          value={value}
          onChange={() => undefined}
          onFocus={() => buttonRef.current?.focus()}
          className="pointer-events-none absolute bottom-0 left-1/2 h-px w-px opacity-0"
        />
      )}
    </div>
  );
}
