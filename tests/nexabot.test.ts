// Aturan validasi permintaan generate (sama persis dengan backend/src/nexabot.rs; panggilan HTTP diuji di Rust).
import { describe, expect, it } from 'vitest';
import { parseImageRequest, parseVideoRequest, toUpstreamVideoBody, type VideoRequest } from '../shared/nexabot';

const IMG = 'data:image/jpeg;base64,/9j/4AAQ';

const omniReq = (over: Partial<VideoRequest> = {}): VideoRequest => ({
  engine: 'omni',
  mode: 't2v',
  prompt: 'a cup of coffee',
  aspect: '9:16',
  durationS: 8,
  resolution: 720,
  media: [],
  ...over,
});

describe('Nexabot: validasi permintaan video', () => {
  it('menerima permintaan yang benar', () => {
    const r = parseVideoRequest({ mode: 'i2v', prompt: ' kopi ', aspect: '9:16', durationS: 6, media: [IMG, IMG] });
    expect(r).toMatchObject({ engine: 'omni', mode: 'i2v', prompt: 'kopi', resolution: 720 });
  });

  it('menolak nilai yang akan diabaikan diam-diam oleh Nexabot (tetap ditagih)', () => {
    expect(parseVideoRequest({ mode: 't2v', prompt: 'a', aspect: '9:16', durationS: 8, resolution: 999 })).toBeTypeOf('string');
    expect(parseVideoRequest({ mode: 't2v', prompt: 'a', aspect: '4:3', durationS: 8 })).toBeTypeOf('string');
    expect(parseVideoRequest({ mode: 't2v', prompt: 'a', aspect: '9:16', durationS: 16 })).toBeTypeOf('string');
    expect(parseVideoRequest({ mode: 't2v', prompt: 'a', aspect: '9:16', durationS: 7.5 })).toBeTypeOf('string');
    expect(parseVideoRequest({ engine: 'sora', mode: 't2v', prompt: 'a', aspect: '9:16', durationS: 8 })).toBeTypeOf('string');
  });

  it('jumlah foto acuan sesuai jenis video', () => {
    const base = { prompt: 'a', aspect: '9:16', durationS: 8 };
    expect(parseVideoRequest({ ...base, mode: 'sfv', media: [] })).toBeTypeOf('string');
    expect(parseVideoRequest({ ...base, mode: 'sfv', media: [IMG, IMG] })).toBeTypeOf('string');
    expect(parseVideoRequest({ ...base, mode: 't2v', media: [IMG] })).toBeTypeOf('string');
    expect(parseVideoRequest({ ...base, mode: 'i2v', media: Array(6).fill(IMG) })).toBeTypeOf('string');
    expect(parseVideoRequest({ ...base, mode: 'i2v', media: ['data:image/gif;base64,R0lG'] })).toBeTypeOf('string');
  });

  it('aturan Veo: prompt ≤ 1500, durasi t2v 4/6/8, tanpa sfv, i2v selalu 8 detik', () => {
    const base = { engine: 'veo', aspect: '16:9' };
    expect(parseVideoRequest({ ...base, mode: 't2v', prompt: 'x'.repeat(1501), durationS: 8 })).toBeTypeOf('string');
    expect(parseVideoRequest({ ...base, mode: 't2v', prompt: 'a', durationS: 5 })).toBeTypeOf('string');
    expect(parseVideoRequest({ ...base, mode: 'sfv', prompt: 'a', durationS: 8, media: [IMG] })).toBeTypeOf('string');
    expect(parseVideoRequest({ ...base, mode: 'i2v', prompt: 'a', durationS: 3, media: [IMG] })).toMatchObject({ durationS: 8 });
  });

  it('body ke Nexabot memakai format yang didokumentasikan', () => {
    expect(toUpstreamVideoBody(omniReq())).toEqual({ model: 'omni_flash', mode: 't2v', prompt: 'a cup of coffee', ratio: 2, resolution: 720, duration: 8 });
  });
});

describe('Nexabot: validasi permintaan foto', () => {
  it('cek prompt, ukuran, dan foto acuan', () => {
    expect(parseImageRequest({ prompt: 'a' })).toMatchObject({ aspect: 'auto', images: [] });
    expect(parseImageRequest({ prompt: 'a', aspect: '3:4' })).toBeTypeOf('string');
    expect(parseImageRequest({ prompt: 'x'.repeat(4001) })).toBeTypeOf('string');
    expect(parseImageRequest({ prompt: 'a', images: Array(11).fill(IMG) })).toBeTypeOf('string');
  });
});
