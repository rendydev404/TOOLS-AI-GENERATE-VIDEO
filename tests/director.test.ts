import { describe, expect, it } from 'vitest';
import {
  buildNextEpisodeAnswers,
  cleanSingleLinePrompt,
  createOfflineSceneVariation,
  exportBatchPacksAsCsv,
  exportPackAsMarkdown,
  exportPackAsText,
  generateOfflinePack,
  HOOK_STRATEGIES,
  recalculatePack,
  swapPackCharacter,
  VIDEO_STYLES,
  MODEL_CHOICES,
} from '../shared/director';
import { getAllTemplates, getTemplateById } from '../shared/templates';
import type { Answers, HookStrategyId, VideoStyleId } from '../shared/types';

const BASE_ANSWERS: Answers = {
  product: 'Kopi Susu Gula Aren Senja',
  hasPhoto: false,
  advantages: ['Manis pas', 'Gula aren asli', 'Segar'],
  cta: 'Pesan sekarang, link di bio',
  story: 'Disajikan dingin dengan es kristal.',
  videoStyle: 'real-live',
  hookStyle: 'visual-kejutan',
  vibe: 'hangat',
  music: 'santai',
  cast: 'product',
  voice: 'none',
  durationS: 20,
  aspect: '9:16',
  quality: 'seimbang',
  seamlessChain: false,
};

