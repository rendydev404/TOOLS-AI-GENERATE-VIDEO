// Rencana generate: mengubah prompt yang sudah jadi (Pack video / PhotoPack foto) menjadi daftar tugas
// yang siap dijalankan sistem secara urut di halaman generate. Fungsi murni (tanpa jaringan), dipakai browser & server.
//
// Alur video:
//  1. Aset gambar dulu: karakter & produk. Foto unggahan pengguna dipakai langsung; selain itu dibuat AI (0,5 kredit).
//  2. Adegan "ingredients" -> Omni Flash i2v dengan gambar aset sebagai bahan (orang & produk tetap sama).
//  3. Adegan sambungan ("frames") -> Omni Flash sfv dengan start frame = frame terakhir video adegan sebelumnya,
//     jadi wajib menunggu adegan sebelumnya selesai.
import type { Answers, AssetId, Pack, Scene } from './types';
import { bibleForScene, isFilmStory, PHOTOREAL_STYLES, VIDEO_STYLES } from './director';
import { GENRES } from './genres';
import type { PhotoAnswers, PhotoAspect, PhotoPack } from './photo-director';
import {
  NEXABOT_COST,
  OMNI_DURATION_MAX,
  OMNI_DURATION_MIN,
  OMNI_PROMPT_MAX,
  VEO_I2V_DURATION,
  VEO_PROMPT_MAX,
  VEO_T2V_DURATIONS,
  type ImageAspect,
  type VideoAspect,
  type VideoEngine,
  type VideoMode,
} from './nexabot';

/** Foto unggahan pengguna yang tersimpan di browser (IndexedDB). */
/** 'product' = foto produk utama, 'product-2' dst. = foto produk try-on berikutnya. */
export type UserPhoto = 'product' | 'avatar' | `product-${number}`;

/** Nomor produk dari id aset/foto: 'product' & 'character' = 1, 'product-3' = 3. */
export function itemNumber(id: string): number {
  const m = /-(\d+)$/.exec(id);
  return m ? Number(m[1]) : 1;
}

/** Id foto produk ke-`n` yang tersimpan di browser (dari jawaban wizard). */
export function productPhotoIdFor(answers: Answers, n: number): string | undefined {
  if (n <= 1) return answers.hasPhoto ? answers.productPhotoId : undefined;
  return answers.tryOnExtras?.[n - 2]?.photoId;
}

export interface AssetImageTask {
  id: string;
  kind: 'asset-image';
  assetId: AssetId;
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
const EST_MIN = { image: 1, imageWithRefs: 5, omni: 4, veo: 2 } as const;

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
  const hasAvatarPhoto = Boolean(answers.avatarPhotoId);
  /** Foto produk ke-n: 'product' / 'product-n'. */
  const productPhoto = (n: number): UserPhoto => (n <= 1 ? 'product' : `product-${n}`);
  for (const asset of pack.assets) {
    const id = `asset:${asset.id}`;
    const base = { id, kind: 'asset-image' as const, assetId: asset.id, title: asset.name, purpose: asset.purpose };
    const n = itemNumber(asset.id);
    const isCharacter = asset.id.startsWith('character');
    if (asset.upload) {
      const userPhoto: UserPhoto = isCharacter ? 'avatar' : productPhoto(n);
      if (isCharacter ? !hasAvatarPhoto : !productPhotoIdFor(answers, n)) missing.add(userPhoto);
      out.push({ ...base, source: 'user-photo', userPhoto, prompt: '', aspect: 'auto', refs: [], credits: 0 });
      continue;
    }
    const refs: UserPhoto[] = [];
    if (isCharacter) {
      // Avatar dari foto (mis. sedang memakai produk): foto avatar & foto produk jadi acuan gambar karakter.
      if (pack.bible.avatarFromPhoto) {
        refs.push('avatar');
        if (!hasAvatarPhoto) missing.add('avatar');
      }
      // Produk yang dipakai: foto produknya (ke-n untuk try-on haul) jadi acuan gambar orang memakainya.
      const wearsPhoto = n <= 1 ? pack.bible.wearLock && answers.hasPhoto : Boolean(productPhotoIdFor(answers, n));
      if (wearsPhoto) {
        refs.push(productPhoto(n));
        if (!productPhotoIdFor(answers, n)) missing.add(productPhoto(n));
      }
    }
    out.push({
      ...base,
      source: 'generate',
      prompt: asset.prompt,
      aspect: isCharacter ? pack.settings.aspect : '1:1',
      refs,
      credits: NEXABOT_COST.image,
    });
  }
  return out;
}

