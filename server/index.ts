import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildFlowSteps,
  buildSceneVideoPrompt,
  cleanSingleLinePrompt,
  buildCharacterAssetPrompt,
  createOfflineSceneVariation,
  describeEndState,
  generateOfflinePack,
  HOOK_STRATEGIES,
  normalizeAnswers,
  VIDEO_STYLES,
} from '../shared/director';
import { getTemplateById } from '../shared/templates';
import {
  createPhotoGenLimiter,
  generateProductPhoto,
  parsePhotoGenRequest,
  PHOTO_GEN_BODY_LIMIT,
  photoGenConfigFromEnv,
  PhotoGenError,
} from '../shared/photo-gen';
import type { Answers, Pack, Scene } from '../shared/types';

// Lightweight .env loader (no external dotenv dependency needed)
function loadDotEnvFile() {
  const envPath = path.resolve(process.cwd(), '.env');
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, 'utf-8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}
loadDotEnvFile();

const app = new Hono();

// ---------- In-Memory Sliding Window Rate Limiter ----------
interface RateBucket {
  timestamps: number[];
}
const rateBuckets = new Map<string, RateBucket>();
const RATE_WINDOW_MS = 60_000;
const RATE_MAX_REQ = Number(process.env.RATE_LIMIT_PER_MIN || 30);

function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  const bucket = rateBuckets.get(ip) ?? { timestamps: [] };
  bucket.timestamps = bucket.timestamps.filter((t) => now - t < RATE_WINDOW_MS);
  if (bucket.timestamps.length >= RATE_MAX_REQ) {
    rateBuckets.set(ip, bucket);
    return false;
  }
  bucket.timestamps.push(now);
  rateBuckets.set(ip, bucket);
  return true;
}

setInterval(() => {
  const now = Date.now();
  for (const [ip, b] of rateBuckets.entries()) {
    const active = b.timestamps.filter((t) => now - t < RATE_WINDOW_MS);
    if (active.length === 0) rateBuckets.delete(ip);
    else b.timestamps = active;
  }
}, 5 * 60_000).unref();

// ---------- Hermes / 9Router Gateway Configuration ----------
interface GatewayConfig {
  enabled: boolean;
  providerLabel: string;
  endpointUrl: string;
  apiKey: string;
  model: string;
  timeoutMs: number;
}

function resolveChatCompletionsUrl(rawBase: string): string {
  const trimmed = rawBase.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (trimmed.endsWith('/chat/completions')) return trimmed;
  if (trimmed.endsWith('/v1')) return `${trimmed}/chat/completions`;
  return `${trimmed}/v1/chat/completions`;
}

function getGatewayConfig(): GatewayConfig {
  const baseUrl = (
    process.env.AI_BASE_URL ||
    process.env.HERMES_BASE_URL ||
    process.env.NINEROUTER_BASE_URL ||
    process.env.OPENAI_BASE_URL ||
    ''
  ).trim();

  const apiKey = (
    process.env.AI_API_KEY ||
    process.env.HERMES_API_KEY ||
    process.env.NINEROUTER_API_KEY ||
    process.env.OPENAI_API_KEY ||
    ''
  ).trim();

  const model = (
    process.env.AI_MODEL ||
    process.env.NINEROUTER_MODEL ||
    process.env.OPENAI_MODEL ||
    ''
  ).trim();

  const timeoutMs = Number(process.env.AI_TIMEOUT_MS || 45_000);
  const endpointUrl = resolveChatCompletionsUrl(baseUrl);
  const enabled = Boolean(endpointUrl && model);

  return {
    enabled,
    providerLabel: 'UGC Marketing AI',
    endpointUrl,
    apiKey,
    model: model || 'local',
    timeoutMs,
  };
}

