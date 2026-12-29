// Subtitle yang bisa diubah di editor. Isi dan waktu katanya menempel di bahan (video dari link), gayanya di draf.
// Letak di timeline dihitung dari klipnya, jadi memotong, memindah, atau mempercepat klip ikut menggeser subtitlenya.
import { clamp, placeClips, r3, uid, type Draft, type MediaRef } from './model';

export type CaptionMode = 'highlight' | 'karaoke' | 'word' | 'plain';

export interface CaptionWord {
  text: string;
  start: number;
  end: number;
}

/** Satu potongan subtitle, dalam detik video sumbernya. */
export interface CaptionItem {
  id: string;
  text: string;
  start: number;
  end: number;
  words: CaptionWord[];
}

export interface CaptionStyle {
  on: boolean;
  mode: CaptionMode;
  font: string;
  /** Tinggi huruf, % lebar video (sama dengan teks). */
  size: number;
  /** Titik tengah, % tinggi video. */
  y: number;
  color: string;
  highlight: string;
  box: string | null;
  upper: boolean;
}

/** Sama dengan subtitle yang sudah menyatu di hasil video dari link (shared/link/subtitles.ts). */
export const DEFAULT_CAPTIONS: CaptionStyle = {
  on: true,
  mode: 'highlight',
  font: 'montserrat',
  size: 5,
  y: 70.8,
  color: '#FFFFFF',
  highlight: '#FFE600',
  box: null,
  upper: true,
};

type Look = Pick<CaptionStyle, 'mode' | 'font' | 'size' | 'color' | 'highlight' | 'box' | 'upper'>;
export const CAPTION_PRESETS: Array<{ id: string; label: string; look: Look }> = [
  { id: 'sorot', label: 'Sorot kuning', look: { mode: 'highlight', font: 'montserrat', size: 5, color: '#FFFFFF', highlight: '#FFE600', box: null, upper: true } },
  { id: 'karaoke', label: 'Karaoke', look: { mode: 'karaoke', font: 'poppins', size: 5.4, color: '#FFFFFF', highlight: '#2BD46B', box: null, upper: false } },
  { id: 'kata', label: 'Satu kata', look: { mode: 'word', font: 'anton', size: 10, color: '#FFFFFF', highlight: '#FFE600', box: null, upper: true } },
  { id: 'kotak', label: 'Kotak gelap', look: { mode: 'plain', font: 'montserrat', size: 4.6, color: '#FFFFFF', highlight: '#FFE600', box: '#111111', upper: false } },
  { id: 'kotak-kuning', label: 'Kotak kuning', look: { mode: 'plain', font: 'poppins', size: 4.8, color: '#111111', highlight: '#E60000', box: '#FFD400', upper: false } },
  { id: 'polos', label: 'Polos', look: { mode: 'plain', font: 'montserrat-regular', size: 4.8, color: '#FFFFFF', highlight: '#FFE600', box: null, upper: false } },
  { id: 'komik', label: 'Komik', look: { mode: 'highlight', font: 'bangers', size: 7.5, color: '#FFFFFF', highlight: '#00E5FF', box: null, upper: true } },
  { id: 'tegas', label: 'Tegas', look: { mode: 'highlight', font: 'bebas', size: 8, color: '#FFFFFF', highlight: '#FF8A00', box: null, upper: true } },
  { id: 'ceria', label: 'Ceria', look: { mode: 'karaoke', font: 'luckiest', size: 6, color: '#FFFFFF', highlight: '#FF5FA2', box: null, upper: true } },
];
export const isLook = (s: CaptionStyle, look: Look) => (Object.keys(look) as Array<keyof Look>).every((k) => s[k] === look[k]);

/**
 * Ukuran huruf versi libass (server) supaya pratinjau sama dengan hasilnya: [tinggi baris, geser garis dasar terhadap
 * cara browser menengahkan huruf, tinggi isi baris di browser], semuanya kali ukuran huruf. Dibaca dari berkas hurufnya.
 */
const METRICS: Record<string, [number, number, number]> = {
  montserrat: [1.562, -0.0305, 1.219],
  'montserrat-regular': [1.562, -0.0305, 1.219],
  poppins: [1.762, -0.096, 1.4],
  bebas: [1.3, 0, 1.2],
  anton: [1.7334, 0.114, 1.5054],
  bangers: [1.757, 0.1715, 1.064],
  luckiest: [1.2256, 0.1636, 1],
  righteous: [1.2417, 0, 1.2417],
  abril: [1.349, 0, 1.349],
  marker: [1.4268, 0, 1.4268],
  pacifico: [1.935, 0.0855, 1.756],
  lobster: [1.49, -0.12, 1.25],
  courgette: [1.25, 0, 1.25],
};

export interface CaptionLayout {
  fs: number;
  lineH: number;
  shift: number;
  /** Ruang kotak di atas dan bawah huruf supaya setinggi barisnya. */
  padY: number;
  edge: number;
  margin: number;
}

