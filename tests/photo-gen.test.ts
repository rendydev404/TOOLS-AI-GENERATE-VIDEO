import { describe, expect, it } from 'vitest';
import {
  createPhotoGenLimiter,
  generateProductPhoto,
  parsePhotoGenRequest,
  photoGenConfigFromEnv,
  PhotoGenError,
} from '../shared/photo-gen';

const ON = photoGenConfigFromEnv({ PHOTO_GEN_API_KEY: 'k-test', PHOTO_GEN_BASE_URL: 'https://ai.test/v1beta/' });

function fakeFetch(status: number, body: unknown, seen?: { url?: string; init?: RequestInit }) {
  return (async (url: string, init: RequestInit) => {
    if (seen) Object.assign(seen, { url, init });
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  }) as unknown as typeof fetch;
}

describe('Generate foto: konfigurasi', () => {
  it('terkunci selama PHOTO_GEN_API_KEY kosong', () => {
    expect(photoGenConfigFromEnv({}).enabled).toBe(false);
    expect(photoGenConfigFromEnv({ PHOTO_GEN_API_KEY: '  ' }).enabled).toBe(false);
    expect(ON.enabled).toBe(true);
    expect(ON.model).toBe('gemini-2.5-flash-image');
  });

  it('generate saat terkunci ditolak tanpa memanggil API', async () => {
    let called = false;
    const f = (async () => {
      called = true;
      return new Response('{}');
    }) as unknown as typeof fetch;
    await expect(generateProductPhoto(photoGenConfigFromEnv({}), { prompt: 'x', aspect: '1:1' }, f)).rejects.toThrow(
      PhotoGenError
    );
    expect(called).toBe(false);
  });
});

describe('Generate foto: validasi permintaan', () => {
  it('menolak isi yang salah', () => {
    expect(parsePhotoGenRequest(null)).toBeTypeOf('string');
    expect(parsePhotoGenRequest({ prompt: '', aspect: '1:1' })).toBeTypeOf('string');
    expect(parsePhotoGenRequest({ prompt: 'a', aspect: '2:1' })).toBeTypeOf('string');
    expect(parsePhotoGenRequest({ prompt: 'a', aspect: '1:1', image: { mime: 'image/gif', base64: 'AA==' } })).toBeTypeOf(
      'string'
    );
    expect(parsePhotoGenRequest({ prompt: 'a', aspect: '1:1', image: { mime: 'image/jpeg', base64: '<script>' } })).toBeTypeOf(
      'string'
    );
  });

  it('menerima prompt + foto produk', () => {
    const r = parsePhotoGenRequest({ prompt: ' foto ', aspect: '3:4', image: { mime: 'image/jpeg', base64: 'QUJD' } });
    expect(r).toEqual({ prompt: 'foto', aspect: '3:4', image: { mime: 'image/jpeg', base64: 'QUJD' } });
  });
});

describe('Generate foto: panggilan API', () => {
  it('mengirim foto + prompt + ukuran, lalu mengambil gambar dari jawaban', async () => {
    const seen: { url?: string; init?: RequestInit } = {};
    const out = await generateProductPhoto(
      ON,
      { prompt: 'studio shot', aspect: '9:16', image: { mime: 'image/jpeg', base64: 'QUJD' } },
      fakeFetch(200, { candidates: [{ content: { parts: [{ text: 'ok' }, { inlineData: { mimeType: 'image/png', data: 'UE5H' } }] } }] }, seen)
    );
    expect(out).toEqual({ mime: 'image/png', base64: 'UE5H' });
    expect(seen.url).toBe('https://ai.test/v1beta/models/gemini-2.5-flash-image:generateContent');
    expect((seen.init!.headers as Record<string, string>)['x-goog-api-key']).toBe('k-test');
    const sent = JSON.parse(String(seen.init!.body));
    expect(sent.generationConfig.imageConfig.aspectRatio).toBe('9:16');
    expect(sent.contents[0].parts[0].inlineData.data).toBe('QUJD');
    expect(sent.contents[0].parts[1].text).toBe('studio shot');
  });

  it('pesan jelas saat ditolak filter, penuh, atau tanpa gambar', async () => {
    const req = { prompt: 'x', aspect: '1:1' as const };
    await expect(generateProductPhoto(ON, req, fakeFetch(200, { promptFeedback: { blockReason: 'SAFETY' } }))).rejects.toMatchObject({
      status: 422,
    });
    await expect(generateProductPhoto(ON, req, fakeFetch(429, {}))).rejects.toMatchObject({ status: 429 });
    await expect(generateProductPhoto(ON, req, fakeFetch(200, { candidates: [{ content: { parts: [] } }] }))).rejects.toMatchObject({
      status: 502,
    });
  });
});

describe('Generate foto: batas pemakaian', () => {
  it('batas per menit dan per hari, jatah dikembalikan bila gagal', () => {
    const lim = createPhotoGenLimiter(2, 3);
    const t = Date.UTC(2026, 11, 7, 3, 0, 0);
    expect(lim.take('u', t)).toBeNull();
    expect(lim.take('u', t + 1)).toBeNull();
    expect(lim.take('u', t + 2)).toMatch(/Tunggu/);
    expect(lim.take('u', t + 61_000)).toBeNull();
    expect(lim.take('u', t + 122_000)).toMatch(/per hari/);
    lim.refund('u');
    expect(lim.remaining('u', t + 122_000)).toBe(1);
    expect(lim.take('lain', t)).toBeNull();
  });
});
