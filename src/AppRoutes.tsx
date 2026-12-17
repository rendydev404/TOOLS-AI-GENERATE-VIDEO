import { lazy, Suspense, useEffect } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { AppProvider } from '@/context/AppContext';
import { WizardPage } from '@/pages/WizardPage';
import { BuatPage } from '@/pages/BuatPage';
import { PageFallback } from '@/components/ui/PageFallback';

const ProjectDetailPage = lazy(() =>
  import('@/pages/ProjectDetailPage').then((m) => ({ default: m.ProjectDetailPage }))
);
const ProjectsPage = lazy(() =>
  import('@/pages/ProjectsPage').then((m) => ({ default: m.ProjectsPage }))
);
const TemplatesPage = lazy(() =>
  import('@/pages/TemplatesPage').then((m) => ({ default: m.TemplatesPage }))
);
const LibraryBrandPage = lazy(() =>
  import('@/pages/LibraryBrandPage').then((m) => ({ default: m.LibraryBrandPage }))
);
const BatchPage = lazy(() =>
  import('@/pages/BatchPage').then((m) => ({ default: m.BatchPage }))
);
const PhotoStudioPage = lazy(() =>
  import('@/pages/PhotoStudioPage').then((m) => ({ default: m.PhotoStudioPage }))
);
const LinkVideoPage = lazy(() => import('@/pages/LinkVideoPage').then((m) => ({ default: m.LinkVideoPage })));
const TextToVideoPage = lazy(() => import('@/pages/TextToVideoPage').then((m) => ({ default: m.TextToVideoPage })));
const MotionControlPage = lazy(() => import('@/pages/MotionControlPage').then((m) => ({ default: m.MotionControlPage })));
const MulaiPage = lazy(() => import('@/pages/MulaiPage').then((m) => ({ default: m.MulaiPage })));
const GeneratePage = lazy(() =>
  import('@/pages/GeneratePage').then((m) => ({ default: m.GeneratePage }))
);
const EditorPage = lazy(() => import('@/pages/EditorPage').then((m) => ({ default: m.EditorPage })));
const McpPage = lazy(() => import('@/pages/McpPage').then((m) => ({ default: m.McpPage })));
const SettingsPage = lazy(() =>
  import('@/pages/SettingsPage').then((m) => ({ default: m.SettingsPage }))
);

function GlobalShortcuts() {
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key.toLowerCase() === 'n' && location.pathname !== '/buat') {
        e.preventDefault();
        navigate('/buat');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [navigate, location.pathname]);

  return null;
}

/** The tool itself. Loaded on demand so landing-page visitors don't download it. */
export default function AppRoutes() {
  return (
    <AppProvider>
      <GlobalShortcuts />
      <Suspense fallback={<PageFallback />}>
        <Routes>
          <Route path="/mulai" element={<MulaiPage />} />
          <Route path="/teks-video" element={<TextToVideoPage />} />
          <Route path="/motion-control" element={<MotionControlPage />} />
          <Route path="/buat" element={<BuatPage />} />
          <Route path="/buat/link" element={<LinkVideoPage />} />
          <Route path="/buat/link/:id" element={<LinkVideoPage />} />
          <Route path="/bebas" element={<WizardPage key="bebas" kind="bebas" />} />
          <Route path="/foto" element={<PhotoStudioPage />} />
          <Route path="/proyek" element={<ProjectsPage />} />
          <Route path="/proyek/:id" element={<ProjectDetailPage />} />
          <Route path="/proyek/:id/generate" element={<GeneratePage />} />
          <Route path="/template" element={<TemplatesPage />} />
          <Route path="/pustaka" element={<LibraryBrandPage />} />
          <Route path="/massal" element={<BatchPage />} />
          <Route path="/edit/:draftId?" element={<EditorPage />} />
          <Route path="/fitur-mcp" element={<McpPage />} />
          <Route path="/pengaturan" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </AppProvider>
  );
}