async function callHermes9Router(systemPrompt: string, userPrompt: string): Promise<string> {
  const cfg = getGatewayConfig();
  if (!cfg.enabled) {
    throw new Error('Layanan AI belum dikonfigurasi.');
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), cfg.timeoutMs);

  try {
    const headers: Record<string, string> = {
      'content-type': 'application/json',
    };
    if (cfg.apiKey) {
      headers.authorization = `Bearer ${cfg.apiKey}`;
    }

    const res = await fetch(cfg.endpointUrl, {
      method: 'POST',
      signal: controller.signal,
      headers,
      body: JSON.stringify({
        model: cfg.model,
        temperature: 0.55,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      throw new Error(`Gateway HTTP ${res.status}: ${errBody.slice(0, 180)}`);
    }

    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    return data.choices?.[0]?.message?.content ?? '';
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Safely strips <think>...</think> reasoning blocks (from R1/Qwen/Hermes reasoning models in 9Router combos)
 * and markdown ```json fences before extracting JSON.
 */
function extractJsonObject<T>(raw: string): T | null {
  const withoutThink = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const withoutFences = withoutThink
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const start = withoutFences.indexOf('{');
  const end = withoutFences.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;

  try {
    return JSON.parse(withoutFences.slice(start, end + 1)) as T;
  } catch {
    return null;
  }
}

function stripEmojis(text: string): string {
  return text.replace(/[\p{Extended_Pictographic}\uFE0F]/gu, '').replace(/\s{2,}/g, ' ').trim();
}

function getClientIp(reqHeaders: Headers): string {
  return (
    reqHeaders.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    reqHeaders.get('x-real-ip')?.trim() ||
    'local'
  );
}

interface LlmDirectorPayload {
  productLock?: string;
  productAssetPrompt?: string;
  characterLock?: string;
  setting?: string;
  lighting?: string;
  scenes?: Array<{
    idx: number;
    descriptionId?: string;
    shot?: string;
    camera?: string;
    actionEn?: string;
    sfx?: string;
    dialogueId?: string;
  }>;
  captionId?: string;
  hashtags?: string[];
  episodeSummaryId?: string;
  cliffhangerId?: string;
}

// ---------- Akses tool: hanya lewat Member Area ----------
// Versi publik (production) hanya menyajikan landing page. Tool & API AI-nya hanya bisa dipakai
// dari Member Area (login + cek pembelian di sana). Set ALLOW_STANDALONE_TOOL=true untuk membuka lagi.
const MEMBER_TOOL_URL = (process.env.MEMBER_TOOL_URL || 'https://akbaralatas.com/member/studioflow').trim();
const STANDALONE_TOOL_ALLOWED =
  process.env.NODE_ENV !== 'production' || process.env.ALLOW_STANDALONE_TOOL === 'true';
const TOOL_PAGE_RE = /^\/(buat|foto|proyek|template|pustaka|massal|pengaturan)(\/|$)/;

if (!STANDALONE_TOOL_ALLOWED) {
  app.use('/api/director/*', async (c) =>
    c.json(
      { ok: false, error: 'UGC Marketing hanya bisa dipakai dari Member Area.', memberUrl: MEMBER_TOOL_URL },
      403
    )
  );
  app.use('/api/photo/*', async (c) =>
    c.json(
      { ok: false, error: 'UGC Marketing hanya bisa dipakai dari Member Area.', memberUrl: MEMBER_TOOL_URL },
      403
    )
  );
  app.use('*', async (c, next) => {
    if (c.req.method === 'GET' && TOOL_PAGE_RE.test(c.req.path)) return c.redirect(MEMBER_TOOL_URL, 302);
    await next();
  });
}

// ---------- API Routes ----------
app.get('/api/health', (c) => {
  const cfg = getGatewayConfig();
  return c.json({
    ok: true,
    version: '1.0.0',
    llmAvailable: cfg.enabled,
    provider: null,
    model: cfg.enabled ? 'active' : 'local',
    photoGenAvailable: photoGenConfigFromEnv(process.env).enabled,
  });
});

app.post('/api/director/ping', async (c) => {
  const cfg = getGatewayConfig();
  if (!cfg.enabled) {
    return c.json(
      {
        ok: false,
        message: 'Layanan AI sedang dalam mode lokal.',
      },
      400
    );
  }
  const t0 = Date.now();
  try {
    await callHermes9Router(
      'Reply ONLY with valid JSON: {"status":"ready"}',
      'ping'
    );
    const ms = Date.now() - t0;
    return c.json({
      ok: true,
      latencyMs: ms,
      model: 'active',
      provider: null,
    });
  } catch {
    return c.json(
      {
        ok: false,
        message: 'Gagal menghubungi layanan AI.',
      },
      502
    );
  }
});

app.post('/api/director/enrich', async (c) => {
  const ip = getClientIp(c.req.raw.headers);
  if (!checkRateLimit(ip)) {
    return c.json({ error: 'Terlalu banyak permintaan. Coba lagi dalam beberapa detik.' }, 429);
  }

  let body: { templateId?: string; answers?: Answers };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Payload JSON tidak valid.' }, 400);
  }

  const template = body.templateId ? getTemplateById(body.templateId) : undefined;
  if (!template || !body.answers) {
    return c.json({ error: 'Template atau jawaban wizard tidak lengkap.' }, 400);
  }

  let basePack: Pack;
  const normalized = normalizeAnswers(body.answers);
  try {
    basePack = generateOfflinePack(template, normalized);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : 'Gagal menyusun paket prompt.' }, 400);
  }

  const cfg = getGatewayConfig();
  if (!cfg.enabled) {
    return c.json({ pack: basePack, enriched: false, fallbackReason: 'no_gateway_configured' });
  }

  try {
    const selectedVideoStyle = VIDEO_STYLES[normalized.videoStyle || 'real-live'];
    const selectedHook = HOOK_STRATEGIES[normalized.hookStyle || 'rahasia-pov'];
    const isMarketing = normalized.contentMode === 'marketing';
    const isHardSelling = isMarketing && normalized.sellingStyle === 'hard';
    const isCinematic = isMarketing && normalized.sellingStyle === 'sinematik';
    const activeHookTitle = isMarketing
      ? isHardSelling || isCinematic
        ? selectedHook.marketingName
        : selectedHook.softSellingName
      : selectedHook.name;

    const voiceDirective = !isMarketing
      ? [
          '1. AUTHENTIC CONTENT CREATOR VOICE (MODE = KONTEN BIASA / GENERAL):',
          '- Treat the input topic strictly as general creator content — NEVER write online-shop sales copy, promos, or packaging descriptions.',
          '- Spoken lines ("dialogueId") MUST sound like a charismatic Indonesian content creator speaking casually to viewers ("aku / kamu / kita", intriguing insights, natural storytelling).',
        ]
      : isCinematic
        ? [
            '1. CINEMATIC PRODUCT COMMERCIAL (MODE = MARKETING · IKLAN SINEMATIK):',
            '- This is a premium TV-style product commercial built from the product photo uploaded by the user. The product is the hero of every scene; nobody speaks to the camera.',
            '- Spoken lines ("dialogueId") are an off-screen Indonesian narrator voice-over: confident, warm, premium brand copy (never "aku/gue", never affiliate slang, never fake claims or invented certifications).',
            '- "actionEn" must describe the product shown exactly as in the reference photo (same packaging, label, logo, colors). Never ask for the product to change shape, open in impossible ways, or show new printed text. Use "storyNote" from the user as the real ingredients/materials for close-ups.',
            '- Leave clean empty space in close-up and final packshot frames for benefit badges and slogan that the user adds in editing. The final scene ends on a still, front-facing packshot.',
          ]
        : isHardSelling
        ? [
            '1. DIRECT-RESPONSE HARD SELLING VOICE (MODE = MARKETING · HARD SELLING):',
            '- Go straight to the point from second 0.0! Spotlight the product/service immediately, showcase concrete proof of its advantages, create strong urgency/desire, and close with a decisive purchase/conversion CTA.',
            '- Spoken lines ("dialogueId") must be punchy, persuasive, high-energy Indonesian commercial/affiliate copy that drives immediate checkout or click.',
          ]
        : [
            '1. ORGANIC SOFT SELLING VOICE (MODE = MARKETING · SOFT SELLING):',
            '- ANTI-SKIP RULE: Open the first 70% of the video like organic everyday storytelling, relatable POV, or helpful education WITHOUT sounding like an ad or pushing a sale early!',
            '- Introduce the product/service naturally near the middle-to-end as what personally helped the creator, and close with a gentle, friendly, non-pushy recommendation ("kalau penasaran boleh cek di bio ya").',
          ];

    const productPhotoDirective =
      isMarketing && !isCinematic && normalized.hasPhoto
        ? [
            '- PRODUCT PHOTO ATTACHED: whenever the product appears, the character holds or uses the product shown in the photo with the front label facing the camera. Never describe a different package, color or label, and never cover the logo with fingers.',
          ]
        : [];

    const isSeries = normalized.seriesMode === 'series';
    const episodeNumber = normalized.episodeNumber ?? 1;
    const seriesDirective = isSeries
      ? [
          '',
          `6. SERIES / EPISODE CONTINUITY (this video is Episode ${episodeNumber} of the mini-series "${normalized.seriesTitle}"):`,
          '- Write this video as one chapter of an ongoing story, not a standalone ad or lesson.',
          episodeNumber === 1
            ? '- Episode 1: establish the character, place and the central question or conflict within the first scene, then build toward it.'
            : '- Scene idx 0 is a COLD OPEN: sentence 1 is a one-breath "previously" recap of the story so far (max 12 words, never a greeting or re-introduction); sentence 2 starts this episode\'s new development ("episodeGoal" if given).',
          '- Every middle scene moves the plot forward with NEW information. Never repeat lines, beats, jokes or reveals already used in "storySoFar".',
          `- The final scene gives a small payoff for this episode, then opens a fresh twist or question that is NOT resolved, and ends with a short spoken tease such as "lanjut di part ${episodeNumber + 1} ya". Its actionEn must end on the character reacting to that twist.`,
          episodeNumber > 1
            ? '- Continuity locks from earlier episodes are fixed: keep the same character, wardrobe, location layout, props and lighting. Return "characterLock", "setting" and "lighting" unchanged.'
            : '- Keep wardrobe, location and lighting simple and distinctive so later episodes can match them exactly.',
          '- Also return "episodeSummaryId" (1-2 Bahasa Indonesia sentences on what happened in THIS episode, for the next episode\'s recap) and "cliffhangerId" (the unresolved question this episode ends on).',
        ]
      : [];
    const realismDirective = basePack.bible.realismLock
      ? [
          '',
          '7. UGC LOOK (NON-NEGOTIABLE — the result must look like a casual creator phone video, not an ad shoot):',
          '- "actionEn" describes ordinary phone-recorded behaviour: phone held at arm\'s length or propped on a shelf, small reframing, glancing at the product or briefly away while thinking, natural pauses, a lived-in home room. Never cinematic camera moves, studio lighting, slow motion or glossy ad posing.',
          '- "dialogueId" must sound unscripted: casual Indonesian with natural fillers (eh, jujur, nah, kayaknya), honest specific sensory details (tekstur, wangi, kapan dipakai, berapa lama), small hesitations and personal opinion. Avoid ad-like superlatives and slogans.',
          '- "shot" stays a smartphone framing (selfie medium close-up, 24-26mm phone lens) and "camera" stays handheld or propped phone.',
        ]
      : [];
    const extraSchema = isSeries
      ? [
          '  "episodeSummaryId": "1-2 sentence Bahasa Indonesia summary of this episode",',
          '  "cliffhangerId": "the unresolved question or twist this episode ends on, in Bahasa Indonesia",',
        ]
      : [];

    const systemPrompt = [
      isMarketing
        ? isCinematic
          ? 'You are UGC Marketing Master Product Commercial Director (TV-grade product cinematography) & Veo 3.1 Director.'
          : isHardSelling
          ? 'You are UGC Marketing Master Direct-Response Hard-Selling Commercial & Veo 3.1 Director.'
          : 'You are UGC Marketing Master Organic Soft-Selling Storyteller, UGC Creator & Veo 3.1 Director.'
        : 'You are UGC Marketing Master Content Creator Scriptwriter & Veo 3.1 Director for TikTok, Reels, YouTube Shorts, and YouTube.',
      'Follow this strict Content Strategy & Prompt Engineering Hierarchy:',
      '',
      ...voiceDirective,
      ...productPhotoDirective,
      '',
      '2. VISUAL MEDIUM LOCK (NON-NEGOTIABLE):',
      `- Every scene and reference asset MUST strictly render in "${selectedVideoStyle.name}" (${selectedVideoStyle.mediumLock}).`,
      '- If Minecraft/Voxel, everything is 3D cubic pixel blocks. If 2D Anime, cel-shaded hand-drawn 2D sakuga. If 3D Cartoon, Pixar-grade stylized 3D CGI. If Real Live-Action, authentic cinema lens physics.',
      '',
      '3. CHARACTER CONSISTENCY (NON-NEGOTIABLE WHEN cast == "person"):',
      basePack.bible.characterLock
        ? `- A locked main creator/character is active: "${basePack.bible.characterName}" -> ${basePack.bible.characterLock}.`
        : '- No human character is active (cast == "product"); focus strictly on visual metaphors, environments, and objects.',
      '- When a character is active, EVERY scene actionEn features this same original fictional character (same name, hairstyle, eyewear/hijab and outfit). Never introduce random strangers or change clothing across scenes.',
      '- SAFE WORDING FOR GOOGLE FLOW (prompts with these words get rejected under the prominent-people policy): never write "real person", "same exact person", "identical face", "face geometry", "likeness", "replica", "forensic", celebrity or public-figure names. Describe characters as original fictional characters and products as matching the reference image.',
      normalized.characterCustom?.trim()
        ? `- Refine the user's custom character description ("${normalized.characterCustom.trim()}") into a detailed English "characterLock" for an original fictional character specifying age, Indonesian/heritage look, hair style/parting, glasses/no-glasses, top & bottom clothing colors, rendered in ${selectedVideoStyle.characterAdapterEn}.`
        : '- Keep "characterLock" the same as the provided character description.',
      '',
      '4. GOOGLE FLOW 8-SECOND CLIP DENSITY, CONTEXTUAL CONTINUITY & TONE PACING (CRITICAL):',
      '- Every generated clip in Google Flow Veo 3.1 is a FULL 8-SECOND VIDEO (0.0s - 8.0s). Short 8-12 word sentences leave awkward silence or cause Veo to hallucinate gibberish!',
      '- When voiceMode != "none", EVERY scene "dialogueId" MUST be substantive, information-rich Bahasa Indonesia calibrated strictly for ~7.0 seconds of natural speech: target 20 to 26 Indonesian words (typically 2 tight, punchy, informative sentences per scene — NEVER a sparse 1-line filler or bare 5-word CTA!).',
      '- STAY 100% ON-CONTEXT & ZERO REPETITION: Pack every scene with real, concrete insight, steps, examples, mechanisms, or product proof directly grounded in the user\'s "product", "advantages", and "storyNote". Never repeat the same point across two scenes; every scene MUST advance the story by one distinct step.',
      '- SEAMLESS SCENE-TO-SCENE FLOW: Write all scenes as ONE continuous script divided into 8-second chapters. Middle scenes (idx >= 1) MUST NEVER restart with greetings ("Halo", "Hai guys") — instead start with natural conversational Indonesian connectors ("Nah, ...", "Masalahnya, ...", "Kenapa bisa gitu? ...", "Menariknya lagi, ...", "Dari situ baru kerasa ...", "Terus kalau dilihat ...") that directly pick up the thought from the previous scene and lead smoothly into the next scene!',
      '- OPENING & CLOSING TONE PER 8-SECOND SCENE (MUST FIT 0.3s - 7.5s CLEANLY):',
      `  * Scene idx 0 (Opening Hook — "${activeHookTitle}"): Execute ${isCinematic ? 'a scroll-stopping PRODUCT reveal (light, motion and camera only, no person)' : selectedHook.visualHookEn}. Open 0.0s-3.0s with an immediate scroll-stopping hook sentence, immediately followed (3.0s-7.4s) by a second curiosity-deepening bridging sentence (total 20-25 words) whose ending pulls smoothly into Scene 1 without sounding finished.`,
      '  * Middle Scenes (0 < idx < last): Open smoothly continuing the exact energy and train of thought of the prior scene, deliver rich concrete substance in the middle, and finish the second sentence with a natural forward-leaning handoff toward the next scene (total 20-26 words).',
      '  * Final Scene (idx == last): Open smoothly continuing from the previous scene, deliver a satisfying takeaway/payoff tying back to the topic/product, and land the user\'s "cta" naturally with a warm, decisive, complete closing cadence (total 20-25 words — NEVER just a bare CTA phrase).',
      '- 8-SECOND VISUAL PROGRESSION IN "actionEn": Structure every scene\'s "actionEn" so the visual motion stays alive across all 8 seconds (opening beat 0-2.5s -> core expressive gesture/demonstration 2.5-6.5s -> smooth visual settle/transition beat 6.5-8.0s) with ZERO on-screen text or static freeze.',
      '- USER SCRIPTS: when sceneStructure[idx].userScript is a sentence, the user wrote that line. Return it as "dialogueId" EXACTLY as written (never rewrite, shorten or translate it) and make "actionEn" match what is being said. When userScript is "MUTE", "dialogueId" must be an empty string and the scene has no speech.',
      ...seriesDirective,
      ...realismDirective,
      '',
      '5. STRICT OUTPUT SCHEMA (valid JSON only, zero emojis, zero on-screen text/subtitles/words inside video frames):',
      '{',
      '  "productLock": "English visual consistency lock for either the promoted product (marketing mode) or the topic visual motif (creator mode)",',
      '  "productAssetPrompt": "English Nano Banana reference image prompt rendered strictly in the chosen Visual Medium, no text, no watermark",',
      '  "characterLock": "Detailed English appearance description of the original fictional character if cast == person, else empty string",',
      '  "setting": "English environment description matching the topic, chosen Visual Medium, and vibe",',
      '  "lighting": "English lighting setup",',
      '  "scenes": [',
      '    {',
      '      "idx": 0,',
      '      "descriptionId": "Clear Bahasa Indonesia scene explanation (no emojis)",',
      '      "shot": "English lens/framing",',
      '      "camera": "English single continuous camera movement",',
      '      "actionEn": "Vivid 8-second English visual action with opening-middle-closing motion progression (NO written words/titles/subtitles in frame)",',
      '      "sfx": "English sound effect",',
      '      "dialogueId": "Rich 20-26 word (2-sentence) connected Bahasa Indonesia spoken script calibrated for an 8-second clip if voiceMode != none, else empty string"',
      '    }',
      '  ],',
      ...extraSchema,
      '  "captionId": "Engaging Bahasa Indonesia caption without emojis",',
      '  "hashtags": ["#tag1", "#tag2", "#tag3", "#tag4"]',
      '}',
    ].join('\n');

    const totalScenes = basePack.scenes.length;
    const userPrompt = JSON.stringify({
      contentMode: normalized.contentMode,
      sellingStyle: normalized.sellingStyle || null,
      templateName: template.name,
      clipLengthSeconds: 8,
      totalScenes,
      targetDialogueWordsPerScene: normalized.voice === 'none' ? 0 : '20-26 Indonesian words (2 tight connected sentences filling ~7.0s inside each 8s Veo clip)',
      videoStyle: {
        id: selectedVideoStyle.id,
        name: selectedVideoStyle.name,
        mediumLock: selectedVideoStyle.mediumLock,
      },
      hookStrategy: {
        id: selectedHook.id,
        name: selectedHook.name,
        customHookLine: normalized.customHookLine || '',
      },
      product: normalized.product,
      customProductDetail: normalized.productLockCustom || '',
      hasRealPhoto: normalized.hasPhoto,
      productUse: basePack.bible.wearLock
        ? `WORN on the body (${normalized.wearSlot}); the character always WEARS the product in every scene and never just holds it up`
        : 'held or shown in the hand',
      advantages: normalized.advantages,
      storyNote: normalized.story || '',
      cta: normalized.cta,
      vibe: normalized.vibe,
      cast: normalized.cast,
      characterName: basePack.bible.characterName || '',
      characterLock: basePack.bible.characterLock || '',
      customCharacterInput: normalized.characterCustom || '',
      voiceMode: normalized.voice,
      aspectRatio: normalized.aspect,
      series: isSeries
        ? {
            title: normalized.seriesTitle,
            episodeNumber,
            episodeGoal: normalized.episodeGoal || '',
            storySoFar: (normalized.previousEpisodes || []).map((ep) => ({
              part: ep.number,
              whatHappened: ep.goalId || ep.summaryId,
              endedOn: ep.cliffhangerId,
              finalVisualMoment: ep.endStateEn,
            })),
          }
        : null,
      sceneStructure: basePack.scenes.map((s, idx) => ({
        idx: s.idx,
        position: idx === 0 ? 'OPENING_HOOK' : idx === totalScenes - 1 ? 'FINAL_CLOSING' : 'MIDDLE_CONTINUATION',
        role: s.role,
        label: s.label,
        prevBeat: idx > 0 ? basePack.scenes[idx - 1].label : null,
        nextBeat: idx < totalScenes - 1 ? basePack.scenes[idx + 1].label : null,
        durationS: s.durationS,
        fallbackActionEn: s.actionEn,
        userScript:
          normalized.sceneScripts?.[idx]?.mode === 'custom'
            ? s.dialogue || null
            : normalized.sceneScripts?.[idx]?.mode === 'mute'
              ? 'MUTE'
              : null,
      })),
    });

    const rawText = await callHermes9Router(systemPrompt, userPrompt);
    const parsed = extractJsonObject<LlmDirectorPayload>(rawText);
    if (!parsed || !Array.isArray(parsed.scenes) || parsed.scenes.length === 0) {
      return c.json({ pack: basePack, enriched: false, fallbackReason: 'invalid_llm_json' });
    }

    let productLock = parsed.productLock
      ? cleanSingleLinePrompt(stripEmojis(parsed.productLock))
      : basePack.bible.productLock;
    if (normalized.hasPhoto && !productLock.toLowerCase().includes('reference image')) {
      productLock += ', matching the attached product reference image exactly';
    }

    // Later episodes keep the world locked from episode 1; the model may not rewrite it.
    const worldLocked = isSeries && Boolean(normalized.continuity);
    if (worldLocked) {
      productLock = basePack.bible.productLock;
    }

    const resolvedCharLock =
      !worldLocked &&
      normalized.cast === 'person' &&
      normalized.avatarSource !== 'photo' &&
      normalized.characterCustom?.trim() &&
      parsed.characterLock
        ? cleanSingleLinePrompt(stripEmojis(parsed.characterLock))
        : basePack.bible.characterLock;

    const bible: Pack['bible'] = {
      ...basePack.bible,
      productLock,
      characterLock: resolvedCharLock,
      setting:
        !worldLocked && parsed.setting
          ? cleanSingleLinePrompt(stripEmojis(parsed.setting))
          : basePack.bible.setting,
      lighting:
        !worldLocked && parsed.lighting
          ? cleanSingleLinePrompt(stripEmojis(parsed.lighting))
          : basePack.bible.lighting,
      source: 'llm',
    };

    const assets = basePack.assets.map((asset) => {
      if (asset.id === 'product' && parsed.productAssetPrompt && !asset.upload) {
        return {
          ...asset,
          prompt: cleanSingleLinePrompt(stripEmojis(parsed.productAssetPrompt)),
        };
      }
      if (asset.id === 'character' && bible.characterLock && !asset.upload) {
        return {
          ...asset,
          prompt: buildCharacterAssetPrompt(bible.characterLock, selectedVideoStyle, bible.palette, {
            wear: bible.wearLock && normalized.wearSlot ? { product: bible.product, slot: normalized.wearSlot } : undefined,
            fromAvatarPhoto: bible.avatarFromPhoto,
          }),
        };
      }
      return asset;
    });

    const scenes: Scene[] = basePack.scenes.map((sc, idx) => {
      const match = parsed.scenes?.find((x) => x.idx === sc.idx);
      const pacingCtx = {
        sceneIdx: idx,
        totalScenes: basePack.scenes.length,
        prevLabel: idx > 0 ? basePack.scenes[idx - 1].label : undefined,
        nextLabel: idx < basePack.scenes.length - 1 ? basePack.scenes[idx + 1].label : undefined,
        episodeNumber: basePack.episode?.number,
      };
      if (!match) {
        const rebuilt: Scene = { ...sc };
        rebuilt.prompt = buildSceneVideoPrompt(bible, rebuilt, rebuilt.actionEn, normalized.voice, pacingCtx);
        return rebuilt;
      }
      const actionEn = match.actionEn ? cleanSingleLinePrompt(stripEmojis(match.actionEn)) : sc.actionEn;
      const description = match.descriptionId ? stripEmojis(match.descriptionId) : sc.description;
      const shot = match.shot ? cleanSingleLinePrompt(stripEmojis(match.shot)) : sc.shot;
      const camera = match.camera ? cleanSingleLinePrompt(stripEmojis(match.camera)) : sc.camera;
      const sfx = match.sfx ? cleanSingleLinePrompt(stripEmojis(match.sfx)) : sc.sfx;
      const userScripted = Boolean(
        normalized.sceneScripts?.[idx] && normalized.sceneScripts[idx].mode !== 'auto'
      );
      const dialogue = userScripted
        ? sc.dialogue
        : normalized.voice !== 'none' && match.dialogueId
          ? stripEmojis(match.dialogueId)
          : sc.dialogue;

      const updated: Scene = { ...sc, description, shot, camera, actionEn, sfx, dialogue };
      updated.prompt = buildSceneVideoPrompt(bible, updated, updated.actionEn, normalized.voice, pacingCtx);
      return updated;
    });

    const caption = parsed.captionId ? stripEmojis(parsed.captionId) : basePack.caption;
    const hashtags =
      Array.isArray(parsed.hashtags) && parsed.hashtags.length > 0
        ? parsed.hashtags
            .map((h) => (h.startsWith('#') ? stripEmojis(h) : `#${stripEmojis(h)}`))
            .slice(0, 6)
        : basePack.hashtags;

    let episode = basePack.episode;
    if (episode) {
      const last = scenes[scenes.length - 1];
      episode = {
        ...episode,
        summaryId: parsed.episodeSummaryId
          ? stripEmojis(parsed.episodeSummaryId)
          : episode.summaryId,
        cliffhangerId: parsed.cliffhangerId
          ? stripEmojis(parsed.cliffhangerId)
          : last.dialogue || episode.cliffhangerId,
        previouslyId:
          episode.number > 1 && scenes[0].dialogue ? scenes[0].dialogue : episode.previouslyId,
        endStateEn: describeEndState(last.actionEn, bible),
      };
    }

    const enrichedBase: Omit<Pack, 'steps' | 'guideUpdatedAt'> = {
      ...basePack,
      bible,
      assets,
      scenes,
      caption:
        episode && parsed.captionId
          ? `Part ${episode.number} · ${episode.seriesTitle} — ${caption} Lanjut ke part ${episode.number + 1}, follow biar nggak ketinggalan!`
          : caption,
      hashtags: episode ? [...hashtags.slice(0, 3), `#part${episode.number}`, '#bersambung'] : hashtags,
      episode,
    };

    const finalPack: Pack = {
      ...enrichedBase,
      steps: buildFlowSteps(enrichedBase, normalized),
      guideUpdatedAt: basePack.guideUpdatedAt,
    };

    return c.json({ pack: finalPack, enriched: true });
  } catch {
    return c.json({ pack: basePack, enriched: false, fallbackReason: 'upstream_error' });
  }
});

