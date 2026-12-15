import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';

// Modul kode alat (penyusun prompt, template, halaman alat). Chunk yang memuat salah satunya diberi awalan
// "tool-" dan server Rust hanya mengirimnya ke pengguna yang punya akses (pembeli paket / Member Area).
const TOOL_MODULE =
  /[\\/](shared[\\/](director|templates|photo-director|llm-director|generate-plan|nexabot)\.ts|shared[\\/](templates|flow-guide)\.json|shared[\\/]link[\\/](script-writer|video-rules)\.ts|src[\\/](AppRoutes\.tsx|context[\\/]AppContext\.tsx|components[\\/]layout[\\/]AppShell\.tsx|lib[\\/](api|generate|storage|photos)\.ts|lib[\\/]editor[\\/]\w+\.ts|components[\\/]editor[\\/]\w+\.tsx|pages[\\/](Wizard|ProjectDetail|Projects|Templates|LibraryBrand|Batch|PhotoStudio|Settings|Generate|Buat|LinkVideo|Editor)Page\.tsx))$/;

// LP statis di public/affiliasi. Server Rust menyajikannya sendiri; server dev Vite tidak membuka index.html di dalam
// folder public, jadi tanpa ini /affiliasi jatuh ke aplikasi React dan dialihkan ke /masuk.
const lpStatis = (): Plugin => ({
  name: 'lp-statis',
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      const [jalur, kueri] = (req.url ?? '').split('?');
      const ekor = kueri ? `?${kueri}` : '';
      if (jalur === '/affiliasi') {
        res.writeHead(307, { Location: `/affiliasi/${ekor}` }).end();
        return;
      }
      if (jalur === '/affiliasi/') req.url = `/affiliasi/index.html${ekor}`;
      next();
    });
  },
});

export default defineConfig({
  base: process.env.VITE_BASE_PATH || '/',
  plugins: [react(), tailwindcss(), lpStatis()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      '@shared': path.resolve(__dirname, './shared'),
    },
  },
  build: {
    outDir: process.env.VITE_OUT_DIR || 'dist/client',
    emptyOutDir: true,
    target: 'es2022',
    rollupOptions: {
      output: {
        manualChunks: {
          vendor: ['react', 'react-dom', 'react-router-dom'],
          icons: ['lucide-react'],
        },
        chunkFileNames: (chunk) =>
          chunk.moduleIds.some((id) => TOOL_MODULE.test(id)) ? 'assets/tool-[name]-[hash].js' : 'assets/[name]-[hash].js',
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      // Server Rust (backend/): cargo run --manifest-path backend/Cargo.toml
      '/api': { target: 'http://127.0.0.1:8787', changeOrigin: true },
      '^/r/': { target: 'http://127.0.0.1:8787', changeOrigin: true },
    },
  },
});
