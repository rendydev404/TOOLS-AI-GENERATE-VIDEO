// Subtitle per kata, SALINAN dari Office AI (src/core/domain/entities/subtitles.ts dan buildAss di
// ffmpeg-video-post-processor.ts). Bedanya hanya font: Montserrat yang sudah ada di server ini. Dijalankan di QuickJS.
import { similarity, type SpokenWord } from './speech-check';
import { spokenSentences, type VideoScript } from './video-rules';

/** Satu kata subtitle: teks dari naskah (ejaan benar), waktu dari transkripsi. */
export interface SubtitleWord {
  text: string;
  start: number;
  end: number;
}

/** Potongan subtitle 1–4 kata yang tampil bersamaan; kata yang sedang diucapkan disorot. */
export interface SubtitleCue {
  words: SubtitleWord[];
  start: number;
  end: number;
}

const MAX_WORDS = 4;
const MAX_CHARS = 18;
/** Jeda ucapan lebih panjang dari ini memulai potongan baru. */
const BREAK_GAP_SECONDS = 0.4;
/** Potongan tetap tampil sebentar setelah kata terakhirnya selesai. */
const HOLD_SECONDS = 0.25;
/** Kemiripan minimal kata naskah vs kata transkripsi. */
const MATCH = 0.6;
/** Kata transkripsi yang boleh dilompati saat mencari pasangan kata naskah. */
const LOOKAHEAD = 4;
/** Bila kurang dari bagian ini yang cocok, subtitle tidak dipasang (lebih baik tanpa subtitle daripada salah). */
const MIN_MATCHED = 0.5;

const key = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");

/**
 * Susun subtitle dari naskah + waktu kata hasil transkripsi video. Teks selalu dari naskah agar ejaan
 * (merek, "keranjang kuning") benar walau transkripsi salah dengar; kata yang tidak terdengar diberi
 * waktu di antara tetangganya. Kata setelah `endSeconds` (video dipotong) dibuang. Potongan terakhir bertahan sampai
 * suaranya benar-benar selesai (`voiceEnd`).
 */
export function buildSubtitleCues(words: SpokenWord[], script: VideoScript, endSeconds: number, voiceEnd = 0): SubtitleCue[] {
  const heard = words.map((w) => ({ key: key(w.word), start: w.start, end: w.end })).filter((w) => w.key);
  const scriptWords: { text: string; key: string; sentenceEnd: boolean; comma: boolean }[] = [];
  for (const sentence of spokenSentences(script)) {
    const parts = sentence.split(/\s+/).filter((p) => key(p));
    parts.forEach((text, i) =>
      scriptWords.push({ text, key: key(text), sentenceEnd: i === parts.length - 1, comma: /[,;:]$/.test(text) }),
    );
  }
  if (!scriptWords.length || !heard.length) return [];

  // Cocokkan kata naskah dengan kata transkripsi secara berurutan.
  const times: ({ start: number; end: number } | null)[] = [];
  let j = 0;
  for (const w of scriptWords) {
    let found = -1;
    for (let k = j; k < Math.min(heard.length, j + LOOKAHEAD); k++) {
      const score = similarity(w.key, heard[k].key);
      if (w.key.length <= 2 ? score === 1 : score >= MATCH) {
        found = k;
        break;
      }
    }
    if (found >= 0) {
      times.push({ start: heard[found].start, end: heard[found].end });
      j = found + 1;
    } else {
      times.push(null);
    }
  }
  if (times.filter(Boolean).length / scriptWords.length < MIN_MATCHED) return [];

  // Kata yang tidak terdengar: bagi rata waktu di antara kata cocok sebelum & sesudahnya.
  const timed: SubtitleWord[] = [];
  for (let i = 0; i < scriptWords.length; ) {
    if (times[i]) {
      timed.push({ text: scriptWords[i].text, ...times[i]! });
      i++;
      continue;
    }
    let k = i;
    while (k < scriptWords.length && !times[k]) k++;
    const from = i > 0 ? times[i - 1]!.end : Math.max(0, (times[k]?.start ?? 0) - 0.3 * (k - i));
    const to = k < scriptWords.length ? times[k]!.start : Math.min(endSeconds, from + 0.3 * (k - i));
    const step = Math.max(0, to - from) / (k - i);
    for (let n = i; n < k; n++) {
      timed.push({ text: scriptWords[n].text, start: from + (n - i) * step, end: from + (n - i + 1) * step });
    }
    i = k;
  }

  // Kelompokkan jadi potongan 1–4 kata.
  const cues: SubtitleCue[] = [];
  let current: SubtitleWord[] = [];
  const flush = () => {
    if (current.length) cues.push({ words: current, start: current[0].start, end: current.at(-1)!.end });
    current = [];
  };
  timed.forEach((w, i) => {
    if (w.start >= endSeconds - 0.05) return;
    const prev = i > 0 ? scriptWords[i - 1] : null;
    const chars = current.reduce((n, c) => n + c.text.length + 1, 0) + w.text.length;
    const gap = current.length ? w.start - current.at(-1)!.end : 0;
    if (
      current.length &&
      (current.length >= MAX_WORDS ||
        (chars > MAX_CHARS && current.length >= 2) ||
        prev?.sentenceEnd ||
        (prev?.comma && current.length >= 2) ||
        gap > BREAK_GAP_SECONDS)
    ) {
      flush();
    }
    current.push({ ...w, end: Math.min(w.end, endSeconds) });
  });
  flush();

  // Tahan tiap potongan sebentar, tanpa menabrak potongan berikutnya atau ujung video.
  return cues.map((cue, i) => {
    const limit = i + 1 < cues.length ? cues[i + 1].start : endSeconds;
    const spoken = i + 1 < cues.length ? cue.end : Math.max(cue.end, voiceEnd);
    return { ...cue, end: Math.max(cue.end, Math.min(spoken + HOLD_SECONDS, limit)) };
  });
}

