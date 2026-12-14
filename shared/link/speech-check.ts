// Cek ucapan video terhadap naskah, SALINAN dari Office AI (src/core/domain/entities/speech-quality.ts) supaya ukuran
// lolosnya sama. Ubah di sini hanya bila Office AI ikut diubah. Dijalankan di QuickJS.
// Yang berbeda: titik potong (findEnding). Waktu kata dari whisper.cpp bisa berakhir 0,4 detik terlalu cepat, sehingga
// "sekarang" terpotong di tengah kata (14 Des 2026); di sini akhirnya diambil dari suara aslinya.
import { mentionsCheap, spokenSentences, type VideoScript } from './video-rules';

const SATUAN = ["", "satu", "dua", "tiga", "empat", "lima", "enam", "tujuh", "delapan", "sembilan", "sepuluh", "sebelas"];

/** Ubah bilangan bulat ≥ 0 menjadi kata (Bahasa Indonesia), mis. 179900 → "seratus tujuh puluh sembilan ribu sembilan ratus". */
function terbilang(n: number): string {
  n = Math.floor(Math.abs(n));
  if (n === 0) return "nol";
  const words = (x: number): string => {
    if (x < 12) return SATUAN[x];
    if (x < 20) return `${SATUAN[x - 10]} belas`;
    if (x < 100) return `${SATUAN[Math.floor(x / 10)]} puluh ${words(x % 10)}`;
    if (x < 200) return `seratus ${words(x - 100)}`;
    if (x < 1000) return `${SATUAN[Math.floor(x / 100)]} ratus ${words(x % 100)}`;
    if (x < 2000) return `seribu ${words(x - 1000)}`;
    if (x < 1_000_000) return `${words(Math.floor(x / 1000))} ribu ${words(x % 1000)}`;
    if (x < 1_000_000_000) return `${words(Math.floor(x / 1_000_000))} juta ${words(x % 1_000_000)}`;
    return `${words(Math.floor(x / 1_000_000_000))} miliar ${words(x % 1_000_000_000)}`;
  };
  return words(n).replace(/\s+/g, " ").trim();
}

/** Satu kata hasil transkripsi beserta waktunya (detik). */
export interface SpokenWord {
  word: string;
  start: number;
  end: number;
  /** Keyakinan transkripsi (0–1). Rendah = ucapan tidak jelas / belibet. Tidak ada pada data lama. */
  probability?: number;
}

export interface SpeechCheck {
  passed: boolean;
  issues: string[];
  /** Potong video di detik ini; null = video dipakai utuh. */
  cutAt: number | null;
  /** Panjang video setelah dipotong. */
  finalSeconds: number;
  /** Detik suara kalimat penutup benar-benar berhenti. */
  voiceEnd: number;
  /** Makin kecil makin baik (0 = lolos). */
  score: number;
  /** Semua kata yang terdengar (untuk ditelusuri bila keputusan cek dipertanyakan). */
  heard: string;
}

/** Jeda di tengah ucapan yang lebih panjang dari ini dianggap "tiba-tiba berhenti". */
const MAX_PAUSE_SECONDS = 1.0;
/** Presenter harus mulai bicara sebelum detik ini. */
const MAX_START_SECONDS = 1.0;
/**
 * Video minimal sekian bagian dari durasi target (15 dtk → 10 dtk). Dulu target − 1,5 dtk, tapi video
 * ±11 dtk yang semua kalimatnya terucap jelas ternyata bagus dan malah ditolak (12 Des 2026).
 */
const MIN_DURATION_RATIO = 2 / 3;

/** Durasi minimal video agar lolos cek (dibulatkan 0,1 dtk). */
function minimumSeconds(targetSeconds: number): number {
  return Math.round(targetSeconds * MIN_DURATION_RATIO * 10) / 10;
}

const SHORT_VIDEO_PREFIX = "Video hanya ";

