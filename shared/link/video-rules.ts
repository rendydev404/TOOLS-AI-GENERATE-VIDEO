// Aturan video dari link produk, SALINAN dari Office AI (src/core/domain/entities/video-project.ts) supaya alur dan
// hasilnya sama: hitungan detik ucapan, dialog bertanda waktu, prompt video, dan aturan hijab.
// Ubah di sini hanya bila Office AI ikut diubah. Dijalankan di QuickJS (tanpa URL, Intl, atau fetch).

export type VideoEngine = 'omni_flash';
export type VideoRatio = '9:16' | '16:9';
export type ContentStyle = 'ugc_review' | 'product_showcase' | 'unboxing';
export type PresenterVoice = 'female' | 'male';

export interface ProductInfo {
  title: string;
  description: string;
}

export interface VideoSettings {
  engine: VideoEngine;
  ratio: VideoRatio;
  /** Detik, 3-15. */
  duration: number;
  style: ContentStyle;
  voice: PresenterVoice;
}

export interface VideoScript {
  hook: string;
  voiceover: string;
  cta: string;
  caption: string;
  hashtags: string[];
  imagePrompts: string[];
  videoPrompt: string;
  /** Format penyajian yang dipilih penulis naskah; buat ulang memakai format lain. */
  format?: string;
  /** Presenter yang dipilih penulis naskah sesuai produk. */
  presenter?: PresenterVoice;
}

export const ENGINE_LIMITS: Record<VideoEngine, { maxImages: number; minDuration: number; maxDuration: number }> = {
  omni_flash: { maxImages: 5, minDuration: 3, maxDuration: 15 },
};

/** Sama dengan bawaan Office AI. */
export const DEFAULT_SETTINGS: VideoSettings = {
  engine: 'omni_flash',
  ratio: '9:16',
  duration: 15,
  style: 'ugc_review',
  voice: 'female',
};

/**
 * Hook video produk affiliate selalu memakai sudut "lagi murah" (mis. "Mumpung lagi murah, ...").
 * Permintaan 11 Des 2026; menggantikan kalimat wajib "Lho kok murah?!".
 */
export function mentionsCheap(text: string): boolean {
  return /\bmurah\b/i.test(text);
}

/**
 * Aturan pakaian yang SELALU ditempel sistem ke prompt foto AI (tidak dititipkan ke penulis naskah, supaya
 * tidak terlewat): setiap perempuan berhijab dan berpakaian tertutup.
 */
export const MODEST_IMAGE_RULE =
  "If any woman appears, she wears a neat hijab that fully covers her hair, ears and neck, and modest loose clothing with long sleeves.";

const VOICE_TIMBRE: Record<PresenterVoice, string> = {
  female: "casual friendly Indonesian female voice, early 20s",
  male: "casual friendly Indonesian male voice, early 20s",
};

/** Batas panjang prompt Veo 3.1 adalah 1500 karakter; dipakai juga untuk Omni agar konsisten. */
export const MAX_VIDEO_PROMPT_CHARS = 1500;

/**
 * Tempo bicara diukur per suku kata (bukan per kata): kata bilangan seperti "seratus tujuh puluh
 * delapan ribu" jauh lebih lama diucapkan daripada jumlah katanya. Dikalibrasi dari transkripsi
 * video hasil Omni (9 Des 2026): presenter rata-rata ±5,3–5,5 suku kata/detik. Nilai lama 4,8 membuat
 * naskah 15 detik selesai diucapkan di ±11 detik, sehingga video akhir hanya 10–12 detik.
 */
const SYLLABLES_PER_SECOND = 5.4;
/** Kata bilangan diucapkan lebih pelan dan jelas oleh model video. */
const NUMBER_WORD_WEIGHT = 1.3;
const NUMBER_WORDS = new Set(
  "nol satu dua tiga empat lima enam tujuh delapan sembilan sepuluh sebelas belas puluh ratus seratus ribu seribu ribuan juta jutaan miliar rupiah persen".split(
    " ",
  ),
);
/** Jeda napas antar kalimat (detik). */
const SENTENCE_GAP_SECONDS = 0.3;
/** Ucapan dimulai hampir langsung. */
const SPEECH_START_SECONDS = 0.2;
/**
 * Naskah dibuat mengisi hampir seluruh durasi (15 dtk → ucapan ±13–14,4 dtk) agar video jadi
 * konsisten mendekati durasi pilihan. Cadangan kecil di akhir menjaga penutup tidak terpotong;
 * kata tambahan / diam sesudah penutup dipotong otomatis setelah diunduh (VideoPostProcessor).
 */
