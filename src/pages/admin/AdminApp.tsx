// Dashboard admin UGC Marketing: kerangka (sidebar dengan tab aktif yang menyatu ke panel dan bisa disembunyikan,
// bottom nav di HP, mode terang/gelap) dan rute halaman. Dimuat terpisah (lazy) hanya untuk admin.
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { Link, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import {
  ArrowLeft,
  ChevronRight,
  Clapperboard,
  Cpu,
  Grip,
  HandCoins,
  History,
  LayoutGrid,
  Megaphone,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  ReceiptText,
  Sun,
  Tags,
  Users,
} from 'lucide-react';
import { NotificationBell } from '@/components/NotificationBell';
import { useSession } from '@/lib/session';
import { OverviewPage } from './OverviewPage';
import { UsersPage } from './UsersPage';
import { GenerationsPage } from './GenerationsPage';
import { PricingPage } from './PricingPage';
import { OrdersPage } from './OrdersPage';
import { AuditPage } from './AuditPage';
import { AdsPage } from './AdsPage';
import { AiEnginePage } from './AiEnginePage';
import { AffiliatePage } from './AffiliatePage';
import './admin.css';

type Theme = 'light' | 'dark';
const THEME_KEY = 'ugc-admin-theme';
const SIDEBAR_KEY = 'ugc-admin-sidebar';

const NAV = [
  { to: '/admin', label: 'Ringkasan', short: 'Ringkas', icon: LayoutGrid, end: true },
  { to: '/admin/pengguna', label: 'Pengguna', short: 'User', icon: Users },
  { to: '/admin/generate', label: 'Generate', short: 'Hasil', icon: Clapperboard },
  { to: '/admin/mesin-ai', label: 'Mesin AI', short: 'Mesin', icon: Cpu },
  { to: '/admin/harga', label: 'Harga', icon: Tags },
  { to: '/admin/pesanan', label: 'Pesanan', icon: ReceiptText },
  { to: '/admin/affiliate', label: 'Affiliate', icon: HandCoins },
  { to: '/admin/iklan', label: 'Iklan', icon: Megaphone },
  { to: '/admin/log', label: 'Log', icon: History },
] as const;

type AdminUi = { theme: Theme; toggle: () => void; sidebar: boolean; toggleSidebar: () => void };
const ThemeCtx = createContext<AdminUi>({ theme: 'light', toggle: () => undefined, sidebar: true, toggleSidebar: () => undefined });
export const useAdminTheme = () => useContext(ThemeCtx);

function initialTheme(): Theme {
  const saved = localStorage.getItem(THEME_KEY);
  if (saved === 'light' || saved === 'dark') return saved;
  return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function activeIndex(pathname: string): number {
  const p = pathname.replace(/\/+$/, '');
  const i = NAV.findIndex((n, idx) => (idx === 0 ? p === '/admin' : p.startsWith(n.to)));
  return i < 0 ? 0 : i;
}

/** Judul halaman + aksi kanan + tombol tema. Dipakai semua halaman admin. */
export function PageHeader({ title, sub, actions }: { title: string; sub?: ReactNode; actions?: ReactNode }) {
  const { theme, toggle, sidebar, toggleSidebar } = useAdminTheme();
  const { user } = useSession();
  return (
    <header className="flex flex-wrap items-center justify-between gap-3 px-5 pb-2 pt-5 md:px-8 md:pt-7">
      <div className="flex min-w-0 items-center gap-3">
        <button
          type="button"
          onClick={toggleSidebar}
          aria-label={sidebar ? 'Sembunyikan menu' : 'Tampilkan menu'}
          aria-expanded={sidebar}
          aria-controls="adm-sidebar"
          title={sidebar ? 'Sembunyikan menu' : 'Tampilkan menu'}
          className="hidden size-10 shrink-0 place-items-center rounded-full border border-[var(--border-default)] text-[var(--text-secondary)] hover:bg-[var(--state-hover)] hover:text-[var(--text-primary)] md:grid"
        >
          {sidebar ? <PanelLeftClose size={18} strokeWidth={1.8} /> : <PanelLeftOpen size={18} strokeWidth={1.8} />}
        </button>
        <div className="min-w-0">
          <h1 className="truncate text-[22px] font-medium tracking-tight text-[var(--text-primary)] md:text-[24px]">{title}</h1>
          {sub && <div className="mt-0.5 text-[13px] text-[var(--text-tertiary)]">{sub}</div>}
        </div>
      </div>
      <div className="flex items-center gap-2">
        {actions}
        <NotificationBell className="!size-10 border border-[var(--border-default)]" />
        <button
          type="button"
          onClick={toggle}
          aria-label={theme === 'dark' ? 'Pakai mode terang' : 'Pakai mode gelap'}
          className={`grid size-10 place-items-center rounded-full border border-[var(--border-default)] text-[var(--text-secondary)] hover:bg-[var(--state-hover)] hover:text-[var(--text-primary)] ${sidebar ? 'md:hidden' : ''}`}
        >
          {theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
        </button>
        <span className="grid size-10 place-items-center rounded-full bg-[var(--bg-muted)] text-[13px] font-medium text-[var(--text-primary)]" title={user?.email}>
          {(user?.name || user?.email || '?').charAt(0).toUpperCase()}
        </span>
      </div>
    </header>
  );
}

function Sidebar({ index, theme, toggle, open }: { index: number; theme: Theme; toggle: () => void; open: boolean }) {
  return (
    <aside id="adm-sidebar" className="adm-side hidden shrink-0 md:block" data-open={open} inert={!open} aria-label="Menu admin">
      <div className="relative flex h-full w-[88px] flex-col">
        <Link to="/admin" className="mx-auto mt-6 grid size-10 place-items-center rounded-xl bg-[var(--accent)] text-[15px] font-semibold text-white" aria-label="Ringkasan">
          U
        </Link>
        <nav className="adm-nav flex flex-col">
          <span className="adm-tab" style={{ transform: `translateY(calc(${index} * (var(--nav-h) + var(--nav-gap))))` }} aria-hidden />
          {NAV.map((n) => (
            <NavLink key={n.to} to={n.to} end={'end' in n ? n.end : false} className="adm-nav-btn" aria-label={n.label}>
              <n.icon size={21} strokeWidth={1.8} className="adm-nav-ic" />
              <span className="adm-tip">{n.label}</span>
            </NavLink>
          ))}
        </nav>
        <div className="mt-auto flex flex-col gap-2 pb-6">
          <span className="mx-auto mb-2 h-px w-7 bg-white/15" />
          <button type="button" onClick={toggle} className="adm-nav-btn" aria-label={theme === 'dark' ? 'Mode terang' : 'Mode gelap'}>
            {theme === 'dark' ? <Sun size={20} strokeWidth={1.8} /> : <Moon size={20} strokeWidth={1.8} />}
            <span className="adm-tip">{theme === 'dark' ? 'Mode terang' : 'Mode gelap'}</span>
          </button>
          <Link to="/buat" className="adm-nav-btn" aria-label="Kembali ke aplikasi">
            <ArrowLeft size={20} strokeWidth={1.8} />
            <span className="adm-tip">Kembali ke aplikasi</span>
          </Link>
        </div>
      </div>
    </aside>
  );
}

/** Bottom nav HP: 4 menu utama + "Lainnya" (bottom sheet berisi menu sisanya). */
const BNAV_MAIN = ['/admin', '/admin/pengguna', '/admin/generate', '/admin/pesanan'];
const BNAV_MORE_DESC: Record<string, string> = {
  '/admin/mesin-ai': 'Penyedia & akun mesin AI',
  '/admin/harga': 'Paket & harga kredit',
  '/admin/affiliate': 'Komisi & pencairan',
  '/admin/iklan': 'Iklan & piksel',
  '/admin/log': 'Riwayat aksi admin',
};

function BottomNav({ index }: { index: number }) {
  const [more, setMore] = useState(false);
  const location = useLocation();
  const main = BNAV_MAIN.map((to) => NAV.find((n) => n.to === to)!);
  const rest = NAV.filter((n) => !BNAV_MAIN.includes(n.to));
  const activeTo = NAV[index]?.to;
  const slot = BNAV_MAIN.indexOf(activeTo);
  const pill = slot < 0 ? main.length : slot; // menu di sheet aktif → sorot "Lainnya"
  const cols = main.length + 1;
  const activeRest = slot < 0 ? NAV[index] : null;

  // Tutup sheet saat pindah halaman / tekan Esc; kunci scroll halaman selama sheet terbuka.
  useEffect(() => setMore(false), [location.pathname]);
  useEffect(() => {
    if (!more) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMore(false);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener('keydown', onKey);
    };
  }, [more]);

  return (
    <>
      {more && (
        <div className="fixed inset-0 z-50 md:hidden" role="dialog" aria-modal="true" aria-label="Menu lainnya">
          <button type="button" aria-label="Tutup" onClick={() => setMore(false)} className="adm-sheet-backdrop absolute inset-0 bg-black/50" />
          <div className="adm-sheet absolute inset-x-0 bottom-0 rounded-t-[28px] bg-[var(--bg-elevated)] px-4 pb-[max(16px,env(safe-area-inset-bottom))] pt-2.5 text-[var(--text-primary)]">
            <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-[var(--border-default)]" aria-hidden />
            <div className="mb-2 px-1 text-[13px] font-medium text-[var(--text-tertiary)]">Menu lainnya</div>
            <ul className="space-y-1">
              {rest.map((n) => (
                <li key={n.to}>
                  <NavLink
                    to={n.to}
                    className={({ isActive }) =>
                      `flex items-center gap-3 rounded-2xl px-3 py-3 transition-colors ${isActive ? 'bg-[var(--accent-soft)] text-[var(--accent-fg)]' : 'hover:bg-[var(--state-hover)] active:bg-[var(--state-hover)]'}`
                    }
                  >
                    {({ isActive }) => (
                      <>
                        <span
                          className={`grid size-10 shrink-0 place-items-center rounded-xl ${isActive ? 'bg-[var(--accent)] text-white' : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)]'}`}
                        >
                          <n.icon size={19} strokeWidth={1.8} />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-[15px] font-medium">{n.label}</span>
                          <span className="block truncate text-[12.5px] text-[var(--text-tertiary)]">{BNAV_MORE_DESC[n.to]}</span>
                        </span>
                        <ChevronRight size={17} className="shrink-0 text-[var(--text-tertiary)]" />
                      </>
                    )}
                  </NavLink>
                </li>
              ))}
            </ul>
            <div className="mt-2 border-t border-[var(--border-soft)] pt-2">
              <Link to="/buat" className="flex items-center gap-3 rounded-2xl px-3 py-3 text-[14px] text-[var(--text-secondary)] hover:bg-[var(--state-hover)]">
                <span className="grid size-10 place-items-center rounded-xl bg-[var(--bg-subtle)]">
                  <ArrowLeft size={18} />
                </span>
                Kembali ke aplikasi
              </Link>
            </div>
          </div>
        </div>
      )}
      <nav className="fixed inset-x-0 bottom-0 z-40 bg-[var(--frame)] px-2 pb-[max(8px,env(safe-area-inset-bottom))] md:hidden" aria-label="Menu admin">
        <div className="relative grid" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
          <span className="adm-bnav-pill" style={{ width: `calc(${100 / cols}% - 4px)`, left: 2, transform: `translateX(calc(${pill * 100}% + ${pill * 4}px))` }} aria-hidden />
          {main.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={'end' in n ? n.end : false}
              className={({ isActive }) =>
                `relative z-[1] flex h-16 flex-col items-center justify-center gap-0.5 text-[11px] transition-colors ${isActive ? 'text-[var(--text-primary)]' : 'text-[var(--frame-ink)]'}`
              }
            >
              <n.icon size={21} strokeWidth={1.8} />
              <span>{'short' in n ? n.short : n.label}</span>
            </NavLink>
          ))}
          <button
            type="button"
            aria-haspopup="dialog"
            aria-expanded={more}
            onClick={() => setMore(true)}
            className={`relative z-[1] flex h-16 flex-col items-center justify-center gap-0.5 text-[11px] transition-colors ${activeRest ? 'text-[var(--text-primary)]' : 'text-[var(--frame-ink)]'}`}
          >
            {activeRest ? <activeRest.icon size={21} strokeWidth={1.8} /> : <Grip size={21} strokeWidth={1.8} />}
            <span className="max-w-full truncate px-1">{activeRest ? ('short' in activeRest ? activeRest.short : activeRest.label) : 'Lainnya'}</span>
          </button>
        </div>
      </nav>
    </>
  );
}

