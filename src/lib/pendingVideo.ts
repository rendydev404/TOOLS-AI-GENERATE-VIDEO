// Pengunjung landing page yang menempel link produk biasanya belum punya akun atau paket. Tujuannya (/buat?link=... atau
// /buat?cara=foto) disimpan di browser supaya tidak hilang selama daftar, masuk lewat Google, dan membayar.
const KEY = 'vj.lanjut';
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

export const isVideoStart = (path: string | null): path is string => /^\/buat\?(link=.|cara=foto$)/.test(path ?? '');

export function savePendingVideo(path: string) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ path, at: Date.now() }));
  } catch {
    /* penyimpanan diblokir: pengguna menempel ulang linknya */
  }
}

export function readPendingVideo(): string | null {
  try {
    const { path, at } = JSON.parse(localStorage.getItem(KEY) ?? '{}') as { path?: string; at?: number };
    return isVideoStart(path ?? null) && Date.now() - (at ?? 0) < MAX_AGE_MS ? path! : null;
  } catch {
    return null;
  }
}

export function clearPendingVideo() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* tidak ada yang tersimpan */
  }
}
