// Avatar yang sedang dipakai pengguna (alur Mulai). Fotonya disimpan di IndexedDB lewat lib/photos (sama seperti foto
// avatar di wizard), keterangannya di localStorage supaya langsung terbaca tanpa menunggu.
import { useEffect, useState } from 'react';
import type { AvatarGender } from '@shared/types';
import { savePhoto } from '@/lib/photos';

export type AvatarOrigin = 'default' | 'ai' | 'upload';

export interface CurrentAvatar {
  photoId: string;
  gender: AvatarGender;
  name: string;
  origin: AvatarOrigin;
  /** Id avatar bawaan (mis. 'f-sinta') bila dipilih dari daftar. */
  presetId?: string;
}

const KEY = 'ugc-avatar-current';
const EVENT = 'ugc-avatar-change';

export function getCurrentAvatar(): CurrentAvatar | null {
  try {
    const raw = localStorage.getItem(KEY);
    const v = raw ? (JSON.parse(raw) as CurrentAvatar) : null;
    return v?.photoId ? v : null;
  } catch {
    return null;
  }
}

export function setCurrentAvatar(a: CurrentAvatar | null): void {
  try {
    if (a) localStorage.setItem(KEY, JSON.stringify(a));
    else localStorage.removeItem(KEY);
  } catch {
    /* penyimpanan penuh / mode privat: abaikan */
  }
  window.dispatchEvent(new Event(EVENT));
}

export function useCurrentAvatar(): CurrentAvatar | null {
  const [avatar, setAvatar] = useState<CurrentAvatar | null>(getCurrentAvatar);
  useEffect(() => {
    const sync = () => setAvatar(getCurrentAvatar());
    window.addEventListener(EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);
  return avatar;
}

/** Ambil gambar dari URL (avatar bawaan) atau Blob (hasil AI) lalu simpan sebagai foto di browser. */
export async function storeAvatarImage(src: string | Blob): Promise<string> {
  const blob = typeof src === 'string' ? await fetch(src).then((r) => {
    if (!r.ok) throw new Error('Gambar avatar gagal dimuat. Coba lagi.');
    return r.blob();
  }) : src;
  return savePhoto(new File([blob], 'avatar.jpg', { type: blob.type || 'image/jpeg' }));
}
