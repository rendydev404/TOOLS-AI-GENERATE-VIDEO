import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  Bookmark,
  Camera,
  Clapperboard,
  Coins,
  ExternalLink,
  Folder,
  HandCoins,
  LogOut,
  Move3d,
  PlugZap,
  ShoppingBag,
  SlidersHorizontal,
  Sparkles,
  Type,
  Table2,
} from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { useSession } from '@/lib/session';
import { NotificationBell } from '@/components/NotificationBell';
import { ToastViewport } from '@/components/ui/Primitives';
import { StudioFlowLogo } from '@/components/ui/StudioFlowLogos';

const FLOW_URL = 'https://flow.google.com/?hl=en';

// Dua tipe video: Affiliate (jualan) & Bebas (drama, horor, dll). Di HP keduanya dipilih dari Mulai supaya tetap 6 ikon.
const NAV_ITEMS = [
  { to: '/mulai', label: 'Mulai', mobileLabel: 'Mulai', icon: Sparkles, exact: false },
  { to: '/buat', label: 'Video Affiliate', mobileLabel: 'Affiliate', icon: ShoppingBag, exact: true, mobileHidden: true },
  { to: '/bebas', label: 'Video Bebas', mobileLabel: 'Bebas', icon: Clapperboard, exact: false, mobileHidden: true },
  { to: '/teks-video', label: 'Text to Video', mobileLabel: 'Teks', icon: Type, exact: false, mobileHidden: true },
  { to: '/motion-control', label: 'Motion Control', mobileLabel: 'Motion', icon: Move3d, exact: false, mobileHidden: true },
  { to: '/foto', label: 'Foto Produk', mobileLabel: 'Foto', icon: Camera, exact: false },
  { to: '/proyek', label: 'Proyek Saya', mobileLabel: 'Proyek', icon: Folder, exact: false },
  { to: '/massal', label: 'Massal CSV', mobileLabel: 'Massal', icon: Table2, exact: false },
  { to: '/pustaka', label: 'Pustaka', mobileLabel: 'Pustaka', icon: Bookmark, exact: false },
  { to: '/fitur-mcp', label: 'MCP', mobileLabel: 'MCP', icon: PlugZap, exact: false, mobileHidden: true },
  { to: '/affiliate', label: 'Dapat Komisi', mobileLabel: 'Komisi', icon: HandCoins, exact: false, mobileHidden: true },
  {
    to: '/pengaturan',
    label: 'Pengaturan',
    mobileLabel: 'Setelan',
    icon: SlidersHorizontal,
    exact: false,
  },
];

// Item navigasi bergaya sidebar Google Flow: tinggi 48px, sudut 16px, sorotan abu saat aktif.
const navItemClass = (active: boolean) =>
  `flex h-12 shrink-0 items-center gap-3.5 rounded-2xl px-4 text-[15px] transition-colors ${
    active
      ? 'bg-[var(--state-active)] text-[var(--text-primary)]'
      : 'text-[var(--text-primary)] hover:bg-[var(--state-hover)]'
  }`;

