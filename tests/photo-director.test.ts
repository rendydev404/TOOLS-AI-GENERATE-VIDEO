import { describe, expect, it } from 'vitest';
import {
  buildPhotoPack,
  defaultPhotoAnswers,
  defaultShotsFor,
  PHOTO_CATEGORY_ORDER,
  PHOTO_STYLE_ORDER,
  shotsForCategory,
  type PhotoAnswers,
} from '../shared/photo-director';

const BASE: PhotoAnswers = {
  ...defaultPhotoAnswers(),
  product: 'Serum Glow Up 30ml',
  hasPhoto: true,
  productPhotoId: 'foto-1',
};

describe('Foto produk: penyusun prompt', () => {
  it('satu prompt per sudut yang dipilih, urutannya tetap', () => {
    const pack = buildPhotoPack(BASE);
    expect(pack.shots.map((s) => s.id)).toEqual(defaultShotsFor('kemasan'));
    expect(pack.shots.map((s) => s.num)).toEqual(pack.shots.map((_, i) => i + 1));
    for (const s of pack.shots) {
      expect(s.prompt).toContain('"Serum Glow Up 30ml"');
      expect(s.prompt).toContain('attached product photo');
      expect(s.prompt).not.toMatch(/\n/);
    }
  });

  it('tanpa foto: tidak menyebut foto terlampir dan tidak ada langkah unggah', () => {
    const pack = buildPhotoPack({ ...BASE, hasPhoto: false, productPhotoId: undefined });
    expect(pack.shots[0].prompt).not.toContain('attached product photo');
    expect(pack.steps.some((s) => s.id === 'foto-unggah')).toBe(false);
  });

  it('ukuran foto masuk ke prompt dan panduan', () => {
    const pack = buildPhotoPack({ ...BASE, aspect: '16:9' });
    expect(pack.shots[0].prompt).toContain('16:9');
    expect(pack.steps.find((s) => s.id === 'foto-atur')!.substeps.join(' ')).toContain('"16:9"');
  });

  it('fashion: foto dipakai model memakai produk di bagian badan yang benar', () => {
    const pack = buildPhotoPack({
      ...BASE,
      product: 'Hijab Voal Sage',
      category: 'fashion',
      wearSlot: 'hijab',
      model: 'cowok',
      shots: defaultShotsFor('fashion', 'hijab'),
    });
    const model = pack.shots.find((s) => s.id === 'model')!;
    expect(model.prompt).toContain('neatly as their hijab');
    // Hijab selalu dipakai model perempuan, apa pun pilihan model.
    expect(model.prompt).toContain('woman');
    // Manekin tak terlihat hanya untuk baju.
    expect(pack.shots.some((s) => s.id === 'ghost')).toBe(false);
  });

  it('sudut yang tidak cocok dengan kategori dibuang', () => {
    expect(shotsForCategory('kemasan')).not.toContain('model');
    expect(shotsForCategory('fashion', 'atasan')).toContain('ghost');
    const pack = buildPhotoPack({ ...BASE, shots: ['depan', 'model', 'ghost'] });
    expect(pack.shots.map((s) => s.id)).toEqual(['depan']);
  });

  it('semua kombinasi kategori × gaya menghasilkan prompt bersih tanpa kata pemicu filter', () => {
    for (const category of PHOTO_CATEGORY_ORDER) {
      for (const style of PHOTO_STYLE_ORDER) {
        const pack = buildPhotoPack({ ...BASE, category, style, shots: shotsForCategory(category) });
        for (const s of pack.shots) {
          expect(s.prompt.length).toBeGreaterThan(300);
          expect(s.prompt).not.toMatch(/undefined|celebrit/i);
        }
      }
    }
  });
});
