// Generate foto produk langsung di sistem kita lewat API gambar (Gemini "Nano Banana").
// Dipakai oleh server lokal (Hono) dan server Member Area (Express, lewat studioflow-core.cjs).
// Fitur terkunci ("Segera hadir") selama PHOTO_GEN_API_KEY kosong; isi kunci itu dan fitur langsung terbuka.
import type { PhotoAspect } from './photo-director';

export interface PhotoGenConfig {
  enabled: boolean;
  apiKey: string;
  model: string;
  baseUrl: string;
  timeoutMs: number;
  /** Batas foto per pengguna per hari (melindungi biaya API). */
  dailyLimit: number;
  /** Batas foto per pengguna per menit. */
  perMinute: number;
}

type Env = Record<string, string | undefined>;

export function photoGenConfigFromEnv(env: Env): PhotoGenConfig {
  const get = (k: string) => String(env[k] ?? '').trim();
  const apiKey = get('PHOTO_GEN_API_KEY');
  return {
    enabled: apiKey.length > 0,
    apiKey,
    model: get('PHOTO_GEN_MODEL') || 'gemini-2.5-flash-image',
    baseUrl: (get('PHOTO_GEN_BASE_URL') || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, ''),
    timeoutMs: Number(get('PHOTO_GEN_TIMEOUT_MS')) || 90_000,
    dailyLimit: Number(get('PHOTO_GEN_DAILY_LIMIT')) || 40,
    perMinute: Number(get('PHOTO_GEN_PER_MINUTE')) || 15,
  };
}

export const PHOTO_GEN_ASPECTS: PhotoAspect[] = ['1:1', '3:4', '9:16', '16:9'];
const MIMES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_PROMPT = 6000;
/** Foto produk sudah diperkecil di browser (≤1600 px JPEG, ±200-600 KB); batas base64 4 MB cukup longgar. */
export const PHOTO_GEN_MAX_IMAGE_B64 = 4 * 1024 * 1024;
/** Batas body JSON untuk endpoint generate (base64 + prompt). */
export const PHOTO_GEN_BODY_LIMIT = 5 * 1024 * 1024;

export interface PhotoGenRequest {
  prompt: string;
  aspect: PhotoAspect;
  image?: { mime: string; base64: string };
}

export interface PhotoGenResult {
  mime: string;
  base64: string;
}

export class PhotoGenError extends Error {
  constructor(
    message: string,
    public status: number
  ) {
    super(message);
  }
}

/** Cek isi permintaan dari browser. Mengembalikan pesan error (Bahasa Indonesia) bila tidak valid. */
export function parsePhotoGenRequest(body: unknown): PhotoGenRequest | string {
  if (!body || typeof body !== 'object') return 'Permintaan tidak valid.';
  const b = body as Record<string, unknown>;
  const prompt = typeof b.prompt === 'string' ? b.prompt.trim() : '';
  if (!prompt) return 'Prompt kosong.';
  if (prompt.length > MAX_PROMPT) return 'Prompt terlalu panjang.';
  const aspect = b.aspect as PhotoAspect;
  if (!PHOTO_GEN_ASPECTS.includes(aspect)) return 'Ukuran foto tidak dikenal.';
  let image: PhotoGenRequest['image'];
  if (b.image != null) {
    const img = b.image as Record<string, unknown>;
    const mime = typeof img.mime === 'string' ? img.mime : '';
    const base64 = typeof img.base64 === 'string' ? img.base64 : '';
    if (!MIMES.includes(mime)) return 'Foto produk harus JPG, PNG, atau WEBP.';
    if (!base64 || base64.length > PHOTO_GEN_MAX_IMAGE_B64 || !/^[A-Za-z0-9+/=]+$/.test(base64)) {
      return 'Foto produk tidak valid atau terlalu besar.';
    }
    image = { mime, base64 };
  }
  return { prompt, aspect, image };
}

interface GeminiPart {
  text?: string;
  inlineData?: { mimeType?: string; data?: string };
  inline_data?: { mime_type?: string; data?: string };
}

interface GeminiResponse {
  candidates?: Array<{ content?: { parts?: GeminiPart[] }; finishReason?: string }>;
  promptFeedback?: { blockReason?: string };
  error?: { message?: string; status?: string };
}

const BLOCKED_MSG =
  'Foto ditolak filter keamanan AI. Coba sudut lain, atau pakai foto produk tanpa wajah orang.';

