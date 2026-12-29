// Model editor video (tampilan ala aplikasi edit di HP). Timeline disimpan sebagai draf di browser; saat diekspor
// diubah menjadi EditSpec yang dirender server (backend/src/edit.rs). Semua rumus posisi, warna, animasi, dan
// transisi di pratinjau meniru filter ffmpeg di server, supaya hasil ekspor sama dengan yang terlihat.

import { DEFAULT_CAPTIONS, captionSpec, type CaptionItem, type CaptionStyle } from './captions';

export type Aspect = '9:16' | '1:1' | '4:5' | '16:9';
export type MediaKind = 'video' | 'image' | 'audio';

export interface MediaRef {
  /** "omni-…"/"veo-…"/"edit-…" (riwayat), "upload-…" (unggahan), "sticker:…" atau "sfx:…" (bawaan). */
  source: string;
  kind: MediaKind;
  name: string;
  durationS: number | null;
  width?: number;
  height?: number;
  /** id angka di riwayat (/api/videos/{id}/file), untuk video yang sudah ada di akun. */
  videoId?: number;
  /** Subtitle yang bisa diubah (video dari link; `source` diawali "clean:" = gambarnya tanpa subtitle). */
  captions?: CaptionItem[];
  /** Akhir yang disarankan (detik): sisanya hening. */
  cutAt?: number;
}

export interface Transform {
  scale: number;
  x: number;
  y: number;
  rotate: number;
}
export interface TKey extends Transform {
  /** Detik sejak klip mulai (waktu timeline). */
  time: number;
}
export interface Crop {
  left: number;
  top: number;
  right: number;
  bottom: number;
}
export type ClipAnimType = 'fade' | 'zoom_in' | 'zoom_out' | 'slide_left' | 'slide_right' | 'slide_up' | 'slide_down' | 'spin';
export interface ClipAnim {
  type: ClipAnimType;
  duration: number;
}
export interface Adjust {
  brightness: number;
  contrast: number;
  saturation: number;
  hue: number;
  temperature: number;
  sepia: number;
  sharpen: number;
  vignette: number;
  blur: number;
}
export type Voice = 'none' | 'chipmunk' | 'deep' | 'echo' | 'radio';

export interface ClipItem {
  id: string;
  source: string;
  /** Video: bagian sumber yang dipakai (detik). Frame beku: trimStart = detik frame. */
  trimStart: number;
  trimEnd: number;
  /** Foto & frame beku: lama tampil (detik). */
  duration: number;
  speed: number;
  volume: number;
  fit: 'cover' | 'contain';
  flip: 'none' | 'horizontal' | 'vertical';
  crop: Crop;
  transform: Transform;
  keyframes: TKey[];
  animIn: ClipAnim | null;
  animOut: ClipAnim | null;
  filter: string;
  filterAmount: number;
  adjust: Adjust;
  /** Transisi dari klip sebelumnya ke klip ini. */
  transition: { type: string; duration: number } | null;
  freeze: boolean;
  reverse: boolean;
  denoise: boolean;
  voice: Voice;
}

export type TextStyleId = 'outline' | 'plain' | 'box-dark' | 'box-light' | 'box-red' | 'box-yellow';
export type TextAnim = 'none' | 'fade' | 'slide_up' | 'slide_down' | 'slide_left' | 'slide_right' | 'pop';

export interface TextItem {
  id: string;
  text: string;
  start: number;
  end: number;
  /** Titik tengah teks (% lebar/tinggi video). */
  x: number;
  y: number;
  /** Tinggi huruf, % lebar video (sama dengan `size` di server). */
  size: number;
  style: TextStyleId;
  color: string;
  /** Animasi masuk & keluar. */
  animation: TextAnim;
  animationOut: TextAnim;
  font: string;
  outlineWidth: number;
  outlineColor: string;
  shadow: boolean;
  background: string | null;
  backgroundOpacity: number;
}

export interface AudioItem {
  id: string;
  source: string;
  start: number;
  trimStart: number;
  trimEnd: number;
  volume: number;
  fadeIn: number;
  fadeOut: number;
  denoise: boolean;
  voice: Voice;
  /** Kecilkan otomatis saat ada suara bicara. */
  duck: boolean;
}

/** Video/foto/stiker di atas video utama (overlay / PiP / stiker). */
export interface LayerItem {
  id: string;
  source: string;
  start: number;
  /** Lama tampil di timeline. */
  length: number;
  trimStart: number;
  x: number;
  y: number;
  /** Lebar, % lebar video. */
  width: number;
  rotate: number;
  opacity: number;
  flip: 'none' | 'horizontal';
  volume: number;
  fadeIn: number;
  fadeOut: number;
  chroma: { color: string; similarity: number } | null;
}

export interface EffectItem {
  id: string;
  type: string;
  start: number;
  end: number;
}

export interface Draft {
  v: 2;
  id: string;
  title: string;
  aspect: Aspect;
  resolution: 720 | 1080;
  canvas: 'color' | 'blur';
  bgColor: string;
  media: Record<string, MediaRef>;
  clips: ClipItem[];
  texts: TextItem[];
  audios: AudioItem[];
  layers: LayerItem[];
  effects: EffectItem[];
  captions: CaptionStyle;
  createdAt: number;
  updatedAt: number;
}

export const MAX_TOTAL = 120;
export const MAX_CLIPS = 30;
export const MAX_LAYERS = 6;
export const MAX_EFFECTS = 12;
export const MIN_CLIP = 0.5;
export const MIN_TEXT = 0.3;
export const FPS = 30;
export const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];

export const uid = () => Math.random().toString(36).slice(2, 10);
export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const r3 = (v: number) => Math.round(v * 1000) / 1000;

