export type ContentMode = 'creator' | 'marketing';
/**
 * Jenis cerita untuk tipe Video Bebas (contentMode 'creator' yang dibuat dari halaman /bebas).
 * Kosong = Video Affiliate, atau konten biasa dari proyek lama.
 */
export type GenreId = 'drama' | 'horor' | 'komedi' | 'dongeng' | 'edukasi' | 'motivasi' | 'sinematik' | 'bebas';
/** 'sinematik' = iklan produk ala iklan TV dari foto produk asli, tanpa presenter. */
export type SellingStyle = 'soft' | 'hard' | 'sinematik';
export type QualityTier = 'hemat' | 'seimbang' | 'terbaik';
export type AspectRatio = '9:16' | '16:9';
export type VibeId = 'hangat' | 'mewah' | 'ceria' | 'sinematik' | 'minimalis' | 'retro';
export type MusicChoice = 'santai' | 'upbeat' | 'akustik' | 'sinematik' | 'none';
export type CastChoice = 'product' | 'person';
/** Cara produk tampil di video: dipegang/ditunjukkan, atau dipakai di badan (pakaian & aksesoris). */
export type ProductUse = 'hold' | 'wear';
/** Video try-on affiliate fashion: 1 look lengkap (outfit check) atau beberapa outfit bergantian (haul). */
export type TryOnFormat = 'outfit-check' | 'haul';
/** Produk tambahan yang dicoba di Try-On Haul (produk ke-2 dan seterusnya; produk ke-1 = answers.product). */
export interface TryOnItem {
  product: string;
  wearSlot: WearSlot;
  /** Id foto produk di browser (IndexedDB). */
  photoId?: string;
  /** Keunggulan singkat yang disebut di adegannya, mis. "bahan adem". */
  note?: string;
}
/** Bagian badan tempat produk dipakai. */
export type WearSlot =
  | 'atasan'
  | 'bawahan'
  | 'terusan'
  | 'hijab'
  | 'topi'
  | 'alas-kaki'
  | 'tas'
  | 'jam-perhiasan'
  | 'kacamata';
/** Sumber orang di video: karakter jadi, ciri ditulis sendiri, atau foto avatar yang diunggah pengguna. */
export type AvatarSource = 'preset' | 'custom' | 'photo';
export type AvatarGender = 'female' | 'male';
export type VoiceChoice = 'none' | 'dialog' | 'narasi';
export type DurationChoice = 15 | 20 | 30 | 60;
/** 'single' = video sekali jadi, 'series' = video berseri yang bisa dilanjut per episode. */
export type SeriesMode = 'single' | 'series';

/** Ringkasan satu episode yang sudah dibuat, dipakai sebagai "story so far" episode berikutnya. */
export interface EpisodeRecap {
  number: number;
  title: string;
  /** Kejadian utama episode itu menurut pengguna (boleh kosong). */
  goalId?: string;
  /** Ringkasan isi episode dalam Bahasa Indonesia (1-2 kalimat). */
  summaryId: string;
  /** Kejadian / kalimat penutup terakhir yang menggantung (cliffhanger). */
  cliffhangerId: string;
  /** Keadaan visual adegan terakhir (English), untuk menyambung adegan pembuka episode berikutnya. */
  endStateEn: string;
}

/** Kunci dunia cerita dari episode sebelumnya supaya karakter, latar & cahaya tidak berubah. */
export interface SeriesContinuity {
  characterName?: string;
  characterLock?: string;
  characterVoiceLock?: string;
  productLock: string;
  setting: string;
  lighting: string;
  palette: string;
  style: string;
}

export type VideoStyleId =
  | 'real-live'
  | 'real-ugc'
  | 'kartun-3d'
  | 'animasi-2d'
  | 'minecraft-voxel'
  | 'clay-stopmotion'
  | 'miniatur-diorama'
  | 'iklan-studio';

export type HookStrategyId =
  | 'visual-kejutan'
  | 'masalah-relatable'
  | 'transformasi-instan'
  | 'rahasia-pov'
  | 'skala-unik'
  | 'bukti-langsung';

/** Naskah per adegan: 'auto' = disusun otomatis, 'custom' = teks pengguna dipakai apa adanya, 'mute' = tanpa suara bicara. */
export type SceneScriptMode = 'auto' | 'custom' | 'mute';

export interface SceneScript {
  mode: SceneScriptMode;
  /** Kalimat yang diucapkan karakter (lip-sync) atau narator (dubbing). Dipakai bila mode = 'custom'. */
  text?: string;
}

