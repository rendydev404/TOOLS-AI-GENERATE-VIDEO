// Riwayat video akun dari server (database, 72 jam). Dipakai halaman Proyek Saya.
import { API_BASE } from '@/lib/session';

export interface SavedVideo {
  id: number;
  kind: 'video' | 'edit';
  /** Rujukan untuk editor ("omni-…", "veo-…", "edit-…"). */
  ref: string | null;
  state: 'processing' | 'done' | 'failed';
  title: string | null;
  prompt: string | null;
  error: string | null;
  progress: string | null;
  durationS: number | null;
  width: number;
  height: number;
  size: number | null;
  /** Video dari link: waktu tiap kata, untuk subtitle yang bisa diubah di atas versi tanpa subtitle. */
  subtitles?: { cutAt: number | null; durationS: number; items: Array<{ start: number; end: number; words: Array<{ text: string; start: number; end: number }> }> } | null;
  createdAt: string;
  /** Waktu file dihapus permanen. */
  expiresAt: string | null;
}

export interface VideoPage {
  videos: SavedVideo[];
  hasMore: boolean;
}

export async function fetchVideos(before?: number, signal?: AbortSignal): Promise<VideoPage> {
  const res = await fetch(`${API_BASE}/videos${before ? `?before=${before}` : ''}`, { credentials: 'same-origin', signal });
  const data = (await res.json().catch(() => ({}))) as Partial<VideoPage> & { error?: string };
  if (!res.ok || !data.videos) throw new Error(data.error || 'Riwayat video tidak bisa dimuat. Coba lagi.');
  return { videos: data.videos, hasMore: Boolean(data.hasMore) };
}

export const videoUrl = (id: number) => `${API_BASE}/videos/${id}/file`;
export const videoThumbUrl = (id: number) => `${API_BASE}/videos/${id}/thumb`;

/** Judul yang enak dibaca: judul dari pembuatnya, kalimat yang diucapkan, atau awal prompt. */
export function videoTitle(v: Pick<SavedVideo, 'title' | 'prompt' | 'kind'>): string {
  if (v.title) return v.title;
  const prompt = (v.prompt ?? '').replace(/\s+/g, ' ').trim();
  if (v.kind === 'edit') return prompt || 'Video hasil edit';
  const spoken = /["“]([^"”]{4,})["”]/.exec(prompt)?.[1];
  if (spoken) return `“${spoken.trim()}”`;
  return prompt || 'Video';
}

/** Sisa waktu sebelum dihapus, mis. "2 hari 5 jam" atau "40 menit". */
export function timeLeft(expiresAt: string, now = Date.now()): string {
  const min = Math.max(0, Math.floor((new Date(expiresAt).getTime() - now) / 60_000));
  const d = Math.floor(min / 1440);
  const h = Math.floor((min % 1440) / 60);
  if (d > 0) return h > 0 ? `${d} hari ${h} jam` : `${d} hari`;
  if (h > 0) return `${h} jam`;
  return min > 0 ? `${min} menit` : 'sebentar lagi';
}