app.post('/api/director/variation', async (c) => {
  const ip = getClientIp(c.req.raw.headers);
  if (!checkRateLimit(ip)) {
    return c.json({ error: 'Terlalu banyak permintaan. Coba lagi sebentar.' }, 429);
  }

  let body: { scene?: Scene; bible?: Pack['bible']; answers?: Answers; seed?: number };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Payload tidak valid.' }, 400);
  }

  if (!body.scene || !body.bible || !body.answers) {
    return c.json({ error: 'Data scene tidak lengkap.' }, 400);
  }

  const normalized = normalizeAnswers(body.answers);
  const offlineVar = createOfflineSceneVariation(
    body.scene,
    body.bible,
    normalized,
    body.seed ?? Date.now()
  );

  const cfg = getGatewayConfig();
  if (!cfg.enabled) {
    return c.json({ scene: offlineVar, source: 'offline' });
  }

  try {
    const sys =
      'Output ONLY valid JSON (no markdown commentary): {"shot":"camera lens & framing in English","camera":"single continuous 8-second camera movement in English","actionEn":"fresh alternative 8-second physical action in English for Veo 3.1 with clear opening (0-2.5s), middle (2.5-6.5s), and closing beat settle (6.5-8s) without any on-screen text","descriptionId":"clear Bahasa Indonesia description without emojis"}';
    const usr = JSON.stringify({
      product: normalized.product,
      role: body.scene.label,
      dialogueContext: body.scene.dialogue || '',
      currentDescription: body.scene.description,
      currentAction: body.scene.actionEn,
      clipLengthSeconds: 8,
    });
    const raw = await callHermes9Router(sys, usr);
    const parsed = extractJsonObject<{
      shot?: string;
      camera?: string;
      actionEn?: string;
      descriptionId?: string;
    }>(raw);

    if (!parsed?.actionEn) {
      return c.json({ scene: offlineVar, source: 'offline' });
    }
    const nextScene: Scene = {
      ...body.scene,
      shot: parsed.shot ? stripEmojis(parsed.shot) : offlineVar.shot,
      camera: parsed.camera ? stripEmojis(parsed.camera) : body.scene.camera,
      actionEn: cleanSingleLinePrompt(stripEmojis(parsed.actionEn)),
      description: parsed.descriptionId ? stripEmojis(parsed.descriptionId) : body.scene.description,
    };
    nextScene.prompt = buildSceneVideoPrompt(body.bible, nextScene, nextScene.actionEn, normalized.voice);
    return c.json({ scene: nextScene, source: 'llm' });
  } catch {
    return c.json({ scene: offlineVar, source: 'offline' });
  }
});