export interface Answers {
  contentMode?: ContentMode;
  sellingStyle?: SellingStyle;
  /** Video Bebas: jenis cerita. Idenya ada di `story`, judulnya di `product` (boleh kosong, diambil dari ide). */
  genre?: GenreId;
  /** Video Bebas: tokoh selain tokoh utama, ditulis bebas oleh pengguna. */
  otherCharacters?: string;
  product: string;
  category?: string;
  hasPhoto: boolean;
  productLockCustom?: string;
  /** Bawaan 'hold'. 'wear' = avatar memakai produk (baju, hijab, sepatu, dll.). */
  productUse?: ProductUse;
  wearSlot?: WearSlot;
  /** Try-On Haul: produk ke-2 sampai ke-4 (maks 3 di sini). */
  tryOnExtras?: TryOnItem[];
  /** Id foto produk yang disimpan di browser (IndexedDB), untuk ditampilkan & diunduh lagi di panduan. */
  productPhotoId?: string;
  advantages: string[];
  cta: string;
  story?: string;
  videoStyle?: VideoStyleId;
  hookStyle?: HookStrategyId;
  customHookLine?: string;
  vibe: VibeId;
  music: MusicChoice;
  cast: CastChoice;
  characterId?: string;
  characterCustom?: string;
  /** Bawaan: 'custom' bila characterId === 'custom', selain itu 'preset'. */
  avatarSource?: AvatarSource;
  /** Id foto avatar yang disimpan di browser (IndexedDB). */
  avatarPhotoId?: string;
  /** Dipakai untuk suara bila orangnya dari foto avatar. */
  avatarGender?: AvatarGender;
  voice: VoiceChoice;
  durationS: DurationChoice;
  aspect: AspectRatio;
  quality: QualityTier;
  seamlessChain?: boolean;
  /** Bawaan 'single'. */
  seriesMode?: SeriesMode;
  /** Judul seri, mis. "Cerita Anak Kos". Bawaan: nama topik/produk. */
  seriesTitle?: string;
  /** Nomor episode yang sedang dibuat (mulai 1). */
  episodeNumber?: number;
  /** Apa yang terjadi di episode ini (opsional, dari pengguna). */
  episodeGoal?: string;
  /** Rekap episode sebelumnya, terbaru di akhir (maks 3 disimpan). */
  previousEpisodes?: EpisodeRecap[];
  /** Kunci dunia cerita dari episode 1; diisi otomatis saat membuat lanjutan. */
  continuity?: SeriesContinuity;
  /** Naskah per adegan, urutan sama dengan adegan (indeks 0 = Adegan 1). */
  sceneScripts?: SceneScript[];
}

export interface EpisodeInfo {
  seriesTitle: string;
  number: number;
  /** Rekap singkat "sebelumnya" yang dibacakan di adegan 1 (kosong untuk episode 1). */
  previouslyId: string;
  /** Cliffhanger penutup episode ini. */
  cliffhangerId: string;
  /** Ringkasan episode ini untuk dipakai episode berikutnya. */
  summaryId: string;
  endStateEn: string;
}

export interface Bible {
  contentMode: ContentMode;
  sellingStyle?: SellingStyle;
  /** Video Bebas: jenis cerita, menentukan cara tokoh bicara & nada adegan. */
  genre?: GenreId;
  product: string;
  productLock: string;
  characterName?: string;
  characterLock?: string;
  characterVoiceLock?: string;
  videoStyleName: string;
  videoStyleLock: string;
  hookStrategyName: string;
  styleName: string;
  style: string;
  lighting: string;
  palette: string;
  setting: string;
  music: string;
  source: 'offline' | 'llm';
  /** Arahan realisme tambahan (mis. UGC kamera HP), disisipkan di setiap prompt adegan. */
  realismLock?: string;
  /** Cara bicara yang natural untuk realisme (mis. UGC). */
  speechRealism?: string;
  /** Larangan tambahan khusus style (mis. kulit plastik, CGI). */
  negativeExtra?: string;
  /** Kunci kesinambungan seri (episode ke-N dari judul seri). */
  seriesLock?: string;
  /** Iklan sinematik: kunci kemiripan produk dengan foto asli + arahan iklan TV (tidak boleh ditimpa LLM). */
  commercialLock?: string;
  /** Video UGC/marketing dengan foto produk asli: kreator memegang produk yang sama persis dengan foto. */
  productPhotoLock?: string;
  /** Produk dipakai di badan: kunci cara memakai + bagian badan (menggantikan "dipegang"). */
  wearLock?: string;
  /** Orangnya dari foto avatar yang diunggah pengguna. */
  avatarFromPhoto?: boolean;
}

/** 'product'/'character' = produk ke-1; 'product-2'/'character-2' dst. = produk try-on berikutnya. */
export type AssetId = 'product' | 'character' | `product-${number}` | `character-${number}`;

export interface Asset {
  id: AssetId;
  name: string;
  purpose: string;
  prompt: string;
  upload: boolean;
}

