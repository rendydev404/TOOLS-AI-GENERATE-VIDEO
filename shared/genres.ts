// Video Bebas: jenis cerita (genre) untuk video yang bukan jualan. Tiap jenis menentukan cara tokohnya bicara,
// arahan untuk penulis naskah AI, dan nilai bawaan wizard. Tipe satunya (Video Affiliate) tidak memakai file ini.
import type { Answers, GenreId } from './types';

/**
 * Cara bicara di video:
 * 'acting' = tokoh berakting & bicara ke tokoh lain (tidak melihat kamera), 'kamera' = bicara ke penonton,
 * 'narasi' = suara pencerita di luar layar.
 */
export type Delivery = 'acting' | 'kamera' | 'narasi';

export interface GenrePreset {
  id: GenreId;
  name: string;
  desc: string;
  delivery: Delivery;
  /** Nada adegan untuk baris pertama prompt generate (English, singkat). */
  toneEn: string;
  /** Tempat bawaan bila AI penulis naskah tidak tersedia. Kosong = ikut suasana warna. */
  settingEn: string;
  /** Arahan penulisan untuk AI penulis naskah (English). */
  directionEn: string;
  hashtags: string[];
  /** Nilai bawaan wizard saat jenis ini dipilih. */
  defaults: Partial<Answers>;
  /** Contoh yang bisa dipakai langsung. */
  example: { idea: string; others?: string };
}

