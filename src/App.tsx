import { lazy, Suspense, useEffect, type ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { PageFallback } from '@/components/ui/PageFallback';
import { LandingPage } from '@/pages/LandingPage';
import { SessionProvider, useSession } from '@/lib/session';
import { initMetaPixel, trackMeta } from '@/lib/metaPixel';

// Kode alat (wizard, director, template) dimuat terpisah sebagai chunk "tool-*" yang hanya dikirim server
// ke pengguna yang punya akses. Halaman masuk/daftar/kredit tidak memuatnya.
const AppRoutes = lazy(() => import('@/AppRoutes'));
const AuthPages = {
  Masuk: lazy(() => import('@/pages/auth/AuthPages').then((m) => ({ default: m.MasukPage }))),
  Daftar: lazy(() => import('@/pages/auth/AuthPages').then((m) => ({ default: m.DaftarPage }))),
  Lupa: lazy(() => import('@/pages/auth/AuthPages').then((m) => ({ default: m.LupaPasswordPage }))),
  Reset: lazy(() => import('@/pages/auth/AuthPages').then((m) => ({ default: m.ResetPasswordPage }))),
};
const KreditPage = lazy(() => import('@/pages/KreditPage').then((m) => ({ default: m.KreditPage })));
// Dashboard admin: chunk terpisah, hanya diunduh saat /admin dibuka.
const AdminApp = lazy(() => import('@/pages/admin/AdminApp'));

const ROUTER_BASENAME = (import.meta.env.BASE_URL || '/').replace(/\/+$/, '') || undefined;

/** Wajib login. `access` = wajib punya paket / pembeli Member Area. */
function RequireUser({ access, children }: { access?: boolean; children: ReactNode }) {
  const { user, loading } = useSession();
  const location = useLocation();
  if (loading) return <PageFallback />;
  if (!user) {
    const next = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/masuk?next=${next}`} replace />;
  }
  if (access && !user.hasAccess) return <Navigate to="/kredit?locked=1" replace />;
  return <>{children}</>;
}

/** Sudah login: halaman masuk/daftar langsung diteruskan. */
function GuestOnly({ children }: { children: ReactNode }) {
  const { user, loading } = useSession();
  if (loading) return <PageFallback />;
  if (user) return <Navigate to={user.hasAccess ? '/mulai' : '/kredit'} replace />;
  return <>{children}</>;
}

/** Meta Pixel: dipasang setelah config & status login diketahui, PageView tiap pindah halaman. Admin tidak dilacak. */
function MetaPixelTracker() {
  const { config, user, loading } = useSession();
  const { pathname } = useLocation();
  const ids = config?.metaPixelIds;
  useEffect(() => {
    if (loading || !ids?.length || pathname.startsWith('/admin')) return;
    initMetaPixel(ids, user);
    trackMeta('PageView');
    // `user` sengaja tidak jadi dependensi: saldo yang berubah tidak boleh memicu PageView lagi.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname, loading, ids]);
  return null;
}

export function App() {
  return (
    <BrowserRouter basename={ROUTER_BASENAME}>
      <SessionProvider>
        <MetaPixelTracker />
        <Suspense fallback={<PageFallback />}>
          <Routes>
            <Route path="/" element={<LandingPage />} />
            <Route path="/masuk" element={<GuestOnly><AuthPages.Masuk /></GuestOnly>} />
            <Route path="/daftar" element={<GuestOnly><AuthPages.Daftar /></GuestOnly>} />
            <Route path="/lupa-password" element={<AuthPages.Lupa />} />
            <Route path="/reset-password" element={<AuthPages.Reset />} />
            <Route path="/kredit" element={<RequireUser><KreditPage /></RequireUser>} />
            <Route path="/admin/*" element={<RequireUser><AdminApp /></RequireUser>} />
            <Route path="/*" element={<RequireUser access><AppRoutes /></RequireUser>} />
          </Routes>
        </Suspense>
      </SessionProvider>
    </BrowserRouter>
  );
}