describe('Rangkai Director Engine', () => {
  it('generates complete offline prompt packs for all 21 templates (6 Creator + 1 Bebas + 4 Soft + 4 Hard + 2 Sinematik + 2 Try-On + 2 Drama) across 15s, 20s, 30s, and 60s', () => {
    const templates = getAllTemplates();
    expect(templates.length).toBe(21);
    expect(templates.filter((t) => t.mode === 'marketing' && t.sellingStyle === 'sinematik').length).toBe(2);
    expect(templates.filter((t) => t.mode === 'creator' && t.category !== 'Drama' && t.category !== 'Bebas').length).toBe(6);
    expect(templates.filter((t) => t.category === 'Drama').map((t) => t.id).sort()).toEqual(['drama-cerita', 'drama-iklan']);
    expect(templates.filter((t) => t.mode === 'marketing' && t.sellingStyle === 'soft' && !t.tryOn && t.category !== 'Drama').length).toBe(4);
    expect(templates.filter((t) => t.tryOn).map((t) => t.tryOn).sort()).toEqual(['haul', 'outfit-check']);
    expect(templates.filter((t) => t.mode === 'marketing' && t.sellingStyle === 'hard').length).toBe(4);

    for (const tpl of templates) {
      for (const dur of [15, 20, 30, 60] as const) {
        const pack = generateOfflinePack(tpl, {
          ...BASE_ANSWERS,
          contentMode: tpl.mode,
          sellingStyle: tpl.sellingStyle,
          durationS: dur,
        });
        expect(pack.bible.contentMode).toBe(tpl.mode);
        expect(pack.bible.sellingStyle).toBe(tpl.sellingStyle);
        expect(pack.scenes.length).toBeGreaterThanOrEqual(3);
        if (dur === 60 && tpl.tryOn !== 'haul') {
          expect(pack.scenes.length).toBe(8);
          expect(pack.scenes.reduce((acc, s) => acc + s.durationS, 0)).toBe(60);
          expect(pack.settings.durationS).toBe(60);
        }
        expect(pack.steps.length).toBeGreaterThanOrEqual(pack.scenes.length + 2);
        expect(pack.settings.creditsTotal).toBe(pack.scenes.length * 5);

        for (const sc of pack.scenes) {
          expect(sc.prompt.includes('\n')).toBe(false);
          expect(sc.prompt).toContain('NO SUBTITLES');
          expect(sc.prompt).toContain('Kopi Susu Gula Aren Senja');
        }
      }
    }
  });

  it('applies all 8 Video Styles and all 6 Hook Strategies cleanly in both Creator and Marketing modes', () => {
    const creatorTpl = getTemplateById('storytelling-konten')!;
    const marketingTpl = getTemplateById('iklan-konversi')!;

    for (const styleId of Object.keys(VIDEO_STYLES) as VideoStyleId[]) {
      const pack = generateOfflinePack(creatorTpl, { ...BASE_ANSWERS, videoStyle: styleId });
      expect(pack.bible.videoStyleName).toBe(VIDEO_STYLES[styleId].name);
      expect(pack.scenes[0].prompt).toContain('Visual Medium & Render Style:');
      expect(pack.assets[0].prompt).toContain(VIDEO_STYLES[styleId].assetStyleEn);
    }

    for (const hookId of Object.keys(HOOK_STRATEGIES) as HookStrategyId[]) {
      const creatorPack = generateOfflinePack(creatorTpl, {
        ...BASE_ANSWERS,
        contentMode: 'creator',
        hookStyle: hookId,
        voice: 'dialog',
      });
      expect(creatorPack.bible.hookStrategyName).toBe(HOOK_STRATEGIES[hookId].name);
      expect(creatorPack.scenes[0].prompt).toContain('SCROLL-STOPPING 0.0s');
      expect(Boolean(creatorPack.scenes[0].dialogue)).toBe(true);

      const mktPack = generateOfflinePack(marketingTpl, {
        ...BASE_ANSWERS,
        contentMode: 'marketing',
        sellingStyle: 'hard',
        hookStyle: hookId,
        voice: 'dialog',
      });
      expect(mktPack.bible.hookStrategyName).toBe(HOOK_STRATEGIES[hookId].marketingName);
      expect(mktPack.bible.productLock).toContain('Hero Product / Service Lock');

      const softTpl = getTemplateById('soft-selling-edukasi')!;
      const softPack = generateOfflinePack(softTpl, {
        ...BASE_ANSWERS,
        contentMode: 'marketing',
        sellingStyle: 'soft',
        hookStyle: hookId,
        voice: 'dialog',
      });
      expect(softPack.bible.hookStrategyName).toBe(HOOK_STRATEGIES[hookId].softSellingName);
      expect(softPack.bible.sellingStyle).toBe('soft');
    }
  });

  it('contains zero emojis in generated captions, descriptions, and prompts', () => {
    const tpl = getTemplateById('ugc-testimoni')!;
    const pack = generateOfflinePack(tpl, { ...BASE_ANSWERS, cast: 'person', voice: 'dialog' });
    const emojiRegex = /[\p{Extended_Pictographic}\uFE0F]/u;

    expect(emojiRegex.test(pack.caption)).toBe(false);
    for (const sc of pack.scenes) {
      expect(emojiRegex.test(sc.description)).toBe(false);
      expect(emojiRegex.test(sc.prompt)).toBe(false);
    }
  });

  it('switches step button labels between Ingredients and Frames when seamlessChain is toggled', () => {
    const tpl = getTemplateById('iklan-produk')!;
    const packIngredients = generateOfflinePack(tpl, { ...BASE_ANSWERS, seamlessChain: false });
    const scene2StepIng = packIngredients.steps.find((s) => s.sceneIdx === 1)!;
    expect(scene2StepIng.buttons.some((b) => b.label === 'Ingredients')).toBe(true);

    const packFrames = generateOfflinePack(tpl, { ...BASE_ANSWERS, seamlessChain: true });
    const scene2StepFrm = packFrames.steps.find((s) => s.sceneIdx === 1)!;
    expect(scene2StepFrm.buttons.some((b) => b.label === 'Frames')).toBe(true);
    expect(scene2StepFrm.buttons.some((b) => b.label === 'Start')).toBe(true);
  });

  it('recalculates pack credits and creates variations cleanly', () => {
    const tpl = getTemplateById('promo-makanan')!;
    const pack = generateOfflinePack(tpl, BASE_ANSWERS);
    const variedScene = createOfflineSceneVariation(pack.scenes[0], pack.bible, BASE_ANSWERS, 1);
    expect(variedScene.prompt).not.toEqual(pack.scenes[0].prompt);

    const updated = recalculatePack(pack, { ...BASE_ANSWERS, quality: 'terbaik' });
    expect(updated.settings.creditsScene).toBe(24);
    expect(updated.settings.creditsTotal).toBe(pack.scenes.length * 24);
  });

  it('only suggests Google Flow models that are still available after 7 Dec 2026', () => {
    const gone = ['Veo 3.1 - Fast', 'Veo 3.1 - Quality', 'Omni 1.1 Flash'];
    for (const m of MODEL_CHOICES) expect(gone).not.toContain(m.label);
    expect(MODEL_CHOICES[0].label).toBe('Veo 3.1 - Lite');
    const pack = generateOfflinePack(getTemplateById('ugc-affiliate')!, BASE_ANSWERS);
    const guide = pack.steps.map((st) => st.substeps.join(' ')).join(' ');
    for (const g of gone) expect(guide).not.toContain(g);
    expect(guide).toContain('Veo 3.1 - Lite');
  });

  it('embeds the consistent character description inside EVERY single scene prompt when character is enabled', () => {
    for (const tplId of ['iklan-produk', 'ugc-testimoni', 'edukasi-singkat', 'cerita-pendek']) {
      const tpl = getTemplateById(tplId)!;
      const pack = generateOfflinePack(tpl, {
        ...BASE_ANSWERS,
        videoStyle: 'kartun-3d',
        cast: 'person',
        characterCustom: 'cowok 24 thn rambut ikal, kacamata bulat, pakai hoodie hitam',
        voice: 'dialog',
      });

      expect(pack.bible.characterLock).toBeTruthy();
      expect(pack.assets.some((a) => a.id === 'character')).toBe(true);

      for (const sc of pack.scenes) {
        expect(sc.prompt).toContain('CONSISTENT CHARACTER');
        expect(sc.prompt).toContain(pack.bible.characterLock!);
        expect(sc.prompt).toContain('CHARACTER CONSISTENCY');
      }
    }
  });

  it('exports TXT, Markdown, and Batch CSV accurately', () => {
    const tpl = getTemplateById('iklan-produk')!;
    const pack = generateOfflinePack(tpl, {
      ...BASE_ANSWERS,
      videoStyle: 'minecraft-voxel',
      hookStyle: 'skala-unik',
    });

    const txt = exportPackAsText(pack);
    const md = exportPackAsMarkdown(pack);
    const csv = exportBatchPacksAsCsv([{ product: BASE_ANSWERS.product, pack }]);

    expect(txt).toContain('PAKET PROMPT UGC MARKETING');
    expect(txt).toContain('Style Minecraft (Voxel)');
    expect(md).toContain('# Paket Prompt Video Jualan');
    expect(csv).toContain('"Kopi Susu Gula Aren Senja"');
  });

  it('adds or swaps characters cleanly while keeping setting, style, and dialogue consistent', () => {
    const tpl = getTemplateById('showcase-sinematik')!;
    const noCharAnswers: Answers = {
      ...BASE_ANSWERS,
      contentMode: 'creator',
      product: 'Kenapa Otak Lupa Saat Pindah Ruangan',
      videoStyle: 'kartun-3d',
      cast: 'product',
      voice: 'none',
    };
    const noCharPack = generateOfflinePack(tpl, noCharAnswers);
    expect(noCharPack.bible.characterLock).toBeFalsy();
    const originalSetting = noCharPack.bible.setting;

    // 1. Add Sinta to a previously characterless project
    const added = swapPackCharacter(noCharPack, noCharAnswers, {
      mode: 'preset',
      presetId: 'sinta',
    });
    expect(added.pack.bible.characterName).toBe('Sinta');
    expect(added.pack.bible.setting).toBe(originalSetting);
    expect(added.pack.assets.some((a) => a.id === 'character' && a.name.includes('Sinta'))).toBe(
      true
    );
    expect(added.pack.scenes[0].prompt).toContain('Sinta');

    // 2. Swap Sinta -> Raka while keeping setting, style, and scene count 100% consistent
    const swapped = swapPackCharacter(added.pack, added.answers, {
      mode: 'preset',
      presetId: 'raka',
    });
    expect(swapped.pack.bible.characterName).toBe('Raka');
    expect(swapped.pack.bible.setting).toBe(originalSetting);
    expect(swapped.pack.assets.find((a) => a.id === 'character')?.prompt).toContain('Raka');
    expect(swapped.pack.scenes[0].prompt).toContain('Raka');
    expect(swapped.pack.scenes[0].prompt).not.toContain('Sinta');
  });

  it('enforces rich 8-second spoken scripts and position-aware opening/closing tone cues across every scene', () => {
    // Sinematik templates use product-commercial pacing; they are covered in their own describe block.
    // Try-On Haul disusun per produk (bukan per durasi); diuji di tests/tryon.test.ts.
    // Ikuti Ideku (Video Bebas) disusun dari ide pengguna; diuji di tests/free-video.test.ts.
    const templates = getAllTemplates().filter((t) => t.sellingStyle !== 'sinematik' && t.tryOn !== 'haul' && t.category !== 'Bebas');
    const emojiRegex = /[\p{Extended_Pictographic}\uFE0F]/u;

    for (const tpl of templates) {
      const pack = generateOfflinePack(tpl, {
        ...BASE_ANSWERS,
        contentMode: tpl.mode,
        sellingStyle: tpl.sellingStyle,
        durationS: 60,
        voice: 'dialog',
        cast: 'person',
      });

      expect(pack.scenes.length).toBe(8);

      pack.scenes.forEach((sc, idx) => {
        const wordCount = (sc.dialogue || '').trim().split(/\s+/).filter(Boolean).length;
        expect(wordCount).toBeGreaterThanOrEqual(18);
        expect(emojiRegex.test(sc.dialogue || '')).toBe(false);
        expect(sc.prompt).toContain('8-Second Clip Pacing');
        expect(sc.prompt).toContain('8-second spoken cadence');
        expect(sc.prompt).toContain('OPENING TONE:');
        expect(sc.prompt).toContain('CLOSING TONE:');

        if (idx === 0) {
          expect(sc.prompt).toContain('Opening Hook');
          expect(sc.prompt).toContain('bridging intonation');
        } else if (idx === pack.scenes.length - 1) {
          expect(sc.prompt).toContain('Final Closing');
          expect(sc.prompt).toContain('resolved downward closing cadence');
        } else {
          expect(sc.prompt).toContain('Continuous Story Beat');
          expect(sc.prompt).toContain('seamless mid-story continuation');
          expect(sc.prompt).toContain('open connective cadence');
        }
      });
    }
  });
});