export const NO_ADJUST: Adjust = { brightness: 0, contrast: 1, saturation: 1, hue: 0, temperature: 0, sepia: 0, sharpen: 0, vignette: 0, blur: 0 };
export const NO_CROP: Crop = { left: 0, top: 0, right: 0, bottom: 0 };
export const NO_TRANSFORM: Transform = { scale: 1, x: 0, y: 0, rotate: 0 };

export function newDraft(aspect: Aspect = '9:16'): Draft {
  const now = Date.now();
  return {
    v: 2,
    id: uid(),
    title: '',
    aspect,
    resolution: 720,
    canvas: 'color',
    bgColor: '#000000',
    media: {},
    clips: [],
    texts: [],
    audios: [],
    layers: [],
    effects: [],
    captions: { ...DEFAULT_CAPTIONS },
    createdAt: now,
    updatedAt: now,
  };
}

/** Lengkapi draf lama (v1) dengan bidang baru. */
export function normalizeDraft(raw: Partial<Draft> & { v?: number }): Draft {
  const d = { ...newDraft(), ...raw, v: 2 as const };
  d.clips = (raw.clips ?? []).map((c) => ({ ...clipDefaults(), ...c }));
  d.texts = (raw.texts ?? []).map((t) => ({ ...textDefaults(), ...t }));
  d.audios = (raw.audios ?? []).map((a) => ({ ...({ denoise: false, voice: 'none', duck: false } as Pick<AudioItem, 'denoise' | 'voice' | 'duck'>), ...a }));
  d.layers = raw.layers ?? [];
  d.effects = raw.effects ?? [];
  d.captions = { ...DEFAULT_CAPTIONS, ...raw.captions };
  return d;
}

function clipDefaults(): Omit<ClipItem, 'id' | 'source' | 'trimStart' | 'trimEnd' | 'duration'> {
  return {
    speed: 1,
    volume: 1,
    fit: 'cover',
    flip: 'none',
    crop: { ...NO_CROP },
    transform: { ...NO_TRANSFORM },
    keyframes: [],
    animIn: null,
    animOut: null,
    filter: 'none',
    filterAmount: 1,
    adjust: { ...NO_ADJUST },
    transition: null,
    freeze: false,
    reverse: false,
    denoise: false,
    voice: 'none',
  };
}

function textDefaults(): Omit<TextItem, 'id' | 'text' | 'start' | 'end'> {
  return {
    x: 50,
    y: 50,
    size: 7,
    style: 'outline',
    color: '#FFFFFF',
    animation: 'fade',
    animationOut: 'fade',
    font: 'montserrat',
    outlineWidth: 1,
    outlineColor: '#000000',
    shadow: false,
    background: null,
    backgroundOpacity: 0.6,
  };
}

/** Ukuran keluaran (sama dengan `dims` di server). */
export function dims(aspect: Aspect, res: number): [number, number] {
  const even = (v: number) => v - (v % 2);
  switch (aspect) {
    case '16:9':
      return [even(Math.floor((res * 16) / 9)), res];
    case '1:1':
      return [res, res];
    case '4:5':
      return [res, even(Math.floor((res * 5) / 4))];
    default:
      return [res, even(Math.floor((res * 16) / 9))];
  }
}

export const isStill = (c: ClipItem, media: Record<string, MediaRef>) => c.freeze || media[c.source]?.kind === 'image';

export function clipLength(c: ClipItem, media: Record<string, MediaRef>): number {
  return isStill(c, media) ? c.duration : (c.trimEnd - c.trimStart) / c.speed;
}

export interface PlacedClip {
  clip: ClipItem;
  index: number;
  start: number;
  end: number;
  /** Lama transisi masuk (tumpang tindih dengan klip sebelumnya). */
  td: number;
}

/** Letak klip di timeline, termasuk tumpang tindih transisi (rumus sama dengan xfade di server). */
export function placeClips(d: Pick<Draft, 'clips' | 'media'>): PlacedClip[] {
  let total = 0;
  return d.clips.map((clip, index) => {
    const len = clipLength(clip, d.media);
    if (index === 0) {
      total = len;
      return { clip, index, start: 0, end: len, td: 0 };
    }
    const td = clip.transition ? Math.max(0.05, Math.min(clip.transition.duration, total - 0.1, len - 0.1)) : 0;
    const start = total - td;
    total = start + len;
    return { clip, index, start, end: total, td };
  });
}

export function totalDuration(d: Pick<Draft, 'clips' | 'media'>): number {
  const p = placeClips(d);
  return p.length ? p[p.length - 1].end : 0;
}

/** Klip yang tampil pada detik `t` (klip berikutnya menang saat transisi). */
export function clipAt(placed: PlacedClip[], t: number): PlacedClip | undefined {
  if (!placed.length) return undefined;
  for (let i = placed.length - 1; i >= 0; i--) if (t >= placed[i].start && t < placed[i].end) return placed[i];
  return t >= placed[placed.length - 1].end ? placed[placed.length - 1] : placed[0];
}