function NoAccess() {
  return (
    <div className="grid min-h-[70dvh] place-items-center p-6 text-center">
      <div>
        <h1 className="text-[20px] font-medium text-[var(--text-primary)]">Khusus admin</h1>
        <p className="mt-1 text-[14px] text-[var(--text-secondary)]">Akun ini tidak punya akses ke dashboard admin.</p>
        <Link to="/buat" className="mt-4 inline-block text-[14px] font-medium text-[var(--accent-fg)] hover:underline">
          Kembali ke aplikasi
        </Link>
      </div>
    </div>
  );
}

export default function AdminApp() {
  const { user } = useSession();
  const location = useLocation();
  const [theme, setTheme] = useState<Theme>(initialTheme);
  const toggle = () =>
    setTheme((t) => {
      const next = t === 'dark' ? 'light' : 'dark';
      localStorage.setItem(THEME_KEY, next);
      return next;
    });
  const [sidebar, setSidebar] = useState(() => localStorage.getItem(SIDEBAR_KEY) !== 'hidden');
  const toggleSidebar = () =>
    setSidebar((open) => {
      localStorage.setItem(SIDEBAR_KEY, open ? 'hidden' : 'shown');
      return !open;
    });
  const index = activeIndex(location.pathname);

  useEffect(() => {
    const prev = document.title;
    document.title = 'Admin · Video Jualan';
    return () => {
      document.title = prev;
    };
  }, []);
  useEffect(() => {
    const meta = document.querySelector('meta[name="theme-color"]');
    const prev = meta?.getAttribute('content');
    meta?.setAttribute('content', theme === 'dark' ? '#000000' : '#0e0f11');
    return () => {
      if (prev) meta?.setAttribute('content', prev);
    };
  }, [theme]);

  return (
    <ThemeCtx.Provider value={{ theme, toggle, sidebar, toggleSidebar }}>
      <div className="adm min-h-dvh" data-theme={theme}>
        <div className="md:flex md:h-dvh md:py-4 md:pr-4">
          <Sidebar index={index} theme={theme} toggle={toggle} open={sidebar} />
          <main className="min-h-dvh min-w-0 flex-1 bg-[var(--panel)] pb-24 md:min-h-0 md:overflow-y-auto md:rounded-[28px] md:pb-8">
            {user?.isAdmin ? (
              <div key={location.pathname} className="adm-enter">
                <Routes>
                  <Route index element={<OverviewPage />} />
                  <Route path="pengguna" element={<UsersPage />} />
                  <Route path="generate" element={<GenerationsPage />} />
                  <Route path="mesin-ai" element={<AiEnginePage />} />
                  <Route path="harga" element={<PricingPage />} />
                  <Route path="pesanan" element={<OrdersPage />} />
                  <Route path="affiliate" element={<AffiliatePage />} />
                  <Route path="iklan" element={<AdsPage />} />
                  <Route path="log" element={<AuditPage />} />
                  <Route path="*" element={<OverviewPage />} />
                </Routes>
              </div>
            ) : (
              <NoAccess />
            )}
          </main>
        </div>
        <BottomNav index={index} />
      </div>
    </ThemeCtx.Provider>
  );
}