/** Kata terakhir penutup yang selesai sedekat ini dengan ujung video kemungkinan terpotong. */
const END_GUARD_SECONDS = 0.25;
/**
 * Sisa waktu setelah kata terakhir. Video SELALU dipotong di sini: di detik-detik diam setelah penutup
 * model video suka menambahkan layar "Subscribe"/end screen ala YouTube (12 Des 2026).
 */
const TAIL_SECONDS = 0.5;
/** Cadangan bila heningnya tidak terukur (suara latar ramai): perkiraan akhir kata meleset sampai ±0,4 dtk. */
const BLIND_TAIL_SECONDS = 0.9;
/** Hening yang mulai lebih jauh dari ini setelah perkiraan akhir kata bukan lagi ujung kata itu. */
const MAX_LATE_SECONDS = 0.8;
/** Kalimat dianggap terucap bila minimal sekian bagian katanya cocok. */
const MIN_SENTENCE_COVERAGE = 0.6;
/**
 * Kata di luar naskah sebanyak ini berturut-turut dianggap tambahan. Satu kata lepas diabaikan karena
 * sering hanya salah dengar transkripsi — kecuali kata itu mengulang kata di sebelahnya (dobel/gagap,
 * mis. "terbarunya terbarunya"), yang selalu dihitung.
 */
const MIN_EXTRA_RUN = 2;
/** Kemiripan minimal agar kata tambahan dianggap pengulangan kata di sebelahnya. */
const REPEAT_MATCH = 0.8;
/** Kemiripan ejaan minimal agar dua kata dianggap sama (transkripsi sering salah eja merek). */
const WORD_MATCH = 0.6;
/**
 * Kata dobel yang waktunya bertumpuk dengan kembarannya (atau sangat singkat) adalah salah tulis
 * transkripsi, bukan pengulangan yang terdengar: satu kata tidak bisa diucapkan dua kali di waktu yang sama.
 */
const MIN_REPEAT_WORD_SECONDS = 0.12;

/**
 * Kejelasan ucapan (dari keyakinan transkripsi per kata). Transkripsi cenderung "membetulkan" ucapan
 * belibet jadi kata yang benar, jadi kecocokan kata saja tidak cukup. Diukur 12 Des 2026 pada 13 video:
 * video normal paling banyak 2 kata < 0,5 dan tidak pernah 2 kata < 0,4 berturut-turut (nama merek
 * seperti "Kahf" sering di 0,3–0,4). Batas di bawah ini lolos untuk ke-13 video itu.
 */
const UNCLEAR_WORD = 0.4;
/** Sekian kata tidak jelas berturut-turut = belibet. */
const MAX_UNCLEAR_RUN = 2;
/** Kata dengan keyakinan di bawah ini dihitung total; sebanyak MAX_VERY_UNCLEAR atau lebih = belibet. */
const VERY_UNCLEAR_WORD = 0.35;
const MAX_VERY_UNCLEAR = 3;

interface Token {
  text: string;
  start: number;
  end: number;
  probability?: number;
}

const clean = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

/** Kemiripan ejaan dua kata (0–1), dari jarak Levenshtein. */
export function similarity(a: string, b: string): number {
  if (a === b) return 1;
  const m = a.length;
  const n = b.length;
  if (!m || !n) return 0;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return 1 - prev[n] / Math.max(m, n);
}

/** "25.000an" → ["dua", "puluh", "lima", "ribuan"]; "25rb" → [..., "ribu"]. */
function numberWords(text: string): string[] | null {
  const m = text.match(/^([^\d]*)(\d[\d.,]*)([^\d]*)$/);
  if (!m) return null;
  const value = Number(m[2].replace(/[.,]/g, ""));
  if (!Number.isFinite(value)) return null;
  const words = terbilang(value).split(" ");
  const suffix = m[3].replace(/[^a-z]/g, "");
  if (suffix === "an") words[words.length - 1] += "an";
  else if (suffix === "rb" || suffix === "k" || suffix === "ribu") words.push("ribu");
  else if (suffix === "rban" || suffix === "ribuan") words.push("ribuan");
  else if (suffix === "jt" || suffix === "juta") words.push("juta");
  return words;
}