const SPEECH_END_MARGIN_SECONDS = 0.4;
/** Ucapan minimal = durasi dikurangi nilai ini (naskah lebih pendek dibuat ulang). */
const MIN_FILL_GAP_SECONDS = 2.0;
/** Kalimat terakhir dijadwalkan selesai sekian detik sebelum akhir video. */
const DIALOGUE_END_MARGIN_SECONDS = 0.6;
/** Tempo boleh sedikit diperlambat agar dialog mengisi jadwal sampai dekat akhir video. */
const MAX_STRETCH = 1.12;
/**
 * Waktu diam yang sengaja disisakan setelah kata penutup. Model video cenderung MENGISI sisa waktu
 * dengan mengulang kalimat; dengan instruksi diam eksplisit ia berhenti bicara, lalu diam ini
 * dipotong otomatis setelah video diunduh (VideoPostProcessor) sehingga hasil akhir tidak diam.
 */
const SILENT_TAIL_SECONDS = 1.5;
/** Rata-rata suku kata per kata pada naskah affiliate berbahasa Indonesia. */
const AVG_SYLLABLES_PER_WORD = 2.15;

const syllables = (word: string): number => {
  const w = word.toLowerCase().replace(/[^a-z]/g, "");
  if (!w) return 0;
  const count = Math.max(1, (w.match(/[aiueo]+/g) ?? []).length);
  return NUMBER_WORDS.has(w) ? count * NUMBER_WORD_WEIGHT : count;
};

/** Pecah ucapan menjadi kalimat (titik/tanya/seru), urut, tanpa kalimat kosong. */
function splitSentences(text: string): string[] {
  return (text.match(/[^.!?]+[.!?]*/g) ?? []).map((s) => s.trim()).filter(Boolean);
}

/** Kalimat yang diucapkan presenter, berurutan: hook → voice over → CTA. */
export function spokenSentences(script: VideoScript): string[] {
  return [script.hook, script.voiceover, script.cta].flatMap((part) => splitSentences(part));
}

/** Lama satu kalimat diucapkan (detik), tanpa jeda. */
function sentenceSeconds(sentence: string): number {
  return sentence.split(/\s+/).reduce((sum, w) => sum + syllables(w), 0) / SYLLABLES_PER_SECOND;
}

/** Perkiraan lama ucapan (detik) untuk teks lepas, mis. hook + voiceover + cta dari 9router. */
export function estimateTextSpeechSeconds(text: string): number {
  const sentences = splitSentences(text);
  if (!sentences.length) return 0;
  const talk = sentences.reduce((sum, s) => sum + sentenceSeconds(s), 0);
  return talk + (sentences.length - 1) * SENTENCE_GAP_SECONDS;
}

/** Perkiraan lama ucapan naskah (detik). */
export function estimateSpeechSeconds(script: VideoScript): number {
  return estimateTextSpeechSeconds(spokenSentences(script).join(" "));
}

/** Batas lama ucapan agar muat dalam durasi video (termasuk cadangan di akhir). */
export function maxSpeechSeconds(duration: number): number {
  return duration - SPEECH_START_SECONDS - SPEECH_END_MARGIN_SECONDS;
}

/** Perkiraan jumlah kata maksimal hook + voiceover + CTA (panduan untuk penulis naskah). */
export function maxSpokenWords(duration: number): number {
  const gaps = 4 * SENTENCE_GAP_SECONDS;
  return Math.max(8, Math.floor(((maxSpeechSeconds(duration) - gaps) * SYLLABLES_PER_SECOND) / AVG_SYLLABLES_PER_WORD));
}

/** Jumlah kata minimal agar ucapan mengisi sebagian besar durasi. */
/** Batas bawah lama ucapan agar video terisi hampir penuh. */
export function minSpeechSeconds(duration: number): number {
  return Math.max(2, duration - MIN_FILL_GAP_SECONDS);
}

/** Perkiraan jumlah kata minimal agar ucapan mengisi hampir seluruh durasi. */
export function minSpokenWords(duration: number): number {
  const gaps = 4 * SENTENCE_GAP_SECONDS;
  return Math.max(6, Math.ceil(((minSpeechSeconds(duration) - gaps) * SYLLABLES_PER_SECOND) / AVG_SYLLABLES_PER_WORD));
}

/**
 * Durasi video yang benar-benar dikirim: panjang ucapan + cadangan kecil agar penutup tidak
 * terpotong (min 3 detik, maks durasi pilihan). Diam yang tersisa di akhir dipotong setelah unduh.
 * Veo i2v selalu 8 detik.
 */
