// Panggilan server untuk editor: unggah bahan, mulai render, cek status, dan cari video riwayat dari rujukannya.
import { API_BASE, ApiError, apiFetch, type CreditInfo } from '@/lib/session';
import { fetchVideos, videoThumbUrl, videoTitle, videoUrl, type SavedVideo } from '@/lib/videos';
import { captionsFrom } from './captions';
import type { MediaKind, MediaRef } from './model';

export function mediaUrl(m: MediaRef): string {
  if (m.videoId) return videoUrl(m.videoId) + (m.source.startsWith('clean:') ? '?clean=1' : '');
  if (m.source.startsWith('sticker:')) return `/stickers/${m.source.slice(8)}.png`;
  if (m.source.startsWith('sfx:')) return `/sfx/${m.source.slice(4)}.mp3`;
  return `${API_BASE}/edit/uploads/${m.source.replace(/^upload-/, '')}`;
}

export function mediaThumb(m: MediaRef): string | null {
  if (m.videoId) return videoThumbUrl(m.videoId);
  return m.kind === 'image' ? mediaUrl(m) : null;
}

export function mediaFromVideo(v: SavedVideo): MediaRef | null {
  if (!v.ref || v.state !== 'done') return null;
  const captions = captionsFrom(v.subtitles?.items ?? []);
  if (v.subtitles && captions.length) {
    const { cutAt, durationS } = v.subtitles;
    return { source: `clean:${v.ref}`, kind: 'video', name: videoTitle(v), durationS, width: v.width, height: v.height, videoId: v.id, captions, cutAt: cutAt ?? undefined };
  }
  return { source: v.ref, kind: 'video', name: videoTitle(v), durationS: v.durationS, width: v.width, height: v.height, videoId: v.id };
}

/** Cari video riwayat dari rujukannya ("omni-…"). Yang belum ketemu dicari sampai beberapa halaman. */
export async function resolveRefs(refs: string[], signal?: AbortSignal): Promise<Map<string, SavedVideo>> {
  const found = new Map<string, SavedVideo>();
  let before: number | undefined;
  for (let page = 0; page < 5 && found.size < refs.length; page++) {
    const res = await fetchVideos(before, signal);
    res.videos.forEach((v) => v.ref && refs.includes(v.ref) && found.set(v.ref, v));
    if (!res.hasMore || !res.videos.length) break;
    before = res.videos[res.videos.length - 1].id;
  }
  return found;
}

export interface UploadResult {
  source: string;
  kind: MediaKind;
  name: string;
  durationS: number | null;
  width: number | null;
  height: number | null;
}

export const MAX_UPLOAD_MB = 50;

/** Unggah file dengan kemajuan (XHR, karena fetch belum bisa melaporkan kemajuan unggah). */
export function uploadMedia(file: File, onProgress: (pct: number) => void): Promise<UploadResult> {
  return new Promise((resolve, reject) => {
    if (file.size > MAX_UPLOAD_MB * 1024 * 1024) {
      reject(new ApiError(`File terlalu besar (maks ${MAX_UPLOAD_MB} MB).`, 413));
      return;
    }
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${API_BASE}/edit/uploads?name=${encodeURIComponent(file.name.slice(0, 120))}`);
    xhr.withCredentials = true;
    xhr.setRequestHeader('content-type', 'application/octet-stream');
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100));
    xhr.onerror = () => reject(new ApiError('Koneksi terputus saat mengunggah. Coba lagi.', 0, undefined, true));
    xhr.onload = () => {
      let data: { ok?: boolean; error?: string } & Partial<UploadResult> = {};
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        /* bukan JSON */
      }
      if (xhr.status >= 200 && xhr.status < 300 && data.ok && data.source) resolve(data as UploadResult);
      else reject(new ApiError(data.error || 'Unggahan gagal. Coba lagi.', xhr.status));
    };
    xhr.send(file);
  });
}

export interface RenderStarted {
  id: number;
  videoId: string;
  creditCost: number;
  credits: CreditInfo;
}

export function startRender(spec: Record<string, unknown>): Promise<RenderStarted> {
  return apiFetch<RenderStarted>('/edit/render', { method: 'POST', body: JSON.stringify(spec) });
}

export interface RenderStatus {
  state: 'processing' | 'done' | 'failed';
  progress?: string;
  error?: string;
  id?: number;
  durationS?: number;
}

export function renderStatus(videoId: string, signal?: AbortSignal): Promise<RenderStatus> {
  return apiFetch<RenderStatus>(`/edit/jobs/${encodeURIComponent(videoId)}`, { signal });
}
