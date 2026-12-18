// Fungsi browser untuk generate video & foto langsung di aplikasi (lewat server kita -> Nexabot).
// Halaman generate nanti cukup: buat rencana (buildVideoGenerationPlan), lalu jalankan tugas dengan runTask()
// sesuai urutan nextRunnableTasks(). Hasil langsung disimpan di browser (IndexedDB) karena file video di
// Nexabot dihapus 30 menit setelah selesai.
import type { CreditInfo } from '@/lib/session';
import type { ImageAspect, VideoEngine, VideoJobStatus, VideoRequest } from '@shared/nexabot';
import type { AssetImageTask, GenerationTask, PhotoGenTask, SceneVideoTask, UserPhoto } from '@shared/generate-plan';
import { API_BASE } from '@/lib/session';

export type { VideoJobStatus } from '@shared/nexabot';

export class GenerateError extends Error {
  constructor(
    message: string,
    public status = 0,
    /** true = aman dicoba lagi (server AI penuh, koneksi putus, dsb.). */
    public retryable = false,
    /** Kode dari server, mis. "no_credits" (kredit habis), "no_access", "login_required". */
    public code?: string
  ) {
    super(message);
  }
}

async function apiJson<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, { credentials: 'same-origin', ...init });
  } catch {
    throw new GenerateError('Koneksi terputus. Cek internet lalu coba lagi.', 0, true);
  }
  const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; retryable?: boolean; code?: string } & T;
  if (!res.ok || data.ok === false) {
    throw new GenerateError(data.error || 'Layanan generate sedang bermasalah.', res.status, Boolean(data.retryable), data.code);
  }
  return data;
}

// ---------------------------------------------------------------- Status layanan

export interface GenerateStatus {
  enabled: boolean;
  hasAccess: boolean;
  /** Biaya kredit kita: 1 adegan video = 1, foto produk = 1, gambar bahan video = 0 (gratis sampai batas harian). */
  costs: { scene: number; photo: number; asset: number };
  balance: number;
  credits: CreditInfo;
  freeAssetImagesLeft: number;
  activeJobs: number;
  maxActiveJobs: number;
}

export function fetchGenerateStatus(): Promise<GenerateStatus> {
  return apiJson<GenerateStatus>('/generate/status');
}

// ---------------------------------------------------------------- Penyimpanan hasil (IndexedDB)

const DB_NAME = 'ugc_media';
const STORE = 'media';
let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        dbPromise = null;
        reject(req.error);
      };
    });
  }
  return dbPromise;
}

function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const req = fn(db.transaction(STORE, mode).objectStore(STORE));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      })
  );
}

/** Kunci hasil per proyek & tugas, mis. "proj-1/scene:sc-2". */
export function mediaKey(ownerId: string, taskId: string): string {
  return `${ownerId}/${taskId}`;
}

export async function saveMedia(key: string, blob: Blob): Promise<void> {
  await run('readwrite', (s) => s.put(blob, key));
}

export function loadMedia(key: string): Promise<Blob | null> {
  return run<Blob | undefined>('readonly', (s) => s.get(key) as IDBRequest<Blob | undefined>)
    .then((b) => b ?? null)
    .catch(() => null);
}

export function deleteMedia(key: string): Promise<void> {
  return run('readwrite', (s) => s.delete(key)).then(() => undefined).catch(() => undefined);
}

// ---------------------------------------------------------------- Konversi

export function blobToDataUri(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new GenerateError('Foto tidak bisa dibaca.'));
    r.readAsDataURL(blob);
  });
}

function base64ToBlob(base64: string, mime: string): Blob {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

/** Foto acuan untuk AI: data URI JPG/PNG/WEBP. Format lain (mis. HEIC) diubah ke JPEG dulu. */
async function toMediaDataUri(blob: Blob): Promise<string> {
  if (/^image\/(png|jpeg|webp)$/.test(blob.type)) return blobToDataUri(blob);
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0);
  bitmap.close();
  const jpeg = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.9));
  if (!jpeg) throw new GenerateError('Foto acuan gagal diproses.');
  return blobToDataUri(jpeg);
}

// ---------------------------------------------------------------- Video

export interface SubmittedVideoJob {
  jobId: string;
  engine: VideoEngine;
  estSeconds: number;
  creditCost: number;
  /** Saldo kredit setelah dipotong. */
  credits?: CreditInfo;
}

export async function submitVideoJob(req: VideoRequest): Promise<SubmittedVideoJob> {
  const data = await apiJson<{ job: SubmittedVideoJob; credits: CreditInfo }>('/generate/video', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(req),
  });
  return { ...data.job, credits: data.credits };
}

