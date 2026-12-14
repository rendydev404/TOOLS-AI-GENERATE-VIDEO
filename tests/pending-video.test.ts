import { beforeEach, expect, it, vi } from 'vitest';
import { clearPendingVideo, isVideoStart, readPendingVideo, savePendingVideo } from '../src/lib/pendingVideo';

const LINK = '/buat?link=https%3A%2F%2Fvt.tokopedia.com%2Ft%2Fabc%2F';

beforeEach(() => {
  const data = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  });
  vi.useRealTimers();
});

it('hanya pembuka video dari landing page yang dianggap sah', () => {
  expect([LINK, '/buat?cara=foto'].every(isVideoStart)).toBe(true);
  for (const p of [null, '', '/buat', '/buat?link=', '/buat?cara=manual', '//jahat.com/buat?link=x', 'https://jahat.com/buat?link=x', '/mulai'])
    expect(isVideoStart(p)).toBe(false);
});

it('tersimpan sampai dipakai, hilang setelah 24 jam, dan isi yang rusak diabaikan', () => {
  expect(readPendingVideo()).toBeNull();
  savePendingVideo(LINK);
  expect(readPendingVideo()).toBe(LINK);
  vi.useFakeTimers({ now: Date.now() + 25 * 3600_000 });
  expect(readPendingVideo()).toBeNull();
  vi.useRealTimers();
  clearPendingVideo();
  expect(readPendingVideo()).toBeNull();
  for (const isi of ['rusak', 'null', JSON.stringify({ path: 'https://jahat.com', at: Date.now() })]) {
    localStorage.setItem('vj.lanjut', isi);
    expect(readPendingVideo()).toBeNull();
  }
});