/** Panggil API gambar sekali. Melempar PhotoGenError dengan pesan yang aman ditampilkan ke pengguna. */
export async function generateProductPhoto(
  cfg: PhotoGenConfig,
  req: PhotoGenRequest,
  fetchImpl: typeof fetch = fetch
): Promise<PhotoGenResult> {
  if (!cfg.enabled) throw new PhotoGenError('Fitur buat foto belum dibuka.', 503);
  const parts: Array<Record<string, unknown>> = [];
  if (req.image) parts.push({ inlineData: { mimeType: req.image.mime, data: req.image.base64 } });
  parts.push({ text: req.prompt });

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), cfg.timeoutMs);
  let res: Response;
  try {
    res = await fetchImpl(`${cfg.baseUrl}/models/${encodeURIComponent(cfg.model)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cfg.apiKey },
      body: JSON.stringify({
        contents: [{ role: 'user', parts }],
        generationConfig: { responseModalities: ['IMAGE'], imageConfig: { aspectRatio: req.aspect } },
      }),
      signal: ctrl.signal,
    });
  } catch (err) {
    const aborted = err instanceof Error && err.name === 'AbortError';
    throw new PhotoGenError(aborted ? 'AI terlalu lama menjawab. Coba lagi.' : 'Gagal menghubungi layanan AI.', 502);
  } finally {
    clearTimeout(timer);
  }

  let data: GeminiResponse = {};
  try {
    data = (await res.json()) as GeminiResponse;
  } catch {
    // body kosong / bukan JSON, ditangani di bawah
  }
  if (!res.ok) {
    if (res.status === 429) throw new PhotoGenError('Layanan AI sedang penuh. Coba lagi sebentar lagi.', 429);
    if (res.status === 400 && /safety|block/i.test(data.error?.message ?? '')) throw new PhotoGenError(BLOCKED_MSG, 422);
    throw new PhotoGenError('Layanan AI sedang bermasalah. Coba lagi nanti.', 502);
  }
  if (data.promptFeedback?.blockReason) throw new PhotoGenError(BLOCKED_MSG, 422);
  const cand = data.candidates?.[0];
  for (const p of cand?.content?.parts ?? []) {
    const inline = p.inlineData ?? (p.inline_data ? { mimeType: p.inline_data.mime_type, data: p.inline_data.data } : undefined);
    if (inline?.data) return { mime: inline.mimeType || 'image/png', base64: inline.data };
  }
  if (cand?.finishReason && /SAFETY|PROHIBITED|BLOCK|IMAGE_SAFETY/i.test(cand.finishReason)) {
    throw new PhotoGenError(BLOCKED_MSG, 422);
  }
  throw new PhotoGenError('AI tidak mengirim foto. Coba lagi.', 502);
}

/** Pembatas sederhana per pengguna: N per menit dan N per hari (di memori server). */
export function createPhotoGenLimiter(perMinute: number, perDay: number) {
  const minute = new Map<string, number[]>();
  const day = new Map<string, { date: string; count: number }>();
  return {
    /** null = boleh; string = pesan kenapa ditolak. */
    take(key: string, now = Date.now()): string | null {
      const today = new Date(now + 7 * 3600_000).toISOString().slice(0, 10); // tanggal WIB
      const d = day.get(key);
      const used = d && d.date === today ? d.count : 0;
      if (used >= perDay) return `Batas ${perDay} foto per hari sudah tercapai. Coba lagi besok.`;
      const recent = (minute.get(key) ?? []).filter((t) => now - t < 60_000);
      if (recent.length >= perMinute) return 'Terlalu cepat. Tunggu sebentar lalu coba lagi.';
      recent.push(now);
      minute.set(key, recent);
      day.set(key, { date: today, count: used + 1 });
      if (minute.size > 5000) minute.clear();
      if (day.size > 20000) day.clear();
      return null;
    },
    /** Kembalikan jatah bila generate gagal, supaya error dari AI tidak memakan kuota harian. */
    refund(key: string) {
      const d = day.get(key);
      if (d && d.count > 0) d.count -= 1;
    },
    remaining(key: string, now = Date.now()): number {
      const today = new Date(now + 7 * 3600_000).toISOString().slice(0, 10);
      const d = day.get(key);
      return Math.max(0, perDay - (d && d.date === today ? d.count : 0));
    },
  };
}