function sceneEngine(prompt: string, scene: Scene, wanted: VideoEngine): VideoEngine {
  if (wanted === 'veo' && prompt.length <= VEO_PROMPT_MAX && !scene.chainFromPrev) return 'veo';
  return 'omni';
}

// ---------------------------------------------------------------- Prompt generate (ringkas)
//
// Prompt adegan di Pack (3.000-5.700 karakter) dibuat untuk disalin ke Google Flow. Mesin generate di aplikasi hanya
// memakai bagian awal prompt (lihat OMNI_PROMPT_MAX), jadi untuk generate dirakit prompt ringkas dari data adegan:
// format & orang dulu, lalu aksi, DIALOG UTUH (tidak pernah dipotong), latar, suara, larangan. Latar & aksi yang dipangkas
// bila tidak muat.

/** Batas prompt generate. Sama untuk Omni & Veo supaya hasil keduanya setara. */
export const GEN_PROMPT_MAX = OMNI_PROMPT_MAX;

/** Kecepatan bicara santai Bahasa Indonesia (kata per detik), ditambah jeda awal & akhir. */
const SPEECH_WPS = 2.6;
const SPEECH_PAD_S = 1;

export function wordCount(text: string | undefined): number {
  return text ? text.trim().split(/\s+/).filter(Boolean).length : 0;
}

/** Lama dialog diucapkan (detik, dibulatkan ke atas). 0 = tanpa dialog. */
export function speechSeconds(dialogue: string | undefined): number {
  const n = wordCount(dialogue);
  return n ? Math.ceil(n / SPEECH_WPS + SPEECH_PAD_S) : 0;
}

const clean = (s: string | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();

/**
 * Potong sebelum `max` di batas kalimat/klausa terdekat. `wholeClauses`: tanpa batas klausa yang pas, kembalikan ''
 * (lebih baik dibuang daripada frasa menggantung seperti "with warm wooden"); selain itu boleh dipotong di batas kata.
 */
function clip(text: string, max: number, wholeClauses = false): string {
  const t = clean(text).replace(/[.;,:\s]+$/, '');
  if (t.length <= max) return t;
  if (max < 20) return '';
  const cut = t.slice(0, max + 1);
  const stop = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('; '), cut.lastIndexOf(', '), cut.lastIndexOf(' with '));
  if (stop > max * 0.4) return cut.slice(0, stop).replace(/[.;,:\s]+$/, '');
  if (wholeClauses) return '';
  const space = cut.lastIndexOf(' ');
  return cut.slice(0, space > 0 ? space : max).replace(/[.;,:\s]+$/, '');
}

/** Bagian sebelum titik dua/koma pertama, mis. "Casual unedited vertical smartphone video in an everyday creator vlog style". */
const firstClause = (s: string | undefined) => clean(s).split(/[:;,]/)[0];

/** Label di depan aksi yang sebagian besar huruf besar, mis. "SCROLL-STOPPING 0.0s CURIOSITY HOOK:". */
function isShoutLabel(s: string): boolean {
  const letters = s.replace(/[^A-Za-z]/g, '');
  return letters.length >= 4 && letters.replace(/[^A-Z]/g, '').length / letters.length >= 0.7;
}

/**
 * Aksi adegan tanpa label huruf besar, penanda "Context:", catatan cerita & tanda kutip (tanda kutip disisakan
 * untuk dialog saja). Nama karakter diganti "the person" bila orangnya diambil dari foto acuan.
 */
