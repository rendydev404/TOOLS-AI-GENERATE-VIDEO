// Rencana generate: mengubah prompt yang sudah jadi (Pack video / PhotoPack foto) menjadi daftar tugas
// yang siap dijalankan sistem secara urut di halaman generate. Fungsi murni (tanpa jaringan), dipakai browser & server.
//
// Alur video:
//  1. Aset gambar dulu: karakter & produk. Foto unggahan pengguna dipakai langsung; selain itu dibuat AI (0,5 kredit).
//  2. Adegan "ingredients" -> Omni Flash i2v dengan gambar aset sebagai bahan (orang & produk tetap sama).
//  3. Adegan sambungan ("frames") -> Omni Flash sfv dengan start frame = frame terakhir video adegan sebelumnya,
//     jadi wajib menunggu adegan sebelumnya selesai.
import type { Answers, Pack, Scene } from './types';
import type { PhotoAnswers, PhotoAspect, PhotoPack } from './photo-director';
import {
  NEXABOT_COST,
  OMNI_DURATION_MAX,
  OMNI_DURATION_MIN,
  OMNI_PROMPT_MAX,
  VEO_PROMPT_MAX,
  VEO_T2V_DURATIONS,
  type ImageAspect,
  type VideoAspect,
  type VideoEngine,
  type VideoMode,
} from './nexabot';

/** Foto unggahan pengguna yang tersimpan di browser (IndexedDB). */
export type UserPhoto = 'product' | 'avatar';

export interface AssetImageTask {
  id: string;
  kind: 'asset-image';
  assetId: 'product' | 'character';
  title: string;
  purpose: string;
  /** 'user-photo' = foto unggahan dipakai langsung (gratis); 'generate' = dibuat AI dari prompt. */
  source: 'user-photo' | 'generate';
  userPhoto?: UserPhoto;
  prompt: string;
  aspect: ImageAspect;
  /** Foto unggahan yang ikut dikirim sebagai acuan saat generate (mis. foto avatar, foto produk). */
  refs: UserPhoto[];
  credits: number;
}

export interface SceneVideoTask {
  id: string;
  kind: 'scene-video';
  sceneId: string;
  idx: number;
  title: string;
  /** Penjelasan adegan dalam Bahasa Indonesia (untuk ditampilkan di samping prompt). */
  description: string;
  dialogue?: string;
  prompt: string;
  engine: VideoEngine;
  mode: VideoMode;
  aspect: VideoAspect;
  durationS: number;
  resolution: 720 | 1080;
  /** i2v: tugas aset yang hasil gambarnya jadi bahan video. */
  ingredientTaskIds: string[];
  /** sfv: start frame diambil dari frame terakhir hasil tugas ini. */
  startFrameFromTaskId?: string;
  /** Tugas yang harus selesai dulu. */
  dependsOn: string[];
  credits: number;
}

export type GenerationTask = AssetImageTask | SceneVideoTask;

export interface VideoGenerationPlan {
  title: string;
  aspect: VideoAspect;
  assets: AssetImageTask[];
  scenes: SceneVideoTask[];
  totalCredits: number;
  /** Perkiraan waktu sampai semua adegan selesai (menit), dengan tugas yang bisa berjalan bersamaan. */
  estimatedMinutes: number;
  /** Foto unggahan yang dibutuhkan tapi belum ada di jawaban (harus diunggah dulu). */
  missingPhotos: UserPhoto[];
  /** Catatan untuk pengguna (Bahasa Indonesia). */
  notes: string[];
}

export interface VideoPlanOptions {
  /** Bawaan 'omni' (prompt panjang diterima). Veo hanya dipakai bila prompt adegan ≤ 1.500 karakter. */
  engine?: VideoEngine;
  resolution?: 720 | 1080;
}

/** Perkiraan lama proses per tugas (menit), dari dokumentasi & uji langsung. */
const EST_MIN = { image: 1, omni: 4, veo: 2 } as const;

const round2 = (n: number) => Math.round(n * 100) / 100;

export function clampOmniDuration(s: number): number {
  const n = Math.round(Number(s) || 8);
  return Math.min(OMNI_DURATION_MAX, Math.max(OMNI_DURATION_MIN, n));
}

/** Durasi t2v Veo terdekat (4/6/8). Bila seri, pilih yang lebih panjang supaya dialog tidak terpotong. */
export function nearestVeoDuration(s: number): number {
  return VEO_T2V_DURATIONS.reduce<number>((best, d) => (Math.abs(d - s) <= Math.abs(best - s) ? d : best), VEO_T2V_DURATIONS[0]);
}