/**
 * Ubah kata transkripsi jadi token pembanding: huruf kecil tanpa tanda baca, angka ditulis dalam kata
 * (transkripsi menulis "25.000an" untuk "dua puluh lima ribuan"; kadang terpecah "25" ".000an").
 */
function tokenizeWords(words: SpokenWord[]): Token[] {
  const merged: SpokenWord[] = [];
  for (const w of words) {
    const prev = merged.at(-1);
    if (prev && /\d$/.test(prev.word.trim()) && /^[.,]?\d/.test(w.word.trim())) {
      merged[merged.length - 1] = {
        word: prev.word.trim() + w.word.trim(),
        start: prev.start,
        end: w.end,
        probability: Math.min(prev.probability ?? 1, w.probability ?? 1),
      };
    } else {
      merged.push({ ...w });
    }
  }
  const tokens: Token[] = [];
  for (const w of merged) {
    const raw = clean(w.word).replace(/[^\p{L}\p{N}.,]/gu, "");
    const expanded = /\d/.test(raw) ? numberWords(raw) : null;
    const parts = expanded ?? raw.replace(/[.,]/g, " ").split(/\s+/).filter(Boolean);
    const step = (w.end - w.start) / Math.max(1, parts.length);
    parts.forEach((text, i) =>
      tokens.push({ text, start: w.start + i * step, end: w.start + (i + 1) * step, probability: w.probability }),
    );
  }
  return tokens;
}

function tokenizeText(text: string): string[] {
  return clean(text)
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean)
    .flatMap((t) => (/\d/.test(t) ? (numberWords(t) ?? [t]) : [t]));
}

/**
 * Indeks token terakhir dari kemunculan PERTAMA kalimat penutup (dicocokkan dari 2–3 kata terakhirnya,
 * longgar karena transkripsi bisa salah eja). Pengulangan / kata tambahan sesudahnya ikut terbuang.
 */
function findFinalLineEnd(tokens: Token[], finalLine: string): number {
  const target = tokenizeText(finalLine);
  if (!target.length || !tokens.length) return -1;
  for (const k of [Math.min(3, target.length), Math.min(2, target.length)]) {
    const tail = target.slice(-k);
    for (let i = 0; i + k <= tokens.length; i++) {
      const scores = tail.map((t, j) => similarity(t, tokens[i + j].text));
      const matched = scores.filter((s) => s >= WORD_MATCH).length;
      if (scores[k - 1] >= 0.5 && matched >= Math.min(2, k)) return i + k - 1;
    }
  }
  return -1;
}

type Op =
  | { kind: "match"; s: number[]; t: number[] }
  | { kind: "sub"; s: number; t: number }
  | { kind: "missing"; s: number }
  | { kind: "extra"; t: number };

/**
 * Sejajarkan kata naskah dengan kata yang terucap (edit distance). Kata yang ditulis terpisah/tersambung
 * berbeda ("checkout" vs "check out") tetap dianggap cocok.
 */
