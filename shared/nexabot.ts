// Tipe, batas, dan validasi permintaan generate Nexabot yang dipakai bersama frontend & tes.
// Panggilan HTTP ke Nexabot (dengan kunci API) hanya dikerjakan server Rust (backend/src/nexabot.rs),
// yang memakai aturan validasi yang sama persis dengan fungsi parse* di bawah.
//
// Catatan kontrak (diuji langsung ke API, 7 Des 2026):
// - Nilai yang tidak dikenal (mis. resolution 999) DIABAIKAN diam-diam oleh Nexabot tapi tetap ditagih.
// - Omni Flash menerima prompt 10.000 karakter; Veo 3.1 maks 1.500 karakter.
// - File video Omni dihapus 30 menit setelah selesai; job bisa gagal "quota exhausted" (kredit kembali).

export type VideoEngine = 'omni' | 'veo';
export type VideoMode = 't2v' | 'sfv' | 'i2v';
export type VideoAspect = '9:16' | '16:9';
export type ImageAspect = 'auto' | '1:1' | '16:9' | '9:16' | '4:5' | '5:4' | '3:2' | '2:3';
export type JobState = 'queued' | 'processing' | 'done' | 'failed';

// ---------------------------------------------------------------- Batas & biaya

/** Perkiraan biaya kredit Nexabot (sumber: GET /api/v1/api/credit). Tagihan sebenarnya dibaca dari respons. */
export const NEXABOT_COST = { omni: 0.3, veo: 0.05, image: 0.5 } as const;

/**
 * Omni Flash MENERIMA prompt panjang tanpa error, tapi hanya bagian awalnya yang dipakai. Uji 8 Des 2026: prompt 5.242
 * karakter dengan dialog di karakter ke-4.518 menghasilkan video bisu (−50 dB), sedangkan prompt 451/789 karakter dengan
 * dialog di depan menghasilkan orang yang berbicara (−22 dB). Auto Content Nexabot sendiri juga membatasi 1.000 karakter.
 */
export const OMNI_PROMPT_MAX = 1000;
export const VEO_PROMPT_MAX = 1500;
export const IMAGE_PROMPT_MAX = 4000;
export const OMNI_DURATION_MIN = 3;
export const OMNI_DURATION_MAX = 15;
export const VEO_T2V_DURATIONS = [4, 6, 8] as const;
export const VEO_I2V_DURATION = 8;
export const IMAGE_ASPECTS: ImageAspect[] = ['auto', '1:1', '16:9', '9:16', '4:5', '5:4', '3:2', '2:3'];
export const IMAGE_MAX_REFS = 10;

/** Foto acuan dari browser sudah diperkecil (≤1600 px JPEG, ±200-600 KB). 6 MB per data URI sudah longgar. */
export const MEDIA_MAX_DATA_URI = 6 * 1024 * 1024;
/** Batas body JSON ke server kita untuk endpoint generate (maks 5 foto + prompt). */
export const GENERATE_BODY_LIMIT = 24 * 1024 * 1024;

const MEDIA_LIMITS: Record<VideoEngine, Partial<Record<VideoMode, [number, number]>>> = {
  omni: { t2v: [0, 0], sfv: [1, 1], i2v: [1, 5] },
  veo: { t2v: [0, 0], i2v: [1, 3] },
};

const DATA_URI_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/;

// ---------------------------------------------------------------- Permintaan dari browser

export interface VideoRequest {
  engine: VideoEngine;
  mode: VideoMode;
  prompt: string;
  aspect: VideoAspect;
  durationS: number;
  /** Hanya Omni Flash. */
  resolution: 720 | 1080;
  /** Judul di riwayat Proyek Saya (tidak dikirim ke penyedia AI). */
  title?: string;
  /** Foto acuan sebagai data URI: sfv = 1 start frame, i2v = bahan (produk/karakter). */
  media: string[];
}

export interface ImageRequest {
  prompt: string;
  aspect: ImageAspect;
  /** Foto acuan sebagai data URI (mis. foto produk asli). */
  images: string[];
}

function validMedia(list: unknown): string[] | string {
  if (list == null) return [];
  if (!Array.isArray(list)) return 'Format foto acuan tidak valid.';
  const out: string[] = [];
  for (const item of list) {
    if (typeof item !== 'string' || !DATA_URI_RE.test(item)) return 'Foto acuan harus JPG, PNG, atau WEBP.';
    if (item.length > MEDIA_MAX_DATA_URI) return 'Foto acuan terlalu besar.';
    out.push(item);
  }
  return out;
}

