import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';

// Modul kode alat (penyusun prompt, template, halaman alat). Chunk yang memuat salah satunya diberi awalan
// "tool-" dan server Rust hanya mengirimnya ke pengguna yang punya akses (pembeli paket / Member Area).
const TOOL_MODULE =
  /[\\/](shared[\\/](director|templates|photo-director|llm-director|generate-plan|nexabot)\.ts|shared[\\/](templates|flow-guide)\.json|src[\\/](AppRoutes\.tsx|context[\\/]AppContext\.tsx|components[\\/]layout[\\/]AppShell\.tsx|lib[\\/](api|generate|storage|photos)\.ts|pages[\\/](Wizard|ProjectDetail|Projects|Templates|LibraryBrand|Batch|PhotoStudio|Settings|Generate)Page\.tsx))$/;

export default defineConfig({
  base: process.env.VITE_BASE_PATH || '/',
  plugins: [react(), tailwindcss()],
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