function plainAction(actionEn: string, characterName?: string): string {
  let t = clean(actionEn);
  const colon = t.indexOf(':');
  if (colon > 0 && colon < 80 && isShoutLabel(t.slice(0, colon))) t = t.slice(colon + 1).trim();
  t = t
    .replace(/\s*\.?\s*Context:\s*/g, '. ')
    .replace(/\s*\((?:narrative context|this episode's story beat|new story beat for this episode)[^)]*\)/g, '')
    .replace(/["“”]/g, '');
  if (characterName) t = t.split(characterName).join('the person');
  return t.charAt(0).toUpperCase() + t.slice(1);
}

export interface GenPromptInput {
  pack: Pack;
  scene: Scene;
  mode: VideoMode;
  voice: Answers['voice'];
  /** Urutan foto acuan yang dikirim (i2v), mis. ['character', 'product'] -> "image 1", "image 2". */
  imageOrder: string[];
  durationS: number;
}

/** Rakit prompt generate ≤ GEN_PROMPT_MAX karakter. Dialog selalu utuh. */
export function buildGenerationPrompt(input: GenPromptInput): string {
  const { pack, scene, mode, voice, imageOrder, durationS } = input;
  const b = bibleForScene(pack.bible, scene);
  if (b.contentMode === 'creator') return buildStoryGenerationPrompt(input, b);
  const vertical = pack.settings.aspect === '9:16';
  const ref = (id: string) => {
    const i = imageOrder.indexOf(id);
    return i >= 0 ? `image ${i + 1}` : '';
  };
  const hasPerson = Boolean(b.characterName || b.characterLock || b.avatarFromPhoto);
  const charRef = mode === 'i2v' ? ref('character') : '';
  const prodRef = mode === 'i2v' ? ref('product') : '';
  const who = hasPerson ? (charRef ? 'The person' : b.characterName || 'The person') : '';

  const header = `${clip(firstClause(b.videoStyleLock) || 'Realistic video', 120)}, ${vertical ? 'vertical 9:16' : 'horizontal 16:9'}, one continuous ${durationS}-second shot.`;

  let subject = '';
  if (mode === 'sfv') {
    subject = 'Continue seamlessly from the start frame: same person, product, outfit and place.';
  } else if (hasPerson) {
    const look = charRef
      ? `The person from ${charRef} (same face, hairstyle and outfit)`
      : clip(b.characterLock || b.characterName || 'An everyday Indonesian person', 170);
    const product = prodRef
      ? b.wearLock
        ? `wears the product from ${prodRef} exactly as shown: same color, fabric, print and fit`
        : `holds the product from ${prodRef} exactly as shown, label facing the camera`
      : `with ${clip(b.product, 60)}`;
    subject = `${look} ${product}.`;
  } else {
    subject = prodRef
      ? `The product from ${prodRef} exactly as shown, same packaging, label and colors.`
      : `Hero product: ${clip(b.product, 80)}.`;
  }

  const dialogue = clean(scene.dialogue);
  let speech: string;
  if (!dialogue || voice === 'none') {
    speech = 'No speech; natural ambient sound only.';
  } else if (hasPerson && voice !== 'narasi') {
    const timbre = clip(b.characterVoiceLock?.replace(/^consistent\s+/i, '') || 'natural Indonesian voice', 70);
    speech = `${who} looks into the lens and speaks casual Indonesian (${timbre}) with accurate lip sync, starting right away and finishing before the end: "${dialogue}"`;
  } else {
    speech = `Warm casual Indonesian voice-over, clear and natural, starting right away and finishing before the end: "${dialogue}"`;
  }

  const audio = dialogue && voice !== 'none' ? 'Phone-mic sound with soft room tone, no loud music.' : '';
  const negatives = 'No subtitles, captions or on-screen text; the product label stays exactly as printed. Avoid CGI look, beauty filter, warped hands.';

  // Bagian wajib dulu; sisa ruang dibagi untuk aksi (prioritas) lalu latar.
  const fixed = [header, subject, speech, audio, negatives].filter(Boolean).join(' ');
  let room = GEN_PROMPT_MAX - fixed.length - 2;
  const actionText = clip(plainAction(scene.actionEn, charRef ? b.characterName : undefined), Math.min(320, Math.max(0, room - 4)));
  const action = actionText ? `${actionText}.` : '';
  room -= action ? action.length + 1 : 0;
  const settingRoom = Math.min(170, room - 12);
  const settingText = settingRoom >= 30 ? clip([b.setting, b.lighting].filter(Boolean).join(', '), settingRoom, true) : '';
  const setting = settingText ? `Setting: ${settingText}.` : '';

  const prompt = [header, subject, action, speech, setting, audio, negatives].filter(Boolean).join(' ');
  // Pengaman terakhir (dialog sangat panjang): buang bagian opsional dulu, dialog tidak pernah dipotong.
  if (prompt.length <= GEN_PROMPT_MAX) return prompt;
  const minimal = [header, subject, speech, negatives].join(' ');
  return minimal.length <= GEN_PROMPT_MAX ? minimal : [subject, speech].join(' ').slice(0, GEN_PROMPT_MAX);
}

/**
 * Video Bebas & konten biasa: tidak ada produk yang dipegang atau label yang dijaga. Gambar 'product' di sini adalah
 * gambar tempat/suasana. Tokoh cerita berakting di dalam adegan; hanya jenis presenter yang bicara ke kamera.
 */
function buildStoryGenerationPrompt({ pack, scene, mode, voice, imageOrder, durationS }: GenPromptInput, b: Pack['bible']): string {
  const ref = (id: string) => {
    const i = mode === 'i2v' ? imageOrder.indexOf(id) : -1;
    return i >= 0 ? `image ${i + 1}` : '';
  };
  const film = isFilmStory(b);
  const photoreal = PHOTOREAL_STYLES.some((id) => VIDEO_STYLES[id].name === b.videoStyleName);
  const ugc = b.videoStyleName === VIDEO_STYLES['real-ugc'].name;
  const hasPerson = Boolean(b.characterName || b.characterLock || b.avatarFromPhoto);
  const charRef = ref('character');
  const placeRef = ref('product');
  const others = clip(scene.others ?? '', 190);

  const header = `${clip(firstClause(b.videoStyleLock) || 'Realistic video', 110)}${b.genre ? `, ${GENRES[b.genre].toneEn}` : ''}, ${
    pack.settings.aspect === '9:16' ? 'vertical 9:16' : 'horizontal 16:9'
  }, one continuous ${durationS}-second shot.`;

  const subject: string[] = [];
  if (mode === 'sfv') {
    subject.push('Continue seamlessly from the start frame: same characters, outfits and place.');
  } else {
    if (hasPerson) {
      subject.push(
        charRef
          ? `Main character from ${charRef} (same look, hairstyle and outfit).`
          : `Main character: ${clip(b.characterLock || b.characterName || 'an everyday Indonesian person', 170)}.`
      );
    }
    if (placeRef) subject.push(`Place and mood match ${placeRef}.`);
  }
  if (others) subject.push(`Also in the scene: ${others}.`);

  const dialogue = clean(scene.dialogue);
  const who = scene.speaker ? clip(scene.speaker, 60) : hasPerson ? 'the main character' : 'a person in the scene';
  const Who = who.charAt(0).toUpperCase() + who.slice(1);
  const timing = 'starting right away and finishing before the end';
  const timbre = scene.speaker ? '' : clip(b.characterVoiceLock?.replace(/^consistent\s+/i, '') ?? '', 70, true);
  const voiceNote = timbre ? ` (${timbre})` : '';
  let speech: string;
  if (!dialogue || voice === 'none') {
    speech = 'No speech; natural ambient sound only.';
  } else if (voice === 'narasi' || !hasPerson) {
    speech = `Nobody on screen speaks. Off-screen Indonesian storyteller voice-over, warm and expressive, ${timing}: "${dialogue}"`;
  } else if (film) {
    speech = `${Who} says in natural Indonesian${voiceNote}, acting in the moment and never looking at the camera, accurate lip sync, ${timing}: "${dialogue}"`;
  } else {
    speech = `${Who} looks into the lens and speaks casual Indonesian${voiceNote} with accurate lip sync, ${timing}: "${dialogue}"`;
  }

  const sound = ugc ? 'Phone-mic sound with soft room tone, no loud music.' : scene.sfx ? `Sound: ${clip(scene.sfx, 80)}.` : '';
  const negatives = `No subtitles, captions or on-screen text. ${photoreal ? 'Avoid CGI look, warped hands.' : 'Keep the same art style throughout.'}`;

  // Cerita bertumpu pada aksi: aksi dapat ruang lebih dulu, lalu latar & kamera.
  let room = GEN_PROMPT_MAX - [header, ...subject, speech, sound, negatives].filter(Boolean).join(' ').length - 2;
  const actionText = clip(plainAction(scene.actionEn, charRef ? b.characterName : undefined), Math.min(360, Math.max(0, room - 4)));
  const action = actionText
    ? `${actionText.replace(/(^|[.!?]\s+)?\bthe person\b/gi, (_, start?: string) => (start !== undefined ? `${start}The main character` : 'the main character'))}.`
    : '';
  room -= action ? action.length + 1 : 0;
  const settingText = room >= 42 ? clip([b.setting, b.lighting].filter(Boolean).join(', '), Math.min(170, room - 12), true) : '';
  const setting = settingText ? `Setting: ${settingText}.` : '';

  const prompt = [header, ...subject, action, speech, setting, sound, negatives].filter(Boolean).join(' ');
  if (prompt.length <= GEN_PROMPT_MAX) return prompt;
  const minimal = [header, ...subject, speech, negatives].join(' ');
  return minimal.length <= GEN_PROMPT_MAX ? minimal : [subject[0] ?? '', speech].join(' ').trim().slice(0, GEN_PROMPT_MAX);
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
    const ingredients = chained ? [] : assets.filter((a) => sc.assets.includes(a.assetId));
    const ingredientTaskIds = ingredients.map((a) => a.id);
    const mode: VideoMode = chained ? 'sfv' : ingredientTaskIds.length ? 'i2v' : 't2v';
    const prevTaskId = prev ? `scene:${prev.id}` : undefined;
    // Durasi ikut panjang dialog supaya kalimatnya tidak terpotong (biaya per video sama).
    const wantS = Math.max(sc.durationS, answers.voice === 'none' ? 0 : speechSeconds(sc.dialogue));
    const genInput = {
      pack,
      scene: sc,
      mode,
      voice: answers.voice,
      // 'character-2' -> 'character': yang dipakai prompt hanya perannya (orang / produk).
      imageOrder: ingredients.map((a) => a.assetId.replace(/-\d+$/, '')),
    };
    const omniS = clampOmniDuration(wantS);
    const prompt = buildGenerationPrompt({ ...genInput, durationS: omniS });
    const engine = sceneEngine(prompt, sc, wanted);
    if (wanted === 'veo' && engine === 'omni') veoFallback++;
    const durationS = engine === 'veo' ? (mode === 'i2v' ? VEO_I2V_DURATION : nearestVeoDuration(Math.min(wantS, 8))) : omniS;
    return {
      id: `scene:${sc.id}`,
      kind: 'scene-video',
      sceneId: sc.id,
      idx: sc.idx,
      title: `Adegan ${i + 1}: ${sc.label}`,
      description: sc.description,
      dialogue: sc.dialogue,
      prompt: engine === 'veo' ? buildGenerationPrompt({ ...genInput, durationS }) : prompt,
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
      `Unggah dulu ${[...missing].map((m) => (m === 'avatar' ? 'foto avatar' : m === 'product' ? (pack.bible.contentMode === 'creator' ? 'gambar acuan' : 'foto produk') : `foto produk ${itemNumber(m)}`)).join(' dan ')} sebelum mulai.`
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
  // Gambar dengan foto acuan (mis. orang memakai produk) memakai model pro: uji 8 Des 2026 ±4 menit.
  const generated = assets.filter((a) => a.source === 'generate');
  const assetMin = generated.some((a) => a.refs.length > 0) ? EST_MIN.imageWithRefs : generated.length ? EST_MIN.image : 0;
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