function buildAssetTasks(pack: Pack, answers: Answers, missing: Set<UserPhoto>): AssetImageTask[] {
  const out: AssetImageTask[] = [];
  const hasProductPhoto = Boolean(answers.hasPhoto && answers.productPhotoId);
  const hasAvatarPhoto = Boolean(answers.avatarPhotoId);
  for (const asset of pack.assets) {
    const id = `asset:${asset.id}`;
    const base = { id, kind: 'asset-image' as const, assetId: asset.id, title: asset.name, purpose: asset.purpose };
    if (asset.upload) {
      const userPhoto: UserPhoto = asset.id === 'product' ? 'product' : 'avatar';
      if (userPhoto === 'product' ? !hasProductPhoto : !hasAvatarPhoto) missing.add(userPhoto);
      out.push({ ...base, source: 'user-photo', userPhoto, prompt: '', aspect: 'auto', refs: [], credits: 0 });
      continue;
    }
    const refs: UserPhoto[] = [];
    if (asset.id === 'character') {
      // Avatar dari foto (mis. sedang memakai produk): foto avatar & foto produk jadi acuan gambar karakter.
      if (pack.bible.avatarFromPhoto) {
        refs.push('avatar');
        if (!hasAvatarPhoto) missing.add('avatar');
      }
      if (pack.bible.wearLock && answers.hasPhoto) {
        refs.push('product');
        if (!hasProductPhoto) missing.add('product');
      }
    }
    out.push({
      ...base,
      source: 'generate',
      prompt: asset.prompt,
      aspect: asset.id === 'character' ? pack.settings.aspect : '1:1',
      refs,
      credits: NEXABOT_COST.image,
    });
  }
  return out;
}

function sceneEngine(scene: Scene, wanted: VideoEngine): VideoEngine {
  if (wanted === 'veo' && scene.prompt.length <= VEO_PROMPT_MAX && !scene.chainFromPrev) return 'veo';
  return 'omni';
}

/** Ubah Pack (prompt video yang sudah jadi) menjadi rencana generate yang urut dan siap dijalankan. */
export function buildVideoGenerationPlan(pack: Pack, answers: Answers, opts: VideoPlanOptions = {}): VideoGenerationPlan {
  const missing = new Set<UserPhoto>();
  const notes: string[] = [];
  const assets = buildAssetTasks(pack, answers, missing);
  const aspect = pack.settings.aspect;
  const resolution = opts.resolution ?? 720;
  const wanted = opts.engine ?? 'omni';
  let veoFallback = 0;

  const scenes: SceneVideoTask[] = pack.scenes.map((sc, i) => {
    const prev = i > 0 ? pack.scenes[i - 1] : undefined;
    const chained = Boolean(sc.chainFromPrev && prev);
    const engine = sceneEngine(sc, wanted);
    if (wanted === 'veo' && engine === 'omni') veoFallback++;
    const ingredientTaskIds = chained
      ? []
      : assets.filter((a) => sc.assets.includes(a.assetId)).map((a) => a.id);
    const mode: VideoMode = chained ? 'sfv' : ingredientTaskIds.length ? 'i2v' : 't2v';
    const prevTaskId = prev ? `scene:${prev.id}` : undefined;
    const durationS = engine === 'veo' ? nearestVeoDuration(sc.durationS) : clampOmniDuration(sc.durationS);
    return {
      id: `scene:${sc.id}`,
      kind: 'scene-video',
      sceneId: sc.id,
      idx: sc.idx,
      title: `Adegan ${i + 1}: ${sc.label}`,
      description: sc.description,
      dialogue: sc.dialogue,
      prompt: sc.prompt.length > OMNI_PROMPT_MAX ? sc.prompt.slice(0, OMNI_PROMPT_MAX) : sc.prompt,
      engine,
      mode,
      aspect,
      durationS,
      resolution,
      ingredientTaskIds,
      startFrameFromTaskId: chained ? prevTaskId : undefined,
      dependsOn: chained && prevTaskId ? [prevTaskId] : ingredientTaskIds,
      credits: NEXABOT_COST[engine],
    };
  });

  if (veoFallback > 0) {
    notes.push(`${veoFallback} adegan memakai Omni Flash karena prompt-nya terlalu panjang atau menyambung adegan sebelumnya.`);
  }
  if (scenes.some((s) => s.mode === 'sfv')) {
    notes.push('Adegan sambungan dibuat berurutan: menunggu adegan sebelumnya selesai, lalu memakai frame terakhirnya.');
  }
  if (missing.size) {
    notes.push(
      `Unggah dulu ${[...missing].map((m) => (m === 'product' ? 'foto produk' : 'foto avatar')).join(' dan ')} sebelum mulai.`
    );
  }

  const totalCredits = round2([...assets, ...scenes].reduce((sum, t) => sum + t.credits, 0));
  return {
    title: pack.title,
    aspect,
    assets,
    scenes,
    totalCredits,
    estimatedMinutes: estimateMinutes(assets, scenes),
    missingPhotos: [...missing],
    notes,
  };
}

