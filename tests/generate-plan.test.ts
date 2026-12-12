import { describe, expect, it } from 'vitest';
import { CHARACTERS, generateOfflinePack } from '../shared/director';
import { getAllTemplates } from '../shared/templates';
import { buildPhotoPack, defaultPhotoAnswers } from '../shared/photo-director';
import {
  buildPhotoGenerationPlan,
  buildVideoGenerationPlan,
  clampOmniDuration,
  GEN_PROMPT_MAX,
  speechSeconds,
  nearestVeoDuration,
  nextRunnableTasks,
  photoAspectToImageAspect,
  type TaskState,
} from '../shared/generate-plan';
import { IMAGE_PROMPT_MAX, OMNI_PROMPT_MAX, parseImageRequest, parseVideoRequest } from '../shared/nexabot';
import type { Answers, Template } from '../shared/types';

const CHAR_ID = Object.keys(CHARACTERS)[0];
const BASE: Answers = {
  product: 'Kopi Susu Gula Aren Senja',
  hasPhoto: true,
  productPhotoId: 'foto-produk-1',
  advantages: ['Manis pas', 'Gula aren asli'],
  cta: 'Pesan sekarang, link di bio',
  story: 'Disajikan dingin.',
  videoStyle: 'real-ugc',
  vibe: 'hangat',
  music: 'santai',
  cast: 'person',
  characterId: CHAR_ID,
  voice: 'dialog',
  durationS: 30,
  aspect: '9:16',
  quality: 'seimbang',
  seamlessChain: false,
};

const personTemplate = (): Template => getAllTemplates().find((t) => t.mode === 'marketing' && t.cast === 'person' && t.available)!;
const IMG = 'data:image/jpeg;base64,/9j/4AAQ';