export function formatTime(t: number, withFrac = false): string {
  const s = Math.max(0, t);
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  const base = `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  return withFrac ? `${base}.${Math.floor((s % 1) * 10)}` : base;
}

// ---------------------------------------------------------------- Pilihan bawaan

export const FONTS: Array<{ id: string; label: string; file: string }> = [
  { id: 'montserrat', label: 'Montserrat', file: 'montserrat-800.ttf' },
  { id: 'montserrat-regular', label: 'Tipis', file: 'montserrat-500.ttf' },
  { id: 'poppins', label: 'Poppins', file: 'poppins-extrabold.ttf' },
  { id: 'bebas', label: 'Bebas', file: 'bebasneue-regular.ttf' },
  { id: 'anton', label: 'Anton', file: 'anton-regular.ttf' },
  { id: 'bangers', label: 'Bangers', file: 'bangers-regular.ttf' },
  { id: 'luckiest', label: 'Luckiest', file: 'luckiestguy-regular.ttf' },
  { id: 'righteous', label: 'Righteous', file: 'righteous-regular.ttf' },
  { id: 'abril', label: 'Abril', file: 'abrilfatface-regular.ttf' },
  { id: 'marker', label: 'Spidol', file: 'permanentmarker-regular.ttf' },
  { id: 'pacifico', label: 'Pacifico', file: 'pacifico-regular.ttf' },
  { id: 'lobster', label: 'Lobster', file: 'lobster-regular.ttf' },
  { id: 'courgette', label: 'Courgette', file: 'courgette-regular.ttf' },
];
export const fontFamily = (id: string) => `'VJF-${id}', sans-serif`;
export const FONT_CSS = FONTS.map((f) => `@font-face{font-family:'VJF-${f.id}';font-display:swap;src:url('/fonts/${f.file}') format('truetype')}`).join('');

export const TRANSITIONS: Array<{ id: string; label: string }> = [
  { id: 'fade', label: 'Pudar' },
  { id: 'dissolve', label: 'Larut' },
  { id: 'fadeblack', label: 'Hitam' },
  { id: 'fadewhite', label: 'Putih' },
  { id: 'slideleft', label: 'Geser kiri' },
  { id: 'slideright', label: 'Geser kanan' },
  { id: 'slideup', label: 'Geser atas' },
  { id: 'slidedown', label: 'Geser bawah' },
  { id: 'smoothleft', label: 'Halus kiri' },
  { id: 'smoothright', label: 'Halus kanan' },
  { id: 'wipeleft', label: 'Sapu kiri' },
  { id: 'wiperight', label: 'Sapu kanan' },
  { id: 'wipeup', label: 'Sapu atas' },
  { id: 'wipedown', label: 'Sapu bawah' },
  { id: 'circleopen', label: 'Lingkaran buka' },
  { id: 'circleclose', label: 'Lingkaran tutup' },
  { id: 'zoomin', label: 'Zoom' },
  { id: 'radial', label: 'Jam' },
  { id: 'pixelize', label: 'Piksel' },
  { id: 'hblur', label: 'Buram' },
];

export const CLIP_ANIMS: Array<{ id: ClipAnimType; label: string }> = [
  { id: 'fade', label: 'Pudar' },
  { id: 'zoom_in', label: 'Zoom masuk' },
  { id: 'zoom_out', label: 'Zoom keluar' },
  { id: 'slide_left', label: 'Geser kiri' },
  { id: 'slide_right', label: 'Geser kanan' },
  { id: 'slide_up', label: 'Geser atas' },
  { id: 'slide_down', label: 'Geser bawah' },
  { id: 'spin', label: 'Putar' },
];

export const TEXT_ANIMS: Array<{ id: TextAnim; label: string }> = [
  { id: 'none', label: 'Tanpa' },
  { id: 'fade', label: 'Pudar' },
  { id: 'pop', label: 'Pop' },
  { id: 'slide_up', label: 'Naik' },
  { id: 'slide_down', label: 'Turun' },
  { id: 'slide_left', label: 'Kiri' },
  { id: 'slide_right', label: 'Kanan' },
];

export const EFFECTS: Array<{ id: string; label: string }> = [
  { id: 'shake', label: 'Getar' },
  { id: 'zoom_pulse', label: 'Denyut' },
  { id: 'flash', label: 'Kilat' },
  { id: 'glitch', label: 'Glitch' },
  { id: 'blur', label: 'Buram' },
  { id: 'bw', label: 'Hitam putih' },
  { id: 'sepia', label: 'Jadul' },
  { id: 'warm', label: 'Hangat' },
  { id: 'vignette', label: 'Vinyet' },
  { id: 'invert', label: 'Negatif' },
  { id: 'letterbox', label: 'Bioskop' },
  { id: 'grain', label: 'Bintik film' },
];

export const VOICES: Array<{ id: Voice; label: string }> = [
  { id: 'none', label: 'Asli' },
  { id: 'chipmunk', label: 'Tupai' },
  { id: 'deep', label: 'Berat' },
  { id: 'echo', label: 'Gema' },
  { id: 'radio', label: 'Radio' },
];

export const STICKERS = [
  'sale', 'diskon', 'promo', 'new', 'hot', 'best-seller', 'gratis-ongkir', 'stok-terbatas', 'klik-sini', 'cod', 'original',
  'label-harga', 'panah-kanan', 'panah-kiri', 'panah-atas', 'panah-bawah', 'lingkaran', 'garis-bawah', 'bintang', 'hati',
  'centang', 'silang', 'kilau', 'wow',
];
/** Lebar:tinggi tiap stiker (PNG di /stickers). */
export const STICKER_RATIO: Record<string, number> = {
  'gratis-ongkir': 760 / 200, 'stok-terbatas': 760 / 200, 'klik-sini': 760 / 260, cod: 560 / 200, original: 620 / 200, promo: 640 / 240,
  'label-harga': 620 / 300, 'garis-bawah': 700 / 160, 'best-seller': 500 / 560, hot: 420 / 500, hati: 500 / 460, wow: 560 / 460,
};

export const SFX: Array<{ id: string; label: string; durationS: number }> = [
  { id: 'ding', label: 'Ding', durationS: 1.5 },
  { id: 'kaching', label: 'Kaching', durationS: 1.2 },
  { id: 'pop', label: 'Pop', durationS: 0.18 },
  { id: 'whoosh', label: 'Whoosh', durationS: 0.9 },
  { id: 'swipe', label: 'Swipe', durationS: 0.35 },
  { id: 'klik', label: 'Klik', durationS: 0.06 },
  { id: 'notif', label: 'Notifikasi', durationS: 0.8 },
  { id: 'tada', label: 'Tada', durationS: 1.6 },
  { id: 'boing', label: 'Boing', durationS: 1 },
];

// ---------------------------------------------------------------- Warna (filter & sesuaikan)

export interface FilterPreset {
  id: string;
  label: string;
  adjust: Partial<Adjust>;
}
export const FILTERS: FilterPreset[] = [
  { id: 'none', label: 'Asli', adjust: {} },
  { id: 'cerah', label: 'Cerah', adjust: { brightness: 0.06, contrast: 1.05, saturation: 1.15 } },
  { id: 'vivid', label: 'Vivid', adjust: { contrast: 1.15, saturation: 1.45 } },
  { id: 'hangat', label: 'Hangat', adjust: { temperature: 0.55, saturation: 1.1 } },
  { id: 'sejuk', label: 'Sejuk', adjust: { temperature: -0.5, brightness: 0.02 } },
  { id: 'kuliner', label: 'Kuliner', adjust: { temperature: 0.35, saturation: 1.3, contrast: 1.08 } },
  { id: 'pink', label: 'Pink', adjust: { hue: -18, saturation: 1.15, brightness: 0.04 } },
  { id: 'matte', label: 'Matte', adjust: { contrast: 0.82, brightness: 0.04, saturation: 0.9 } },
  { id: 'dramatis', label: 'Dramatis', adjust: { contrast: 1.35, saturation: 0.75, vignette: 0.5 } },
  { id: 'jadul', label: 'Jadul', adjust: { sepia: 0.7, contrast: 0.95, vignette: 0.4 } },
  { id: 'bw', label: 'Hitam putih', adjust: { saturation: 0, contrast: 1.15 } },
  { id: 'malam', label: 'Malam', adjust: { temperature: -0.7, brightness: -0.06, contrast: 1.1 } },
];

/** Nilai warna akhir klip: preset filter (dengan kekuatan) lalu ditambah penyesuaian manual. */
export function effectiveAdjust(c: Pick<ClipItem, 'filter' | 'filterAmount' | 'adjust'>): Adjust {
  const p = FILTERS.find((f) => f.id === c.filter)?.adjust ?? {};
  const k = clamp(c.filterAmount, 0, 1);
  const a = c.adjust;
  const pick = (key: keyof Adjust) => (p[key] ?? NO_ADJUST[key]) as number;
  const add = (key: keyof Adjust) => NO_ADJUST[key] + (pick(key) - NO_ADJUST[key]) * k + (a[key] - NO_ADJUST[key]);
  return {
    brightness: clamp(add('brightness'), -1, 1),
    contrast: clamp(add('contrast'), 0, 3),
    saturation: clamp(add('saturation'), 0, 3),
    hue: clamp(add('hue'), -180, 180),
    temperature: clamp(add('temperature'), -1, 1),
    sepia: clamp(add('sepia'), 0, 1),
    sharpen: clamp(add('sharpen'), 0, 1),
    vignette: clamp(add('vignette'), 0, 1),
    blur: clamp(add('blur'), 0, 20),
  };
}

export const isNeutral = (a: Adjust) => (Object.keys(NO_ADJUST) as Array<keyof Adjust>).every((k) => Math.abs(a[k] - NO_ADJUST[k]) < 1e-3);

/** Matriks warna 3x3 untuk suhu & sepia (sama dengan `Filters::matrix` di server). */
export function colorMatrix(a: Adjust): number[] | null {
  if (Math.abs(a.temperature) < 1e-6 && Math.abs(a.sepia) < 1e-6) return null;
  const SEPIA = [0.393, 0.769, 0.189, 0.349, 0.686, 0.168, 0.272, 0.534, 0.131];
  const ID = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const s = clamp(a.sepia, 0, 1);
  const m = ID.map((v, i) => v + (SEPIA[i] - v) * s);
  const t = clamp(a.temperature, -1, 1);
  const g = [1 + 0.16 * t, 1 + 0.04 * t, 1 - 0.18 * t];
  return m.map((v, i) => v * g[Math.floor(i / 3)]);
}

// ---------------------------------------------------------------- Gerak klip (keyframe & animasi)

export function interpKeys(keys: TKey[], t: number, base: Transform): Transform {
  if (!keys.length) return base;
  const k = [...keys].sort((a, b) => a.time - b.time);
  if (t <= k[0].time) return k[0];
  const last = k[k.length - 1];
  if (t >= last.time) return last;
  for (let i = 0; i < k.length - 1; i++) {
    const a = k[i];
    const b = k[i + 1];
    if (t < b.time) {
      const p = (t - a.time) / Math.max(1e-3, b.time - a.time);
      return { time: t, scale: a.scale + (b.scale - a.scale) * p, x: a.x + (b.x - a.x) * p, y: a.y + (b.y - a.y) * p, rotate: a.rotate + (b.rotate - a.rotate) * p } as TKey;
    }
  }
  return last;
}

export interface Motion extends Transform {
  opacity: number;
}

/** Posisi klip pada detik lokal `t` (rumus `clip_motion` di server). */
export function clipMotion(c: ClipItem, d: number, t: number): Motion {
  const kf = c.keyframes.map((k) => ({ ...k, time: Math.min(k.time, d) }));
  const m: Motion = { ...interpKeys(kf, t, c.transform), opacity: 1 };
  if (c.animIn) {
    const dd = Math.max(0.05, Math.min(c.animIn.duration, d / 2));
    const e = 1 - Math.pow(1 - Math.min(1, Math.max(0, t) / dd), 2);
    switch (c.animIn.type) {
      case 'fade':
        m.opacity *= clamp(t / dd, 0, 1);
        break;
      case 'zoom_in':
        m.scale *= 0.6 + 0.4 * e;
        break;
      case 'zoom_out':
        m.scale *= 1.4 - 0.4 * e;
        break;
      case 'slide_left':
        m.x += 100 * (1 - e);
        break;
      case 'slide_right':
        m.x -= 100 * (1 - e);
        break;
      case 'slide_up':
        m.y += 100 * (1 - e);
        break;
      case 'slide_down':
        m.y -= 100 * (1 - e);
        break;
      case 'spin':
        m.rotate -= 360 * (1 - e);
        m.scale *= 0.5 + 0.5 * e;
        break;
    }
  }
  if (c.animOut) {
    const dd = Math.max(0.05, Math.min(c.animOut.duration, d / 2));
    const q = Math.pow(Math.max(0, (t - (d - dd)) / dd), 2);
    switch (c.animOut.type) {
      case 'fade':
        m.opacity *= clamp((d - t) / dd, 0, 1);
        break;
      case 'zoom_in':
        m.scale *= 1 + 0.5 * q;
        break;
      case 'zoom_out':
        m.scale *= 1 - 0.6 * q;
        break;
      case 'slide_left':
        m.x -= 100 * q;
        break;
      case 'slide_right':
        m.x += 100 * q;
        break;
      case 'slide_up':
        m.y -= 100 * q;
        break;
      case 'slide_down':
        m.y += 100 * q;
        break;
      case 'spin':
        m.rotate += 360 * q;
        m.scale *= 1 - 0.5 * q;
        break;
    }
  }
  return m;
}

/** Klip memakai jalur "susun" di server (ada transform/animasi/latar blur). */
export function composes(c: ClipItem, canvas: Draft['canvas']): boolean {
  const tf = c.transform;
  return (
    tf.scale !== 1 || tf.x !== 0 || tf.y !== 0 || tf.rotate !== 0 || c.keyframes.length > 0 || !!c.animIn || !!c.animOut || (canvas === 'blur' && c.fit === 'contain')
  );
}

// ---------------------------------------------------------------- Teks

export interface TextStyle {
  id: TextStyleId;
  label: string;
  background: string | null;
  backgroundOpacity: number;
  outline: boolean;
  /** Warna teks bawaan saat gaya dipilih. */
  color: string;
}

export const TEXT_STYLES: TextStyle[] = [
  { id: 'outline', label: 'Garis', background: null, backgroundOpacity: 0, outline: true, color: '#FFFFFF' },
  { id: 'plain', label: 'Polos', background: null, backgroundOpacity: 0, outline: false, color: '#FFFFFF' },
  { id: 'box-dark', label: 'Kotak gelap', background: '#000000', backgroundOpacity: 0.6, outline: false, color: '#FFFFFF' },
  { id: 'box-light', label: 'Kotak putih', background: '#FFFFFF', backgroundOpacity: 0.92, outline: false, color: '#111111' },
  { id: 'box-red', label: 'Promo merah', background: '#E60000', backgroundOpacity: 1, outline: false, color: '#FFFFFF' },
  { id: 'box-yellow', label: 'Sorot kuning', background: '#FFD400', backgroundOpacity: 1, outline: false, color: '#111111' },
];
export const styleOf = (id: TextStyleId) => TEXT_STYLES.find((s) => s.id === id) ?? TEXT_STYLES[0];

export const TEXT_COLORS = ['#FFFFFF', '#111111', '#FFD400', '#E60000', '#FF5FA2', '#2BD46B', '#2EA8FF', '#FF8A00', '#8B5CF6', '#00E5FF'];

/** Teks siap pakai untuk video jualan. */
export const TEXT_TEMPLATES: Array<{ label: string; text: string; style: TextStyleId; font?: string; color?: string; y: number; size: number; animation?: TextAnim }> = [
  { label: 'Judul', text: 'Ketik judulmu', style: 'outline', font: 'poppins', y: 22, size: 7.5, animation: 'pop' },
  { label: 'Harga', text: 'Cuma Rp49.000', style: 'box-red', y: 70, size: 7, animation: 'pop' },
  { label: 'Diskon', text: 'DISKON 50%', style: 'box-yellow', font: 'anton', y: 30, size: 10, animation: 'pop' },
  { label: 'Ajakan', text: 'Klik keranjang kuning sekarang!', style: 'box-light', y: 80, size: 5.5, animation: 'slide_up' },
  { label: 'Keterangan', text: 'Tulis keterangan di sini', style: 'box-dark', y: 82, size: 4.8 },
  { label: 'Komik', text: 'WOW MURAH BANGET!', style: 'outline', font: 'bangers', color: '#FFD400', y: 40, size: 10, animation: 'pop' },
  { label: 'Elegan', text: 'Koleksi Terbaru', style: 'plain', font: 'lobster', y: 30, size: 9, animation: 'fade' },
  { label: 'Tegas', text: 'STOK TERBATAS', style: 'outline', font: 'bebas', color: '#E60000', y: 50, size: 13, animation: 'slide_left' },
];

/** Bungkus teks per baris (sama dengan `wrap_text` di server). */
export function wrapText(text: string, maxChars: number): string[] {
  const max = Math.max(6, maxChars);
  const lines: string[] = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const len = [...line].length;
      if (len > 0 && len + 1 + [...word].length > max) {
        lines.push(line);
        line = '';
      }
      line = line ? `${line} ${word}` : word;
    }
    if (line) lines.push(line);
  }
  return lines.slice(0, 8);
}

export interface TextLayout {
  fs: number;
  lines: string[];
  lineH: number;
  baseY: number;
  pad: number;
  border: number;
}

/** Tata letak teks dalam piksel keluaran (rumus `build_plan` bagian teks di server). */
export function textLayout(t: Pick<TextItem, 'text' | 'size' | 'y' | 'outlineWidth'>, w: number, h: number): TextLayout {
  const fs = Math.max(10, Math.round((w * t.size) / 100));
  const maxChars = Math.floor((w * 0.86) / (fs * 0.56));
  const lines = wrapText(t.text, maxChars);
  const lineH = Math.round(fs * 1.28);
  const block = lineH * lines.length;
  return {
    fs,
    lines,
    lineH,
    baseY: (h * t.y) / 100 - block / 2,
    pad: Math.round(fs * 0.28),
    border: Math.max(1, Math.round(fs * 0.09 * t.outlineWidth)),
  };
}

/** Transparansi, geser, dan skala teks pada detik `t` (ekspresi drawtext di server). */
export function textAnim(item: Pick<TextItem, 'start' | 'end' | 'animation' | 'animationOut'>, t: number, fs: number, w: number): { opacity: number; dx: number; dy: number; k: number } {
  const f = Math.min(0.25, (item.end - item.start) / 3);
  const aIn = item.animation;
  const aOut = item.animationOut;
  let opacity = 1;
  if (aIn !== 'none') opacity = Math.min(opacity, (t - item.start) / f);
  if (aOut !== 'none') opacity = Math.min(opacity, (item.end - t) / f);
  const pin = Math.max(0, 1 - (t - item.start) / 0.3);
  const pout = Math.max(0, 1 - (item.end - t) / 0.3);
  const sh = fs * 1.2;
  const sw = w * 0.15;
  let dx = 0;
  let dy = 0;
  let k = 1;
  if (aIn === 'slide_up') dy += sh * pin;
  if (aIn === 'slide_down') dy -= sh * pin;
  if (aIn === 'slide_left') dx += sw * pin;
  if (aIn === 'slide_right') dx -= sw * pin;
  if (aIn === 'pop') k *= 1 - 0.5 * pin * pin;
  if (aOut === 'slide_up') dy -= sh * pout;
  if (aOut === 'slide_down') dy += sh * pout;
  if (aOut === 'slide_left') dx -= sw * pout;
  if (aOut === 'slide_right') dx += sw * pout;
  if (aOut === 'pop') k *= 1 - 0.5 * pout * pout;
  return { opacity: clamp(opacity, 0, 1), dx, dy, k };
}

/** Bagi item yang bertumpuk waktu ke beberapa baris (lajur) timeline. */
export function lanes<T extends { id: string }>(items: T[], range: (i: T) => [number, number]): Map<string, number> {
  const ends: number[] = [];
  const out = new Map<string, number>();
  [...items]
    .sort((a, b) => range(a)[0] - range(b)[0])
    .forEach((it) => {
      const [s, e] = range(it);
      let lane = ends.findIndex((end) => end <= s + 1e-3);
      if (lane < 0) lane = ends.length;
      ends[lane] = e;
      out.set(it.id, lane);
    });
  return out;
}

export const audioLength = (a: AudioItem) => a.trimEnd - a.trimStart;

// ---------------------------------------------------------------- Ubah ke timeline server

export interface ExportCheck {
  ok: boolean;
  message?: string;
}

export function checkExport(d: Draft, missing: Set<string>): ExportCheck {
  if (!d.clips.length) return { ok: false, message: 'Tambahkan minimal satu video atau foto dulu.' };
  const total = totalDuration(d);
  if (total > MAX_TOTAL + 0.01) return { ok: false, message: `Durasi ${Math.ceil(total)} detik, maksimal ${MAX_TOTAL} detik. Potong sebagian klip.` };
  const used = [...d.clips.map((c) => c.source), ...d.audios.map((a) => a.source), ...d.layers.map((l) => l.source)];
  if (used.some((s) => missing.has(s))) return { ok: false, message: 'Ada bahan yang sudah terhapus dari server. Hapus klip bertanda merah dulu.' };
  const longRev = d.clips.find((c) => c.reverse && c.trimEnd - c.trimStart > 30);
  if (longRev) return { ok: false, message: 'Klip yang diputar mundur maksimal 30 detik. Potong dulu klipnya.' };
  return { ok: true };
}

const tfJson = (t: Transform) => ({ scale: r3(t.scale), x: r3(t.x), y: r3(t.y), rotate: r3(t.rotate) });

/** Draf → EditSpec (backend/src/edit.rs). */
export function toSpec(d: Draft): Record<string, unknown> {
  const total = totalDuration(d);
  const clips = placeClips(d).map(({ clip: c, index, end, start }) => {
    const still = isStill(c, d.media);
    const out: Record<string, unknown> = { source: c.source };
    if (still) {
      out.duration = r3(c.duration);
      if (c.freeze) {
        out.freeze = true;
        out.trim_start = r3(c.trimStart);
      }
    } else {
      out.trim_start = r3(c.trimStart);
      out.trim_end = r3(c.trimEnd);
      if (c.speed !== 1) out.speed = c.speed;
      if (c.volume !== 1) out.volume = r3(c.volume);
      if (c.reverse) out.reverse = true;
      if (c.denoise) out.denoise = true;
      if (c.voice !== 'none') out.voice = c.voice;
    }
    if (c.fit !== 'cover') out.fit = c.fit;
    if (c.flip !== 'none') out.flip = c.flip;
    const cr = c.crop;
    if (cr.left + cr.top + cr.right + cr.bottom > 0.01) out.crop = { left: r3(cr.left), top: r3(cr.top), right: r3(cr.right), bottom: r3(cr.bottom) };
    const tf = c.transform;
    if (c.keyframes.length) {
      out.transform_keyframes = [...c.keyframes].sort((a, b) => a.time - b.time).map((k) => ({ time: r3(Math.min(k.time, end - start)), ...tfJson(k) }));
    } else if (tf.scale !== 1 || tf.x !== 0 || tf.y !== 0 || tf.rotate !== 0) out.transform = tfJson(tf);
    if (c.animIn) out.anim_in = { type: c.animIn.type, duration: r3(c.animIn.duration) };
    if (c.animOut) out.anim_out = { type: c.animOut.type, duration: r3(c.animOut.duration) };
    const a = effectiveAdjust(c);
    if (!isNeutral(a)) {
      out.filters = {
        brightness: r3(a.brightness),
        contrast: r3(a.contrast),
        saturation: r3(a.saturation),
        hue: r3(a.hue),
        temperature: r3(a.temperature),
        sepia: r3(a.sepia),
        sharpen: r3(a.sharpen),
        vignette: r3(a.vignette),
        blur: r3(a.blur),
      };
    }
    if (index > 0 && c.transition) out.transition = { type: c.transition.type, duration: r3(c.transition.duration) };
    return out;
  });
  const texts = d.texts
    .filter((t) => t.text.trim() && t.start < total - 0.06)
    .map((t) => {
      const st = styleOf(t.style);
      const bg = t.background ?? st.background;
      return {
        text: t.text.trim().slice(0, 300),
        start: r3(t.start),
        end: r3(Math.min(t.end, total)),
        x: r3(t.x),
        y: r3(t.y),
        size: r3(t.size),
        color: t.color,
        background: bg,
        background_opacity: t.background ? r3(t.backgroundOpacity) : st.backgroundOpacity,
        outline: st.outline,
        outline_color: t.outlineColor,
        outline_width: r3(t.outlineWidth),
        shadow: t.shadow,
        bold: true,
        font: t.font,
        animation: t.animation,
        animation_out: t.animationOut,
      };
    });
  const audio = d.audios
    .filter((a) => a.start < total - 0.05)
    .map((a) => ({
      source: a.source,
      start: r3(a.start),
      trim_start: r3(a.trimStart),
      trim_end: r3(a.trimEnd),
      volume: r3(a.volume),
      fade_in: a.fadeIn,
      fade_out: a.fadeOut,
      denoise: a.denoise || undefined,
      voice: a.voice !== 'none' ? a.voice : undefined,
      duck: a.duck || undefined,
    }));
  const layers = d.layers
    .filter((l) => l.start < total - 0.1)
    .map((l) => {
      const m = d.media[l.source];
      const out: Record<string, unknown> = {
        source: l.source,
        start: r3(l.start),
        end: r3(Math.min(l.start + l.length, total)),
        x: r3(clamp(l.x, 0, 100)),
        y: r3(clamp(l.y, 0, 100)),
        width: r3(clamp(l.width, 5, 100)),
        opacity: r3(l.opacity),
        volume: r3(l.volume),
        rotate: r3(l.rotate),
        fade_in: l.fadeIn,
        fade_out: l.fadeOut,
        position: 'center',
      };
      if (m?.kind === 'video') out.trim_start = r3(l.trimStart);
      if (l.flip !== 'none') out.flip = l.flip;
      if (l.chroma) out.chroma_key = { color: l.chroma.color, similarity: r3(l.chroma.similarity), blend: 0.08 };
      return out;
    });
  const effects = d.effects
    .filter((e) => e.start < total - 0.1)
    .map((e) => ({ type: e.type, start: r3(e.start), end: r3(Math.min(e.end, total)) }))
    .filter((e) => e.end > e.start + 0.1);
  return {
    aspect_ratio: d.aspect,
    resolution: d.resolution,
    background_color: d.bgColor,
    canvas: d.canvas,
    title: d.title.trim() || 'Video hasil edit',
    clips,
    texts,
    audio,
    layers,
    effects,
    captions: captionSpec(d, total),
  };
}

// ---------------------------------------------------------------- Draf di browser

const DRAFTS_MAX = 20;
const draftsKey = (userId: number) => `vj_editor_drafts_v1:${userId}`;

export function loadDrafts(userId: number): Draft[] {
  try {
    const list = JSON.parse(localStorage.getItem(draftsKey(userId)) || '[]') as Draft[];
    return Array.isArray(list) ? list.filter((d) => d && ((d.v as number) === 1 || d.v === 2)).map(normalizeDraft).sort((a, b) => b.updatedAt - a.updatedAt) : [];
  } catch {
    return [];
  }
}

export function saveDraft(userId: number, d: Draft) {
  try {
    const rest = loadDrafts(userId).filter((x) => x.id !== d.id);
    localStorage.setItem(draftsKey(userId), JSON.stringify([d, ...rest].slice(0, DRAFTS_MAX)));
  } catch {
    /* penyimpanan penuh: draf tetap ada di layar */
  }
}

export function deleteDraft(userId: number, id: string) {
  try {
    localStorage.setItem(draftsKey(userId), JSON.stringify(loadDrafts(userId).filter((x) => x.id !== id)));
  } catch {
    /* abaikan */
  }
}

// ---------------------------------------------------------------- Operasi timeline

/** Klip baru dari bahan: video utuh, foto 3 detik. */
export function clipFrom(m: MediaRef): ClipItem {
  const dur = m.cutAt ?? m.durationS ?? 3;
  return { id: uid(), source: m.source, trimStart: 0, trimEnd: m.kind === 'image' ? 0 : r3(dur), duration: 3, ...clipDefaults() };
}

export function layerFrom(m: MediaRef, start: number, length: number): LayerItem {
  const sticker = m.source.startsWith('sticker:');
  return {
    id: uid(),
    source: m.source,
    start: r3(start),
    length: r3(length),
    trimStart: 0,
    x: 50,
    y: sticker ? 35 : 30,
    width: sticker ? 34 : 40,
    rotate: 0,
    opacity: 1,
    flip: 'none',
    volume: m.kind === 'video' ? 1 : 0,
    fadeIn: 0,
    fadeOut: 0,
    chroma: null,
  };
}

export type SelKind = 'clip' | 'text' | 'audio' | 'layer' | 'effect' | 'transition';
export type Selection = { kind: SelKind; id: string } | null;

type ListKey = 'clips' | 'texts' | 'audios' | 'layers' | 'effects';
export const listKey = (k: SelKind): ListKey | null =>
  k === 'clip' ? 'clips' : k === 'text' ? 'texts' : k === 'audio' ? 'audios' : k === 'layer' ? 'layers' : k === 'effect' ? 'effects' : null;

/** Belah item terpilih di titik `t`. Mengembalikan draf baru dan id potongan kanan (atau null bila tidak bisa). */
export function splitAt(d: Draft, sel: Selection, t: number): { draft: Draft; id: string } | null {
  if (!sel) return null;
  if (sel.kind === 'clip') {
    const p = placeClips(d).find((x) => x.clip.id === sel.id);
    if (!p || t <= p.start + MIN_CLIP / 2 || t >= p.end - MIN_CLIP / 2) return null;
    const c = p.clip;
    const local = t - p.start;
    const right: ClipItem = { ...c, id: uid(), transition: null, animIn: null, keyframes: c.keyframes.filter((k) => k.time >= local).map((k) => ({ ...k, time: r3(k.time - local) })) };
    const left: ClipItem = { ...c, animOut: null, keyframes: c.keyframes.filter((k) => k.time <= local) };
    if (isStill(c, d.media)) {
      left.duration = r3(local);
      right.duration = r3(p.end - t);
    } else {
      const cut = r3(c.trimStart + local * c.speed);
      if (c.reverse) {
        left.trimStart = r3(c.trimEnd - local * c.speed);
        right.trimEnd = left.trimStart;
      } else {
        left.trimEnd = cut;
        right.trimStart = cut;
      }
    }
    const clips = [...d.clips];
    clips.splice(p.index, 1, left, right);
    return { draft: { ...d, clips }, id: right.id };
  }
  if (sel.kind === 'text' || sel.kind === 'effect') {
    const key = sel.kind === 'text' ? 'texts' : 'effects';
    const list = d[key] as Array<TextItem | EffectItem>;
    const it = list.find((x) => x.id === sel.id);
    if (!it || t <= it.start + MIN_TEXT || t >= it.end - MIN_TEXT) return null;
    const right = { ...it, id: uid(), start: r3(t) };
    return { draft: { ...d, [key]: list.flatMap((x) => (x.id === it.id ? [{ ...x, end: r3(t) }, right] : [x])) }, id: right.id };
  }
  if (sel.kind === 'layer') {
    const l = d.layers.find((x) => x.id === sel.id);
    if (!l || t <= l.start + MIN_TEXT || t >= l.start + l.length - MIN_TEXT) return null;
    const cut = r3(t - l.start);
    const right: LayerItem = { ...l, id: uid(), start: r3(t), length: r3(l.length - cut), trimStart: r3(l.trimStart + cut) };
    return { draft: { ...d, layers: d.layers.flatMap((x) => (x.id === l.id ? [{ ...x, length: cut }, right] : [x])) }, id: right.id };
  }
  if (sel.kind !== 'audio') return null;
  const a = d.audios.find((x) => x.id === sel.id);
  if (!a || t <= a.start + MIN_TEXT || t >= a.start + audioLength(a) - MIN_TEXT) return null;
  const cut = r3(a.trimStart + (t - a.start));
  const right = { ...a, id: uid(), start: r3(t), trimStart: cut };
  return { draft: { ...d, audios: d.audios.flatMap((x) => (x.id === a.id ? [{ ...x, trimEnd: cut }, right] : [x])) }, id: right.id };
}

export function removeItem(d: Draft, sel: Selection): Draft {
  if (!sel) return d;
  if (sel.kind === 'transition') return { ...d, clips: d.clips.map((c) => (c.id === sel.id ? { ...c, transition: null } : c)) };
  const key = listKey(sel.kind);
  if (!key) return d;
  return { ...d, [key]: (d[key] as Array<{ id: string }>).filter((c) => c.id !== sel.id) };
}

export function duplicateItem(d: Draft, sel: Selection): { draft: Draft; id: string } | null {
  if (!sel) return null;
  const id = uid();
  if (sel.kind === 'clip') {
    const i = d.clips.findIndex((c) => c.id === sel.id);
    if (i < 0 || d.clips.length >= MAX_CLIPS) return null;
    const clips = [...d.clips];
    clips.splice(i + 1, 0, { ...d.clips[i], id, transition: null });
    return { draft: { ...d, clips }, id };
  }
  if (sel.kind === 'text' || sel.kind === 'effect') {
    const key = sel.kind === 'text' ? 'texts' : 'effects';
    const list = d[key] as Array<TextItem | EffectItem>;
    const it = list.find((x) => x.id === sel.id);
    if (!it || (key === 'effects' && list.length >= MAX_EFFECTS)) return null;
    const len = it.end - it.start;
    return { draft: { ...d, [key]: [...list, { ...it, id, start: it.end, end: r3(it.end + len) }] }, id };
  }
  if (sel.kind === 'layer') {
    const l = d.layers.find((x) => x.id === sel.id);
    if (!l || d.layers.length >= MAX_LAYERS) return null;
    return { draft: { ...d, layers: [...d.layers, { ...l, id, x: clamp(l.x + 6, 5, 95), y: clamp(l.y + 6, 5, 95) }] }, id };
  }
  if (sel.kind !== 'audio') return null;
  const a = d.audios.find((x) => x.id === sel.id);
  if (!a) return null;
  return { draft: { ...d, audios: [...d.audios, { ...a, id, start: r3(a.start + audioLength(a)) }] }, id };
}