/** Cek isi permintaan video dari browser. Mengembalikan pesan error (Bahasa Indonesia) bila tidak valid. */
export function parseVideoRequest(body: unknown): VideoRequest | string {
  if (!body || typeof body !== 'object') return 'Permintaan tidak valid.';
  const b = body as Record<string, unknown>;
  const engine = b.engine === 'veo' ? 'veo' : b.engine === 'omni' || b.engine == null ? 'omni' : null;
  if (!engine) return 'Model video tidak dikenal.';
  const mode = b.mode as VideoMode;
  const limits = MEDIA_LIMITS[engine][mode];
  if (!limits) return 'Jenis video tidak didukung model ini.';
  const prompt = typeof b.prompt === 'string' ? b.prompt.trim() : '';
  if (!prompt) return 'Prompt kosong.';
  const maxPrompt = engine === 'veo' ? VEO_PROMPT_MAX : OMNI_PROMPT_MAX;
  if (prompt.length > maxPrompt) return `Prompt terlalu panjang untuk model ini (maks ${maxPrompt} karakter).`;
  const aspect = b.aspect;
  if (aspect !== '9:16' && aspect !== '16:9') return 'Ukuran video harus 9:16 atau 16:9.';
  const durationS = Number(b.durationS);
  if (engine === 'omni') {
    if (!Number.isInteger(durationS) || durationS < OMNI_DURATION_MIN || durationS > OMNI_DURATION_MAX) {
      return `Durasi harus ${OMNI_DURATION_MIN}-${OMNI_DURATION_MAX} detik.`;
    }
  } else if (mode === 't2v' && !(VEO_T2V_DURATIONS as readonly number[]).includes(durationS)) {
    return 'Durasi Veo harus 4, 6, atau 8 detik.';
  }
  const resolution = b.resolution == null ? 720 : Number(b.resolution);
  if (resolution !== 720 && resolution !== 1080) return 'Resolusi harus 720 atau 1080.';
  const media = validMedia(b.media);
  if (typeof media === 'string') return media;
  const [min, max] = limits;
  if (media.length < min || media.length > max) {
    return min === max
      ? min === 0
        ? 'Jenis video ini tidak memakai foto acuan.'
        : `Jenis video ini butuh tepat ${min} foto acuan.`
      : `Jenis video ini butuh ${min}-${max} foto acuan.`;
  }
  return {
    engine,
    mode,
    prompt,
    aspect,
    durationS: engine === 'veo' && mode === 'i2v' ? VEO_I2V_DURATION : durationS,
    resolution,
    media,
  };
}

/** Cek isi permintaan foto dari browser. */
export function parseImageRequest(body: unknown): ImageRequest | string {
  if (!body || typeof body !== 'object') return 'Permintaan tidak valid.';
  const b = body as Record<string, unknown>;
  const prompt = typeof b.prompt === 'string' ? b.prompt.trim() : '';
  if (!prompt) return 'Prompt kosong.';
  if (prompt.length > IMAGE_PROMPT_MAX) return `Prompt terlalu panjang (maks ${IMAGE_PROMPT_MAX} karakter).`;
  const aspect = (b.aspect ?? 'auto') as ImageAspect;
  if (!IMAGE_ASPECTS.includes(aspect)) return 'Ukuran foto tidak dikenal.';
  const images = validMedia(b.images);
  if (typeof images === 'string') return images;
  if (images.length > IMAGE_MAX_REFS) return `Maksimal ${IMAGE_MAX_REFS} foto acuan.`;
  return { prompt, aspect, images };
}

/** Biaya kredit Nexabot untuk satu permintaan video. */
export function videoCost(engine: VideoEngine): number {
  return NEXABOT_COST[engine];
}

/** Body yang dikirim ke Nexabot. Hanya kolom yang didokumentasikan; nilai sudah divalidasi. */
export function toUpstreamVideoBody(req: VideoRequest): Record<string, unknown> {
  const ratio = req.aspect === '9:16' ? 2 : 1;
  if (req.engine === 'veo') {
    const body: Record<string, unknown> = { mode: req.mode, prompt: req.prompt, ratio };
    if (req.mode === 't2v') body.duration = req.durationS;
    if (req.media.length) body.media = req.media;
    return body;
  }
  const body: Record<string, unknown> = {
    model: 'omni_flash',
    mode: req.mode,
    prompt: req.prompt,
    ratio,
    resolution: req.resolution,
    duration: req.durationS,
  };
  if (req.media.length) body.media = req.media;
  return body;
}


/** Status job yang sudah dirapikan untuk browser (tanpa prompt panjang dari Nexabot). */
export interface VideoJobStatus {
  id: string;
  engine: VideoEngine;
  state: JobState;
  /** Keterangan progres dalam Bahasa Indonesia. */
  progress: string;
  /** Pesan gagal yang aman ditampilkan (hanya saat state = failed). */
  error?: string;
  /** Gagal karena server AI penuh / sibuk: boleh dikirim ulang. */
  retryable?: boolean;
  width: number | null;
  height: number | null;
  sizeBytes: number | null;
  finishedAt: number | null;
  /** Batas waktu file bisa diunduh (ms epoch), bila Nexabot memberi tahu. */
  expiresAt: number | null;
}