describe('UGC realism', () => {
  const ugcTpl = getTemplateById('ugc-affiliate')!;
  const ugcAnswers: Answers = {
    ...BASE_ANSWERS,
    contentMode: 'marketing',
    sellingStyle: 'soft',
    product: 'Serum Glowing Aurel',
    cast: 'person',
    characterId: 'sinta',
    voice: 'dialog',
  };

  it('locks phone-camera, skin and speech realism into every scene for the UGC phone style', () => {
    const pack = generateOfflinePack(ugcTpl, { ...ugcAnswers, videoStyle: 'real-ugc' });
    for (const sc of pack.scenes) {
      expect(sc.prompt).toContain('UGC LOOK');
      expect(sc.prompt).toContain('NATURAL LOOK');
      expect(sc.prompt).toContain('AVOID: CGI or 3D-render look');
      expect(sc.prompt).toContain('voice note to a friend');
      expect(sc.prompt).toContain('kept barely audible under the voice');
    }
    const charAsset = pack.assets.find((x) => x.id === 'character');
    expect(charAsset?.prompt).toContain('Candid smartphone photo of an original fictional character');
  });

  it('adds human realism only (not the phone camera look) to the UGC template in another photoreal style', () => {
    const pack = generateOfflinePack(ugcTpl, { ...ugcAnswers, videoStyle: 'real-live' });
    expect(pack.scenes[0].prompt).toContain('NATURAL LOOK');
    expect(pack.scenes[0].prompt).not.toContain('UGC LOOK');
  });

  it('leaves stylized and non-UGC videos untouched', () => {
    const cartoon = generateOfflinePack(ugcTpl, { ...ugcAnswers, videoStyle: 'kartun-3d' });
    expect(cartoon.scenes[0].prompt).not.toContain('NATURAL LOOK');
    const story = generateOfflinePack(getTemplateById('storytelling-konten')!, {
      ...BASE_ANSWERS,
      contentMode: 'creator',
    });
    expect(story.scenes[0].prompt).not.toContain('REALISM');
    expect(story.bible.realismLock).toBeUndefined();
  });
});

