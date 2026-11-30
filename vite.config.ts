import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';

const BASE_PATH = process.env.VITE_BASE_PATH || '/';

export default defineConfig(({ command }) => ({
  base: BASE_PATH,
  define: {
    __MEMBER_EMBED__: JSON.stringify(BASE_PATH.startsWith('/member/')),
    // The video tool itself is only shipped in the Member Area build (behind login + purchase check)
    // and in local dev. The public standalone build keeps only the landing page; the tool code is
    // tree-shaken out so it cannot be loaded without going through the Member Area.
    __STUDIOFLOW_TOOL__: JSON.stringify(
      command === 'serve' || BASE_PATH.startsWith('/member/') || process.env.VITE_STANDALONE_TOOL === 'true'
    ),
  },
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
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8787',
        changeOrigin: true,
      },
    },
  },
}));