/** Jalur terpanjang: aset (bersamaan) lalu rantai adegan sambungan terpanjang. */
function estimateMinutes(assets: AssetImageTask[], scenes: SceneVideoTask[]): number {
  const assetMin = assets.some((a) => a.source === 'generate') ? EST_MIN.image : 0;
  const finish = new Map<string, number>();
  let longest = 0;
  for (const s of scenes) {
    const start = s.startFrameFromTaskId ? (finish.get(s.startFrameFromTaskId) ?? assetMin) : assetMin;
    const end = start + EST_MIN[s.engine];
    finish.set(s.id, end);
    longest = Math.max(longest, end);
  }
  return Math.ceil(longest || assetMin);
}

export type TaskState = 'pending' | 'running' | 'done' | 'failed';

/**
 * Tugas yang boleh dijalankan sekarang: belum jalan, dan semua yang ditunggu sudah selesai.
 * `maxParallel` membatasi jumlah video yang diproses bersamaan.
 */
export function nextRunnableTasks(
  plan: Pick<VideoGenerationPlan, 'assets' | 'scenes'>,
  states: Record<string, TaskState | undefined>,
  maxParallel = 4
): GenerationTask[] {
  const all: GenerationTask[] = [...plan.assets, ...plan.scenes];
  const running = all.filter((t) => states[t.id] === 'running').length;
  const slots = Math.max(0, maxParallel - running);
  const ready = all.filter((t) => {
    const st = states[t.id] ?? 'pending';
    if (st !== 'pending') return false;
    if (t.kind === 'asset-image' && t.source === 'user-photo') return true;
    const deps = t.kind === 'scene-video' ? t.dependsOn : [];
    return deps.every((d) => states[d] === 'done');
  });
  // Foto unggahan tidak memakan slot (langsung selesai tanpa memanggil AI).
  const free = ready.filter((t) => t.kind === 'asset-image' && t.source === 'user-photo');
  const paid = ready.filter((t) => !(t.kind === 'asset-image' && t.source === 'user-photo'));
  return [...free, ...paid.slice(0, slots)];
}

// ---------------------------------------------------------------- Foto Produk

export interface PhotoGenTask {
  id: string;
  kind: 'photo';
  shotId: string;
  num: number;
  title: string;
  use: string;
  prompt: string;
  aspect: ImageAspect;
  refs: UserPhoto[];
  credits: number;
}

export interface PhotoGenerationPlan {
  title: string;
  tasks: PhotoGenTask[];
  totalCredits: number;
  missingPhotos: UserPhoto[];
  notes: string[];
}

/** Nexabot tidak punya 3:4; 4:5 adalah ukuran terdekat (0,8 vs 0,75) dan umum untuk feed Instagram. */
export function photoAspectToImageAspect(a: PhotoAspect): ImageAspect {
  return a === '3:4' ? '4:5' : a;
}

/** Ubah PhotoPack (prompt foto yang sudah jadi) menjadi daftar foto yang siap dibuat. */
export function buildPhotoGenerationPlan(pack: PhotoPack, answers: PhotoAnswers): PhotoGenerationPlan {
  const useProduct = Boolean(answers.hasPhoto);
  const aspect = photoAspectToImageAspect(answers.aspect);
  const tasks: PhotoGenTask[] = pack.shots.map((s) => ({
    id: `photo:${s.id}`,
    kind: 'photo',
    shotId: s.id,
    num: s.num,
    title: s.title,
    use: s.use,
    prompt: s.prompt,
    aspect,
    refs: useProduct ? ['product'] : [],
    credits: NEXABOT_COST.image,
  }));
  const notes: string[] = [];
  if (answers.aspect === '3:4') notes.push('Ukuran 3:4 dibuat sebagai 4:5 (ukuran terdekat yang didukung AI).');
  const missingPhotos: UserPhoto[] = useProduct && !answers.productPhotoId ? ['product'] : [];
  if (missingPhotos.length) notes.push('Unggah dulu foto produk sebelum mulai.');
  return {
    title: pack.title,
    tasks,
    totalCredits: round2(tasks.length * NEXABOT_COST.image),
    missingPhotos,
    notes,
  };
}
