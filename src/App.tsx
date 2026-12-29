import { lazy, Suspense, useEffect, type ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { PageFallback } from '@/components/ui/PageFallback';
import { LandingPage } from '@/pages/LandingPage';
import { homePath, SessionProvider, useSession } from '@/lib/session';
import { clearPendingVideo, isVideoStart, readPendingVideo, savePendingVideo } from '@/lib/pendingVideo';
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
const AffiliatePage = lazy(() => import('@/pages/AffiliatePage').then((m) => ({ default: m.AffiliatePage })));
const KreditPage = lazy(() => import('@/pages/KreditPage').then((m) => ({ default: m.KreditPage })));
// Dashboard admin: chunk terpisah, hanya diunduh saat /admin dibuka.
const AdminApp = lazy(() => import('@/pages/admin/AdminApp'));

const ROUTER_BASENAME = (import.meta.env.BASE_URL || '/').replace(/\/+$/, '') || undefined;

/** Wajib login. `access` = wajib punya paket / pembeli Member Area. */
function RequireUser({ access, children }: { access?: boolean; children: ReactNode }) {
  const { user, loading } = useSession();
  const location = useLocation();
  const here = location.pathname + location.search;
  const allowed = Boolean(user?.hasAccess);
  useEffect(() => {
    if (loading || !isVideoStart(here)) return;
    if (allowed) clearPendingVideo();
    else savePendingVideo(here);
  }, [loading, allowed, here]);
  if (loading) return <PageFallback />;
  if (!user) return <Navigate to={`/masuk?next=${encodeURIComponent(here)}`} replace />;
  if (access && !user.hasAccess) return <Navigate to="/kredit?locked=1" replace />;
  // Paketnya sudah aktif: lanjutkan video yang tadi dimulai dari landing page.
  const pending = access && location.pathname === '/mulai' ? readPendingVideo() : null;
  if (pending) return <Navigate to={pending} replace />;
  return <>{children}</>;
}

/** Sudah login: halaman masuk/daftar langsung diteruskan ke ?next= bila boleh dibuka (halaman affiliate tidak butuh paket). */
function GuestOnly({ children }: { children: ReactNode }) {
  const { user, loading } = useSession();
  const next = new URLSearchParams(useLocation().search).get('next');
  const allowed = Boolean(user?.hasAccess);
  useEffect(() => {
    if (!loading && !allowed && isVideoStart(next)) savePendingVideo(next);
  }, [loading, allowed, next]);
  if (loading) return <PageFallback />;
  if (user) {
    // /oauth/ disajikan server (bukan SPA) dan dibuka dengan muat ulang penuh oleh halaman masuk.
    const open = next && /^\/(?![/\\]|oauth\/)/.test(next) && (user.hasAccess || next === '/affiliate');
    return <Navigate to={open ? next : homePath(user)} replace />;
  }
  return <>{children}</>;
}

const DIMUAT_DI_UTAMA = window.location.pathname.replace(/\/+$/, '') === (ROUTER_BASENAME ?? '');

/** Halaman utama adalah HTML statis (public/affiliasi) di luar aplikasi ini, jadi pindah ke "/" harus memuat ulang.
 *  Bila aplikasi justru dimuat di "/" (server tanpa aturan itu), tampilkan LP ini supaya tidak memuat ulang terus. */
function HalamanUtama() {
  useEffect(() => {
    if (!DIMUAT_DI_UTAMA) window.location.reload();
  }, []);
  return DIMUAT_DI_UTAMA ? <LandingPage /> : <PageFallback />;
}

/** Meta Pixel: dipasang setelah config & status login diketahui, PageView tiap pindah halaman. Admin tidak dilacak.
 *  "/" juga dilewati: halaman utama mengirim PageView-nya sendiri. */
function MetaPixelTracker() {
  const { config, user, loading } = useSession();
  const { pathname } = useLocation();
  const ids = config?.metaPixelIds;
  useEffect(() => {
    if (loading || !ids?.length || pathname === '/' || pathname.startsWith('/admin')) return;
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
            <Route path="/" element={<HalamanUtama />} />
            <Route path="/video-ai" element={<LandingPage />} />
            <Route path="/masuk" element={<GuestOnly><AuthPages.Masuk /></GuestOnly>} />
            <Route path="/daftar" element={<GuestOnly><AuthPages.Daftar /></GuestOnly>} />
            <Route path="/lupa-password" element={<AuthPages.Lupa />} />
            <Route path="/reset-password" element={<AuthPages.Reset />} />
            <Route path="/kredit" element={<RequireUser><KreditPage /></RequireUser>} />
            <Route path="/affiliate" element={<RequireUser><AffiliatePage /></RequireUser>} />
            <Route path="/admin/*" element={<RequireUser><AdminApp /></RequireUser>} />
            <Route path="/*" element={<RequireUser access><AppRoutes /></RequireUser>} />
          </Routes>
        </Suspense>
      </SessionProvider>
    </BrowserRouter>
  );
}
