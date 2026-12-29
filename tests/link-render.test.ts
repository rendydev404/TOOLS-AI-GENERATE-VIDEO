import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SUBTITLE_FONT } from '../shared/link/subtitles';
import { readTranscript } from '../shared/link/transcript';
import { finishVideo, hasColorVariants, planVideo } from '../shared/link/video-job';
import { MAX_VIDEO_PROMPT_CHARS, type VideoScript } from '../shared/link/video-rules';

const script = {
  hook: 'Mumpung lagi murah, sabun muka Kahf ini wajib kamu coba.',
  voiceover: 'Busanya lembut dan wajah langsung terasa segar. Ukurannya pas masuk tas kerja.',
  cta: 'Langsung amankan di keranjang kuning ya.',
  caption: '',
  hashtags: [],
  imagePrompts: ['a young woman in casual clothes holds the bottle', 'the bottle on a sink', 'lebih'],
  videoPrompt: 'A young Indonesian man holds the bottle.',
  presenter: 'male',
} as unknown as VideoScript;

/** Ucapan tiruan yang rata: satu kata tiap 0,32 detik. */
const speak = (text: string) => {
  const words = text.split(/\s+/).filter(Boolean);
  return {
    transcription: [
      {
        offsets: { to: Math.round((0.3 + words.length * 0.32) * 1000) },
        tokens: words.map((w, i) => ({ text: ` ${w}`, p: 0.95, t_dtw: Math.round((0.5 + i * 0.32) * 100) })),
      },
    ],
  };
};
const all = `${script.hook} ${script.voiceover} ${script.cta}`;
const base = { script, settings: { voice: 'auto' as const }, title: 'Kahf Face Wash', seconds: 13, silenceStart: null };

describe('rencana video', () => {
  it('paling banyak 2 foto, warna produk dikunci ke foto 1, pakaian tidak dipaksa, prompt tidak melewati batas', () => {
    const plan = planVideo(script, { voice: 'auto' });
    expect(plan.imagePrompts).toHaveLength(2);
    for (const p of plan.imagePrompts) expect(p).toContain("image 1 alone decides the product's color");
    expect(plan.imagePrompts[0]).toContain('a young woman in casual clothes holds the bottle');
    expect(plan.imagePrompts.join(' ') + plan.videoPrompt).not.toMatch(/hijab/i);
    expect(plan.videoPrompt).toContain('Presenter: a young Indonesian man.');
    expect(plan.videoPrompt).toContain('same single color');
    expect(plan.videoPrompt).toContain('keranjang kuning');
    expect(plan.videoPrompt.length).toBeLessThanOrEqual(MAX_VIDEO_PROMPT_CHARS);
    expect(plan.durationS).toBeGreaterThanOrEqual(8);
    expect(plan.durationS).toBeLessThanOrEqual(15);
  });

  it('produk banyak warna: hanya foto pertama yang jadi acuan', () => {
    const koko = 'Warna : Black, Navy, Sky Blue\nSize : S, M\n\nVarian:\n- Warna: NAVY, BLACK\n- Ukuran: S, M';
    expect(planVideo(script, undefined, koko).photoRefs).toBe(1);
    expect(planVideo(script, undefined, 'Sabun muka pria').photoRefs).toBe(3);
    expect(hasColorVariants('- Warna: Hitam\n- Ukuran: S, M, L')).toBe(false);
    expect(hasColorVariants('Varian:\n- Ukuran: S, M')).toBe(false);
    expect(hasColorVariants('Pilihan warna: hitam dan putih')).toBe(true);
  });

  it('menolak naskah yang belum lengkap', () => {
    expect(() => planVideo({ ...script, hook: ' ' })).toThrow();
  });
});

it('nama font subtitle sama dengan yang tertulis di berkas fontnya', () => {
  const font = readFileSync(new URL('../backend/assets/fonts/Montserrat-800.ttf', import.meta.url));
  const tables = Array.from({ length: font.readUInt16BE(4) }, (_, i) => 12 + 16 * i);
  const name = font.readUInt32BE(tables.find((t) => font.toString('latin1', t, t + 4) === 'name')! + 8);
  const records = Array.from({ length: font.readUInt16BE(name + 2) }, (_, i) => name + 6 + 12 * i);
  const family = records.find((r) => font.readUInt16BE(r) === 3 && font.readUInt16BE(r + 6) === 1)!;
  const at = name + font.readUInt16BE(name + 4) + font.readUInt16BE(family + 10);
  expect(Buffer.from(font.subarray(at, at + font.readUInt16BE(family + 8))).swap16().toString('utf16le')).toBe(SUBTITLE_FONT);
});

