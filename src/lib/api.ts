import type { CreditInfo } from '@/lib/session';
import { createOfflineSceneVariation, generateOfflinePack } from '@shared/director';
import { getTemplateById } from '@shared/templates';
import type { Answers, Pack, Scene } from '@shared/types';
import type { PhotoAspect } from '@shared/photo-director';
import { photoAspectToImageAspect } from '@shared/generate-plan';
import { loadPhoto } from '@/lib/photos';

import { API_BASE } from '@/lib/session';

export { APP_BASE, resolveAssetUrl } from '@/lib/paths';
export { API_BASE } from '@/lib/session';

export interface ServerHealth {
  ok: boolean;
  version: string;
  llmAvailable: boolean;
  provider: string | null;
  model: string;
  /** true bila server bisa generate foto (NEXABOT_API_KEY terisi); selama false, tombol buat foto tampil "Segera hadir". */
  photoGenAvailable?: boolean;
  /** true selama Foto Produk lewat jalur cepat tanpa foto acuan (PHOTO_FAST_ONLY, default aktif sejak 10 Des 2026). */
  photoFastOnly?: boolean;
  /** true bila server punya NEXABOT_API_KEY (generate video & foto langsung di aplikasi). */
  generateAvailable?: boolean;
}

export async function fetchServerHealth(): Promise<ServerHealth> {
  try {
    const res = await fetch(`${API_BASE}/health`, { method: 'GET', credentials: 'same-origin' });
    if (!res.ok) throw new Error('Health not ok');
    return (await res.json()) as ServerHealth;
  } catch {
    return {
      ok: false,
      version: '0.4.0',
      llmAvailable: false,
      provider: null,
      model: 'offline-local',
      photoGenAvailable: false,
    };
  }
}

export async function generatePackSmart(
  templateId: string,
  answers: Answers,
  preferLlm: boolean
): Promise<{ pack: Pack; usedLlm: boolean }> {
  const tpl = getTemplateById(templateId);
  if (!tpl) throw new Error('Template tidak ditemukan.');

  const offlinePack = generateOfflinePack(tpl, answers);
  if (!preferLlm) {
    return { pack: offlinePack, usedLlm: false };
  }

  try {
    const res = await fetch(`${API_BASE}/director/enrich`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ templateId, answers }),
    });
    if (!res.ok) {
      return { pack: offlinePack, usedLlm: false };
    }
    const data = (await res.json()) as { pack?: Pack; enriched?: boolean };
    if (data.pack) {
      return { pack: data.pack, usedLlm: Boolean(data.enriched) };
    }
    return { pack: offlinePack, usedLlm: false };
  } catch {
    return { pack: offlinePack, usedLlm: false };
  }
}

export async function generateVariationSmart(
  scene: Scene,
  bible: Pack['bible'],
  answers: Answers,
  preferLlm: boolean,
  seed: number
): Promise<{ scene: Scene; source: 'offline' | 'llm' }> {
  const fallback = createOfflineSceneVariation(scene, bible, answers, seed);
  if (!preferLlm) {
    return { scene: fallback, source: 'offline' };
  }
  try {
    const res = await fetch(`${API_BASE}/director/variation`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ scene, bible, answers, seed }),
    });
    if (!res.ok) return { scene: fallback, source: 'offline' };
    const data = (await res.json()) as { scene?: Scene; source?: 'offline' | 'llm' };
    if (data.scene) {
      return { scene: data.scene, source: data.source ?? 'offline' };
    }
    return { scene: fallback, source: 'offline' };
  } catch {
    return { scene: fallback, source: 'offline' };
  }
}

export function downloadTextFile(filename: string, content: string, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}



/** Buat satu foto produk (1 kredit) lewat server. Foto produk dari browser ikut dikirim sebagai acuan. */
export async function generateProductPhotoApi(
  prompt: string,
  aspect: PhotoAspect,
  productPhotoId?: string
): Promise<{ blob: Blob; credits?: CreditInfo }> {
  const refs: Blob[] = [];
  if (productPhotoId) {
    const blob = await loadPhoto(productPhotoId);
    if (!blob) throw new Error('Foto produk tidak ada di browser ini. Unggah ulang fotonya.');
    refs.push(blob);
  }
  const { generateImageApi } = await import('@/lib/generate');
  const r = await generateImageApi(prompt, photoAspectToImageAspect(aspect), refs, 'photo');
  return { blob: r.blob, credits: r.credits };
}