export function AppShell({
  actions,
  bottomBar,
  children,
}: {
  breadcrumbs?: Array<{ label: string; to?: string }>;
  actions?: React.ReactNode;
  bottomBar?: React.ReactNode;
  children: React.ReactNode;
}) {
  const location = useLocation();
  const { projects, toasts, health } = useApp();
  const { user, logout, config } = useSession();
  const navItems = NAV_ITEMS.filter((i) => i.to !== '/affiliate' || config?.affiliateRatePct != null);
  const balance = user?.credits.balance ?? 0;
  // Foto Produk dikunci "Segera hadir" selama server belum punya kunci API gambar.
  const fotoLocked = health.photoGenAvailable === false;

  const isNavActive = (to: string, exact: boolean) => {
    if (exact) {
      return (
        location.pathname === '/' ||
        location.pathname.startsWith('/buat') ||
        location.pathname.startsWith('/template')
      );
    }
    return location.pathname.startsWith(to);
  };

  return (
    <div className="flex min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* ==================== DESKTOP SIDEBAR (gaya Flow) ==================== */}
      <aside className="z-30 hidden bg-[var(--bg-canvas)] md:fixed md:inset-y-0 md:left-0 md:flex md:w-[248px] md:shrink-0 md:flex-col">
        <div className="flex h-full flex-col px-4 pb-4 pt-4">
          <div className="flex items-center justify-between gap-2">
            <Link to="/" className="flex h-10 min-w-0 items-center gap-3 rounded-xl pl-2">
              <StudioFlowLogo size={28} />
              <div className="min-w-0">
                <div className="font-display text-[16px] font-medium leading-none text-[var(--text-primary)]">
                  Video Jualan
                </div>
                <div className="mt-1 whitespace-nowrap text-[11.5px] leading-none text-[var(--text-tertiary)]">Affiliate & video bebas</div>
              </div>
            </Link>
            <NotificationBell />
          </div>

          <nav className="mt-5 flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto" aria-label="Menu Utama">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = isNavActive(item.to, item.exact);
              const count = item.to === '/proyek' && projects.length > 0 ? projects.length : null;

              return (
                <Link key={item.to} to={item.to} className={navItemClass(active)} aria-current={active ? 'page' : undefined}>
                  <Icon size={20} strokeWidth={1.75} />
                  <span className="truncate">{item.label}</span>
                  {count !== null && (
                    <span className="ml-auto text-[12.5px] text-[var(--text-tertiary)] tnum">{count}</span>
                  )}
                  {item.to === '/foto' && fotoLocked && (
                    <span className="ml-auto rounded-full bg-[var(--warning-soft)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--warning-fg)]">
                      Segera
                    </span>
                  )}
                </Link>
              );
            })}
          </nav>

          <div className="mt-auto flex flex-col gap-1 border-t border-[var(--border-default)] pt-3">
            <a href={FLOW_URL} target="_blank" rel="noreferrer" className={navItemClass(false)}>
              <ExternalLink size={19} strokeWidth={1.75} />
              <span>Opsi Google Flow</span>
            </a>
            {user && (
              <div className="mt-2 rounded-2xl border border-[var(--border-default)] p-3">
                <div className="truncate text-[13px] text-[var(--text-secondary)]" title={user.email}>
                  {user.name || user.email}
                </div>
                <div className="mt-2 flex items-center justify-between gap-2">
                  <Link
                    to="/kredit"
                    className="inline-flex items-center gap-1.5 rounded-full bg-[var(--brand-soft)] px-3 py-1.5 text-[13px] font-medium text-[var(--text-primary)] hover:bg-[var(--state-active)]"
                  >
                    <Coins size={14} /> {balance} kredit
                  </Link>
                  <button
                    type="button"
                    onClick={async () => {
                      await logout();
                      window.location.href = '/';
                    }}
                    aria-label="Keluar"
                    className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--text-tertiary)] hover:bg-[var(--state-hover)] hover:text-[var(--text-primary)]"
                  >
                    <LogOut size={15} />
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </aside>

      {/* ==================== MAIN CONTENT AREA ==================== */}
      <div className="flex min-w-0 flex-1 flex-col md:pl-[248px]">
        {/* Mobile Top Header */}
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between bg-[var(--bg-canvas)]/90 px-3 backdrop-blur md:hidden">
          <div className="flex shrink-0 items-center gap-1">
            <Link to="/" className="flex items-center gap-2.5 px-1">
              <StudioFlowLogo size={26} />
              <span className={`font-display text-[16px] font-medium ${actions ? 'sr-only' : ''}`}>Video Jualan</span>
            </Link>
          </div>

          <div className="flex min-w-0 items-center gap-2">
            {actions}
            <NotificationBell />
            <Link
              to="/kredit"
              aria-label={`${balance} kredit`}
              className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-[var(--brand-soft)] px-3 text-[13px] font-medium text-[var(--text-primary)]"
            >
              <Coins size={14} /> {balance}
            </Link>
          </div>
        </header>

        {actions && (
          <div className="mx-auto hidden w-full max-w-[900px] justify-end px-8 pt-6 md:flex">{actions}</div>
        )}

        <main
          className={`mx-auto w-full max-w-[900px] flex-1 px-4 py-6 sm:px-8 md:py-9 ${
            bottomBar ? 'pb-44 md:pb-32' : 'pb-24 md:pb-12'
          }`}
        >
          {children}
        </main>

        {/* Bar aksi mengambang, bentuknya seperti kotak prompt di Flow */}
        {bottomBar && (
          <div className="pointer-events-none fixed bottom-16 left-0 right-0 z-20 px-3 pb-3 sm:px-8 md:bottom-0 md:left-[248px] md:pb-5">
            <div className="pointer-events-auto mx-auto flex max-w-[900px] flex-wrap items-center justify-between gap-3 rounded-3xl border border-[var(--border-soft)] bg-[var(--bg-surface)]/95 px-4 py-3 shadow-[var(--shadow-lg)] backdrop-blur">
              {bottomBar}
            </div>
          </div>
        )}
      </div>

      {/* ==================== MOBILE BOTTOM NAV ==================== */}
      <nav
        aria-label="Navigasi Bawah"
        className="fixed bottom-0 left-0 right-0 z-30 grid h-16 grid-cols-6 border-t border-[var(--border-soft)] bg-[var(--bg-canvas)] px-1 md:hidden"
      >
        {navItems.filter((item) => !('mobileHidden' in item && item.mobileHidden)).map((item) => {
          const Icon = item.icon;
          const active = isNavActive(item.to, item.exact);
          const count = item.to === '/proyek' && projects.length > 0 ? projects.length : null;

          return (
            <Link
              key={item.to}
              to={item.to}
              aria-current={active ? 'page' : undefined}
              className="relative flex flex-col items-center justify-center gap-1"
            >
              <div
                className={`relative flex h-8 w-14 items-center justify-center rounded-full transition-colors ${
                  active ? 'bg-[var(--state-active)] text-[var(--text-primary)]' : 'text-[var(--text-secondary)]'
                }`}
              >
                <Icon size={19} strokeWidth={1.75} />
                {count !== null && (
                  <span className="absolute -top-1 right-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--accent)] px-1 text-[9.5px] font-medium text-white tnum">
                    {count}
                  </span>
                )}
              </div>
              <span
                className={`text-[11px] leading-none ${
                  active ? 'font-medium text-[var(--text-primary)]' : 'text-[var(--text-tertiary)]'
                }`}
              >
                {item.mobileLabel}
              </span>
            </Link>
          );
        })}
      </nav>

      <ToastViewport toasts={toasts} />
    </div>
  );
}