export function effectiveDuration(script: VideoScript | null, settings: VideoSettings): number {
  const limits = ENGINE_LIMITS[settings.engine];
  if (!script || limits.minDuration === limits.maxDuration) return settings.duration;
  const needed = Math.ceil(estimateSpeechSeconds(script) + SPEECH_START_SECONDS + SILENT_TAIL_SECONDS);
  return Math.min(settings.duration, Math.max(limits.minDuration, needed));
}

/**
 * Dialog bertanda waktu dengan tempo natural: waktu tiap kalimat sebanding jumlah suku katanya
 * (bukan diregangkan untuk mengisi video — itu membuat model menambah kata atau berhenti-henti).
 * Bila naskah sedikit terlalu panjang untuk durasi, tempo dipadatkan agar penutup tetap terucap.
 */
function timedDialogue(sentences: string[], duration: number, he: string): string[] {
  const natural = sentences.map((s) => sentenceSeconds(s));
  const total = natural.reduce((a, b) => a + b, 0) + (sentences.length - 1) * SENTENCE_GAP_SECONDS;
  const window = Math.max(1, duration - SPEECH_START_SECONDS - DIALOGUE_END_MARGIN_SECONDS);
  const scale = Math.min(MAX_STRETCH, window / total);
  let t = SPEECH_START_SECONDS;
  const lines = sentences.map((sentence, i) => {
    const from = t;
    t += natural[i] * scale;
    const line = `[${from.toFixed(1)}s–${t.toFixed(1)}s] "${sentence.replace(/"/g, "'")}"`;
    t += SENTENCE_GAP_SECONDS * scale;
    return line;
  });
  const end = t - SENTENCE_GAP_SECONDS * scale;
  return [
    ...lines,
    `[${end.toFixed(1)}s–${duration.toFixed(1)}s] (no speech: ${he.toLowerCase()} stays silent, smiles and holds the product toward the camera)`,
  ];
}

/**
 * Susun prompt akhir untuk generator video dari arahan adegan + voice over.
 * Voice over disisipkan di sini (bukan oleh LLM) supaya edit naskah langsung terbawa ke video.
 *
 * Dialog ditulis per kalimat dengan tanda waktu + aturan "hanya baris naskah, sekali, tanpa sapaan".
 * Agar tidak ada bagian diam, durasi video dipotong sesuai panjang ucapan (effectiveDuration) —
 * BUKAN dengan menyuruh presenter "terus bicara", karena itu membuat model mengarang kata sendiri
 * (mis. "halo gais", "ada diskon, ada diskon").
 */
