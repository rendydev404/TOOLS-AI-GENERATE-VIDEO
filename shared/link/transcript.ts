// Hasil whisper.cpp (`whisper-cli -ojf --dtw small`) -> kata beserta waktunya, seperti keluaran faster-whisper di Office AI
// supaya ukuran lolos di speech-check.ts tetap berlaku. Dibandingkan di 16 video (14 Des 2026): 95% kata sama, keyakinan
// setara, waktunya selalu ±0,2 detik lebih lambat (dikoreksi di sini). Dijalankan di QuickJS.
import type { SpokenWord } from './speech-check';

interface Token {
  text: string;
  p: number;
  /** Waktu token, seperseratus detik; -1 = tidak ada. */
  t_dtw: number;
}
export interface WhisperJson {
  transcription?: { offsets: { to: number }; tokens?: Token[] }[];
}

const DTW_LATE_SECONDS = 0.2;
const isWord = (text: string) => /[\p{L}\p{N}]/u.test(text);

export function readTranscript(json: WhisperJson): SpokenWord[] {
  const tokens: { text: string; p: number; at: number; until: number }[] = [];
  for (const segment of json.transcription ?? []) {
    for (const t of segment.tokens ?? []) {
      if (t.text.startsWith('[_') || t.t_dtw < 0) continue;
      tokens.push({ text: t.text, p: t.p, at: Math.max(0, t.t_dtw / 100 - DTW_LATE_SECONDS), until: segment.offsets.to / 1000 });
    }
  }
  const words: (SpokenWord & { sum: number; count: number })[] = [];
  tokens.forEach((t, i) => {
    const spoken = isWord(t.text);
    const end = tokens[i + 1]?.at ?? t.until;
    const last = words[words.length - 1];
    if (!last || (t.text.startsWith(' ') && spoken)) {
      words.push({ word: t.text.trim(), start: t.at, end, sum: t.p, count: 1 });
      return;
    }
    last.word += t.text.trim();
    if (!spoken) return; // tanda baca: waktunya jeda, keyakinannya tidak dihitung
    last.end = end;
    last.sum += t.p;
    last.count += 1;
  });
  // DTW menempelkan jeda ke kata di depannya. Seperti faster-whisper: kata sebelum tanda baca paling lama 2x kata biasa.
  const lengths = words.map((w) => w.end - w.start).filter((s) => s > 0).sort((a, b) => a - b);
  const longest = 2 * Math.min(0.7, lengths[Math.floor(lengths.length / 2)] ?? 0.35);
  return words
    .filter((w) => isWord(w.word))
    .map((w) => ({
      word: w.word,
      start: w.start,
      end: Math.max(w.start, /[\p{P}]$/u.test(w.word) ? Math.min(w.end, w.start + longest) : w.end),
      probability: w.sum / w.count,
    }));
}