describe('Video berseri (episode)', () => {
  const tpl = getTemplateById('storytelling-konten')!;
  const ep1Answers: Answers = {
    ...BASE_ANSWERS,
    contentMode: 'creator',
    product: 'Cerita Anak Kos',
    cast: 'person',
    characterId: 'raka',
    voice: 'dialog',
    seriesMode: 'series',
    seriesTitle: 'Diary Anak Kos',
    episodeGoal: 'Raka pindah ke kos baru',
  };

  it('keeps single videos exactly as before', () => {
    const pack = generateOfflinePack(tpl, { ...ep1Answers, seriesMode: 'single' });
    expect(pack.episode).toBeUndefined();
    expect(pack.title).toBe('Cerita Anak Kos');
    expect(pack.bible.seriesLock).toBeUndefined();
    expect(pack.scenes[0].prompt).not.toContain('SERIES CONTINUITY');
  });

  it('builds Part 1 with a series lock in every scene and a cliffhanger ending', () => {
    const pack = generateOfflinePack(tpl, ep1Answers);
    expect(pack.title).toBe('Diary Anak Kos · Part 1');
    expect(pack.episode?.number).toBe(1);
    expect(pack.episode?.previouslyId).toBe('');
    for (const sc of pack.scenes) {
      expect(sc.prompt).toContain('SERIES CONTINUITY (Episode 1');
    }
    const last = pack.scenes[pack.scenes.length - 1];
    expect(last.dialogue).toContain('part 2');
    expect(last.prompt).toContain('suspenseful rising cliffhanger cadence');
    expect(last.actionEn).toContain('open cliffhanger');
    expect(pack.hashtags).toContain('#part1');
    expect(pack.steps[0].title).toBe('Buka Google Flow');
  });

  it('continues Part 2 in the same locked world with a recap cold open and new middle beats', () => {
    const part1 = generateOfflinePack(tpl, ep1Answers);
    const next = buildNextEpisodeAnswers(ep1Answers, part1, 'Ternyata tetangga kosnya teman lama');
    // A changed vibe must not move the series to a different place or light.
    const part2 = generateOfflinePack(tpl, { ...next, vibe: 'mewah' });

    expect(part2.episode?.number).toBe(2);
    expect(part2.title).toBe('Diary Anak Kos · Part 2');
    expect(part2.bible.characterLock).toBe(part1.bible.characterLock);
    expect(part2.bible.setting).toBe(part1.bible.setting);
    expect(part2.bible.lighting).toBe(part1.bible.lighting);

    const first = part2.scenes[0];
    expect(first.dialogue).toContain('part 1 Raka pindah ke kos baru');
    expect(first.dialogue).toContain('tetangga kosnya teman lama');
    expect(first.prompt).toContain('Episode 2 Cold Open');
    expect(first.actionEn).toContain('continues directly from the final moment of the previous episode');
    expect(first.tips.join(' ')).toContain('Save frame');

    const middle1 = part1.scenes.slice(1, -1).map((s) => s.role);
    const middle2 = part2.scenes.slice(1, -1).map((s) => s.role);
    expect(middle2).not.toEqual(middle1);
    expect(part2.scenes.length).toBe(part1.scenes.length);

    expect(part2.steps[0].title).toContain('Buka Proyek "Diary Anak Kos"');
    expect(part2.steps[0].substeps.join(' ')).toContain('Jangan buat proyek baru');
    expect(part2.scenes[part2.scenes.length - 1].dialogue).toContain('part 3');
  });

  it('keeps at most 3 recaps and updates the hand-off when scenes are edited', () => {
    let answers = ep1Answers;
    let pack = generateOfflinePack(tpl, answers);
    for (let i = 0; i < 4; i++) {
      answers = buildNextEpisodeAnswers(answers, pack, `Kejadian ${i + 2}`);
      pack = generateOfflinePack(tpl, answers);
    }
    expect(pack.episode?.number).toBe(5);
    expect(answers.previousEpisodes?.map((r) => r.number)).toEqual([2, 3, 4]);

    const edited = recalculatePack(
      { ...pack, scenes: pack.scenes.slice(0, -1) },
      answers
    );
    const newLast = edited.scenes[edited.scenes.length - 1];
    expect(edited.episode?.cliffhangerId).toBe(newLast.dialogue);
    expect(edited.scenes[0].prompt).toContain('Episode 5 Cold Open');
  });
});

