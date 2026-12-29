// Langkah setelah naskah disetujui: rencana foto & video, lalu cek ucapan, titik potong, dan subtitle.
// Dipanggil server (backend/src/link_render.rs) lewat director-core. Urutannya sama dengan Office AI.
import { resolveSettings, type LinkSettings } from './script-writer';
import { checkSpeech, type QuietSpan } from './speech-check';
import { buildAss, buildSubtitleCues, type SubtitleCue } from './subtitles';
import { readTranscript, type WhisperJson } from './transcript';
import { buildVideoPrompt, effectiveDuration, PRODUCT_IMAGE_RULE, type VideoScript } from './video-rules';

export interface VideoPlan {
  /** Prompt foto AI (maks 2), aturan warna produk sudah menempel. */
  imagePrompts: string[];
  videoPrompt: string;
  durationS: number;
  /** Foto toko yang dikirim sebagai acuan foto AI. 1 = produknya punya beberapa warna, jadi hanya foto pertama. */
  photoRefs: number;
}

/** Sama dengan Office AI: tiga foto toko, dari beberapa sudut. */
const PHOTO_REFS = 3;

/**
 * Produk dengan lebih dari satu warna/motif biasanya punya satu warna per foto. Bila semuanya dikirim, kedua foto AI
 * bisa beda warna dan videonya campur (terjadi pada kemeja 10 warna, 29 Des 2026).
 */
export function hasColorVariants(description: string): boolean {
  const lines = description.match(/^[ \t]*(?:[-*•][ \t]*)?(?:pilihan[ \t]+)?(?:warna|colou?r|motif|varian|variant)s?[ \t]*:[^\n]*$/gim) ?? [];
  return lines.some((line) => line.slice(line.indexOf(':') + 1).split(/[,/;|]|\bdan\b/).filter((v) => v.trim()).length > 1);
}

export function planVideo(script: VideoScript, input?: LinkSettings, description = ''): VideoPlan {
  if (!script?.hook?.trim() || !script.voiceover?.trim()) throw new Error('Naskahnya belum lengkap.');
  const settings = resolveSettings(input, script.presenter);
  return {
    imagePrompts: (script.imagePrompts ?? [])
      .map((p) => p.trim())
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => `${p} ${PRODUCT_IMAGE_RULE}`),
    videoPrompt: buildVideoPrompt(script, settings),
    durationS: effectiveDuration(script, settings),
    photoRefs: hasColorVariants(description) ? 1 : PHOTO_REFS,
  };
}

export interface FinishInput {
  script: VideoScript;
  settings?: LinkSettings;
  title: string;
  /** Panjang video asli (detik). */
  seconds: number;
  /** Hasil pengenal suara; null = tidak tersedia. */
  transcript: WhisperJson | null;
  /** Awal diam di ujung video (detik); null = berakhir dengan suara. */
  silenceStart: number | null;
  /** Bagian hening di suaranya, untuk menemukan ujung kalimat penutup. */
  quiet?: QuietSpan[];
}

export interface FinishPlan {
  /** Potong di detik ini; null = dipakai utuh. */
  cutAt: number | null;
  seconds: number;
  /** Detik suara kalimat penutup berhenti (untuk log); null = tidak dicek. */
  voiceEnd: number | null;
  /** Berkas subtitle ASS; null = tanpa subtitle. */
  ass: string | null;
  /** Isi subtitle yang sama dengan `ass`, untuk diubah lagi di editor (waktu video asli). */
  cues: SubtitleCue[];
  quality: { checked: boolean; passed: boolean; silent: boolean; issues: string[]; score: number; heard: string };
}

export function finishVideo({ script, settings, title, seconds, transcript, silenceStart, quiet = [] }: FinishInput): FinishPlan {
  if (!transcript) {
    // Transkripsi tidak tersedia: setidaknya buang diam di akhir video.
    const cutAt = silenceStart !== null && seconds - silenceStart > 0.45 ? silenceStart + 0.3 : null;
    return {
      cutAt,
      seconds: cutAt ?? seconds,
      voiceEnd: null,
      ass: null,
      cues: [],
      quality: { checked: false, passed: false, silent: false, issues: [], score: 99, heard: '' },
    };
  }
  const words = readTranscript(transcript);
  const target = effectiveDuration(script, resolveSettings(settings, script.presenter));
  const check = checkSpeech(words, script, seconds, target, title, quiet);
  const cues = buildSubtitleCues(words, script, check.finalSeconds, check.voiceEnd);
  return {
    cutAt: check.cutAt,
    seconds: check.finalSeconds,
    voiceEnd: check.voiceEnd,
    ass: cues.length ? buildAss(cues) : null,
    cues,
    quality: { checked: true, passed: check.passed, silent: !check.heard, issues: check.issues, score: check.score, heard: check.heard },
  };
}
