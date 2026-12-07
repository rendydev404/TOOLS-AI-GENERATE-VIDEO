import { createOfflineSceneVariation, generateOfflinePack } from '@shared/director';
import { getTemplateById } from '@shared/templates';
import type { Answers, Pack, Scene } from '@shared/types';
import type { PhotoAspect } from '@shared/photo-director';
import { loadPhoto } from '@/lib/photos';

import { IS_MEMBER_EMBED } from '@/lib/paths';

export { APP_BASE, IS_MEMBER_EMBED, resolveAssetUrl } from '@/lib/paths';

export const API_BASE = (import.meta.env.VITE_API_BASE || '/api').replace(/\/+$/, '');

export interface ServerHealth {
  ok: boolean;
  version: string;
  llmAvailable: boolean;
  provider: string | null;
  model: string;
  /** true bila server punya PHOTO_GEN_API_KEY; selama false, tombol buat foto tampil "Segera hadir". */
  photoGenAvailable?: boolean;
}

export async function fetchServerHealth(): Promise<ServerHealth> {
  try {
    const res = await fetch(`${API_BASE}/health`, { method: 'GET', credentials: 'same-origin' });
    if (res.status === 401 && IS_MEMBER_EMBED) {
      window.location.href = '/member/masuk';
    }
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

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(new Error('Foto produk tidak bisa dibaca.'));
    r.readAsDataURL(blob);
  });
}

function base64ToBlob(base64: string, mime: string): Blob {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

/** Buat satu foto produk di server (API gambar). Foto produk dari browser ikut dikirim sebagai acuan. */
export async function generateProductPhotoApi(
  prompt: string,
  aspect: PhotoAspect,
  productPhotoId?: string
): Promise<{ blob: Blob; remaining?: number }> {
  let image: { mime: string; base64: string } | undefined;
  if (productPhotoId) {
    const blob = await loadPhoto(productPhotoId);
    if (!blob) throw new Error('Foto produk tidak ada di browser ini. Unggah ulang fotonya.');
    image = { mime: blob.type || 'image/jpeg', base64: await blobToBase64(blob) };
  }
  let res: Response;
  try {
    res = await fetch(`${API_BASE}/photo/generate`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ prompt, aspect, image }),
    });
  } catch {
    throw new Error('Koneksi terputus. Cek internet lalu coba lagi.');
  }
  if (res.status === 401 && IS_MEMBER_EMBED) window.location.href = '/member/masuk';
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
    image?: { mime: string; base64: string };
    remaining?: number;
  };
  if (!res.ok || !data.image) throw new Error(data.error || 'Gagal membuat foto. Coba lagi.');
  return { blob: base64ToBlob(data.image.base64, data.image.mime), remaining: data.remaining };
}