describe('Iklan Produk Sinematik', () => {
  const tvc = getTemplateById('iklan-sinematik-produk')!;
  const cinematicAnswers: Answers = {
    ...BASE_ANSWERS,
    product: 'Bubur Bayi Salmon Labu Madu',
    contentMode: 'marketing',
    sellingStyle: 'sinematik',
    hasPhoto: true,
    story: 'salmon segar dan labu madu',
    advantages: ['11 vitamin', 'Tinggi zat besi'],
    videoStyle: 'iklan-studio',
    voice: 'dialog',
    cast: 'person',
    characterId: 'sinta',
    durationS: 30,
  };

  it('locks the product to the real photo, drops the presenter and uses a narrator', () => {
    const pack = generateOfflinePack(tvc, cinematicAnswers);
    expect(pack.bible.sellingStyle).toBe('sinematik');
    expect(pack.bible.characterLock).toBeUndefined();
    expect(pack.bible.commercialLock).toContain('PRODUCT MATCH');
    expect(pack.assets.map((x) => x.id)).toEqual(['product']);
    expect(pack.assets[0].upload).toBe(true);
    for (const sc of pack.scenes) {
      expect(sc.prompt).toContain('matches the attached product photo');
      expect(sc.prompt).toContain("the ONLY lettering allowed is the product's own printed label");
      expect(sc.prompt).toContain('off-screen narrator only');
      expect(sc.prompt).not.toContain('NO TEXT OF ANY KIND');
      expect(sc.prompt).not.toContain('CONSISTENT CHARACTER');
    }
    // The ingredients the user typed drive the close-ups.
    expect(pack.scenes[1].prompt).toContain('"salmon segar dan labu madu"');
    // Scene 1 keeps product framing: the hook becomes light & camera motion, not a creator lean-in.
    expect(pack.scenes[0].shot).toBe('low-angle hero product shot, 50mm lens');
    expect(pack.scenes[0].prompt).toContain('PATTERN INTERRUPT');
    expect(pack.scenes[0].prompt).not.toContain('lean-in toward the camera');
    // The final scene ends on a still packshot.
    expect(pack.scenes[pack.scenes.length - 1].prompt).toContain('locked-off still hold');
  });

  it('gives a strict photo-upload step and attaches the photo in every scene step', () => {
    const pack = generateOfflinePack(tvc, cinematicAnswers);
    const upload = pack.steps.find((s) => s.id === 'step-asset-product-upload');
    expect(upload?.title).toContain('Foto Produk Asli');
    expect(upload?.substeps[0]).toContain('label menghadap kamera');
    const sceneSteps = pack.steps.filter((s) => s.phase === 'scene');
    expect(sceneSteps).toHaveLength(pack.scenes.length);
    for (const st of sceneSteps) {
      expect(st.substeps.join(' ')).toContain('pilih foto produk tadi');
    }
    expect(pack.summary).toContain('Iklan Sinematik');
  });

  it('falls back to an AI packshot reference when there is no photo', () => {
    const pack = generateOfflinePack(tvc, { ...cinematicAnswers, hasPhoto: false });
    expect(pack.assets[0].upload).toBe(false);
    expect(pack.assets[0].prompt).toContain('studio packshot');
    expect(pack.bible.commercialLock).toContain('matches the attached product reference image');
  });
});