export const GENRES: Record<GenreId, GenrePreset> = {
  drama: {
    id: 'drama',
    name: 'Drama',
    desc: 'Konflik, air mata, twist',
    delivery: 'acting',
    toneEn: 'emotional Indonesian drama film scene',
    settingEn: 'a modest lived-in Indonesian family home',
    directionEn:
      'Emotional drama built on one clear conflict between people who matter to each other. Show feelings through faces, pauses and small gestures, raise the tension every scene, and turn the story with one believable twist.',
    hashtags: ['#dramapendek', '#ceritapendek', '#filmpendek'],
    defaults: { videoStyle: 'real-live', vibe: 'sinematik', music: 'sinematik', voice: 'dialog', cast: 'person' },
    example: {
      idea: 'Dina pulang kampung setelah 5 tahun merantau. Ibunya pura-pura tidak kenal karena kecewa. Saat Dina mau pergi lagi, ia menemukan semua surat yang ia kirim tersimpan rapi di bawah bantal ibunya.',
      others: 'Ibu, 55 tahun, rambut disanggul, daster batik cokelat',
    },
  },
  horor: {
    id: 'horor',
    name: 'Horor',
    desc: 'Tegang, misteri, bikin merinding',
    delivery: 'acting',
    toneEn: 'dark suspenseful horror film scene',
    settingEn: 'a dim, empty old building at night',
    directionEn:
      'Slow-burn suspense horror: ordinary place, one detail that is wrong, then closer and closer. Build fear with darkness, silence, sounds and what is NOT shown. No gore, no blood, no injuries. End on the most unsettling moment.',
    hashtags: ['#ceritahoror', '#horor', '#misteri'],
    defaults: { videoStyle: 'real-live', vibe: 'sinematik', music: 'none', voice: 'dialog', cast: 'person' },
    example: {
      idea: 'Penjaga malam mendengar suara mesin jahit dari lantai 3 yang sudah lama kosong. Ia naik memeriksa, mesinnya berhenti sendiri. Di kursi ada baju baru dengan jahitan namanya.',
    },
  },
  komedi: {
    id: 'komedi',
    name: 'Komedi',
    desc: 'Lucu, relatable, plot twist kocak',
    delivery: 'acting',
    toneEn: 'lighthearted comedy sketch scene',
    settingEn: 'a small lived-in Indonesian boarding-house room',
    directionEn:
      'Short relatable comedy sketch: set up an everyday situation fast, escalate it one step more absurd each scene, and land a visual or spoken punchline in the last scene. Comic timing, deadpan reactions, never mean-spirited.',
    hashtags: ['#komedi', '#lucu', '#sketsakomedi'],
    defaults: { videoStyle: 'real-live', vibe: 'ceria', music: 'upbeat', voice: 'dialog', cast: 'person' },
    example: {
      idea: 'Anak kos akhir bulan cuma punya satu telur. Ia masak dengan gaya chef restoran mahal, penuh penghayatan. Pas mau dimakan, telurnya jatuh ke lantai dan kucing datang dengan santai.',
      others: 'Kucing oren gemuk',
    },
  },
  dongeng: {
    id: 'dongeng',
    name: 'Dongeng anak',
    desc: 'Kartun, hewan, pesan baik',
    delivery: 'narasi',
    toneEn: 'gentle children story scene',
    settingEn: 'a colorful sunny storybook forest',
    directionEn:
      'Warm bedtime story for young children told by a storyteller: simple words, cute expressive characters, gentle wonder, a small problem solved with kindness, and one clear good lesson shown (not preached) at the end. Nothing scary.',
    hashtags: ['#dongenganak', '#ceritaanak', '#kartunanak'],
    defaults: { videoStyle: 'kartun-3d', vibe: 'ceria', music: 'akustik', voice: 'narasi', cast: 'person' },
    example: {
      idea: 'Kiko si kancil kecil menemukan jembatan rusak padahal kura-kura tua harus menyeberang. Kiko mengajak semua hewan membawa satu kayu. Jembatan jadi lagi dan semua menyeberang bersama.',
      others: 'Kura-kura tua berkacamata, dua kelinci putih',
    },
  },
  edukasi: {
    id: 'edukasi',
    name: 'Edukasi',
    desc: 'Fakta, tips, penjelasan singkat',
    delivery: 'kamera',
    toneEn: 'engaging explainer video',
    settingEn: 'a tidy bright home study corner',
    directionEn:
      'Clear explainer by a likeable presenter: open with the most surprising point, explain one idea per scene with a concrete example or visual demonstration, and finish with one thing the viewer can use today. Only well-known, correct facts; never invent numbers or studies.',
    hashtags: ['#edukasi', '#faktaunik', '#belajarbareng'],
    defaults: { videoStyle: 'real-live', vibe: 'minimalis', music: 'santai', voice: 'dialog', cast: 'person' },
    example: {
      idea: 'Kenapa kita sering lupa mau ngapain setelah masuk ruangan lain. Jelaskan dengan contoh sehari-hari, lalu kasih satu cara gampang supaya tidak lupa.',
    },
  },
  motivasi: {
    id: 'motivasi',
    name: 'Motivasi',
    desc: 'Kata-kata dan kisah penyemangat',
    delivery: 'narasi',
    toneEn: 'inspiring cinematic scene',
    settingEn: 'a humble Indonesian neighborhood',
    directionEn:
      'Quietly powerful inspirational film: follow one person through a real struggle to a small honest win, with a calm narrator. Specific everyday images instead of cliches, no shouting, no empty slogans.',
    hashtags: ['#motivasi', '#semangat', '#katakatabijak'],
    defaults: { videoStyle: 'real-live', vibe: 'hangat', music: 'sinematik', voice: 'narasi', cast: 'person' },
    example: {
      idea: 'Seorang bapak penjual bakso keliling belajar membaca di malam hari sedikit demi sedikit. Setahun kemudian ia bisa membacakan buku cerita untuk anaknya sebelum tidur.',
      others: 'Anak perempuan 6 tahun, kuncir dua, piyama kuning',
    },
  },
  sinematik: {
    id: 'sinematik',
    name: 'Sinematik',
    desc: 'Pemandangan, suasana, b-roll',
    delivery: 'narasi',
    toneEn: 'breathtaking cinematic b-roll',
    settingEn: 'a wide natural Indonesian landscape',
    directionEn:
      'Atmospheric visual film: every scene is one striking image with a clear motion (light, weather, water, people from afar, camera move). Vary scale from wide to close-up and let the time of day or mood progress from first to last scene.',
    hashtags: ['#sinematik', '#cinematic', '#estetik'],
    defaults: { videoStyle: 'real-live', vibe: 'hangat', music: 'sinematik', voice: 'none', cast: 'product' },
    example: {
      idea: 'Pagi di desa kaki gunung: kabut turun di sawah, petani berjalan di pematang, asap dapur naik dari rumah kayu, lalu matahari muncul dari balik gunung.',
    },
  },
  bebas: {
    id: 'bebas',
    name: 'Ide sendiri',
    desc: 'Apa saja, tulis sesukamu',
    delivery: 'acting',
    toneEn: 'short film scene',
    settingEn: '',
    directionEn:
      "Follow the user's idea exactly, whatever the genre. Choose the tone, pacing and way of talking (to each other, to the camera, or not at all) that fits the idea best.",
    hashtags: ['#videopendek', '#ceritapendek', '#kontenkreatif'],
    defaults: { videoStyle: 'real-live', vibe: 'sinematik', music: 'sinematik', voice: 'dialog', cast: 'person' },
    example: {
      idea: 'Tahun 2090 di Jakarta, seorang kurir muda mengantar paket dengan motor terbang. Paket terakhir ternyata dialamatkan ke dirinya sendiri, dikirim 20 tahun yang lalu.',
    },
  },
};