function align(script: string[], spoken: string[]): Op[] {
  const n = script.length;
  const m = spoken.length;
  const cost: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(Infinity));
  const back: (Op | null)[][] = Array.from({ length: n + 1 }, () => new Array<Op | null>(m + 1).fill(null));
  cost[0][0] = 0;
  const relax = (i: number, j: number, value: number, op: Op) => {
    if (value < cost[i][j]) {
      cost[i][j] = value;
      back[i][j] = op;
    }
  };
  for (let i = 0; i <= n; i++) {
    for (let j = 0; j <= m; j++) {
      if (i > 0) relax(i, j, cost[i - 1][j] + 1, { kind: "missing", s: i - 1 });
      if (j > 0) relax(i, j, cost[i][j - 1] + 1, { kind: "extra", t: j - 1 });
      if (i > 0 && j > 0) {
        const same = similarity(script[i - 1], spoken[j - 1]) >= WORD_MATCH;
        relax(
          i,
          j,
          cost[i - 1][j - 1] + (same ? 0 : 1),
          same ? { kind: "match", s: [i - 1], t: [j - 1] } : { kind: "sub", s: i - 1, t: j - 1 },
        );
      }
      if (i > 1 && j > 0 && similarity(script[i - 2] + script[i - 1], spoken[j - 1]) >= 0.75) {
        relax(i, j, cost[i - 2][j - 1], { kind: "match", s: [i - 2, i - 1], t: [j - 1] });
      }
      if (i > 0 && j > 1 && similarity(script[i - 1], spoken[j - 2] + spoken[j - 1]) >= 0.75) {
        relax(i, j, cost[i - 1][j - 2], { kind: "match", s: [i - 1], t: [j - 2, j - 1] });
      }
    }
  }
  const ops: Op[] = [];
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    const op = back[i][j]!;
    ops.push(op);
    if (op.kind === "match") {
      i -= op.s.length;
      j -= op.t.length;
    } else if (op.kind === "sub") {
      i -= 1;
      j -= 1;
    } else if (op.kind === "missing") {
      i -= 1;
    } else {
      j -= 1;
    }
  }
  return ops.reverse();
}

/** Bagian hening di suara video [mulai, selesai], diukur server (backend/src/speech.rs). */
export type QuietSpan = [number, number];

/**
 * Kapan kalimat penutup benar-benar selesai terdengar, dan di mana video dipotong. Kata terakhir dari transkripsi hanya
 * penunjuk tempat; ujungnya adalah hening pertama setelahnya, jadi suara tidak pernah dipotong di tengah kata.
 */
function findEnding(last: Token, next: Token | undefined, sourceSeconds: number, quiet: QuietSpan[]) {
  const whole = (voiceEnd: number, clipped: boolean) => ({ voiceEnd, cutAt: null, clipped, runsOn: false });
  const after = (voiceEnd: number, tail: number) =>
    sourceSeconds - voiceEnd > tail + 0.05
      ? { voiceEnd, cutAt: voiceEnd + tail, clipped: false, runsOn: false }
      : whole(voiceEnd, false);
  const span = quiet.find(([from, to]) => from > last.start + 0.1 && to > last.end - 0.1);
  const near = span && span[0] - last.end <= MAX_LATE_SECONDS ? span : undefined;

  if (next && !(near && near[0] <= next.start + 0.25)) {
    // Kata tambahan menempel tanpa jeda: potong di antaranya, dan laporkan supaya videonya diulang.
    const cutAt = Math.max(last.end, Math.min(last.end + 0.12, (last.end + next.start) / 2));
    return { voiceEnd: cutAt, cutAt, clipped: false, runsOn: quiet.length > 0 };
  }
  if (near) {
    const [from, to] = near;
    return next ? after(from, Math.min(TAIL_SECONDS, to - from - 0.04)) : after(from, TAIL_SECONDS);
  }
  // Tidak ada hening sampai video habis: kalimatnya kemungkinan belum selesai.
  if (sourceSeconds - last.end < (quiet.length ? TAIL_SECONDS + 0.1 : END_GUARD_SECONDS)) return whole(sourceSeconds, true);
  return after(last.end, BLIND_TAIL_SECONDS);
}

const fmt = (seconds: number) => seconds.toFixed(1).replace(".", ",");
const quote = (text: string) => `“${text.length > 70 ? `${text.slice(0, 67)}…` : text}”`;

/**
 * VID-23: cek apakah video mengucapkan naskah dengan benar, dari transkripsi per kata.
 * Masalah yang dicari: kalimat terlewat, kalimat diulang, kata karangan di luar naskah, jeda janggal
 * di tengah ucapan, penutup terpotong, dan video jauh lebih pendek dari durasi target.
 * Sekaligus menentukan titik potong agar video berakhir tepat setelah kalimat penutup.
 */