describe('UGC dengan foto produk asli', () => {
  const ugc = getTemplateById('ugc-affiliate')!;
  const ugcAnswers: Answers = {
    ...BASE_ANSWERS,
    contentMode: 'marketing',
    sellingStyle: 'soft',
    hasPhoto: true,
    videoStyle: 'real-ugc',
    voice: 'dialog',
    cast: 'person',
    characterId: 'sinta',
  };

  it('makes the creator hold the exact product from the photo and lets its label show', () => {
    const pack = generateOfflinePack(ugc, ugcAnswers);
    expect(pack.bible.characterLock).toBeTruthy();
    expect(pack.bible.productPhotoLock).toContain('matches the attached product photo');
    for (const sc of pack.scenes) {
      expect(sc.prompt).toContain('front label turned toward the camera');
      expect(sc.prompt).toContain("the ONLY lettering allowed is the product's own printed label");
      expect(sc.prompt).not.toContain('NO TEXT OF ANY KIND');
      expect(sc.prompt).toContain('CONSISTENT CHARACTER');
    }
    const upload = pack.steps.find((s) => s.id === 'step-asset-product-upload');
    expect(upload?.title).toContain('Foto Produk Asli');
    const sceneSteps = pack.steps.filter((s) => s.phase === 'scene');
    for (const st of sceneSteps) {
      expect(st.substeps.join(' ')).toContain('pilih gambar karakter dan foto produk');
    }
  });

  it('keeps the old no-text prompt when the seller has no product photo', () => {
    const pack = generateOfflinePack(ugc, { ...ugcAnswers, hasPhoto: false });
    expect(pack.bible.productPhotoLock).toBeUndefined();
    expect(pack.scenes[0].prompt).toContain('NO TEXT OF ANY KIND');
  });
});