/** Rumus `ass_captions` di backend/src/edit.rs. */
export function captionLayout(s: CaptionStyle, w: number): CaptionLayout {
  const [line, shift, content] = METRICS[s.font] ?? METRICS.montserrat;
  const fs = (w * s.size) / 100;
  return { fs, lineH: fs * line, shift: fs * shift, padY: (fs * (line - content)) / 2, edge: fs * (s.box ? 0.28 : 0.14), margin: Math.round(w / 12) };
}

export interface CaptionCue extends CaptionItem {
  /** Bahan asalnya, untuk mengubah teksnya. */
  source: string;
  key: string;
}

export const hasCaptions = (m?: MediaRef) => Boolean(m?.captions?.length);

/** Subtitle di timeline: hanya kata yang masih terdengar di klipnya. */
export function captionCues(d: Pick<Draft, 'clips' | 'media'>): CaptionCue[] {
  // Klip yang dibelah tanpa ada yang dibuang tetap satu ucapan.
  const runs: Array<{ source: string; from: number; to: number; start: number; speed: number }> = [];
  let open = false;
  for (const { clip, start, td } of placeClips(d)) {
    if (!hasCaptions(d.media[clip.source]) || clip.freeze || clip.reverse) {
      open = false;
      continue;
    }
    const last = runs[runs.length - 1];
    if (open && !td && last.source === clip.source && last.speed === clip.speed && Math.abs(last.to - clip.trimStart) < 0.02) last.to = clip.trimEnd;
    else runs.push({ source: clip.source, from: clip.trimStart, to: clip.trimEnd, start, speed: clip.speed });
    open = true;
  }
  const cues = runs.flatMap((run, n) => {
    const at = (t: number) => r3(run.start + (clamp(t, run.from, run.to) - run.from) / run.speed);
    return (d.media[run.source].captions ?? []).flatMap((c): CaptionCue[] => {
      const words = c.words.filter((w) => (w.start + w.end) / 2 >= run.from && (w.start + w.end) / 2 < run.to);
      if (!words.length) return [];
      const start = words[0] === c.words[0] ? c.start : words[0].start;
      const end = words[words.length - 1] === c.words[c.words.length - 1] ? c.end : words[words.length - 1].end;
      return [
        {
          id: c.id,
          key: `${c.id}-${n}`,
          source: run.source,
          text: words.map((w) => w.text).join(' '),
          start: at(start),
          end: at(end),
          words: words.map((w) => ({ text: w.text, start: at(w.start), end: at(w.end) })),
        },
      ];
    });
  });
  // Saat transisi dua klip bertumpuk: yang baru menggantikan yang lama.
  cues.sort((a, b) => a.start - b.start);
  return cues.map((c, i) => ({ ...c, end: Math.min(c.end, cues[i + 1]?.start ?? c.end) })).filter((c) => c.end > c.start + 0.06);
}

/** Kata yang sedang diucapkan (atau yang terakhir) pada detik `t`. */
export function activeWord(c: Pick<CaptionItem, 'words'>, t: number): number {
  let i = 0;
  while (i + 1 < c.words.length && c.words[i + 1].start <= t) i++;
  return i;
}

/** Ganti isi potongan. Jumlah kata sama = waktunya tetap; kalau tidak, waktunya dibagi menurut panjang kata. */
export function retext(c: CaptionItem, text: string): CaptionItem {
  const parts = text.split(/\s+/).filter(Boolean);
  if (parts.length === c.words.length) return { ...c, text, words: c.words.map((w, i) => ({ ...w, text: parts[i] })) };
  const weight = parts.reduce((n, p) => n + p.length + 1, 0);
  let t = c.start;
  const words = parts.map((p) => {
    const start = t;
    t += ((c.end - c.start) * (p.length + 1)) / weight;
    return { text: p, start: r3(start), end: r3(t) };
  });
  return { ...c, text, words };
}

/** Isi subtitle dari server (`subtitles` di riwayat video) menjadi item yang bisa diubah. */
export function captionsFrom(items: Array<{ words: CaptionWord[]; start: number; end: number }>): CaptionItem[] {
  return items
    .filter((c) => c.words?.length)
    .map((c) => ({ id: uid(), text: c.words.map((w) => w.text).join(' '), start: c.start, end: c.end, words: c.words }));
}

/** Bagian `captions` di EditSpec. */
export function captionSpec(d: Draft, total: number): Record<string, unknown> | undefined {
  const s = d.captions;
  if (!s.on) return undefined;
  const cased = (t: string) => (s.upper ? t.toUpperCase() : t);
  const items = captionCues(d)
    .filter((c) => c.start < total - 0.1)
    .map((c) => ({ text: cased(c.text).slice(0, 300), start: c.start, end: r3(Math.min(c.end, total)), words: c.words.slice(0, 60).map((w) => ({ ...w, text: cased(w.text) })) }));
  if (!items.length) return undefined;
  return { items, mode: s.mode, font: s.font, size: r3(s.size), y: r3(s.y), color: s.color, highlight: s.highlight, box: s.box };
}
