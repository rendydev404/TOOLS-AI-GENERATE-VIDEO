// Pintu masuk mesin director untuk server Rust (dijalankan di QuickJS).
// Semua fungsi menerima & mengembalikan string JSON supaya pertukaran data Rust <-> JS sederhana dan aman.
// Hasil: { ok: true, ...data } atau { ok: false, error } (pesan Bahasa Indonesia, aman ditampilkan).
// Dibundel oleh scripts/build-core.mjs menjadi backend/js/director-core.js (IIFE, global `UgcCore`).
import { finishEnrich, finishVariation, prepareEnrich, prepareVariation } from './llm-director';
import { pageNote, readProductPage } from './link/page-reader';
import { parseProductLink } from './link/product-url';
import { finalizeScript, prepareScript, reviewScript } from './link/script-writer';
import { finishVideo, planVideo } from './link/video-job';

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

// ---------------------------------------------------------------- Video dari link produk (backend/src/link_video.rs)

/** { link } -> { url, marketplace } */
export function parseLinkJson(input: string): string {
  return wrap(() => parseProductLink(String(JSON.parse(input).link || '')));
}

/** { html, url } -> data produk + `note` (pesan untuk pengguna bila ada yang tidak terbaca). */
export function readLinkPageJson(input: string): string {
  return wrap(() => {
    const { html, url } = JSON.parse(input);
    const page = readProductPage(String(html || ''), String(url || ''));
    return { ...page, note: pageNote(page, String(url || '')) };
  });
}

export function prepareLinkScriptJson(input: string): string {
  return wrap(() => ({ plan: prepareScript(JSON.parse(input)) }));
}

export function reviewLinkScriptJson(input: string): string {
  return wrap(() => {
    const { raw, plan } = JSON.parse(input);
    return reviewScript(String(raw || ''), plan);
  });
}

export function finalizeLinkScriptJson(input: string): string {
  return wrap(() => {
    const { candidate, plan } = JSON.parse(input);
    return { script: finalizeScript(candidate, plan) };
  });
}

/** { script, settings, description } -> { imagePrompts, videoPrompt, durationS, photoRefs } */
export function planLinkVideoJson(input: string): string {
  return wrap(() => {
    const { script, settings, description } = JSON.parse(input);
    return planVideo(script, settings, typeof description === 'string' ? description : undefined);
  });
}

/** Cek ucapan, titik potong, dan subtitle. Lihat FinishInput. */
export function finishLinkVideoJson(input: string): string {
  return wrap(() => finishVideo(JSON.parse(input)));
}
