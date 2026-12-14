// Foto avatar & produk milik pengguna, disimpan di browser ini saja (IndexedDB), tidak diunggah ke server.
// Dipakai untuk pratinjau di wizard dan tombol "Unduh foto" di panduan, supaya foto yang sama diunggah lagi ke Google Flow.
import { useEffect, useState } from 'react';
import { compressImage } from '@/lib/image';

const DB_NAME = 'ugc_photos';
const STORE = 'photos';

let dbPromise: Promise<IDBDatabase> | null = null;
function openDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        dbPromise = null;
        reject(req.error);
      };
    });
  }
  return dbPromise;
}

function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const req = fn(db.transaction(STORE, mode).objectStore(STORE));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      })
  );
}

export async function savePhoto(file: File): Promise<string> {
  const blob = await compressImage(file);
  const id = `foto-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  await run('readwrite', (s) => s.put(blob, id));
  return id;
}

export function loadPhoto(id: string): Promise<Blob | null> {
  return run<Blob | undefined>('readonly', (s) => s.get(id) as IDBRequest<Blob | undefined>)
    .then((b) => b ?? null)
    .catch(() => null);
}

export function deletePhoto(id: string): Promise<void> {
  return run('readwrite', (s) => s.delete(id)).then(() => undefined).catch(() => undefined);
}

/** URL pratinjau untuk foto tersimpan. undefined = sedang dimuat, null = tidak ada di browser ini. */
export function usePhotoUrl(id?: string): string | null | undefined {
  const [url, setUrl] = useState<string | null | undefined>(id ? undefined : null);
  useEffect(() => {
    if (!id) {
      setUrl(null);
      return;
    }
    let objectUrl: string | null = null;
    let alive = true;
    setUrl(undefined);
    loadPhoto(id).then((blob) => {
      if (!alive) return;
      if (!blob) return setUrl(null);
      objectUrl = URL.createObjectURL(blob);
      setUrl(objectUrl);
    });
    return () => {
      alive = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [id]);
  return url;
}

/** Simpan foto ke perangkat (HP/laptop) dengan nama yang mudah dicari di galeri. */
export function downloadPhoto(url: string, fileName: string): void {
  const a = document.createElement('a');
  a.href = url;
  a.download = /\.(jpe?g|png|webp)$/i.test(fileName) ? fileName : `${fileName}.jpg`;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export function photoFileName(label: string): string {
  const slug = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);
  return `${slug || 'foto'}.jpg`;
}

/** Salin foto tersimpan ke id baru, supaya Ganti/Hapus di satu halaman tidak menghapus foto di halaman lain. */
export async function copyPhoto(id: string): Promise<string | undefined> {
  const blob = await loadPhoto(id);
  if (!blob) return undefined;
  const next = `foto-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  await run('readwrite', (s) => s.put(blob, next));
  return next;
}

/** Simpan gambar hasil generate apa adanya (tanpa dikompres ulang). */
export async function saveBlob(blob: Blob): Promise<string> {
  const id = `foto-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  await run('readwrite', (s) => s.put(blob, id));
  return id;
}