export function buildVideoPrompt(script: VideoScript, settings: VideoSettings): string {
  const orientation = settings.ratio === "9:16" ? "vertical 9:16" : "horizontal 16:9";
  const duration = effectiveDuration(script, settings);
  const sentences = spokenSentences(script);

  // Larangan grafis singkat di depan (di akhir prompt saja sering diabaikan: muncul ikon keranjang di
  // detik terakhir). Sengaja pendek: memadatkan aturan dialog membuat model melompati kalimat (11 Des 2026).
  const head = `${orientation}, one continuous ${duration}-second shot. No on-screen text, icons or stickers.`;
  const tail: string[] = [];
  if (sentences.length) {
    const he = settings.voice === "female" ? "She" : "He";
    const first = sentences[0].replace(/"/g, "'");
    const last = sentences[sentences.length - 1].replace(/"/g, "'");
    tail.push(
      `Dialogue: the presenter speaks Indonesian to the lens (${VOICE_TIMBRE[settings.voice]}), natural pace, brief breaths between lines, accurate lip sync. ${he} says ONLY these lines, each once, in order, word for word: no greeting (never "halo guys", "halo gais"), no filler, no ad-libs, no repeats. First words "${first}", last words "${last}"; after that ${he.toLowerCase()} stays silent until the clip ends:`,
      timedDialogue(sentences, duration, he).join(" "),
    );
  } else {
    tail.push("No speech: the presenter does not talk.");
  }
  // Pakaian di DEPAN, sebelum arahan adegan: di ujung prompt aturan ini kalah dengan deskripsi tokoh
  // dari penulis naskah ("woman in casual clothes") sehingga presenter muncul tanpa hijab (12 Des 2026).
  const wardrobe =
    settings.voice === "female"
      ? "Wardrobe: the presenter is an Indonesian woman wearing a neat hijab that fully covers her hair, ears and neck, and modest loose long-sleeved clothing; any other woman in the shot is dressed the same way."
      : "Wardrobe: the presenter is an Indonesian man in modest, neat casual clothing; any woman in the shot wears a neat hijab and modest long-sleeved clothing.";
  tail.push(
    "Keep the product exactly as in the reference images, label facing the camera. Clean camera footage only: no text, captions, graphics, icons, shopping cart icons, buttons, app interface, cursors, end screens or overlays; when the cart is mentioned the presenter just smiles at the lens. No music. No CGI look, beauty filter, warped or extra hands.",
  );

  // Dialog & aturan tidak boleh terpotong: bila terlalu panjang, yang dipendekkan arahan adegan.
  const fixed = [head, wardrobe, ...tail].join(" ").length + 2;
  const sceneBudget = Math.max(0, MAX_VIDEO_PROMPT_CHARS - fixed);
  // "vlog" memancing tombol subscribe / end screen ala YouTube di akhir video.
  // Kata keranjang/cart/subscribe di arahan adegan memancing model menggambar ikonnya di layar.
  let scene = script.videoPrompt
    .trim()
    .replace(/\bvlogs?\b/gi, "smartphone video")
    // "selfie" = satu tangan memegang HP; model lalu sering mengarang tangan ketiga untuk produk.
    .replace(/\bselfie\s*/gi, "")
    .replace(/[^.]*\b(cart|basket|keranjang|subscribe|icon|button|end screen|on-screen|overlay)\b[^.]*\.?/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  scene = modestScene(scene);
  if (scene.length > sceneBudget) {
    const cut = scene.slice(0, sceneBudget);
    const lastStop = cut.lastIndexOf(". ");
    // Potong di akhir kalimat; bila tidak ada, di akhir kata lalu tutup dengan titik.
    scene =
      lastStop > sceneBudget * 0.5
        ? cut.slice(0, lastStop + 1)
        : cut.slice(0, Math.max(0, cut.lastIndexOf(" ", sceneBudget - 1))).replace(/[\s,;:]+$/, "") + ".";
    if (scene === ".") scene = "";
  }

  const prompt = [head, wardrobe, scene, ...tail].filter(Boolean).join(" ");
  return prompt.length > MAX_VIDEO_PROMPT_CHARS ? prompt.slice(0, MAX_VIDEO_PROMPT_CHARS) : prompt;
}

/**
 * Perempuan di arahan adegan SELALU ditulis berhijab: deskripsi tokoh dari penulis naskah paling kuat
 * diikuti model video, jadi hijab disisipkan langsung di situ dan pakaian/rambut yang bertentangan diganti.
 */
const WOMAN = "(?:young |adult |smiling |friendly |cheerful )*(?:Indonesian |Asian )?(?:wom[ae]n|girls?|lady|ladies)";
const CLOTHES =
  "(?:(?:casual|everyday|simple|comfortable|light|summer|sleeveless|short-sleeved|trendy|stylish|neat)\\s+)*(?:clothes|clothing|outfit|attire|t-shirt|tee|tank top|top|dress|blouse|shirt)\\b";

export function modestScene(scene: string): string {
  if (!/\b(wom[ae]n|girl|lady|ladies|she|her)\b/i.test(scene)) return scene;
  const covered = "wearing a neat hijab that covers her hair and neck and modest long-sleeved clothing";
  return (
    scene
      // Rambut terlihat bertentangan dengan hijab.
      .replace(/,?\s*(with|her)\s+(long|short|wavy|straight|curly|loose|black|dark|brown|shoulder-length|flowing|\s)*hair( down| tied| in a ponytail| in a bun)?/gi, "")
      .replace(/\b(hair (down|loose|flowing)|ponytail|bun hairstyle)\b,?/gi, "")
      // Pakaian perempuan yang disebut penulis naskah (santai/terbuka) dibuang: hijab + pakaian tertutup
      // disisipkan di bawah.
      .replace(
        new RegExp(`\\b(${WOMAN})\\s+(?:in|wearing)\\s+(?:a\\s+|an\\s+)?${CLOTHES}`, "gi"),
        "$1",
      )
      .replace(/\b(sleeveless|tank top|crop top|shorts|short-sleeved)\b/gi, "long-sleeved")
      // Sisipkan hijab tepat setelah penyebutan perempuan yang belum menyebut hijab (bukan "woman's hand").
      .replace(new RegExp(`\\b(${WOMAN})\\b(?!'s)(?![^.]*\\bhijab)`, "gi"), `$1 ${covered}`)
      .replace(/\s{2,}/g, " ")
      .replace(/\s+([,.])/g, "$1")
      .trim()
  );
}
