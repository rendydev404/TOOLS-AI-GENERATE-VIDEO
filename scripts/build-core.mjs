// Bundel mesin director (TypeScript) menjadi satu file JS untuk server Rust (QuickJS).
// Jalankan sebelum `cargo build`: node scripts/build-core.mjs  (otomatis lewat `npm run build`).
import { build } from 'esbuild';
import fs from 'node:fs';

const outfile = 'backend/js/director-core.js';
await build({
  entryPoints: ['shared/core-entry.ts'],
  outfile,
  bundle: true,
  format: 'iife',
  globalName: 'UgcCore',
  platform: 'neutral',
  target: 'es2020',
  minify: true,
  legalComments: 'none',
  logLevel: 'warning',
});
console.log(`director core -> ${outfile} (${(fs.statSync(outfile).size / 1024).toFixed(0)} KB)`);
