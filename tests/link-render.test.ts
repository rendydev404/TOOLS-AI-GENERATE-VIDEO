import { describe, expect, it } from 'vitest';
import { readTranscript } from '../shared/link/transcript';
import { finishVideo, planVideo } from '../shared/link/video-job';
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
  it('paling banyak 2 foto, aturan pakaian ikut, prompt tidak melewati batas', () => {
    const plan = planVideo(script, { voice: 'auto' });
    expect(plan.imagePrompts).toHaveLength(2);
    expect(plan.imagePrompts[0]).toContain('hijab');
    expect(plan.videoPrompt).toContain('keranjang kuning');
    expect(plan.videoPrompt.length).toBeLessThanOrEqual(MAX_VIDEO_PROMPT_CHARS);
    expect(plan.durationS).toBeGreaterThanOrEqual(8);
    expect(plan.durationS).toBeLessThanOrEqual(15);
  });

  it('menolak naskah yang belum lengkap', () => {
    expect(() => planVideo({ ...script, hook: ' ' })).toThrow();
  });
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
    expect(r.ass).toContain('Montserrat Thin');
    expect(r.ass).toContain('SABUN');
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