export const GENRE_ORDER: GenreId[] = ['drama', 'horor', 'komedi', 'dongeng', 'edukasi', 'motivasi', 'sinematik', 'bebas'];

/** Template bawaan Video Bebas: adegannya disusun dari ide yang ditulis pengguna. */
export const FREE_TEMPLATE_ID = 'cerita-bebas';

/** Tokoh utama tidak ditentukan pengguna: penampilannya dirancang AI dari ide ceritanya. */
export function isAutoCharacter(a: Pick<Answers, 'genre' | 'cast' | 'avatarSource' | 'characterCustom'>): boolean {
  return Boolean(a.genre && a.cast === 'person' && a.avatarSource === 'custom' && !a.characterCustom?.trim());
}

export function isGenreId(v: unknown): v is GenreId {
  return typeof v === 'string' && v in GENRES;
}

/** Judul dari ide: beberapa kata pertama kalimat pembuka. */
export function titleFromIdea(idea: string, maxWords = 6): string {
  const first = idea.replace(/\s+/g, ' ').trim().split(/[.!?:]/)[0] ?? '';
  const words = first.split(' ').filter(Boolean);
  return words.slice(0, maxWords).join(' ').replace(/[,;]+$/, '').slice(0, 80);
}

/**
 * Bagi ide jadi `n` potongan berurutan (per kalimat, lalu per anak kalimat bila kurang). Potongan yang kurang
 * dibiarkan kosong supaya kalimat yang sama tidak diulang di dua adegan.
 */
export function splitIdea(idea: string, n: number): string[] {
  const tidy = idea.replace(/["“”]/g, "'").replace(/\s+/g, ' ').trim();
  if (!tidy || n <= 0) return Array.from({ length: Math.max(n, 0) }, () => '');
  let parts = tidy.split(/(?<=[.!?])\s+/).filter(Boolean);
  if (parts.length < n) {
    parts = parts.flatMap((p) => p.split(/,\s+(?=(?:lalu|kemudian|tapi|tetapi|namun|sampai|akhirnya|ternyata)\b)/i)).filter(Boolean);
  }
  const out: string[] = [];
  if (parts.length >= n) {
    for (let i = 0; i < n; i++) {
      out.push(parts.slice(Math.floor((i * parts.length) / n), Math.floor(((i + 1) * parts.length) / n)).join(' '));
    }
    return out;
  }
  // Lebih sedikit kalimat daripada adegan: sebar merata, sisanya kosong (dilanjutkan secara visual).
  for (let i = 0; i < n; i++) {
    const k = Math.floor((i * parts.length) / n);
    const prev = i === 0 ? -1 : Math.floor(((i - 1) * parts.length) / n);
    out.push(k === prev ? '' : parts[k]);
  }
  return out;
}