describe('Rencana generate video', () => {
  it('aset dulu, lalu adegan i2v dengan karakter & produk sebagai bahan', () => {
    const pack = generateOfflinePack(personTemplate(), BASE);
    const plan = buildVideoGenerationPlan(pack, BASE);

    const product = plan.assets.find((a) => a.assetId === 'product')!;
    const character = plan.assets.find((a) => a.assetId === 'character')!;
    expect(product).toMatchObject({ source: 'user-photo', userPhoto: 'product', credits: 0 });
    expect(character).toMatchObject({ source: 'generate', aspect: '9:16', credits: 0.5 });
    expect(character.prompt.length).toBeGreaterThan(50);

    expect(plan.scenes.length).toBe(pack.scenes.length);
    for (const s of plan.scenes) {
      expect(s.engine).toBe('omni');
      expect(s.mode).toBe('i2v');
      expect(s.aspect).toBe('9:16');
      expect(s.ingredientTaskIds.sort()).toEqual(['asset:character', 'asset:product']);
      expect(s.dependsOn.sort()).toEqual(['asset:character', 'asset:product']);
      expect(s.durationS).toBeGreaterThanOrEqual(3);
      expect(s.durationS).toBeLessThanOrEqual(15);
      expect(s.title).toMatch(/^Adegan \d+: /);
    }
    expect(plan.totalCredits).toBeCloseTo(0.5 + 0.3 * plan.scenes.length);
    expect(plan.missingPhotos).toEqual([]);
  });

  it('adegan sambungan (seamless) jadi sfv yang menunggu adegan sebelumnya', () => {
    const answers = { ...BASE, seamlessChain: true };
    const plan = buildVideoGenerationPlan(generateOfflinePack(personTemplate(), answers), answers);
    expect(plan.scenes[0].mode).toBe('i2v');
    for (let i = 1; i < plan.scenes.length; i++) {
      expect(plan.scenes[i].mode).toBe('sfv');
      expect(plan.scenes[i].startFrameFromTaskId).toBe(plan.scenes[i - 1].id);
      expect(plan.scenes[i].dependsOn).toEqual([plan.scenes[i - 1].id]);
    }
    expect(plan.notes.join(' ')).toMatch(/berurutan/);
    // Rantai berurutan lebih lama dari adegan yang berjalan bersamaan.
    const parallel = buildVideoGenerationPlan(generateOfflinePack(personTemplate(), BASE), BASE);
    expect(plan.estimatedMinutes).toBeGreaterThan(parallel.estimatedMinutes);
  });

  it('foto produk wajib tapi belum diunggah -> ditandai', () => {
    const answers = { ...BASE, productPhotoId: undefined };
    const plan = buildVideoGenerationPlan(generateOfflinePack(personTemplate(), answers), answers);
    expect(plan.missingPhotos).toContain('product');
    expect(plan.notes.join(' ')).toMatch(/foto produk/);
  });

  it('tanpa foto produk -> gambar produk dibuat AI', () => {
    const answers = { ...BASE, hasPhoto: false, productPhotoId: undefined };
    const plan = buildVideoGenerationPlan(generateOfflinePack(personTemplate(), answers), answers);
    expect(plan.assets.find((a) => a.assetId === 'product')).toMatchObject({ source: 'generate', aspect: '1:1' });
  });

  it('prompt generate ringkas (≤1.000), dialog utuh di dalamnya, foto acuan disebut sesuai urutan', () => {
    const pack = generateOfflinePack(personTemplate(), BASE);
    const plan = buildVideoGenerationPlan(pack, BASE);
    for (const [i, s] of plan.scenes.entries()) {
      const sc = pack.scenes[i];
      expect(sc.prompt.length).toBeGreaterThan(GEN_PROMPT_MAX); // prompt Flow tetap panjang & lengkap
      expect(s.prompt.length).toBeLessThanOrEqual(GEN_PROMPT_MAX);
      expect(sc.dialogue).toBeTruthy();
      expect(s.prompt).toContain(`"${sc.dialogue}"`);
      expect(s.prompt).toMatch(/lip sync/);
      // Urutan foto = urutan ingredientTaskIds yang dikirim ke server.
      const charIdx = s.ingredientTaskIds.indexOf('asset:character') + 1;
      const prodIdx = s.ingredientTaskIds.indexOf('asset:product') + 1;
      expect(s.prompt).toContain(`person from image ${charIdx}`);
      expect(s.prompt).toContain(`product from image ${prodIdx}`);
      expect(s.prompt).toContain(`${s.durationS}-second`);
    }
  });

  it('durasi mengikuti panjang dialog supaya kalimat tidak terpotong (maks 15 detik)', () => {
    expect(speechSeconds(undefined)).toBe(0);
    expect(speechSeconds('satu dua tiga empat lima')).toBe(3);
    const pack = generateOfflinePack(personTemplate(), BASE);
    const plan = buildVideoGenerationPlan(pack, BASE);
    for (const [i, s] of plan.scenes.entries()) {
      const need = speechSeconds(pack.scenes[i].dialogue);
      expect(s.durationS).toBe(Math.min(15, Math.max(pack.scenes[i].durationS, need)));
    }
    const mute = { ...BASE, voice: 'none' as const };
    const mutePlan = buildVideoGenerationPlan(generateOfflinePack(personTemplate(), mute), mute);
    for (const s of mutePlan.scenes) expect(s.prompt).toMatch(/No speech/);
  });

  it('Veo: prompt ringkas muat 1.500 karakter, i2v selalu 8 detik; adegan sambungan tetap Omni', () => {
    const pack = generateOfflinePack(personTemplate(), BASE);
    const veo = buildVideoGenerationPlan(pack, BASE, { engine: 'veo' });
    expect(veo.scenes.every((s) => s.engine === 'veo' && s.durationS === 8 && s.credits === 0.05)).toBe(true);
    const chained = { ...BASE, seamlessChain: true };
    const c = buildVideoGenerationPlan(generateOfflinePack(personTemplate(), chained), chained, { engine: 'veo' });
    expect(c.scenes.slice(1).every((s) => s.engine === 'omni' && s.mode === 'sfv')).toBe(true);
    expect(c.notes.join(' ')).toMatch(/Omni Flash/);
  });

  it('SEMUA template & variasi menghasilkan permintaan yang lolos validasi server', () => {
    let checked = 0;
    for (const t of getAllTemplates().filter((x) => x.available)) {
      for (const voice of ['none', 'dialog', 'narasi'] as const) {
        for (const seamlessChain of [false, true]) {
          const answers: Answers = { ...BASE, cast: t.cast, characterId: t.cast === 'person' ? CHAR_ID : undefined, voice, seamlessChain };
          let pack;
          try {
            pack = generateOfflinePack(t, answers);
          } catch {
            continue;
          }
          const plan = buildVideoGenerationPlan(pack, answers);
          for (const a of plan.assets.filter((x) => x.source === 'generate')) {
            expect(a.prompt.length).toBeLessThanOrEqual(IMAGE_PROMPT_MAX);
            expect(parseImageRequest({ prompt: a.prompt, aspect: a.aspect, images: a.refs.map(() => IMG) })).toBeTypeOf('object');
          }
          for (const s of plan.scenes) {
            expect(s.prompt.length).toBeLessThanOrEqual(OMNI_PROMPT_MAX);
            const nMedia = s.mode === 'sfv' ? 1 : s.ingredientTaskIds.length;
            const req = parseVideoRequest({ ...s, media: Array(nMedia).fill(IMG) });
            if (typeof req === 'string') throw new Error(`${t.id} ${s.id}: ${req}`);
            checked++;
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(100);
  });
});

describe('Urutan menjalankan tugas', () => {
  it('foto unggahan langsung, aset AI & adegan menunggu bahan, batas paralel dihormati', () => {
    const answers = { ...BASE, seamlessChain: true };
    const plan = buildVideoGenerationPlan(generateOfflinePack(personTemplate(), answers), answers);
    const st: Record<string, TaskState> = {};
    let next = nextRunnableTasks(plan, st);
    expect(next.map((t) => t.id).sort()).toEqual(['asset:character', 'asset:product']);

    st['asset:product'] = 'done';
    st['asset:character'] = 'running';
    expect(nextRunnableTasks(plan, st)).toEqual([]); // adegan 1 butuh gambar karakter

    st['asset:character'] = 'done';
    next = nextRunnableTasks(plan, st);
    expect(next.map((t) => t.id)).toEqual([plan.scenes[0].id]); // adegan 2 menunggu adegan 1

    st[plan.scenes[0].id] = 'failed';
    expect(nextRunnableTasks(plan, st)).toEqual([]); // gagal = berhenti sampai dicoba ulang
  });

  it('adegan bebas berjalan bersamaan sampai batas paralel', () => {
    const plan = buildVideoGenerationPlan(generateOfflinePack(personTemplate(), BASE), BASE);
    const st: Record<string, TaskState> = { 'asset:product': 'done', 'asset:character': 'done' };
    expect(nextRunnableTasks(plan, st, 2).length).toBe(Math.min(2, plan.scenes.length));
    st[plan.scenes[0].id] = 'running';
    expect(nextRunnableTasks(plan, st, 2).length).toBe(1);
  });
});

describe('Rencana generate Foto Produk', () => {
  it('satu tugas per sudut, foto produk jadi acuan, 3:4 -> 4:5', () => {
    const answers = { ...defaultPhotoAnswers(), product: 'Serum Wajah', hasPhoto: true, productPhotoId: 'p1', aspect: '3:4' as const };
    const pack = buildPhotoPack(answers);
    const plan = buildPhotoGenerationPlan(pack, answers);
    expect(plan.tasks.length).toBe(pack.shots.length);
    expect(plan.tasks.every((t) => t.aspect === '4:5' && t.refs.join() === 'product' && t.credits === 0.5)).toBe(true);
    expect(plan.totalCredits).toBeCloseTo(0.5 * pack.shots.length);
    expect(plan.notes.join(' ')).toMatch(/4:5/);
    for (const t of plan.tasks) {
      expect(parseImageRequest({ prompt: t.prompt, aspect: t.aspect, images: [IMG] })).toBeTypeOf('object');
    }
  });

  it('pemetaan ukuran & durasi', () => {
    expect(photoAspectToImageAspect('1:1')).toBe('1:1');
    expect(photoAspectToImageAspect('16:9')).toBe('16:9');
    expect(clampOmniDuration(2)).toBe(3);
    expect(clampOmniDuration(20)).toBe(15);
    expect(clampOmniDuration(6.4)).toBe(6);
    expect(nearestVeoDuration(3)).toBe(4);
    expect(nearestVeoDuration(5)).toBe(6);
    expect(nearestVeoDuration(7)).toBe(8);
    expect(nearestVeoDuration(30)).toBe(8);
  });
});