export type KlingModelId = 'weavy_kling_26_std' | 'weavy_kling_26_pro' | 'weavy_kling_30_std' | 'weavy_kling_30_pro';
/** `omni` = Nexabot Omni r2v (cadangan SnapGen, lalu Kling). Id Kling = Kling dulu, lalu Omni. */
export type MotionEngine = 'omni' | KlingModelId;

export interface MotionRequest {
  image: string;
  video: string;
  /** Catatan tambahan (opsional). Instruksi gerakan disusun server. */
  prompt?: string;
  engine?: MotionEngine;
  /** Yang meniru gerakan: orang (karakter) atau produk di foto. */
  subject?: 'person' | 'product';
  keepOriginalSound?: boolean;
  /** Latar & arah hadap mengikuti video referensi atau foto. */
  characterOrientation?: 'video' | 'image';
  title?: string;
}

export interface SubmittedMotionJob extends SubmittedVideoJob {
  /** Video referensi lebih dari 15 detik dan dipotong. */
  trimmed?: boolean;
  durationS?: number;
}

export async function submitMotionJob(req: MotionRequest): Promise<SubmittedMotionJob> {
  const data = await apiJson<{ job: SubmittedVideoJob; credits: CreditInfo; trimmed?: boolean; durationS?: number }>(
    '/generate/motion',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(req),
    }
  );
  return { ...data.job, credits: data.credits, trimmed: data.trimmed, durationS: data.durationS };
}

export async function getVideoJobStatus(engine: VideoEngine, jobId: string): Promise<VideoJobStatus> {
  const data = await apiJson<{ job: VideoJobStatus }>(`/generate/jobs/${engine}/${jobId}`);
  return data.job;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException('Dibatalkan', 'AbortError'));
    const t = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(t);
        reject(new DOMException('Dibatalkan', 'AbortError'));
      },
      { once: true }
    );
  });
}

export interface BusyRetryOptions {
  signal?: AbortSignal;
  /** Teks status untuk ditampilkan selama menunggu antrean. */
  onWait?: (message: string) => void;
  /** Batas total menunggu antrean (bawaan 15 menit, lebih lama dari batas job basi di server). */
  maxWaitMs?: number;
  /** Jeda awal antar percobaan (bawaan 8 detik, naik 4 detik tiap percobaan, maks 30 detik). */
  baseDelayMs?: number;
}

/**
 * Kirim permintaan generate; bila server menjawab 429 (sibuk), tunggu lalu kirim ulang otomatis alih-alih
 * menandai langkah gagal. Aman diulang: untuk /generate/video dan /generate/image, 429 berarti server menolak
 * SEBELUM kredit dipotong (batas video aktif / terlalu cepat) atau sudah mengembalikannya (antrean AI penuh).
 * Error lain (kredit habis, koneksi putus saat kirim, dsb.) tetap dilempar apa adanya.
 */
export async function withBusyRetry<T>(send: () => Promise<T>, opts: BusyRetryOptions = {}): Promise<T> {
  const started = Date.now();
  const maxWait = opts.maxWaitMs ?? 15 * 60_000;
  const base = opts.baseDelayMs ?? 8_000;
  for (let attempt = 0; ; attempt++) {
    try {
      return await send();
    } catch (err) {
      if (!(err instanceof GenerateError) || err.status !== 429) throw err;
      const delay = Math.min(base * 3.75, base + attempt * (base / 2));
      if (Date.now() - started + delay > maxWait) throw err;
      opts.onWait?.('Antre sebentar, video lain masih dibuat. Dikirim otomatis…');
      await sleep(delay, opts.signal);
    }
  }
}

export interface WaitOptions {
  signal?: AbortSignal;
  onUpdate?: (s: VideoJobStatus) => void;
  /** Batas tunggu total (bawaan 20 menit; uji nyata: gagal di Nexabot bisa baru ketahuan setelah ±7 menit). */
  timeoutMs?: number;
}

/**
 * Tunggu sampai video selesai/gagal. Cek tiap 5 detik, melambat ke 10 detik setelah 3 menit supaya hemat request.
 * Gangguan sementara (koneksi putus, server sibuk) dicoba lagi hingga 5x berturut-turut.
 */