/** Nama keluarga di dalam Montserrat-800.ttf (backend/assets/fonts). Salah nama = libass diam-diam memakai font lain. */
export const SUBTITLE_FONT = 'Montserrat Thin ExtraBold';

/** Waktu ASS: h:mm:ss.cc */
function assTime(seconds: number): string {
  const cs = Math.max(0, Math.round(seconds * 100));
  const h = Math.floor(cs / 360000);
  const m = Math.floor((cs % 360000) / 6000);
  const sec = Math.floor((cs % 6000) / 100);
  return `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}.${String(cs % 100).padStart(2, "0")}`;
}

/**
 * Subtitle ala TikTok (format ASS untuk libass): huruf kapital tebal putih bergaris hitam di sepertiga
 * bawah (di atas area caption/tombol TikTok), kata yang sedang diucapkan berwarna kuning.
 */
export function buildAss(cues: SubtitleCue[]): string {
  const [w, h] = [720, 1280];
  const fontSize = 56;
  const marginV = Math.round(h * 0.27);
  const safe = (text: string) => text.replace(/[{}\\]/g, "").toUpperCase();
  const events: string[] = [];
  for (const cue of cues) {
    cue.words.forEach((word, i) => {
      const start = i === 0 ? cue.start : word.start;
      const end = i + 1 < cue.words.length ? cue.words[i + 1].start : cue.end;
      if (end - start < 0.02) return;
      const text = cue.words
        .map((x, k) => (k === i ? `{\\c&H00E6FF&}${safe(x.text)}{\\c&HFFFFFF&}` : safe(x.text)))
        .join(" ");
      events.push(`Dialogue: 0,${assTime(start)},${assTime(end)},TikTok,,0,0,0,,${text}`);
    });
  }
  return [
    "[Script Info]",
    "ScriptType: v4.00+",
    `PlayResX: ${w}`,
    `PlayResY: ${h}`,
    "WrapStyle: 0",
    "ScaledBorderAndShadow: yes",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    `Style: TikTok,${SUBTITLE_FONT},${fontSize},&H00FFFFFF,&H00FFFFFF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,5,1,2,60,60,${marginV},1`,
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ...events,
    "",
  ].join("\n");
}
