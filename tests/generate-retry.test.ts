// Regresi 2026-12-09: server menjawab 429 "Masih ada video yang diproses" dan halaman Generate langsung menandai
// adegan gagal ("3 langkah gagal"). 429 dari /generate/video & /generate/image aman diulang, jadi harus ditunggu.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GenerateError, submitVideoJob, withBusyRetry } from '@/lib/generate';

const busy = () => new GenerateError('Masih ada video yang diproses. Tunggu salah satu selesai dulu.', 429, true);

afterEach(() => vi.unstubAllGlobals());

describe('withBusyRetry', () => {
  it('menunggu lalu mengirim ulang saat server sibuk (429)', async () => {
    const send = vi.fn().mockRejectedValueOnce(busy()).mockRejectedValueOnce(busy()).mockResolvedValue('ok');
    const waits: string[] = [];
    await expect(withBusyRetry(send, { baseDelayMs: 1, onWait: (m) => waits.push(m) })).resolves.toBe('ok');
    expect(send).toHaveBeenCalledTimes(3);
    expect(waits).toHaveLength(2);
  });

  it('tidak mengulang error lain (mis. kredit habis), supaya tidak terkirim dua kali', async () => {
    const noCredits = new GenerateError('Kredit habis', 402, false, 'no_credits');
    const send = vi.fn().mockRejectedValue(noCredits);
    await expect(withBusyRetry(send, { baseDelayMs: 1 })).rejects.toBe(noCredits);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('tidak mengulang koneksi putus saat kirim (job bisa saja sudah dibuat)', async () => {
    const offline = new GenerateError('Koneksi terputus.', 0, true);
    const send = vi.fn().mockRejectedValue(offline);
    await expect(withBusyRetry(send, { baseDelayMs: 1 })).rejects.toBe(offline);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('menyerah setelah batas tunggu dan melempar error 429 terakhir', async () => {
    const send = vi.fn().mockRejectedValue(busy());
    await expect(withBusyRetry(send, { baseDelayMs: 5, maxWaitMs: 20 })).rejects.toMatchObject({ status: 429 });
    expect(send.mock.calls.length).toBeGreaterThan(1);
  });

  it('bisa dibatalkan saat menunggu', async () => {
    const ctrl = new AbortController();
    const send = vi.fn().mockRejectedValue(busy());
    const p = withBusyRetry(send, { baseDelayMs: 10_000, signal: ctrl.signal });
    setTimeout(() => ctrl.abort(), 5);
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('jawaban 429 asli dari /generate/video dikenali sebagai sibuk', async () => {
    let calls = 0;
    vi.stubGlobal('fetch', async () => {
      calls += 1;
      if (calls === 1) return new Response(JSON.stringify({ ok: false, error: 'Masih ada video yang diproses.', retryable: true }), { status: 429 });
      return new Response(JSON.stringify({ ok: true, job: { jobId: 'abc123', engine: 'omni', estSeconds: 60, creditCost: 1 }, credits: {} }), { status: 200 });
    });
    const job = await withBusyRetry(
      () => submitVideoJob({ engine: 'omni', mode: 't2v', prompt: 'x', aspect: '9:16', durationS: 5, resolution: 720, media: [] }),
      { baseDelayMs: 1 }
    );
    expect(job.jobId).toBe('abc123');
    expect(calls).toBe(2);
  });
});