export function checkSpeech(
  words: SpokenWord[],
  script: VideoScript,
  sourceSeconds: number,
  targetSeconds: number,
  /** Nama produk: kata merek ("Kahf", "Oil") wajar kurang yakin ditranskripsi, tidak dihitung belibet. */
  productName = "",
  quiet: QuietSpan[] = [],
): SpeechCheck {
  const sentences = spokenSentences(script);
  const issues: string[] = [];
  let score = 0;
  const tokens = tokenizeWords(words);

  if (!tokens.length) {
    return {
      passed: false,
      issues: ["Presenter tidak terdengar berbicara."],
      cutAt: null,
      finalSeconds: sourceSeconds,
      voiceEnd: sourceSeconds,
      score: 50,
      heard: "",
    };
  }

  // 1. Penutup & titik potong
  const finalIndex = findFinalLineEnd(tokens, sentences.at(-1) ?? "");
  const lastIndex = finalIndex >= 0 ? finalIndex : tokens.length - 1;
  const ending = findEnding(tokens[lastIndex], tokens[lastIndex + 1], sourceSeconds, quiet);
  if (finalIndex < 0) {
    issues.push(`Kalimat penutup tidak terdengar utuh: ${quote(sentences.at(-1) ?? "")}`);
    score += 4;
  } else if (ending.clipped) {
    issues.push("Kalimat penutup mepet di ujung video (kemungkinan terpotong).");
    score += 4;
  }
  if (ending.runsOn) {
    issues.push("Presenter menambah kata setelah kalimat penutup.");
    score += 2;
  }
  const { cutAt, voiceEnd } = ending;
  const finalSeconds = cutAt ?? sourceSeconds;

  // 2. Cocokkan naskah dengan ucapan sampai penutup
  const kept = tokens.slice(0, lastIndex + 1);
  const scriptTokens: { text: string; sentence: number }[] = sentences.flatMap((s, si) =>
    tokenizeText(s).map((text) => ({ text, sentence: si })),
  );
  const ops = align(
    scriptTokens.map((t) => t.text),
    kept.map((t) => t.text),
  );

  const credit = new Array<number>(sentences.length).fill(0);
  const size = new Array<number>(sentences.length).fill(0);
  scriptTokens.forEach((t) => (size[t.sentence] += 1));
  const extraRuns: number[][] = [];
  let run: number[] = [];
  for (const op of ops) {
    if (op.kind === "extra") {
      run.push(op.t);
      continue;
    }
    if (run.length) extraRuns.push(run);
    run = [];
    if (op.kind === "match") op.s.forEach((s) => (credit[scriptTokens[s].sentence] += 1));
    if (op.kind === "sub") credit[scriptTokens[op.s].sentence] += 0.5;
  }
  if (run.length) extraRuns.push(run);

  sentences.forEach((sentence, i) => {
    if (size[i] && credit[i] / size[i] < MIN_SENTENCE_COVERAGE) {
      issues.push(`Kalimat terlewat: ${quote(sentence)}`);
      score += 3;
    }
  });

  // Sudut "lagi murah" di hook video affiliate harus benar-benar terdengar.
  if (mentionsCheap(script.hook) && !kept.some((t) => similarity(t.text, "murah") >= REPEAT_MATCH)) {
    issues.push(`Kata "murah" di pembuka tidak terdengar: ${quote(script.hook)}`);
    score += 5;
  }

  for (const r of extraRuns) {
    const text = r.map((t) => kept[t].text);
    // Kata dobel: setiap kata tambahan sama dengan salah satu dari 2 kata tepat sebelum/sesudahnya.
    const neighbours = [r[0] - 2, r[0] - 1, r.at(-1)! + 1, r.at(-1)! + 2]
      .filter((k) => k >= 0 && k < kept.length)
      .map((k) => kept[k].text);
    const stutter = text.every((w) => w.length > 1 && neighbours.some((n) => similarity(w, n) >= REPEAT_MATCH));
    if (stutter && r.length === 1 && isTranscriptionEcho(kept, r[0])) continue;
    if (stutter) {
      issues.push(`Kata diucapkan dua kali: ${quote(text.join(" "))}`);
      score += 3;
      continue;
    }
    if (r.length < MIN_EXTRA_RUN) continue;
    const repeated = sentences.find((s) => {
      const target = tokenizeText(s);
      const hits = target.filter((w) => text.some((x) => similarity(w, x) >= WORD_MATCH)).length;
      return target.length >= 2 && hits / target.length >= 0.7;
    });
    if (repeated) {
      issues.push(`Kalimat diucapkan dua kali: ${quote(repeated)}`);
      score += 3;
    } else {
      issues.push(`Kata di luar naskah: ${quote(text.join(" "))}`);
      score += 2;
    }
  }

  // 2b. Ucapan belibet / tidak jelas
  const unclear = findUnclearSpeech(kept, tokenizeText(productName));
  if (unclear) {
    issues.push(unclear);
    score += 3;
  }

  // 3. Jeda janggal & awal yang terlambat
  if (kept[0].start > MAX_START_SECONDS) {
    issues.push(`Presenter baru mulai bicara di detik ${fmt(kept[0].start)}.`);
    score += 1;
  }
  for (let k = 1; k < kept.length; k++) {
    const gap = kept[k].start - kept[k - 1].end;
    if (gap > MAX_PAUSE_SECONDS) {
      issues.push(`Jeda ${fmt(gap)} dtk di detik ${fmt(kept[k - 1].end)}.`);
      score += 1;
    }
  }

  // 4. Durasi
  const minSeconds = minimumSeconds(targetSeconds);
  if (finalSeconds < minSeconds) {
    issues.push(`${SHORT_VIDEO_PREFIX}${fmt(finalSeconds)} dtk (target ${fmt(targetSeconds)} dtk, minimal ${fmt(minSeconds)} dtk).`);
    score += 2 + (minSeconds - finalSeconds);
  }

  return {
    passed: issues.length === 0,
    issues,
    cutAt,
    finalSeconds,
    voiceEnd,
    score: Math.round(score * 10) / 10,
    heard: tokens.map((t) => t.text).join(" "),
  };
}