describe('hasil pengenal suara', () => {
  it('potongan token digabung jadi kata, tanda baca tidak ikut dihitung, waktunya dikoreksi', () => {
    const words = readTranscript({
      transcription: [
        {
          offsets: { to: 2000 },
          tokens: [
            { text: '[_BEG_]', p: 0.9, t_dtw: -1 },
            { text: ' mur', p: 0.8, t_dtw: 50 },
            { text: 'ah', p: 1, t_dtw: 70 },
            { text: ',', p: 0.1, t_dtw: 90 },
            { text: ' x', p: 0.9, t_dtw: 170 },
            { text: '-ray', p: 0.7, t_dtw: 190 },
          ],
        },
      ],
    });
    expect(words.map((w) => w.word)).toEqual(['murah,', 'x-ray']);
    expect(words[0].start).toBeCloseTo(0.3);
    expect(words[0].end).toBeCloseTo(0.7);
    expect(words[0].probability).toBeCloseTo(0.9);
    expect(words[1].end).toBeCloseTo(2);
  });
});

describe('penyelesaian video', () => {
  it('ucapan lengkap: lolos, dipotong setelah kalimat penutup, bersubtitle', () => {
    const last = 0.3 + all.split(' ').length * 0.32;
    const r = finishVideo({ ...base, transcript: speak(all) });
    expect(r.quality).toMatchObject({ checked: true, passed: true, silent: false, issues: [] });
    expect(r.cutAt).toBeGreaterThan(last);
    expect(r.cutAt).toBeLessThan(last + 1);
    expect(r.seconds).toBeCloseTo(r.cutAt!, 2);
    expect(r.ass).toContain(`Style: TikTok,${SUBTITLE_FONT},`);
    expect(r.ass).toContain('SABUN');
  });

  // Perkiraan akhir kata dari pengenal suara bisa 0,3-0,4 detik terlalu cepat: di video koko (14 Des 2026) videonya
  // dipotong saat presenter masih mengucapkan "sekarang".
  const guess = 0.3 + all.split(' ').length * 0.32;
  const finish = (quiet: [number, number][], extra = {}) => finishVideo({ ...base, transcript: speak(all), quiet, ...extra });

  it('dipotong setelah suaranya benar-benar habis, bukan di perkiraan akhir kata', () => {
    const r = finish([[4, 4.3], [guess + 0.4, 13]]);
    expect(r.voiceEnd).toBeCloseTo(guess + 0.4);
    expect(r.cutAt).toBeCloseTo(guess + 0.9);
    expect(r.quality.passed).toBe(true);
    const lines = r.ass!.trim().split('\n');
    const [m, s] = lines[lines.length - 1].split(',')[2].split(':').slice(1).map(Number);
    expect(m * 60 + s).toBeGreaterThan(guess + 0.4); // subtitle terakhir bertahan sampai suaranya habis
  });

  it('suara latar ramai, hening tidak terukur: sisanya dibuat lebih panjang', () => {
    expect(finish([]).cutAt).toBeCloseTo(guess + 0.9);
  });

  it('suara masih berjalan saat video habis: tidak lolos, dan tidak dipotong lagi', () => {
    const r = finish([[4, 4.3]], { seconds: guess + 0.35 });
    expect(r.cutAt).toBeNull();
    expect(r.quality.issues.join()).toContain('terpotong');
  });

  it('kalimat tambahan setelah penutup: dipotong di jedanya, sebelum kata berikutnya', () => {
    const r = finishVideo({ ...base, seconds: 15, transcript: speak(`${all} terima kasih semuanya`), quiet: [[guess - 0.05, guess + 0.25], [14, 15]] });
    expect(r.cutAt).toBeGreaterThan(guess - 0.05);
    expect(r.cutAt).toBeLessThan(guess + 0.25);
  });

  it('kalimat penutup hilang: tidak lolos dan masalahnya disebutkan', () => {
    const r = finishVideo({ ...base, transcript: speak(`${script.hook} ${script.voiceover}`) });
    expect(r.quality.passed).toBe(false);
    expect(r.quality.issues.length).toBeGreaterThan(0);
  });

  it('presenter diam: ditandai supaya kreditnya dikembalikan', () => {
    const r = finishVideo({ ...base, transcript: { transcription: [] } });
    expect(r.quality).toMatchObject({ checked: true, passed: false, silent: true });
    expect(r.ass).toBeNull();
  });

  it('pengenal suara mati: video tetap jadi, hanya diam di ujungnya yang dibuang', () => {
    expect(finishVideo({ ...base, transcript: null, silenceStart: 10 })).toMatchObject({ cutAt: 10.3, ass: null, quality: { checked: false } });
    expect(finishVideo({ ...base, transcript: null, silenceStart: 12.8 }).cutAt).toBeNull();
    expect(finishVideo({ ...base, transcript: null }).cutAt).toBeNull();
  });
});
