import { describe, expect, it } from 'vitest';
import { generateOfflinePack, swapPackCharacter, WEAR_SLOT_ORDER } from '../shared/director';
import { getAllTemplates, getTemplateById } from '../shared/templates';
import type { Answers } from '../shared/types';

const AFF: Answers = {
  contentMode: 'marketing',
  sellingStyle: 'soft',
  product: 'Kaos Oversize Senja',
  hasPhoto: true,
  productPhotoId: 'foto-produk-1',
  advantages: ['Bahan adem', 'Sablon awet'],
  cta: 'Link di bio ya',
  videoStyle: 'real-ugc',
  hookStyle: 'rahasia-pov',
  vibe: 'minimalis',
  music: 'santai',
  cast: 'person',
  characterId: 'sinta',
  voice: 'dialog',
  durationS: 20,
  aspect: '9:16',
  quality: 'seimbang',
};

const tpl = getTemplateById('ugc-affiliate')!;

describe('Affiliate: produk dipakai & foto avatar', () => {
  it('produk dipakai: prompt adegan memakai, bukan memegang, dan baju karakter diganti produk', () => {
    const pack = generateOfflinePack(tpl, { ...AFF, productUse: 'wear', wearSlot: 'atasan' });
    expect(pack.bible.wearLock).toContain('WEARING "Kaos Oversize Senja"');
    expect(pack.bible.productPhotoLock).toBeUndefined();
    for (const sc of pack.scenes) {
      expect(sc.prompt).toContain('WORN PRODUCT');
      expect(sc.prompt).not.toMatch(/holds or uses it naturally/);
      expect(sc.actionEn).not.toMatch(/\bholding Kaos Oversize Senja\b/);
    }
    const ch = pack.assets.find((a) => a.id === 'character')!;
    expect(ch.name).toBe('Gambar Sinta Memakai Produk');
    expect(ch.prompt).toContain('wearing "Kaos Oversize Senja" from the attached product photo');
  });

  it('produk dipakai: panduan unggah foto produk dulu, lalu gambar memakai produk dengan foto produk sebagai bahan', () => {
    const pack = generateOfflinePack(tpl, { ...AFF, productUse: 'wear', wearSlot: 'alas-kaki' });
    const ids = pack.steps.map((s) => s.id);
    expect(ids.indexOf('step-asset-upload')).toBeLessThan(ids.indexOf('step-asset-character'));
    const upload = pack.steps.find((s) => s.id === 'step-asset-upload')!;
    expect(upload.photos).toEqual(['product']);
    const gen = pack.steps.find((s) => s.id === 'step-asset-character')!;
    expect(gen.substeps.join(' ')).toContain('pilih foto produk');
    expect(gen.prompt).toContain('full-body');
    const scene = pack.steps.find((s) => s.phase === 'scene')!;
    expect(scene.substeps.join(' ')).toContain('"Gambar Sinta Memakai Produk" dan foto produk');
  });

  it('foto avatar tanpa produk dipakai: 1 langkah unggah 2 foto, tanpa membuat gambar karakter', () => {
    const pack = generateOfflinePack(tpl, {
      ...AFF,
      avatarSource: 'photo',
      avatarPhotoId: 'foto-avatar-1',
      avatarGender: 'male',
    });
    expect(pack.bible.avatarFromPhoto).toBe(true);
    expect(pack.bible.characterVoiceLock).toContain('male');
    const upload = pack.steps.find((s) => s.id === 'step-asset-upload')!;
    expect(upload.title).toBe('Unggah 2 Foto: Avatar & Produk');
    expect(upload.photos).toEqual(['avatar', 'product']);
    expect(pack.steps.some((s) => s.id === 'step-asset-character')).toBe(false);
    const scene = pack.steps.find((s) => s.phase === 'scene')!;
    expect(scene.substeps.join(' ')).toContain('foto avatar dan foto produk');
    expect(scene.prompt).toContain('attached person reference photo');
  });

  it('foto avatar + produk dipakai: gambar avatar memakai produk dibuat dari 2 foto', () => {
    const pack = generateOfflinePack(tpl, {
      ...AFF,
      productUse: 'wear',
      wearSlot: 'hijab',
      avatarSource: 'photo',
      avatarPhotoId: 'foto-avatar-1',
    });
    const gen = pack.steps.find((s) => s.id === 'step-asset-character')!;
    expect(gen.title).toBe('Buat Gambar Avatar Memakai Produk (Gratis)');
    expect(gen.substeps.join(' ')).toContain('pilih foto avatar dan foto produk');
    expect(gen.prompt).toContain('attached person photo');
  });

  it('foto avatar dipilih tapi belum diunggah: kembali ke karakter jadi', () => {
    const pack = generateOfflinePack(tpl, { ...AFF, avatarSource: 'photo', avatarPhotoId: undefined });
    expect(pack.bible.avatarFromPhoto).toBeUndefined();
    expect(pack.bible.characterName).toBe('Sinta');
  });

  it('semua bagian badan & semua template iklan berorang tetap menghasilkan prompt memakai', () => {
    const tpls = getAllTemplates().filter((t) => t.mode === 'marketing' && t.cast === 'person');
    for (const t of tpls) {
      for (const slot of WEAR_SLOT_ORDER) {
        const pack = generateOfflinePack(t, {
          ...AFF,
          sellingStyle: t.sellingStyle,
          productUse: 'wear',
          wearSlot: slot,
          durationS: 30,
        });
        expect(pack.bible.wearLock).toBeTruthy();
        for (const sc of pack.scenes) expect(sc.prompt.length).toBeLessThan(6000);
      }
    }
  });

  it('iklan ala TV dan konten biasa mengabaikan mode dipakai', () => {
    const cine = generateOfflinePack(getTemplateById('iklan-sinematik-produk')!, {
      ...AFF,
      sellingStyle: 'sinematik',
      productUse: 'wear',
    });
    expect(cine.bible.wearLock).toBeUndefined();
    const creator = generateOfflinePack(getTemplateById('storytelling-konten')!, {
      ...AFF,
      contentMode: 'creator',
      sellingStyle: undefined,
      productUse: 'wear',
    });
    expect(creator.bible.wearLock).toBeUndefined();
  });

  it('ganti karakter di proyek memakai produk tetap membuat gambar memakai produk', () => {
    const a: Answers = { ...AFF, productUse: 'wear', wearSlot: 'atasan', avatarSource: 'photo', avatarPhotoId: 'x' };
    const pack = generateOfflinePack(tpl, a);
    const res = swapPackCharacter(pack, a, { mode: 'preset', presetId: 'raka' });
    const ch = res.pack.assets.find((x) => x.id === 'character')!;
    expect(ch.name).toBe('Gambar Raka Memakai Produk');
    expect(res.pack.bible.avatarFromPhoto).toBeUndefined();
    expect(res.answers.avatarSource).toBe('preset');
  });
});

describe('Affiliate: baju bawaan karakter', () => {
  it('karakter jadi tidak memakai baju bawaannya saat iklan atasan, tetapi tetap saat iklan topi', () => {
    const shirt = generateOfflinePack(tpl, { ...AFF, characterId: 'raka', productUse: 'wear', wearSlot: 'atasan' });
    expect(shirt.bible.characterLock).not.toContain('overshirt');
    expect(shirt.bible.characterLock).toContain('short neat tapered black hair');
    const hat = generateOfflinePack(tpl, { ...AFF, characterId: 'raka', productUse: 'wear', wearSlot: 'topi' });
    expect(hat.bible.characterLock).toContain('overshirt');
  });
});
