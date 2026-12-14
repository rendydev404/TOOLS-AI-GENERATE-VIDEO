// Video dari link produk: panggilan API (backend/src/link_video.rs) dan siapa yang boleh melihat fiturnya.
import { compressImage } from '@/lib/image';
import { blobToDataUri } from '@/lib/generate';
import { API_BASE, apiFetch, useSession } from '@/lib/session';
import type { Marketplace } from '@shared/link/product-url';
import type { ContentStyle, PresenterVoice, VideoScript } from '@shared/link/video-rules';

export interface LinkProject {
  id: number;
  /** '' = diisi sendiri tanpa link. */
  link: string;
  marketplace: Marketplace;
  product: { title: string; description: string; note: string | null };
  settings: { voice: PresenterVoice | 'auto'; style: ContentStyle };
  script: VideoScript | null;
  /** Sisa berapa kali AI boleh menulis naskah untuk produk ini. */
  scriptsLeft: number;
  status: 'draft' | 'writing';
  error: string | null;
  photos: { id: number; origin: 'shop' | 'upload' }[];
}

export type ScriptEdit = Pick<VideoScript, 'hook' | 'voiceover' | 'cta' | 'caption' | 'hashtags'>;

const call = async (path: string, method = 'GET', body?: unknown): Promise<LinkProject> =>
  (await apiFetch<{ project: LinkProject }>(`/link/projects${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body) }))
    .project;

export const createLinkProject = (link?: string) => call('', 'POST', { link });
export const getLinkProject = (id: number) => call(`/${id}`);
export const updateLinkProject = (
  id: number,
  patch: { product?: { title: string; description: string }; settings?: LinkProject['settings']; marketplace?: Marketplace }
) => call(`/${id}`, 'PATCH', patch);
export const writeLinkScript = (id: number) => call(`/${id}/script`, 'POST');
export const saveLinkScript = (id: number, script: ScriptEdit) => call(`/${id}/script`, 'PUT', script);
export const deleteLinkPhoto = (id: number, photo: number) => call(`/${id}/photos/${photo}`, 'DELETE');
export const linkPhotoUrl = (id: number, photo: number) => `${API_BASE}/link/projects/${id}/photos/${photo}`;

export async function addLinkPhoto(id: number, file: File): Promise<LinkProject> {
  return call(`/${id}/photos`, 'POST', { photo: await blobToDataUri(await compressImage(file)) });
}

/** true/false = boleh dilihat atau tidak; null = belum tahu (konfigurasi masih dimuat). Selama masa uji hanya admin. */
export function useLinkVideoVisible(): boolean | null {
  const { user, config } = useSession();
  if (user?.isAdmin || config?.linkVideoOpen) return true;
  return config ? false : null;
}
