import { describe, expect, it } from 'vitest';
import { CAPTION_PRESETS, DEFAULT_CAPTIONS, activeWord, captionCues, captionSpec, captionsFrom, retext } from '../src/lib/editor/captions';
import { clipFrom, newDraft, normalizeDraft, toSpec, type Draft, type MediaRef } from '../src/lib/editor/model';

const SRC = 'clean:omni-0123456789ab';
const isi = [
  { start: 0.2, end: 1.2, words: [{ text: 'Mumpung', start: 0.2, end: 0.7 }, { text: 'lagi', start: 0.7, end: 1.1 }] },
  { start: 2, end: 3, words: [{ text: 'cek', start: 2, end: 2.4 }, { text: 'keranjang', start: 2.4, end: 3 }] },
];
const draf = (): Draft => {
  const d = newDraft();
  const m = { source: SRC, kind: 'video', name: 'Jam', durationS: 6, cutAt: 4, captions: captionsFrom(isi) } as unknown as MediaRef;
  d.media[SRC] = m;
  d.clips.push(clipFrom(m));
  return d;
};
const waktu = (d: Draft) => captionCues(d).map((c) => [c.text, c.start, c.end]);

describe('subtitle di editor', () => {
  it('klip berhenti di titik potong dan subtitle mengikuti ucapannya', () => {
    const d = draf();
    expect(d.clips[0].trimEnd).toBe(4);
    expect(waktu(d)).toEqual([['Mumpung lagi', 0.2, 1.2], ['cek keranjang', 2, 3]]);
    expect(activeWord(captionCues(d)[1], 2.5)).toBe(1);
  });

  it('memotong dan mempercepat klip ikut menggeser subtitle', () => {
    const d = draf();
    Object.assign(d.clips[0], { trimStart: 0.7, speed: 2 });
    expect(waktu(d)).toEqual([['lagi', 0, 0.25], ['cek keranjang', 0.65, 1.15]]);
  });

  it('klip yang dibelah tidak menggandakan subtitle', () => {
    const d = draf();
    d.clips = [{ ...d.clips[0], trimEnd: 2.4 }, { ...d.clips[0], id: 'b', trimStart: 2.4 }];
    expect(waktu(d)).toEqual([['Mumpung lagi', 0.2, 1.2], ['cek keranjang', 2, 3]]);
  });

  it('ganti teks: jumlah kata sama waktunya tetap, kalau beda dibagi ulang, kosong hilang', () => {
    const [a] = captionsFrom(isi);
    expect(retext(a, 'Selagi masih').words.map((w) => w.start)).toEqual([0.2, 0.7]);
    const tiga = retext(a, 'satu dua tiga').words;
    expect([tiga.length, tiga[0].start, tiga[2].end]).toEqual([3, 0.2, 1.2]);
    const d = draf();
    d.media[SRC].captions![0] = retext(d.media[SRC].captions![0], '  ');
    expect(waktu(d)).toHaveLength(1);
  });

  it('gaya masuk ke ekspor, dan bisa dimatikan', () => {
    const d = draf();
    const spec = toSpec(d) as { captions: { items: Array<{ text: string }>; mode: string } };
    expect(spec.captions.items[0].text).toBe('MUMPUNG LAGI');
    for (const p of CAPTION_PRESETS) {
      const s = captionSpec({ ...d, captions: { ...d.captions, ...p.look } }, 4)!;
      expect([s.mode, s.font, s.box]).toEqual([p.look.mode, p.look.font, p.look.box]);
    }
    d.captions.on = false;
    expect(toSpec(d)).not.toHaveProperty('captions.items');
  });

  it('draf lama tanpa subtitle tetap terbuka', () => {
    const { captions: _, ...lama } = newDraft();
    expect(normalizeDraft(lama as Draft)?.captions).toEqual(DEFAULT_CAPTIONS);
  });
});
