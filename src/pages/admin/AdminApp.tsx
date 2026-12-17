// Dashboard admin UGC Marketing: kerangka (sidebar dengan tab aktif yang menyatu ke panel dan bisa disembunyikan,
// bottom nav di HP, mode terang/gelap) dan rute halaman. Dimuat terpisah (lazy) hanya untuk admin.
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { Link, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import { ArrowLeft, Clapperboard, Cpu, HandCoins, History, LayoutGrid, Megaphone, Moon, PanelLeftClose, PanelLeftOpen, ReceiptText, Sun, Tags, Users } from 'lucide-react';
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
        <span
          className="grid size-10 place-items-center rounded-full bg-[var(--bg-muted)] text-[13px] font-medium text-[var(--text-primary)]"
          title={user?.email}
        >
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

function BottomNav({ index }: { index: number }) {
  return (
    <nav
      className="fixed inset-x-0 bottom-0 z-40 bg-[var(--frame)] px-2 pb-[max(8px,env(safe-area-inset-bottom))] md:hidden"
      aria-label="Menu admin"
    >
      <div className="relative grid" style={{ gridTemplateColumns: `repeat(${NAV.length}, minmax(0, 1fr))` }}>
        <span className="adm-bnav-pill" style={{ width: `calc(${100 / NAV.length}% - 4px)`, left: 2, transform: `translateX(calc(${index * 100}% + ${index * 4}px))` }} aria-hidden />
        {NAV.map((n) => (
          <NavLink
            key={n.to}
            to={n.to}
            end={'end' in n ? n.end : false}
            className={({ isActive }) =>
              `relative z-[1] flex h-16 flex-col items-center justify-center gap-0.5 text-[10px] transition-colors ${
                isActive ? 'text-[var(--text-primary)]' : 'text-[var(--frame-ink)]'
              }`
            }
          >
            <n.icon size={20} strokeWidth={1.8} />
            <span>{'short' in n ? n.short : n.label}</span>
          </NavLink>
        ))}
      </div>
    </nav>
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
