import { describe, expect, it } from 'vitest';
import { buildNextEpisodeAnswers, generateOfflinePack, normalizeAnswers, recalculatePack } from '@shared/director';
import { buildVideoGenerationPlan, GEN_PROMPT_MAX } from '@shared/generate-plan';
import { FREE_TEMPLATE_ID, GENRE_ORDER, GENRES, splitIdea, titleFromIdea } from '@shared/genres';
import { finishEnrich, prepareEnrich } from '@shared/llm-director';
import { getTemplateById } from '@shared/templates';
import type { Answers, GenreId } from '@shared/types';

const answersFor = (genre: GenreId, over: Partial<Answers> = {}): Answers => ({
  contentMode: 'creator',
  genre,
  product: '',
  story: GENRES[genre].example.idea,
  otherCharacters: GENRES[genre].example.others,
  hasPhoto: false,
  advantages: [],
  cta: '',
  vibe: 'sinematik',
  music: 'sinematik',
  cast: 'person',
  avatarSource: 'custom',
  characterId: 'custom',
  voice: 'dialog',
  durationS: 30,
  aspect: '9:16',
  quality: 'seimbang',
  ...GENRES[genre].defaults,
  ...over,
});
const free = getTemplateById(FREE_TEMPLATE_ID)!;

/** Kata jualan & arahan produk yang tidak boleh muncul di Video Bebas. */
const SELLING = /keranjang|promo|cek (di )?bio|worth ?it|product label|holds the product|hero product|affiliate|selling/i;

describe('Video Bebas', () => {
  it('semua jenis cerita: judul dari ide, tanpa ajakan, tanpa arahan jualan, prompt muat batas mesin', () => {
    for (const genre of GENRE_ORDER) {
      for (const durationS of [15, 20, 30, 60] as const) {
        const a = answersFor(genre, { durationS });
        const pack = generateOfflinePack(free, a);
        expect(pack.title.length).toBeGreaterThan(3);
        expect(pack.cta).toBe('');
        expect(pack.caption).not.toMatch(/Bahas |Kenalin/);
        const plan = buildVideoGenerationPlan(pack, normalizeAnswers(a));
        expect(plan.scenes.length).toBe(pack.scenes.length);
        for (const s of plan.scenes) {
          expect(s.prompt.length).toBeLessThanOrEqual(GEN_PROMPT_MAX);
          expect(s.prompt).not.toMatch(SELLING);
          expect(s.prompt).not.toMatch(/\{\w+\}/);
          if (s.dialogue) expect(s.prompt).toContain(s.dialogue);
        }
        for (const sc of pack.scenes) expect(sc.prompt).not.toMatch(GENRES[genre].delivery === 'kamera' ? /\{\w+\}/ : /\{\w+\}|call-to-action/);
      }
    }
  });

  it('cara bicara ikut jenis: drama berakting, edukasi ke kamera, dongeng dinarasikan, sinematik tanpa suara', () => {
    const first = (g: GenreId) => {
      const a = normalizeAnswers(answersFor(g));
      return buildVideoGenerationPlan(generateOfflinePack(free, a), a).scenes[0].prompt;
    };
    expect(first('drama')).toContain('never looking at the camera');
    expect(first('edukasi')).toContain('looks into the lens');
    expect(first('dongeng')).toContain('Nobody on screen speaks');
    expect(first('dongeng')).not.toContain('Avoid CGI');
    expect(first('sinematik')).toContain('No speech');
  });

  it('prompt AI penulis naskah memuat ide apa adanya dan melarang iklan', () => {
    const a = answersFor('drama');
    const p = prepareEnrich(FREE_TEMPLATE_ID, a);
    expect(p.system).toContain('NOT an advertisement');
    expect(p.system).not.toMatch(/SOFT SELLING|HARD SELLING|affiliate/);
    const user = JSON.parse(p.user);
    expect(user.idea).toBe(a.story);
    expect(user.otherCharacters).toBe(a.otherCharacters);
    expect(user.sceneStructure.length).toBe(p.basePack.scenes.length);
  });

  it('jawaban AI: tokoh lain, pembicara, dan adegan hening masuk ke prompt generate', () => {
    const a = answersFor('drama');
    const { basePack } = prepareEnrich(FREE_TEMPLATE_ID, a);
    const mother = 'a 55-year-old Indonesian woman, grey bun, brown batik house dress';
    const raw = JSON.stringify({
      characterLock: 'a 27-year-old Indonesian woman, ponytail, denim jacket, green scarf',
      characterVoice: 'soft female voice, late 20s',
      setting: 'a small wooden village house',
      lighting: 'soft dusk light',
      scenes: basePack.scenes.map((s, i) => ({
        idx: s.idx,
        actionEn: 'The main character stops at the doorway, holding a suitcase',
        othersEn: i < 2 ? mother : '',
        speaker: i === 1 ? 'the mother' : '',
        dialogueId: i === 2 ? '' : i === 1 ? 'Kamu cari siapa, Nak?' : 'Bu, ini Dina.',
      })),
    });
    const { pack, enriched } = finishEnrich(a, basePack, raw);
    expect(enriched).toBe(true);
    const n = normalizeAnswers(a);
    const prompts = buildVideoGenerationPlan(pack, n).scenes.map((s) => s.prompt);
    expect(prompts[0]).toContain(mother);
    expect(prompts[0]).toContain('The main character says');
    expect(prompts[1]).toContain('The mother says');
    expect(prompts[0]).toContain('soft female voice');
    expect(prompts[1]).not.toContain('soft female voice');
    expect(pack.bible.characterLock).toContain('denim jacket');
    expect(pack.assets.find((x) => x.id === 'character')!.prompt).toContain('denim jacket');
    expect(pack.scenes[2].dialogue).toBeUndefined();
    expect(prompts[2]).toContain('No speech');
    expect(prompts[2]).not.toContain('Also in the scene');
    // Ubah adegan di halaman proyek tidak menghilangkan tokoh lain.
    expect(recalculatePack(pack, n).scenes[1].prompt).toContain(mother);
  });

  it('bisa dilanjut jadi Part 2 tanpa mengulang cerita Part 1', () => {
    const a = normalizeAnswers(answersFor('drama', { seriesMode: 'series' }));
    const p1 = generateOfflinePack(free, a);
    const next = buildNextEpisodeAnswers(a, p1, 'Dina membaca surat terakhir ibunya');
    const p2 = generateOfflinePack(free, next);
    expect(p2.episode?.number).toBe(2);
    expect(p2.scenes.slice(1).map((s) => s.dialogue).join(' ')).not.toContain('merantau');
  });

  it('membagi ide ke adegan tanpa mengulang kalimat', () => {
    const idea = 'Satu terjadi. Dua menyusul. Tiga selesai.';
    expect(splitIdea(idea, 3)).toEqual(['Satu terjadi.', 'Dua menyusul.', 'Tiga selesai.']);
    const five = splitIdea(idea, 5);
    expect(five.filter(Boolean)).toEqual(['Satu terjadi.', 'Dua menyusul.', 'Tiga selesai.']);
    expect(five.length).toBe(5);
    expect(titleFromIdea('Dina pulang kampung setelah 5 tahun merantau. Ibunya')).toBe('Dina pulang kampung setelah 5 tahun');
  });

  it('jenis cerita diabaikan di Video Affiliate', () => {
    expect(normalizeAnswers(answersFor('drama', { contentMode: 'marketing', product: 'Sabun' })).genre).toBeUndefined();
    expect(() => generateOfflinePack(free, answersFor('drama', { story: '' }))).toThrow(/ide/);
  });
});