export interface Scene {
  id: string;
  idx: number;
  role: string;
  label: string;
  art: string;
  description: string;
  actionEn: string;
  prompt: string;
  dialogue?: string;
  shot: string;
  camera: string;
  cameraId: string;
  durationS: number;
  mode: 'ingredients' | 'frames';
  chainFromPrev: boolean;
  assets: string[];
  credits: number;
  tips: string[];
  sfx: string;
  /** Video Bebas: penampilan tokoh lain yang terlihat di adegan ini (English). Kosong = hanya tokoh utama. */
  others?: string;
  /** Video Bebas: yang mengucapkan dialog bila bukan tokoh utama, mis. "the mother". */
  speaker?: string;
  /** Try-on: produk yang dipakai di adegan ini (n = urutan produk, mulai 1). Tanpa ini = produk utama. */
  wearItem?: { product: string; slot: WearSlot; n: number };
}

export interface PackSettings {
  aspect: AspectRatio;
  model: string;
  modelNote: string;
  imageModel: string;
  creditsScene: number;
  creditsTotal: number;
  durationS: number;
  clipSeconds: number;
}

export interface FlowButtonBadge {
  /** Teks/bentuk yang terlihat di layar Flow. */
  label: string;
  /** Keterangan singkat untuk orang awam, mis. "pengaturan" atau "mulai buat". */
  hint?: string;
  kind?: 'button' | 'radio' | 'menu' | 'tab';
}

/** Foto unggahan yang ditampilkan di langkah panduan: avatar, produk utama, atau produk try-on ke-n. */
export type GuidePhoto = 'avatar' | 'product' | `product-${number}`;

export interface GuideStep {
  id: string;
  phase: 'persiapan' | 'aset' | 'scene' | 'rakit';
  sceneIdx?: number;
  title: string;
  instruction: string;
  substeps: string[];
  buttons: FlowButtonBadge[];
  prompt?: string;
  promptLabel?: string;
  credits: number;
  tips: string[];
  /** Foto dari sistem yang ditampilkan di langkah ini (dengan tombol unduh). */
  photos?: GuidePhoto[];
}

export interface Pack {
  title: string;
  summary: string;
  bible: Bible;
  settings: PackSettings;
  assets: Asset[];
  scenes: Scene[];
  cta: string;
  caption: string;
  hashtags: string[];
  steps: GuideStep[];
  guideUpdatedAt: string;
  /** Ada hanya untuk video berseri. */
  episode?: EpisodeInfo;
}

export interface TemplateRole {
  role: string;
  label: string;
  art: string;
  descId: string;
  action: string;
  shot: string;
  camera: string;
  cameraId: string;
  dialogue?: string;
  sfx: string;
}

export interface TemplatePlan {
  roles: string[];
  durations: number[];
}

export interface Template {
  id: string;
  mode: ContentMode;
  sellingStyle?: SellingStyle;
  name: string;
  description: string;
  category: string;
  badge?: string;
  available: boolean;
  art: string;
  cast: CastChoice;
  roles: TemplateRole[];
  plans: Record<string, TemplatePlan>;
  /** Template try-on: produk selalu dipakai di badan & adegan disusun per produk (haul). */
  tryOn?: TryOnFormat;
  /** Adegan pertama memakai pembuka dari template sendiri (mis. drama), bukan jurus hook umum. */
  ownHook?: boolean;
}

export type ProjectStatus = 'draf' | 'panduan' | 'selesai';

export interface Project {
  id: string;
  name: string;
  templateId: string;
  templateName: string;
  art: string;
  status: ProjectStatus;
  answers: Answers;
  pack: Pack | null;
  completedStepIds: string[];
  createdAt: string;
  updatedAt: string;
  /** Semua episode dalam satu seri berbagi seriesId yang sama. */
  seriesId?: string;
  episodeNumber?: number;
}

export interface LibraryItem {
  id: string;
  kind: 'product' | 'character';
  name: string;
  subtitle: string;
  lockText: string;
  advantages?: string[];
  hasPhoto?: boolean;
  art: string;
  createdAt: string;
}

export interface BrandPreset {
  brandName: string;
  defaultContentMode?: ContentMode;
  defaultVideoStyle?: VideoStyleId;
  defaultHookStyle?: HookStrategyId;
  defaultVibe: VibeId;
  defaultMusic: MusicChoice;
  defaultCta: string;
  defaultAspect: AspectRatio;
  defaultQuality: QualityTier;
  defaultSeamlessChain: boolean;
}

export interface AppSettings {
  theme: 'light' | 'dark' | 'system';
  useLlmWhenAvailable: boolean;
  onboardingDismissed: boolean;
  flowLanguageHint: boolean;
}

export interface BatchRow {
  id: string;
  product: string;
  advantages: string;
  cta: string;
  story: string;
  hasPhoto: boolean;
}
