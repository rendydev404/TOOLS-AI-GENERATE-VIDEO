import { describe, expect, it } from 'vitest';
import { generateOfflinePack, MAX_TRYON_EXTRAS, normalizeAnswers } from '../shared/director';
import { finishEnrich } from '../shared/llm-director';
import { getTemplateById } from '../shared/templates';
import { buildVideoGenerationPlan, GEN_PROMPT_MAX, nextRunnableTasks } from '../shared/generate-plan';
import { parseVideoRequest } from '../shared/nexabot';
import type { Answers } from '../shared/types';

const BASE: Answers = {
  contentMode: 'marketing',
  sellingStyle: 'soft',
  product: 'Kaos Oversize Senja',
  hasPhoto: true,
  productPhotoId: 'foto-1',
  wearSlot: 'atasan',
  advantages: ['Bahan adem', 'Sablon awet'],
  cta: 'Cek keranjang kuning',
  videoStyle: 'real-ugc',
  vibe: 'minimalis',
  music: 'santai',
  cast: 'person',
  characterId: 'sinta',
  voice: 'dialog',
  durationS: 20,
  aspect: '9:16',
  quality: 'seimbang',
};

const outfitCheck = getTemplateById('tryon-outfit-check')!;
const haul = getTemplateById('tryon-haul')!;

const HAUL: Answers = {
  ...BASE,
  tryOnExtras: [
    { product: 'Celana Kulot Linen', wearSlot: 'bawahan', photoId: 'foto-2', note: 'jatuh dan nggak nerawang' },
    { product: 'Dress Midi Bunga', wearSlot: 'terusan', photoId: 'foto-3' },
    { product: 'Sneakers Putih Klasik', wearSlot: 'alas-kaki' },
  ],
};

describe('Outfit Check', () => {
  it('produk selalu dipakai, pembuka mirror selfie OOTD (bukan jurus hook umum)', () => {
    // Walau pengguna memilih "dipegang", template try-on memaksa produk dipakai.
    const pack = generateOfflinePack(outfitCheck, { ...BASE, productUse: 'hold' });
    expect(pack.bible.wearLock).toContain('WEARING "Kaos Oversize Senja"');
    expect(pack.scenes.map((s) => s.role)).toEqual(['ootd_mirror', 'fullbody_spin', 'detail_closeup', 'mirror_cta']);
    expect(pack.scenes[0].label).toBe('Mirror Selfie OOTD');
    expect(pack.scenes[0].actionEn).toMatch(/mirror selfie/);
    expect(pack.scenes[0].dialogue).toMatch(/^Outfit check hari ini!/);
    for (const sc of pack.scenes) {
      expect(sc.prompt).toContain('WORN PRODUCT');
      expect(sc.wearItem).toBeUndefined();
      expect(sc.assets.sort()).toEqual(['character', 'product']);
    }
    expect(pack.assets.find((a) => a.id === 'character')!.name).toBe('Gambar Sinta Memakai Produk');
  });

  it('produk tambahan haul diabaikan di Outfit Check (1 produk per look)', () => {
    const pack = generateOfflinePack(outfitCheck, HAUL);
    expect(pack.assets.map((a) => a.id).sort()).toEqual(['character', 'product']);
  });
});