export async function waitForVideoJob(engine: VideoEngine, jobId: string, opts: WaitOptions = {}): Promise<VideoJobStatus> {
  const started = Date.now();
  const timeout = opts.timeoutMs ?? 20 * 60_000;
  let strikes = 0;
  for (;;) {
    try {
      const s = await getVideoJobStatus(engine, jobId);
      strikes = 0;
      opts.onUpdate?.(s);
      if (s.state === 'done' || s.state === 'failed') return s;
    } catch (err) {
      const retryable = err instanceof GenerateError && (err.retryable || err.status === 0 || err.status >= 500);
      if (!retryable || ++strikes >= 5) throw err;
    }
    const elapsed = Date.now() - started;
    if (elapsed > timeout) throw new GenerateError('Video terlalu lama diproses. Cek lagi nanti.', 504, true);
    await sleep(elapsed > 3 * 60_000 ? 10_000 : 5_000, opts.signal);
  }
}

/** URL file video lewat server kita (bisa langsung dipakai di <video src>, mendukung Range). */
export function videoFileUrl(engine: VideoEngine, jobId: string): string {
  return `${API_BASE}/generate/jobs/${engine}/${jobId}/file`;
}

/** Unduh file video hasil (harus dalam 30 menit setelah selesai). */
export async function downloadVideoBlob(engine: VideoEngine, jobId: string, signal?: AbortSignal): Promise<Blob> {
  let res: Response;
  try {
    res = await fetch(videoFileUrl(engine, jobId), { credentials: 'same-origin', signal });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    throw new GenerateError('Koneksi terputus saat mengunduh video.', 0, true);
  }
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string; retryable?: boolean };
    throw new GenerateError(data.error || 'Video gagal diunduh.', res.status, Boolean(data.retryable));
  }
  const blob = await res.blob();
  return blob.type === 'video/mp4' ? blob : new Blob([blob], { type: 'video/mp4' });
}

/**
 * Ambil frame terakhir video sebagai JPEG, untuk start frame adegan sambungan (sfv).
 * Diperkecil ke sisi terpanjang 1280 px supaya body permintaan tetap kecil.
 */
export function extractLastFrame(video: Blob, maxSide = 1280): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(video);
    const el = document.createElement('video');
    el.muted = true;
    el.playsInline = true;
    el.preload = 'auto';
    const cleanup = () => {
      el.removeAttribute('src');
      el.load();
      URL.revokeObjectURL(url);
    };
    const fail = () => {
      cleanup();
      reject(new GenerateError('Frame terakhir video tidak bisa diambil.'));
    };
    el.onerror = fail;
    el.onloadedmetadata = () => {
      // Sedikit sebelum akhir: beberapa browser tidak bisa menampilkan frame tepat di detik terakhir.
      el.currentTime = Math.max(0, el.duration - 0.05);
    };
    el.onseeked = () => {
      const scale = Math.min(1, maxSide / Math.max(el.videoWidth, el.videoHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(el.videoWidth * scale);
      canvas.height = Math.round(el.videoHeight * scale);
      const ctx = canvas.getContext('2d');
      if (!ctx || !canvas.width) return fail();
      ctx.drawImage(el, 0, 0, canvas.width, canvas.height);
      canvas.toBlob(
        (b) => {
          cleanup();
          if (b) resolve(b);
          else reject(new GenerateError('Frame terakhir video tidak bisa diambil.'));
        },
        'image/jpeg',
        0.9
      );
    };
    el.src = url;
  });
}

// ---------------------------------------------------------------- Foto

export interface GeneratedImageResult {
  blob: Blob;
  /** URL permanen di Nexabot (cadangan bila data di browser terhapus). */
  url: string;
  width: number | null;
  height: number | null;
  creditCost: number;
  credits: CreditInfo;
}

/** `purpose`: 'asset' = gambar bahan video (gratis sampai batas harian), 'photo' = foto produk (1 kredit). */
export async function generateImageApi(
  prompt: string,
  aspect: ImageAspect,
  refs: Blob[] = [],
  purpose: 'asset' | 'photo' = 'photo'
): Promise<GeneratedImageResult> {
  const images = await Promise.all(refs.map(toMediaDataUri));
  const data = await apiJson<{
    image: { mime: string; base64: string; url: string; width: number | null; height: number | null };
    creditCost: number;
    credits: CreditInfo;
  }>('/generate/image', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ prompt, aspect, images, purpose }),
  });
  return {
    blob: base64ToBlob(data.image.base64, data.image.mime),
    url: data.image.url,
    width: data.image.width,
    height: data.image.height,
    creditCost: data.creditCost,
    credits: data.credits,
  };
}

// ---------------------------------------------------------------- Menjalankan satu tugas rencana