/** Kata dobel tunggal yang hampir tanpa durasi atau bertumpuk waktunya dengan kembarannya di sebelahnya. */
function isTranscriptionEcho(tokens: Token[], index: number): boolean {
  const word = tokens[index];
  if (word.end - word.start < MIN_REPEAT_WORD_SECONDS) return true;
  return [tokens[index - 1], tokens[index + 1]].some((twin) => {
    if (!twin || similarity(twin.text, word.text) < REPEAT_MATCH) return false;
    const overlap = Math.min(twin.end, word.end) - Math.max(twin.start, word.start);
    return overlap > 0.5 * Math.min(twin.end - twin.start, word.end - word.start);
  });
}

/** Pesan masalah bila ucapan terdengar belibet (banyak kata dengan keyakinan transkripsi rendah). */
function findUnclearSpeech(all: Token[], productWords: string[]): string | null {
  if (!all.some((t) => t.probability !== undefined)) return null; // data lama tanpa keyakinan per kata
  const isProductWord = (t: Token) => t.text.length > 1 && productWords.some((w) => similarity(t.text, w) >= WORD_MATCH);
  const tokens = all.filter((t) => !isProductWord(t));

  let run: Token[] = [];
  for (const t of tokens) {
    if ((t.probability ?? 1) < UNCLEAR_WORD) {
      run.push(t);
      if (run.length >= MAX_UNCLEAR_RUN) {
        return `Ucapan kurang jelas (belibet) di detik ${fmt(run[0].start)}: ${quote(run.map((x) => x.text).join(" "))}`;
      }
    } else {
      run = [];
    }
  }
  const veryLow = tokens.filter((t) => (t.probability ?? 1) < VERY_UNCLEAR_WORD);
  if (veryLow.length >= MAX_VERY_UNCLEAR) {
    return `Ucapan kurang jelas (belibet) di beberapa bagian: ${quote(veryLow.map((x) => x.text).join(", "))}`;
  }
  return null;
}
