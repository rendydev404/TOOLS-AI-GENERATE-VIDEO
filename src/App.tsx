import { lazy, Suspense, useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { PageFallback } from '@/components/ui/PageFallback';
import { LandingPage } from '@/pages/LandingPage';
import { IS_MEMBER_EMBED, MEMBER_TOOL_URL, TOOL_ENABLED } from '@/lib/paths';

// `TOOL_ENABLED` is a build-time constant: in the public build this import is removed entirely.
const AppRoutes = TOOL_ENABLED ? lazy(() => import('@/AppRoutes')) : null;

const ROUTER_BASENAME = (import.meta.env.BASE_URL || '/').replace(/\/+$/, '') || undefined;

/** Public build: every tool URL sends the visitor to the Member Area, which handles login and purchase. */
function GoToMemberArea() {
  useEffect(() => {
    window.location.replace(MEMBER_TOOL_URL);
  }, []);
  return <PageFallback />;
}

export function App() {
  return (
    <BrowserRouter basename={ROUTER_BASENAME}>
      <Routes>
        {/* Members already own the tool, so the Member Area build opens straight into it. */}
        <Route
          path="/"
          element={IS_MEMBER_EMBED ? <Navigate to="/buat" replace /> : <LandingPage />}
        />
        <Route
          path="/*"
          element={
            AppRoutes ? (
              <Suspense fallback={<PageFallback />}>
                <AppRoutes />
              </Suspense>
            ) : (
              <GoToMemberArea />
            )
          }
        />
      </Routes>
    </BrowserRouter>
  );
}