export interface TaskContext {
  /** Nama proyek, untuk judul video di riwayat Proyek Saya. */
  projectTitle?: string;
  /** Ambil foto unggahan pengguna (dari IndexedDB foto). */
  getUserPhoto: (which: UserPhoto) => Promise<Blob | null>;
  /** Ambil hasil tugas lain yang sudah selesai (gambar aset / video adegan). */
  getResult: (taskId: string) => Promise<Blob | null>;
  signal?: AbortSignal;
  onVideoUpdate?: (s: VideoJobStatus) => void;
  /** Teks status bebas (mis. saat menunggu antrean sebelum dikirim). */
  onProgress?: (message: string) => void;
  /** Dipanggil begitu job video diterima (simpan jobId supaya bisa dilanjutkan bila halaman dimuat ulang). */
  onVideoSubmitted?: (job: SubmittedVideoJob) => void;
  /** Saldo kredit terbaru setelah generate. */
  onCredits?: (credits: CreditInfo) => void;
}

const busyOpts = (ctx: TaskContext): BusyRetryOptions => ({ signal: ctx.signal, onWait: ctx.onProgress });

async function requirePhoto(ctx: TaskContext, which: UserPhoto): Promise<Blob> {
  const blob = await ctx.getUserPhoto(which);
  if (!blob) {
    throw new GenerateError(
      which === 'avatar'
        ? 'Foto avatar tidak ada di browser ini. Unggah ulang fotonya.'
        : `Foto produk${which === 'product' ? '' : ` ${which.split('-')[1]}`} tidak ada di browser ini. Unggah ulang fotonya.`
    );
  }
  return blob;
}

async function requireResult(ctx: TaskContext, taskId: string): Promise<Blob> {
  const blob = await ctx.getResult(taskId);
  if (!blob) throw new GenerateError('Bahan dari langkah sebelumnya belum ada. Ulangi langkah itu dulu.');
  return blob;
}

async function runAssetTask(task: AssetImageTask, ctx: TaskContext): Promise<Blob> {
  if (task.source === 'user-photo') return requirePhoto(ctx, task.userPhoto ?? 'product');
  const refs = await Promise.all(task.refs.map((r) => requirePhoto(ctx, r)));
  const r = await withBusyRetry(() => generateImageApi(task.prompt, task.aspect, refs, 'asset'), busyOpts(ctx));
  ctx.onCredits?.(r.credits);
  return r.blob;
}

async function runSceneTask(task: SceneVideoTask, ctx: TaskContext): Promise<Blob> {
  let mediaBlobs: Blob[] = [];
  if (task.mode === 'sfv') {
    if (!task.startFrameFromTaskId) throw new GenerateError('Adegan sambungan tidak punya adegan sebelumnya.');
    mediaBlobs = [await extractLastFrame(await requireResult(ctx, task.startFrameFromTaskId))];
  } else if (task.mode === 'i2v') {
    mediaBlobs = await Promise.all(task.ingredientTaskIds.map((id) => requireResult(ctx, id)));
  }
  const media = await Promise.all(mediaBlobs.map(toMediaDataUri));
  const job = await withBusyRetry(
    () =>
      submitVideoJob({
        engine: task.engine,
        mode: task.mode,
        prompt: task.prompt,
        aspect: task.aspect,
        durationS: task.durationS,
        resolution: task.resolution,
        title: [ctx.projectTitle, task.title].filter(Boolean).join(' · '),
        media,
      }),
    busyOpts(ctx)
  );
  ctx.onVideoSubmitted?.(job);
  if (job.credits) ctx.onCredits?.(job.credits);
  return finishVideoJob(job.engine, job.jobId, ctx);
}

/** Tunggu job video lalu unduh hasilnya. Dipakai juga untuk melanjutkan job setelah halaman dimuat ulang. */
export async function finishVideoJob(
  engine: VideoEngine,
  jobId: string,
  ctx: Pick<TaskContext, 'signal' | 'onVideoUpdate'>
): Promise<Blob> {
  const status = await waitForVideoJob(engine, jobId, { signal: ctx.signal, onUpdate: ctx.onVideoUpdate });
  if (status.state === 'failed') {
    throw new GenerateError(status.error || 'Video gagal dibuat.', 502, Boolean(status.retryable));
  }
  return downloadVideoBlob(engine, jobId, ctx.signal);
}

/** Jalankan satu tugas rencana (gambar aset, video adegan, atau foto produk). Mengembalikan hasilnya. */
export async function runTask(task: GenerationTask | PhotoGenTask, ctx: TaskContext): Promise<Blob> {
  if (task.kind === 'asset-image') return runAssetTask(task, ctx);
  if (task.kind === 'scene-video') return runSceneTask(task, ctx);
  const refs = await Promise.all(task.refs.map((r) => requirePhoto(ctx, r)));
  const r = await withBusyRetry(() => generateImageApi(task.prompt, task.aspect, refs, 'photo'), busyOpts(ctx));
  ctx.onCredits?.(r.credits);
  return r.blob;
}