describe('Try-On Haul', () => {
  it('satu adegan per produk: pembuka = produk 1, ganti outfit per produk, penutup = produk terakhir', () => {
    const pack = generateOfflinePack(haul, HAUL);
    expect(pack.scenes.map((s) => s.role)).toEqual(['haul_hook', 'haul_try', 'haul_try', 'haul_try', 'haul_cta']);
    expect(pack.scenes.map((s) => s.wearItem?.n)).toEqual([1, 2, 3, 4, 4]);
    expect(pack.scenes[1].label).toBe('Outfit 2: Celana Kulot Linen');
    expect(pack.scenes[0].dialogue).toContain('empat outfit');
    expect(pack.scenes[1].dialogue).toContain('Jatuh dan nggak nerawang');
    expect(pack.scenes[4].dialogue).toContain('Cek keranjang kuning');
    // Transisi & framing bergantian.
    expect(pack.scenes[1].actionEn).toMatch(/finger snap/);
    expect(pack.scenes[2].actionEn).toMatch(/covering the lens/);
    expect(pack.scenes[1].shot).toMatch(/propped/);
    expect(pack.scenes[2].shot).toMatch(/mirror selfie/);
  });

  it('prompt tiap adegan hanya mengunci produk adegannya sendiri', () => {
    const pack = generateOfflinePack(haul, HAUL);
    const names = ['Kaos Oversize Senja', 'Celana Kulot Linen', 'Dress Midi Bunga', 'Sneakers Putih Klasik'];
    for (const sc of pack.scenes) {
      const own = names[sc.wearItem!.n - 1];
      expect(sc.prompt).toContain(`WEARING "${own}"`);
      for (const other of names.filter((x) => x !== own)) expect(sc.prompt).not.toContain(`WEARING "${other}"`);
    }
  });

  it('aset per produk: gambar orang memakai produk ke-n + foto produk ke-n', () => {
    const pack = generateOfflinePack(haul, HAUL);
    expect(pack.assets.map((a) => a.id)).toEqual([
      'character', 'product', 'character-2', 'product-2', 'character-3', 'product-3', 'character-4', 'product-4',
    ]);
    expect(pack.assets.find((a) => a.id === 'product-2')!.upload).toBe(true);
    expect(pack.assets.find((a) => a.id === 'product-4')!.upload).toBe(false); // tanpa foto -> dibuat AI
    expect(pack.assets.find((a) => a.id === 'character-3')!.prompt).toContain('Dress Midi Bunga');
    expect(pack.scenes[2].assets).toEqual(['product-3', 'character-3']);
  });

  it('maksimal 4 produk, item tanpa nama dibuang', () => {
    const a = normalizeAnswers({
      ...HAUL,
      productUse: 'wear',
      tryOnExtras: [...HAUL.tryOnExtras!, { product: 'Topi', wearSlot: 'topi' }, { product: '  ', wearSlot: 'tas' }],
    });
    expect(a.tryOnExtras!.length).toBe(MAX_TRYON_EXTRAS);
    expect(normalizeAnswers({ ...HAUL, productUse: 'hold' }).tryOnExtras).toBeUndefined();
  });

  it('rencana generate: tiap adegan memakai gambar & foto produknya sendiri, prompt ringkas menyebut produk itu', () => {
    const pack = generateOfflinePack(haul, HAUL);
    const plan = buildVideoGenerationPlan(pack, HAUL);
    const look3 = plan.assets.find((t) => t.assetId === 'character-3')!;
    expect(look3).toMatchObject({ source: 'generate', aspect: '9:16', refs: ['product-3'] });
    expect(plan.assets.find((t) => t.assetId === 'character-4')!.refs).toEqual([]); // produk 4 tanpa foto
    expect(plan.assets.find((t) => t.assetId === 'product-2')).toMatchObject({ source: 'user-photo', userPhoto: 'product-2' });
    expect(plan.missingPhotos).toEqual([]);

    const s3 = plan.scenes[2];
    expect(s3.mode).toBe('i2v');
    expect(s3.ingredientTaskIds).toEqual(['asset:character-3', 'asset:product-3']);
    expect(s3.prompt.length).toBeLessThanOrEqual(GEN_PROMPT_MAX);
    expect(s3.prompt).toContain('person from image 1');
    expect(s3.prompt).toContain('wears the product from image 2');
    expect(s3.prompt).toContain('Dress Midi Bunga'.split(' ')[0]); // aksi menyebut produk adegan ini
    for (const s of plan.scenes) {
      const req = parseVideoRequest({ ...s, media: Array(s.ingredientTaskIds.length).fill('data:image/jpeg;base64,/9j/4AAQ') });
      expect(typeof req).toBe('object');
    }
    // Adegan produk 3 menunggu gambar look-nya sendiri, tidak menunggu look produk lain.
    const states = { 'asset:character-3': 'done', 'asset:product-3': 'done' } as const;
    const runnable = nextRunnableTasks(plan, states, 10).map((t) => t.id);
    expect(runnable).toContain('scene:sc-3');
    expect(runnable).not.toContain('scene:sc-2');
  });

  it('foto produk tambahan belum diunggah -> ditandai', () => {
    const answers = { ...HAUL, tryOnExtras: [{ ...HAUL.tryOnExtras![0], photoId: undefined }, HAUL.tryOnExtras![1]] };
    const pack = generateOfflinePack(haul, { ...answers, tryOnExtras: HAUL.tryOnExtras!.slice(0, 2) });
    const plan = buildVideoGenerationPlan(pack, answers);
    expect(plan.missingPhotos).toContain('product-2');
    expect(plan.notes.join(' ')).toContain('foto produk 2');
  });

  it('hasil AI (LLM) tetap menjaga produk per adegan', () => {
    const pack = generateOfflinePack(haul, HAUL);
    const llm = JSON.stringify({
      scenes: pack.scenes.map((s) => ({ idx: s.idx, dialogueId: 'Kalimat baru dari AI yang cukup panjang untuk satu adegan.', actionEn: 'walks and poses' })),
    });
    const res = finishEnrich(HAUL, pack, llm);
    expect(res.enriched).toBe(true);
    expect(res.pack.scenes.map((s) => s.wearItem?.n)).toEqual([1, 2, 3, 4, 4]);
    expect(res.pack.scenes[1].prompt).toContain('WEARING "Celana Kulot Linen"');
  });
});

