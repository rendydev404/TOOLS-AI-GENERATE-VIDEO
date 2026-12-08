import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import vm from 'node:vm';
import { CHARACTERS } from '../shared/director';
import { getAllTemplates } from '../shared/templates';
import { extractJsonObject, finishEnrich, finishVariation, prepareEnrich, prepareVariation, stripEmojis } from '../shared/llm-director';
import type { Answers } from '../shared/types';

const CHAR_ID = Object.keys(CHARACTERS)[0];
const TPL = getAllTemplates().find((t) => t.cast === 'person' && t.available)!;
const ANSWERS: Answers = {
  product: 'Serum Wajah Glow',
  hasPhoto: true,
  advantages: ['Cepat meresap', 'Wangi lembut'],
  cta: 'Cek keranjang kuning',
  story: 'Dipakai pagi dan malam.',
  videoStyle: 'real-ugc',
  vibe: 'hangat',
  music: 'santai',
  cast: 'person',
  characterId: CHAR_ID,
  voice: 'dialog',
  durationS: 20,
  aspect: '9:16',
  quality: 'seimbang',
  seamlessChain: false,
};

function llmReply(sceneCount: number): string {
  return [
    '<think>rencana dulu</think>',
    '```json',
    JSON.stringify({
      productLock: 'a slim frosted glass serum bottle with a gold dropper cap 🚀',
      setting: 'a bright bedroom vanity',
      lighting: 'soft window light',
      scenes: Array.from({ length: sceneCount }, (_, idx) => ({
        idx,
        descriptionId: `Adegan ${idx + 1} ✨`,
        shot: 'selfie medium close-up',
        camera: 'handheld phone',
        actionEn: `the character shows the serum, beat ${idx + 1}`,
        sfx: 'soft room tone',
        dialogueId: `Kalimat ${idx + 1} yang natural banget.`,
      })),
      captionId: 'Serum favorit aku 😍',
      hashtags: ['skincare', '#glow'],
    }),
    '```',
  ].join('\n');
}

describe('LLM director: prompt & penggabungan', () => {
  it('menyusun prompt sistem & pengguna dari jawaban wizard', () => {
    const p = prepareEnrich(TPL.id, ANSWERS);
    expect(p.basePack.scenes.length).toBeGreaterThan(1);
    expect(p.system).toContain('STRICT OUTPUT SCHEMA');
    expect(p.system).toContain(p.basePack.bible.characterName!);
    const user = JSON.parse(p.user);
    expect(user.product).toBe('Serum Wajah Glow');
    expect(user.sceneStructure.length).toBe(p.basePack.scenes.length);
  });

  it('template tidak dikenal ditolak', () => {
    expect(() => prepareEnrich('tidak-ada', ANSWERS)).toThrow(/Template/);
  });

  it('jawaban LLM digabung: emoji dibuang, prompt adegan dibangun ulang, sumber = llm', () => {
    const p = prepareEnrich(TPL.id, ANSWERS);
    const r = finishEnrich(ANSWERS, p.basePack, llmReply(p.basePack.scenes.length));
    expect(r.enriched).toBe(true);
    expect(r.pack.bible.source).toBe('llm');
    expect(r.pack.bible.productLock).toContain('reference image'); // foto produk ada
    expect(r.pack.bible.productLock).not.toContain('🚀');
    expect(r.pack.scenes[0].dialogue).toBe('Kalimat 1 yang natural banget.');
    expect(r.pack.scenes[0].description).toBe('Adegan 1');
    expect(r.pack.scenes[0].prompt).toContain('beat 1');
    expect(r.pack.caption).toBe('Serum favorit aku');
    expect(r.pack.hashtags).toEqual(['#skincare', '#glow']);
    expect(r.pack.steps.length).toBeGreaterThan(0);
  });

  it('jawaban rusak -> paket offline dipakai', () => {
    const p = prepareEnrich(TPL.id, ANSWERS);
    const r = finishEnrich(ANSWERS, p.basePack, 'maaf saya tidak bisa');
    expect(r).toMatchObject({ enriched: false, fallbackReason: 'invalid_llm_json' });
    expect(r.pack).toEqual(p.basePack);
  });

  it('variasi adegan: LLM dipakai bila valid, selain itu versi offline', () => {
    const p = prepareEnrich(TPL.id, ANSWERS);
    const scene = p.basePack.scenes[1];
    const v = prepareVariation(scene, p.basePack.bible, ANSWERS, 7);
    expect(JSON.parse(v.user).role).toBe(scene.label);
    const ok = finishVariation(scene, p.basePack.bible, ANSWERS, v.offline, '{"actionEn":"a new angle","shot":"wide"}');
    expect(ok.source).toBe('llm');
    expect(ok.scene.prompt).toContain('a new angle');
    expect(finishVariation(scene, p.basePack.bible, ANSWERS, v.offline, 'x').source).toBe('offline');
  });

  it('utilitas: JSON di balik <think>/pagar & emoji', () => {
    expect(extractJsonObject<{ a: number }>('<think>x</think>```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(extractJsonObject('tanpa json')).toBeNull();
    expect(stripEmojis('Halo 👋  dunia ✨')).toBe('Halo dunia');
  });
});

describe('Bundle QuickJS (backend/js/director-core.js)', () => {
  it('fungsi JSON bekerja di lingkungan tanpa Node (tanpa require/process)', () => {
    const code = fs.readFileSync('backend/js/director-core.js', 'utf8');
    const ctx = vm.createContext({});
    vm.runInContext(code, ctx);
    const core = (ctx as { UgcCore: Record<string, (s: string) => string> }).UgcCore;
    const prep = JSON.parse(core.prepareEnrichJson(JSON.stringify({ templateId: TPL.id, answers: ANSWERS })));
    expect(prep.ok).toBe(true);
    const fin = JSON.parse(
      core.finishEnrichJson(JSON.stringify({ answers: ANSWERS, basePack: prep.basePack, raw: llmReply(prep.basePack.scenes.length) }))
    );
    expect(fin).toMatchObject({ ok: true, enriched: true });
    const bad = JSON.parse(core.prepareEnrichJson(JSON.stringify({ templateId: 'x', answers: ANSWERS })));
    expect(bad).toEqual({ ok: false, error: 'Template atau jawaban wizard tidak lengkap.' });
  });
});
