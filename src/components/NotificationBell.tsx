// Lonceng notifikasi. Jumlah yang belum dibaca datang dari sesi; isinya baru diambil saat lonceng dibuka.
// Panel memakai popover bawaan browser: tampil paling atas, tertutup sendiri saat klik di luar atau tekan Esc.
import { useEffect, useId, useRef, useState, type ToggleEvent } from 'react';
import { Link } from 'react-router-dom';
import { BadgeCheck, Bell, CircleX, HandCoins, Landmark, type LucideIcon } from 'lucide-react';
import { apiFetch, useSession } from '@/lib/session';

interface Item {
  id: number;
  kind: 'commission' | 'paid' | 'rejected' | 'request';
  title: string;
  body: string;
  link: string;
  read: boolean;
  at: string;
}

const ICON: Record<Item['kind'], { icon: LucideIcon; tone: string }> = {
  commission: { icon: HandCoins, tone: 'bg-[var(--accent-soft)] text-[var(--accent-fg)]' },
  paid: { icon: BadgeCheck, tone: 'bg-[var(--success-soft)] text-[var(--success-fg)]' },
  rejected: { icon: CircleX, tone: 'bg-[var(--danger-soft)] text-[var(--danger-fg)]' },
  request: { icon: Landmark, tone: 'bg-[var(--warning-soft)] text-[var(--warning-fg)]' },
};

const time = (iso: string) => new Date(iso).toLocaleString('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

const WIDTH = 360;
const GAP = 12;

export function NotificationBell({ className = '' }: { className?: string }) {
  const { user, setUnread } = useSession();
  const unread = user?.unreadNotifications ?? 0;
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [items, setItems] = useState<Item[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);

  const load = async () => {
    setFailed(false);
    try {
      const { items: fresh } = await apiFetch<{ items: Item[] }>('/notifications');
      setItems(fresh);
      if (fresh.some((n) => !n.read)) {
        const d = await apiFetch<{ unread: number }>('/notifications/read', { method: 'POST', body: JSON.stringify({ upTo: fresh[0].id }) });
        setUnread(d.unread);
      }
    } catch {
      setFailed(true);
    }
  };

  // Letakkan panel di bawah lonceng, tetap di dalam layar (HP: hampir selebar layar).
  const place = () => {
    const b = button.current?.getBoundingClientRect();
    const p = panel.current;
    if (!b || !p) return;
    const width = Math.min(WIDTH, innerWidth - GAP * 2);
    p.style.width = `${width}px`;
    p.style.top = `${b.bottom + 8}px`;
    p.style.left = `${Math.max(GAP, Math.min(b.left, innerWidth - width - GAP))}px`;
  };
  const onToggle = (e: ToggleEvent<HTMLDivElement>) => {
    setOpen(e.newState === 'open');
    if (e.newState === 'open') void load();
  };
  useEffect(() => {
    if (!open) return;
    const close = () => panel.current?.hidePopover();
    addEventListener('resize', close);
    return () => removeEventListener('resize', close);
  }, [open]);

  if (!user) return null;
  return (
    <>
      <button
        ref={button}
        type="button"
        popoverTarget={id}
        aria-label={unread > 0 ? `Notifikasi, ${unread} belum dibaca` : 'Notifikasi'}
        className={`relative grid size-9 shrink-0 place-items-center rounded-full text-[var(--text-secondary)] transition-colors hover:bg-[var(--state-hover)] hover:text-[var(--text-primary)] ${className}`}
      >
        <Bell size={18} strokeWidth={1.8} />
        {unread > 0 && (
          <span className="tnum absolute -right-0.5 -top-0.5 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-[#d93025] px-1 text-[10.5px] font-medium leading-none text-white">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>
      <div
        ref={panel}
        id={id}
        popover="auto"
        onBeforeToggle={place}
        onToggle={onToggle}
        className="fixed m-0 max-h-[min(70dvh,520px)] overflow-y-auto rounded-2xl border border-[var(--border-default)] bg-[var(--bg-elevated)] p-0 text-[var(--text-primary)] shadow-[0_16px_48px_rgba(0,0,0,0.2)]"
      >
        <h2 className="sticky top-0 border-b border-[var(--border-soft)] bg-[var(--bg-elevated)] px-4 py-3 text-[15px] font-medium">Notifikasi</h2>
        {failed ? (
          <p className="px-4 py-8 text-center text-[13.5px] text-[var(--text-secondary)]">Notifikasi tidak bisa dimuat. Coba buka lagi.</p>
        ) : !items ? (
          <div className="m-4 h-16 animate-pulse rounded-xl bg-[var(--bg-muted)]" />
        ) : items.length === 0 ? (
          <p className="px-4 py-8 text-center text-[13.5px] text-[var(--text-secondary)]">Belum ada notifikasi.</p>
        ) : (
          <ul className="divide-y divide-[var(--border-soft)]">
            {items.map((n) => {
              const { icon: Icon, tone } = ICON[n.kind];
              return (
                <li key={n.id}>
                  <Link to={n.link || '#'} onClick={() => panel.current?.hidePopover()} className="flex gap-3 px-4 py-3 hover:bg-[var(--state-hover)]">
                    <span className={`grid size-9 shrink-0 place-items-center rounded-full ${tone}`}>
                      <Icon size={17} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[14px] font-medium leading-snug">{n.title}</span>
                      {n.body && <span className="mt-0.5 block break-words text-[13px] leading-snug text-[var(--text-secondary)]">{n.body}</span>}
                      <span className="mt-1 block text-[12px] text-[var(--text-tertiary)]">{time(n.at)}</span>
                    </span>
                    {!n.read && <span className="mt-1.5 size-2 shrink-0 rounded-full bg-[#d93025]" aria-label="Belum dibaca" />}
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </>
  );
}