describe('Iklan produk tidak berseri', () => {
  it('ignores series mode for marketing templates and keeps it for creator content', () => {
    const ad = generateOfflinePack(getTemplateById('ugc-affiliate')!, {
      ...BASE_ANSWERS,
      contentMode: 'marketing',
      sellingStyle: 'soft',
      seriesMode: 'series',
      seriesTitle: 'Seri Iklan',
      episodeNumber: 2,
    });
    expect(ad.episode).toBeUndefined();
    expect(ad.bible.seriesLock).toBeUndefined();
    expect(ad.summary).not.toContain('Seri Part');

    const story = generateOfflinePack(getTemplateById('storytelling-konten')!, {
      ...BASE_ANSWERS,
      contentMode: 'creator',
      seriesMode: 'series',
      seriesTitle: 'Cerita Anak Kos',
    });
    expect(story.episode?.number).toBe(1);
  });
});

describe('Prompt aman dari filter kebijakan Google Flow', () => {
  // Phrases that make Flow reject a prompt under its prominent-people policy.
  const BANNED = /real person|real people|same exact person|exact same (person|face)|identical face|face geometry|facial bone structure|likeness|replica|forensic|celebrit/i;

  it('keeps every scene and asset prompt free of prominent-people trigger words', () => {
    const styles = Object.keys(VIDEO_STYLES) as VideoStyleId[];
    let checked = 0;
    for (const tpl of getAllTemplates()) {
      for (const videoStyle of styles) {
        for (const hasPhoto of [false, true]) {
          const pack = generateOfflinePack(tpl, {
            ...BASE_ANSWERS,
            contentMode: tpl.mode,
            sellingStyle: tpl.sellingStyle,
            videoStyle,
            hasPhoto,
            cast: 'person',
            voice: 'dialog',
            characterId: 'sinta',
            characterCustom: hasPhoto ? 'Cowok 24 thn rambut ikal, kacamata bulat, hoodie hitam' : '',
          });
          const prompts = [...pack.scenes.map((s) => s.prompt), ...pack.assets.map((x) => x.prompt)];
          for (const text of prompts) {
            expect(text).not.toMatch(BANNED);
            checked++;
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(500);
  });

  it('softens trigger words that arrive from the LLM or from user text', () => {
    const out = cleanSingleLinePrompt(
      'A real person with the same exact person identical face and face geometry, an exact 1:1 replica of the photo, forensic likeness of a celebrity'
    );
    expect(out).not.toMatch(BANNED);
    expect(out).toContain('everyday creator');
    expect(out).toContain('a match for the photo');
  });
});


describe('Naskah per adegan dari pengguna', () => {
  const ugc = getTemplateById('ugc-affiliate')!;
  const base: Answers = {
    ...BASE_ANSWERS,
    contentMode: 'marketing',
    sellingStyle: 'soft',
    cast: 'person',
    voice: 'dialog',
    characterId: 'sinta',
    durationS: 20,
  };

  it('uses the user line verbatim, mutes scenes on request and keeps auto lines elsewhere', () => {
    const auto = generateOfflinePack(ugc, base);
    const line = 'Jujur aku kaget, serum ini cepat banget meresap dan kulitku jadi lebih cerah dalam seminggu.';
    const pack = generateOfflinePack(ugc, {
      ...base,
      sceneScripts: [{ mode: 'custom', text: line }, { mode: 'mute' }],
    });
    expect(pack.scenes[0].dialogue).toBe(line);
    expect(pack.scenes[0].prompt).toContain(`"${line}"`);
    expect(pack.scenes[1].dialogue).toBeUndefined();
    expect(pack.scenes[1].prompt).not.toContain('speaks naturally');
    // Scenes without a user choice keep the automatic script.
    expect(pack.scenes[2].dialogue).toBe(auto.scenes[2].dialogue);
  });

  it('turns speech on when the user writes a line with voice off, and cleans quotes', () => {
    const pack = generateOfflinePack(getTemplateById('iklan-sinematik-produk')!, {
      ...BASE_ANSWERS,
      contentMode: 'marketing',
      sellingStyle: 'sinematik',
      voice: 'none',
      sceneScripts: [{ mode: 'custom', text: 'Rasakan "kesegaran" alami di setiap tegukan.' }],
    });
    expect(pack.scenes[0].dialogue).toBe("Rasakan 'kesegaran' alami di setiap tegukan.");
    expect(pack.scenes[0].prompt).toContain('off-screen narrator only');
  });

  it('warns when a line is too long for an 8-second clip', () => {
    const long = Array.from({ length: 34 }, (_, i) => `kata${i}`).join(' ');
    const pack = generateOfflinePack(ugc, { ...base, sceneScripts: [{ mode: 'custom', text: long }] });
    expect(pack.scenes[0].tips.join(' ')).toContain('34 kata');
  });
});

describe('Panduan Google Flow sederhana untuk orang awam', () => {
  it('keeps every guide line short, one action per line, and few tips per scene', () => {
    for (const tpl of getAllTemplates()) {
      for (const hasPhoto of [false, true]) {
        const pack = generateOfflinePack(tpl, {
          ...BASE_ANSWERS,
          contentMode: tpl.mode,
          sellingStyle: tpl.sellingStyle,
          hasPhoto,
          cast: 'person',
          voice: 'dialog',
          characterId: 'sinta',
          durationS: 60,
        });
        for (const st of pack.steps) {
          expect(st.substeps.length).toBeLessThanOrEqual(5);
          for (const line of st.substeps) {
            expect(line).not.toContain('→');
            expect(line.length).toBeLessThanOrEqual(170);
          }
        }
        for (const sc of pack.scenes) expect(sc.tips.length).toBeLessThanOrEqual(5);
      }
    }
  });
});
