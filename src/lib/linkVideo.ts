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
  /** wish = keinginan pengguna dengan kata-katanya sendiri, boleh kosong. */
  settings: { voice: PresenterVoice | 'auto'; style: ContentStyle; wish?: string };
  script: VideoScript | null;
  /** Sisa berapa kali AI boleh menulis naskah untuk produk ini. */
  scriptsLeft: number;
  /** photos & video = sedang dibuat; photos_wait = pembuat foto mati, menunggu pilihan pengguna. */
  status: 'draft' | 'writing' | 'photos' | 'photos_wait' | 'video';
  error: string | null;
  photos: { id: number; origin: 'shop' | 'upload' }[];
  /** Foto buatan AI untuk bahan video terakhir. */
  aiPhotos: number[];
  video: LinkVideo | null;
}

/** Video terakhir produk ini. expired = filenya sudah dihapus (lewat 72 jam). */
export interface LinkVideo {
  id: number;
  state: 'processing' | 'done' | 'failed' | 'expired';
  error: string | null;
  progress: string;
  /** Videonya sudah jadi, ucapannya sedang dicek. */
  checking: boolean;
  /** 2 = diulang otomatis karena ucapannya bermasalah. */
  attempt: number;
  seconds: number | null;
  issues: string[];
  startedAt: string;
  expiresAt: string | null;
  /** Rujukan untuk editor ("omni-…"), hanya bila videonya sudah jadi. */
  ref: string | null;
}

export type PhotoChoice = 'ai' | 'fast' | 'product' | 'cancel';

export type ScriptEdit = Pick<VideoScript, 'hook' | 'voiceover' | 'cta' | 'caption' | 'hashtags'>;

const call = async (path: string, method = 'GET', body?: unknown): Promise<LinkProject> =>
  (await apiFetch<{ project: LinkProject }>(`/link/projects${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body) }))
    .project;

/** direct = langsung sampai jadi video (memotong kredit), tanpa berhenti di layar info produk dan naskah. */
export const createLinkProject = (link?: string, options: { direct?: boolean; wish?: string } = {}) => call('', 'POST', { link, ...options });
/** Naskah ditulis lalu videonya langsung dibuat. Untuk produk yang belum punya naskah. */
export const makeLinkVideoDirect = (id: number) => call(`/${id}/direct`, 'POST');
export const getLinkProject = (id: number) => call(`/${id}`);
export const updateLinkProject = (
  id: number,
  patch: { product?: { title: string; description: string }; settings?: LinkProject['settings']; marketplace?: Marketplace }
) => call(`/${id}`, 'PATCH', patch);
export const writeLinkScript = (id: number) => call(`/${id}/script`, 'POST');
export const saveLinkScript = (id: number, script: ScriptEdit) => call(`/${id}/script`, 'PUT', script);
export const approveLinkVideo = (id: number, after: number | null) => call(`/${id}/video`, 'POST', { after });
export const chooseLinkPhotos = (id: number, choice: PhotoChoice) => call(`/${id}/photo-choice`, 'POST', { choice });
export const deleteLinkPhoto = (id: number, photo: number) => call(`/${id}/photos/${photo}`, 'DELETE');
export const linkPhotoUrl = (id: number, photo: number) => `${API_BASE}/link/projects/${id}/photos/${photo}`;

export async function addLinkPhoto(id: number, file: File): Promise<LinkProject> {
  return call(`/${id}/photos`, 'POST', { photo: await blobToDataUri(await compressImage(file)) });
}

/** true/false = boleh dilihat atau tidak; null = belum tahu (konfigurasi masih dimuat). Ditentukan server (linkVideoOpen). */
export function useLinkVideoVisible(): boolean | null {
  const { user, config } = useSession();
  if (user?.isAdmin || config?.linkVideoOpen) return true;
  return config ? false : null;
}