// ---------- Generate foto produk (terkunci sampai PHOTO_GEN_API_KEY diisi) ----------
const photoGenConfig = photoGenConfigFromEnv(process.env);
const photoGenLimiter = createPhotoGenLimiter(photoGenConfig.perMinute, photoGenConfig.dailyLimit);

app.post('/api/photo/generate', async (c) => {
  if (!photoGenConfig.enabled) {
    return c.json({ ok: false, error: 'Fitur buat foto segera hadir.' }, 503);
  }
  const len = Number(c.req.header('content-length') || 0);
  if (len > PHOTO_GEN_BODY_LIMIT) return c.json({ ok: false, error: 'Foto produk terlalu besar.' }, 413);
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ ok: false, error: 'Permintaan tidak valid.' }, 400);
  }
  const req = parsePhotoGenRequest(body);
  if (typeof req === 'string') return c.json({ ok: false, error: req }, 400);
  const key = getClientIp(c.req.raw.headers);
  const blocked = photoGenLimiter.take(key);
  if (blocked) return c.json({ ok: false, error: blocked }, 429);
  try {
    const image = await generateProductPhoto(photoGenConfig, req);
    return c.json({ ok: true, image, remaining: photoGenLimiter.remaining(key) });
  } catch (err) {
    photoGenLimiter.refund(key);
    const e = err instanceof PhotoGenError ? err : new PhotoGenError('Gagal membuat foto. Coba lagi.', 502);
    return c.json({ ok: false, error: e.message }, e.status as 400);
  }
});

// ---------- Static SPA Serving (Production) ----------
const clientDist = path.resolve(process.cwd(), 'dist/client');
if (fs.existsSync(clientDist)) {
  app.use('/assets/*', async (c, next) => {
    await next();
    c.header('Cache-Control', 'public, max-age=31536000, immutable');
  });
  app.use('/showcase/*', async (c, next) => {
    await next();
    c.header('Cache-Control', 'public, max-age=604800');
  });
  app.use('/style-previews/*', async (c, next) => {
    await next();
    c.header('Cache-Control', 'public, max-age=604800');
  });
  app.use('/*', serveStatic({ root: './dist/client' }));
  app.get('*', (c) => {
    const indexHtml = fs.readFileSync(path.join(clientDist, 'index.html'), 'utf-8');
    return c.html(indexHtml);
  });
}

const port = Number(process.env.PORT || 8787);
serve({ fetch: app.fetch, port }, (info) => {
  const cfg = getGatewayConfig();
  console.log(
    `[studioflow-server] listening on http://0.0.0.0:${info.port} (AI Gateway: ${
      cfg.enabled ? `${cfg.providerLabel} -> ${cfg.model}` : 'belum diisi di .env (fallback lokal aktif)'
    })`
  );
});
