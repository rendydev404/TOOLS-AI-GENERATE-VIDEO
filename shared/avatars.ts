// Avatar untuk alur affiliate: foto orang (bukan deskripsi teks) yang dipakai sebagai acuan wajah di semua adegan.
// Avatar bawaan adalah orang fiktif buatan AI (dibuat pengguna di Gemini dari prompt di docs/avatar-prompts.md),
// file di public/avatars/<id>.webp.
import type { AvatarGender } from './types';

export interface DefaultAvatar {
  id: string;
  name: string;
  gender: AvatarGender;
  /** Keterangan singkat untuk kartu pilihan. */
  tagline: string;
}

export const DEFAULT_AVATARS: DefaultAvatar[] = [
  { id: 'f-sinta', name: 'Sinta', gender: 'female', tagline: '24 th · kasual' },
  { id: 'f-laras', name: 'Laras', gender: 'female', tagline: '23 th · berhijab' },
  { id: 'f-nadia', name: 'Nadia', gender: 'female', tagline: '25 th · chindo' },
  { id: 'f-dewi', name: 'Dewi', gender: 'female', tagline: '28 th · hijab modern' },
  { id: 'f-cindy', name: 'Cindy', gender: 'female', tagline: '30 th · chindo elegan' },
  { id: 'm-raka', name: 'Raka', gender: 'male', tagline: '26 th · kasual' },
  { id: 'm-arjuna', name: 'Arjuna', gender: 'male', tagline: '21 th · mahasiswa' },
  { id: 'm-kevin', name: 'Kevin', gender: 'male', tagline: '24 th · chindo' },
  { id: 'm-fajar', name: 'Fajar', gender: 'male', tagline: '28 th · koko modern' },
  { id: 'm-hendra', name: 'Hendra', gender: 'male', tagline: '32 th · chindo rapi' },
];

/** Foto penuh (768×1376, ±78 KB): disimpan sebagai acuan wajah saat avatar dipilih. */
export const avatarImagePath = (id: string) => `/avatars/${id}.webp`;
/** Gambar kecil (360 px, ±19 KB) untuk kartu pilihan. */
export const avatarThumbPath = (id: string) => `/avatars/${id}-thumb.webp`;

export type AvatarAge = '18-25' | '26-35' | '36-45';
export type AvatarStyle = 'kasual' | 'rapi' | 'sporty';

export interface AvatarBuildOptions {
  gender: AvatarGender;
  age: AvatarAge;
  /** Hanya untuk perempuan. */
  hijab?: boolean;
  style: AvatarStyle;
}

const AGE_EN: Record<AvatarAge, string> = { '18-25': 'early-20s', '26-35': 'around 30-year-old', '36-45': 'around 40-year-old' };
const OUTFIT_EN: Record<AvatarStyle, Record<AvatarGender, string>> = {
  kasual: { female: 'a plain soft-colored casual t-shirt', male: 'a plain casual t-shirt' },
  rapi: { female: 'a neat light blouse', male: 'a neat button-up shirt' },
  sporty: { female: 'a simple sporty zip jacket', male: 'a simple sporty t-shirt' },
};

/**
 * Prompt foto avatar UGC realistis dari pilihan sederhana (tanpa ketik). Gaya foto sama dengan avatar bawaan supaya
 * hasilnya cocok dipakai sebagai acuan wajah: setengah badan, menghadap kamera, cahaya jendela, latar rumah buram.
 */
export function buildAvatarPhotoPrompt(o: AvatarBuildOptions): string {
  const person = o.gender === 'female' ? 'Indonesian woman' : 'Indonesian man';
  const hijab = o.gender === 'female' && o.hijab ? ', wearing a neatly draped plain hijab' : '';
  return (
    'Candid vertical smartphone photo, half-body portrait from the waist up, facing the camera with a relaxed natural smile, ' +
    'in a tidy bright Indonesian home with soft window daylight and a softly blurred background, natural skin texture with fine ' +
    'pores, realistic everyday UGC creator look, sharp focus on the face, no text, no watermark, no logo, an original fictional ' +
    `person. The person: an ${AGE_EN[o.age]} ${person}${hijab}, wearing ${OUTFIT_EN[o.style][o.gender]}.`
  );
}