describe('Avatar affiliate', () => {
  it('10 avatar bawaan: 5 cewek + 5 cowok, id unik', async () => {
    const { DEFAULT_AVATARS, buildAvatarPhotoPrompt } = await import('../shared/avatars');
    expect(DEFAULT_AVATARS.filter((a) => a.gender === 'female').length).toBe(5);
    expect(DEFAULT_AVATARS.filter((a) => a.gender === 'male').length).toBe(5);
    expect(new Set(DEFAULT_AVATARS.map((a) => a.id)).size).toBe(10);
    const p = buildAvatarPhotoPrompt({ gender: 'female', age: '18-25', hijab: true, style: 'rapi' });
    expect(p).toContain('hijab');
    expect(p).toContain('original fictional');
    expect(buildAvatarPhotoPrompt({ gender: 'male', age: '36-45', hijab: true, style: 'sporty' })).not.toContain('hijab');
  });
});

describe('Drama', () => {
  it('Drama Iklan: pembuka drama sendiri (bukan jurus hook), produk jadi solusi, ditutup ajakan', async () => {
    const t = getTemplateById('drama-iklan')!;
    const pack = generateOfflinePack(t, { ...BASE, productUse: 'hold', durationS: 30 });
    expect(pack.scenes.map((s) => s.role)).toEqual(['drama_buka', 'drama_masalah', 'drama_titik', 'drama_coba', 'drama_ending']);
    expect(pack.scenes[0].label).toBe('Pembuka Drama');
    expect(pack.scenes[0].dialogue).toMatch(/^Sumpah ya, hari ini aku malu banget/);
    expect(pack.scenes[2].dialogue).toContain('coba deh Kaos Oversize Senja');
    expect(pack.scenes[3].dialogue).toContain('bahan adem');
    expect(pack.scenes[4].dialogue).toContain('Cek keranjang kuning');
  });

  it('Drama Cerita: berakhir cliffhanger dan bisa dilanjut ke part berikutnya', async () => {
    const t = getTemplateById('drama-cerita')!;
    const a = { ...BASE, contentMode: 'creator' as const, sellingStyle: undefined, product: 'Rahasia di Rumah Nenek', durationS: 20 as const };
    const pack = generateOfflinePack(t, a);
    expect(pack.scenes.map((s) => s.role)).toEqual(['dc_buka', 'dc_memanas', 'dc_twist', 'dc_gantung']);
    expect(pack.scenes[0].dialogue).toContain('Rahasia di Rumah Nenek');
    expect(pack.scenes[3].dialogue).toMatch(/pintu diketuk/);
    const ep2 = generateOfflinePack(t, { ...a, seriesMode: 'series', episodeNumber: 2, previousEpisodes: [] });
    expect(ep2.scenes[0].dialogue).toMatch(/part 1/i);
  });
});
