// Pintu masuk mesin director untuk server Rust (dijalankan di QuickJS).
// Semua fungsi menerima & mengembalikan string JSON supaya pertukaran data Rust <-> JS sederhana dan aman.
// Hasil: { ok: true, ...data } atau { ok: false, error } (pesan Bahasa Indonesia, aman ditampilkan).
// Dibundel oleh scripts/build-core.mjs menjadi backend/js/director-core.js (IIFE, global `UgcCore`).
import { finishEnrich, finishVariation, prepareEnrich, prepareVariation } from './llm-director';

function wrap<T>(fn: () => T): string {
  try {
    return JSON.stringify({ ok: true, ...(fn() as object) });
  } catch (err) {
    return JSON.stringify({ ok: false, error: err instanceof Error ? err.message : 'Gagal memproses data.' });
  }
}

export function prepareEnrichJson(input: string): string {
  return wrap(() => {
    const { templateId, answers } = JSON.parse(input);
    return prepareEnrich(String(templateId || ''), answers);
  });
}

export function finishEnrichJson(input: string): string {
  return wrap(() => {
    const { answers, basePack, raw } = JSON.parse(input);
    return finishEnrich(answers, basePack, String(raw || ''));
  });
}

export function prepareVariationJson(input: string): string {
  return wrap(() => {
    const { scene, bible, answers, seed } = JSON.parse(input);
    return prepareVariation(scene, bible, answers, Number(seed) || Date.now());
  });
}

export function finishVariationJson(input: string): string {
  return wrap(() => {
    const { scene, bible, answers, offline, raw } = JSON.parse(input);
    return finishVariation(scene, bible, answers, offline, String(raw || ''));
  });
}
