import React, { useEffect, useMemo, useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  Blocks,
  BookmarkPlus,
  Box,
  Camera,
  Check,
  Clapperboard,
  Compass,
  Eye,
  Film,
  Flame,
  HelpCircle,
  Layers,
  Maximize2,
  Monitor,
  PenTool,
  Plus,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Sun,
  ChevronDown,
  Zap,
} from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { TutorialVideoCard } from '@/components/ui/TutorialVideoCard';
import {
  buildCustomCharacterLock,
  CHARACTERS,
  CINEMATIC_CTA_SUGGESTIONS,
  generateOfflinePack,
  HARD_SELLING_CTA_SUGGESTIONS,
  HOOK_STRATEGIES,
  MARKETING_ADVANTAGE_SUGGESTIONS,
  MODEL_CHOICES,
  MUSIC_LABELS,
  scriptWordCount,
  SOFT_SELLING_CTA_SUGGESTIONS,
  VIBES,
  VIDEO_STYLES,
  WEAR_SLOT_ORDER,
  WEAR_SLOTS,
} from '@shared/director';
import {
  getAllTemplates,
  getPlanForDuration,
  getTemplateById,
  getTemplatesByMode,
} from '@shared/templates';
import { FREE_TEMPLATE_ID, GENRES, isGenreId, titleFromIdea } from '@shared/genres';
import type {
  Answers,
  AvatarGender,
  AvatarSource,
  ProductUse,
  AspectRatio,
  CastChoice,
  ContentMode,
  DurationChoice,
  GenreId,
  HookStrategyId,
  MusicChoice,
  Project,
  QualityTier,
  SceneScript,
  SceneScriptMode,
  SellingStyle,
  SeriesMode,
  TryOnFormat,
  VibeId,
  VideoStyleId,
  VoiceChoice,
  WearSlot,
} from '@shared/types';
import { generatePackSmart, resolveAssetUrl } from '@/lib/api';
import { AppShell } from '@/components/layout/AppShell';
import {
  Button,
  Chip,
  ProgressBar,
  RadioOption,
  SegmentedControl,
  Tag,
} from '@/components/ui/Primitives';
import { CustomModal, CustomSelect } from '@/components/ui/CustomControls';
import { FreeIdeaStep, VIDEO_KIND_PATH, VideoKindPicker, type VideoKind } from '@/components/VideoType';
import { PhotoPicker } from '@/components/ui/PhotoPicker';
import { TryOnItemsEditor } from '@/components/TryOnItemsEditor';
import { getCurrentAvatar } from '@/lib/avatar';
import { VibePalettePreview } from '@/components/ui/StoryVisuals';

// Tiga langkah untuk orang awam: isi data -> pilih gaya -> ukuran & buat. Pengaturan lanjutan ada di langkah 3,
// tersembunyi di "Atur lebih detail" dengan nilai bawaan yang sudah bagus.
const GUIDED_STEPS = [
  { num: 1, label: 'Isi data' },
  { num: 2, label: 'Gaya video' },
  { num: 3, label: 'Ukuran & buat' },
];

const VIDEO_STYLE_ICONS: Record<VideoStyleId, React.ReactNode> = {
  'real-live': <Camera size={20} strokeWidth={2} />,
  'kartun-3d': <Box size={20} strokeWidth={2} />,
  'minecraft-voxel': <Blocks size={20} strokeWidth={2} />,
  'animasi-2d': <PenTool size={20} strokeWidth={2} />,
  'real-ugc': <Smartphone size={20} strokeWidth={2} />,
  'clay-stopmotion': <Layers size={20} strokeWidth={2} />,
  'miniatur-diorama': <Compass size={20} strokeWidth={2} />,
  'iklan-studio': <Film size={20} strokeWidth={2} />,
};

const VIDEO_STYLE_ORDER: VideoStyleId[] = [
  'real-ugc',
  'real-live',
  'kartun-3d',
  'minecraft-voxel',
  'animasi-2d',
  'clay-stopmotion',
  'miniatur-diorama',
  'iklan-studio',
];

/** Video Bebas: gaya film & animasi dulu, gaya jualan (rekaman HP, iklan TV) di akhir. */
const FREE_STYLE_ORDER: VideoStyleId[] = [
  'real-live',
  'kartun-3d',
  'animasi-2d',
  'clay-stopmotion',
  'minecraft-voxel',
  'miniatur-diorama',
  'real-ugc',
  'iklan-studio',
];

const HOOK_ICONS: Record<HookStrategyId, React.ReactNode> = {
  'visual-kejutan': <Zap size={19} strokeWidth={2} />,
  'masalah-relatable': <HelpCircle size={19} strokeWidth={2} />,
  'transformasi-instan': <RefreshCw size={19} strokeWidth={2} />,
  'rahasia-pov': <Eye size={19} strokeWidth={2} />,
  'skala-unik': <Flame size={19} strokeWidth={2} />,
  'bukti-langsung': <ShieldCheck size={19} strokeWidth={2} />,
};

const HOOK_ORDER: HookStrategyId[] = [
  'rahasia-pov',
  'masalah-relatable',
  'visual-kejutan',
  'transformasi-instan',
  'skala-unik',
  'bukti-langsung',
];

const SOFT_CTA_DEFAULT = 'Yang penasaran sama yang aku pakai, infonya aku taruh di bio ya';
const HARD_CTA_DEFAULT = 'Klik keranjang kuning sekarang mumpung masih promo';

function defaultCtaFor(selling: SellingStyle): string {
  if (selling === 'sinematik') return CINEMATIC_CTA_SUGGESTIONS[0];
  return selling === 'hard' ? HARD_CTA_DEFAULT : SOFT_CTA_DEFAULT;
}

/** Iklan sinematik: produk jadi bintang. Style iklan TV, narator, tanpa presenter, foto produk asli. */
const CINEMATIC_DEFAULTS: Partial<Answers> = {
  videoStyle: 'iklan-studio',
  voice: 'narasi',
  cast: 'product',
  hasPhoto: true,
  music: 'sinematik',
  hookStyle: 'visual-kejutan',
};

/** Kembali dari sinematik ke gaya UGC: kreator bicara dengan kamera HP. */
const UGC_DEFAULTS: Partial<Answers> = {
  videoStyle: 'real-ugc',
  voice: 'dialog',
  cast: 'person',
  music: 'santai',
};

/** Template lama (konten non-jualan) -> jenis cerita yang paling dekat. */
const TEMPLATE_GENRE: Record<string, GenreId> = {
  'drama-cerita': 'drama',
  'pov-relatable': 'komedi',
  'edukasi-tips': 'edukasi',
  'listicle-langkah': 'edukasi',
  'opini-insight': 'edukasi',
  'showcase-sinematik': 'sinematik',
};

/** /buat = Video Affiliate, /bebas = Video Bebas. Tautan lama (draf/template) diarahkan ke tipe yang sesuai. */
export function WizardPage({ kind }: { kind: VideoKind }) {
  const [searchParams] = useSearchParams();
  const { projects } = useApp();
  const draft = projects.find((p) => p.id === searchParams.get('draft'));
  const mode = draft?.answers.contentMode ?? getTemplateById(draft?.templateId ?? searchParams.get('template') ?? '')?.mode;
  const actual: VideoKind = mode ? (mode === 'marketing' ? 'affiliate' : 'bebas') : kind;
  if (actual !== kind) return <Navigate to={`${VIDEO_KIND_PATH[actual]}?${searchParams.toString()}`} replace />;
  return <Wizard kind={kind} />;
}

function Wizard({ kind }: { kind: VideoKind }) {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const {
    projects,
    library,
    brand,
    health,
    upsertProject,
    upsertLibraryItem,
    seedSampleProject,
    pushToast,
  } = useApp();

  const templates = useMemo(() => getAllTemplates(), []);
  const draftId = searchParams.get('draft');
  const initialTemplateParam = searchParams.get('template');
  // Dari halaman Foto Produk: nama, foto, dan cara pakai produk langsung terisi.
  const prefillProduct = searchParams.get('product')?.trim() || '';
  const prefillPhoto = searchParams.get('photo') || undefined;
  const prefillWear = searchParams.get('wear') as WearSlot | null;
  // Dari halaman Mulai: avatar yang dipilih langsung dipakai, dan pilihan "tulis naskah sendiri".
  const prefillAvatar = searchParams.get('avatar') === '1' ? getCurrentAvatar() : null;
  const wantOwnScript = searchParams.get('naskah') === 'sendiri';

  const existingDraft = useMemo(
    () => (draftId ? projects.find((p) => p.id === draftId) : undefined),
    [draftId, projects]
  );

  const initialTemplateObj = initialTemplateParam
    ? getTemplateById(initialTemplateParam)
    : undefined;

  const [step, setStep] = useState<number>(1);
  const [templateId, setTemplateId] = useState<string>(() => {
    if (existingDraft) return existingDraft.templateId;
    if (initialTemplateObj) return initialTemplateObj.id;
    return kind === 'bebas' ? FREE_TEMPLATE_ID : 'ugc-affiliate';
  });

  const [answers, setAnswers] = useState<Answers>(() => {
    if (existingDraft) {
      const d = existingDraft.answers;
      if (kind === 'affiliate' || d.genre) return d;
      return { ...d, genre: TEMPLATE_GENRE[existingDraft.templateId] ?? 'bebas', story: d.story || d.product };
    }
    const isMkt = kind === 'affiliate';
    const startMode: ContentMode = isMkt ? 'marketing' : 'creator';
    const genreParam = searchParams.get('genre');
    const startGenre: GenreId = isGenreId(genreParam) ? genreParam : TEMPLATE_GENRE[initialTemplateObj?.id ?? ''] ?? 'drama';
    const startSelling: SellingStyle = initialTemplateObj?.sellingStyle ?? 'soft';
    const startCinematic = isMkt && startSelling === 'sinematik';
    return {
      contentMode: startMode,
      sellingStyle: isMkt ? startSelling : undefined,
      product: prefillProduct || (brand.brandName && isMkt ? `${brand.brandName} ` : ''),
      // Iklan produk: arahkan pakai foto produk asli supaya produk di video sama persis.
      hasPhoto: isMkt,
      ...(isMkt && prefillPhoto ? { productPhotoId: prefillPhoto } : {}),
      ...(isMkt && prefillWear && WEAR_SLOT_ORDER.includes(prefillWear)
        ? { productUse: 'wear' as const, wearSlot: prefillWear }
        : {}),
      productLockCustom: '',
      advantages: isMkt ? ['Praktis & cepat', 'Mudah dipakai'] : [],
      cta: isMkt ? defaultCtaFor(startSelling) : '',
      story: '',
      videoStyle: brand.defaultVideoStyle || 'real-ugc',
      hookStyle: brand.defaultHookStyle || 'rahasia-pov',
      customHookLine: '',
      vibe: brand.defaultVibe || 'minimalis',
      music: brand.defaultMusic || 'santai',
      cast: 'person',
      characterId: 'sinta',
      characterCustom: '',
      voice: 'dialog',
      durationS: 20,
      aspect: brand.defaultAspect || '9:16',
      quality: brand.defaultQuality || 'seimbang',
      seamlessChain: brand.defaultSeamlessChain ?? false,
      seriesMode: 'single',
      seriesTitle: '',
      episodeGoal: '',
      ...(startCinematic ? CINEMATIC_DEFAULTS : {}),
      // Video Bebas: gaya mengikuti jenis ceritanya, tokoh utama dirancang AI dari ide (bisa diganti di langkah 2).
      ...(isMkt ? {} : { avatarSource: 'custom' as const, characterId: 'custom', genre: startGenre, ...GENRES[startGenre].defaults }),
      ...(prefillAvatar && !startCinematic
        ? {
            cast: 'person' as const,
            avatarSource: 'photo' as const,
            avatarPhotoId: prefillAvatar.photoId,
            avatarGender: prefillAvatar.gender,
          }
        : {}),
    };
  });

  const contentMode: ContentMode = answers.contentMode ?? 'creator';
  const isMarketing = contentMode === 'marketing';
  const seriesMode: SeriesMode = !isMarketing && answers.seriesMode === 'series' ? 'series' : 'single';
  const isSeries = seriesMode === 'series';
  const sellingStyle: SellingStyle = answers.sellingStyle ?? 'soft';
  const modeTemplates = useMemo(
    () =>
      isMarketing
        ? getTemplatesByMode('marketing', sellingStyle)
        : getTemplatesByMode('creator').sort((x, y) => Number(y.id === FREE_TEMPLATE_ID) - Number(x.id === FREE_TEMPLATE_ID)),
    [contentMode, isMarketing, sellingStyle]
  );

  /** Ganti jenis cerita: gaya, suasana, musik & cara bicara ikut jenisnya. Ide dan tokoh pilihan pengguna tetap. */
  const handleSwitchGenre = (next: GenreId) => {
    setTemplateId(FREE_TEMPLATE_ID);
    setAnswers((prev) => ({ ...prev, genre: next, ...GENRES[next].defaults, sceneScripts: undefined }));
  };
  const genre = isMarketing ? undefined : GENRES[answers.genre ?? 'bebas'];
  /** Nama produk (Affiliate) atau ide cerita (Bebas) sudah diisi. */
  const subjectFilled = isMarketing ? Boolean(answers.product.trim()) : (answers.story ?? '').trim().length >= 10;
  const videoTitle = answers.product.trim() || (isMarketing ? '' : titleFromIdea(answers.story ?? ''));

  const handleSwitchSellingStyle = (nextSelling: SellingStyle) => {
    if (nextSelling === sellingStyle) return;
    const nextList = getTemplatesByMode('marketing', nextSelling);
    if (nextList[0]) {
      setTemplateId(nextList[0].id);
    }
    setAnswers((prev) => ({
      ...prev,
      contentMode: 'marketing',
      sellingStyle: nextSelling,
      cta: defaultCtaFor(nextSelling),
      ...(nextSelling === 'sinematik' ? CINEMATIC_DEFAULTS : {}),
      ...(nextSelling !== 'sinematik' && prev.sellingStyle === 'sinematik' ? UGC_DEFAULTS : {}),
    }));
  };

  const handleSwitchProductUse = (use: ProductUse) => {
    if (use === 'hold' && activeTemplate.tryOn) setTemplateId(defaultReviewTemplateId());
    setAnswers((prev) => ({
      ...prev,
      productUse: use,
      wearSlot: use === 'wear' ? prev.wearSlot ?? 'atasan' : undefined,
      // Produk yang dipakai butuh orang di video.
      ...(use === 'wear'
        ? { cast: 'person' as const, voice: prev.voice === 'none' ? ('dialog' as const) : prev.voice }
        : {}),
    }));
  };

  /** Template biasa untuk produk yang dipakai (bukan try-on): UGC Affiliate bila ada di gaya jualan ini. */
  const defaultReviewTemplateId = () => {
    const list = getTemplatesByMode('marketing', sellingStyle === 'sinematik' ? 'soft' : sellingStyle).filter((t) => !t.tryOn);
    return (list.find((t) => t.id === 'ugc-affiliate') ?? list[0] ?? templates[0]).id;
  };

  /** Format video produk fashion: review biasa, Outfit Check (1 look), atau Try-On Haul (2–4 produk). */
  const handleSwitchFormat = (format: 'review' | TryOnFormat) => {
    if (format === 'review') {
      setTemplateId(defaultReviewTemplateId());
      return;
    }
    setTemplateId(format === 'haul' ? 'tryon-haul' : 'tryon-outfit-check');
    setAnswers((prev) => ({
      ...prev,
      sellingStyle: 'soft',
      productUse: 'wear',
      wearSlot: prev.wearSlot ?? 'atasan',
      cast: 'person',
      voice: prev.voice === 'none' ? 'dialog' : prev.voice,
      // Ganti baju antar adegan tidak bisa menyambung frame terakhir.
      seamlessChain: format === 'haul' ? false : prev.seamlessChain,
      tryOnExtras:
        format === 'haul' && !prev.tryOnExtras?.length ? [{ product: '', wearSlot: 'bawahan' }] : prev.tryOnExtras,
    }));
  };

  const avatarSource: AvatarSource =
    answers.avatarSource ?? (answers.characterId === 'custom' ? 'custom' : 'preset');

  const handleSwitchAvatarSource = (src: AvatarSource) => {
    setAnswers((prev) => {
      if (src === 'custom') return { ...prev, avatarSource: 'custom', characterId: 'custom' };
      if (src === 'preset') {
        const keep = prev.characterId && prev.characterId !== 'custom';
        return {
          ...prev,
          avatarSource: 'preset',
          characterId: keep ? prev.characterId : 'sinta',
          characterCustom: keep ? prev.characterCustom : '',
        };
      }
      return { ...prev, avatarSource: 'photo', avatarGender: prev.avatarGender ?? 'female' };
    });
  };

  const [customAdvInput, setCustomAdvInput] = useState('');
  const [generating, setGenerating] = useState(false);
  const [previewStyleModal, setPreviewStyleModal] = useState<VideoStyleId | null>(null);

  // Preload lightweight WebP Sun style previews in background so Step 2 renders with 0ms image wait
  useEffect(() => {
    const timer = window.setTimeout(() => {
      VIDEO_STYLE_ORDER.forEach((id) => {
        const img = new window.Image();
        img.src = resolveAssetUrl(VIDEO_STYLES[id].previewImage);
      });
    }, 150);
    return () => window.clearTimeout(timer);
  }, []);

  const activeTemplate = useMemo(
    () => getTemplateById(templateId) ?? templates[0],
    [templateId, templates]
  );

  useEffect(() => {
    if (activeTemplate.cast === 'person') {
      setAnswers((prev) => ({
        ...prev,
        cast: 'person',
        voice: prev.voice === 'none' ? 'dialog' : prev.voice,
        ...(activeTemplate.tryOn ? { productUse: 'wear' as const, wearSlot: prev.wearSlot ?? 'atasan' } : {}),
      }));
    }
  }, [activeTemplate]);

  const tryOnFormat = activeTemplate.tryOn;
  const isHaul = tryOnFormat === 'haul';
  const haulItems = answers.tryOnExtras ?? [];
  /** Haul: jumlah adegan = pembuka + satu per produk tambahan + penutup. */
  const haulScenes = Math.max(haulItems.filter((x) => x.product.trim()).length, 1) + 2;

  const savedCharacters = useMemo(
    () => library.filter((x) => x.kind === 'character'),
    [library]
  );

  const plan = useMemo(
    () => getPlanForDuration(activeTemplate, answers.durationS),
    [activeTemplate, answers.durationS]
  );

  const sceneCount = isHaul ? haulScenes : plan.roles.length;
  const latestProject = projects[0];

  const updateAnswer = <K extends keyof Answers>(key: K, val: Answers[K]) => {
    setAnswers((prev) => ({ ...prev, [key]: val }));
  };

  const toggleAdvantage = (adv: string) => {
    setAnswers((prev) => {
      const exists = prev.advantages.includes(adv);
      const next = exists
        ? prev.advantages.filter((x) => x !== adv)
        : [...prev.advantages, adv];
      return { ...prev, advantages: next };
    });
  };

  const addCustomAdvantage = () => {
    const clean = customAdvInput.trim();
    if (!clean) return;
    if (!answers.advantages.includes(clean)) {
      updateAnswer('advantages', [...answers.advantages, clean]);
    }
    setCustomAdvInput('');
  };

  const handleSaveProductToLibrary = () => {
    if (!answers.product.trim()) {
      pushToast('Isi nama produk terlebih dahulu', 'danger');
      return;
    }
    upsertLibraryItem({
      id: `lib-prod-${Date.now().toString(36)}`,
      kind: 'product',
      name: answers.product.trim(),
      subtitle: answers.advantages.join(', ') || 'Produk tersimpan',
      lockText: `The product is "${answers.product.trim()}"; keep its exact shape, colors, packaging and label identical in every shot`,
      advantages: answers.advantages,
      hasPhoto: answers.hasPhoto,
      art: activeTemplate.art,
      createdAt: new Date().toISOString(),
    });
  };

  const handleGeneratePack = async () => {
    if (!subjectFilled) {
      setStep(1);
      pushToast(isMarketing ? 'Isi nama produknya dulu di Langkah 1' : 'Tulis dulu ide ceritanya di Langkah 1', 'danger');
      return;
    }
    if (avatarPhotoMissing) {
      setStep(2);
      pushToast('Unggah foto avatar dulu, atau pilih "Karakter jadi"', 'danger');
      return;
    }
    setGenerating(true);
    try {
      // A new series always starts at Part 1; later parts are made from the project page.
      const base: Answers = { ...answers, product: videoTitle };
      const finalAnswers: Answers = isSeries
        ? { ...base, seriesMode: 'series', episodeNumber: answers.episodeNumber ?? 1 }
        : { ...base, seriesMode: 'single' };
      const { pack, usedLlm } = await generatePackSmart(
        activeTemplate.id,
        finalAnswers,
        Boolean(health.llmAvailable)
      );
      const now = new Date().toISOString();
      const id = existingDraft?.id ?? `proj-${Date.now().toString(36)}`;
      const project: Project = {
        id,
        name: isSeries ? pack.title : videoTitle,
        templateId: activeTemplate.id,
        templateName: activeTemplate.name,
        art: activeTemplate.art,
        status: 'panduan',
        answers: finalAnswers,
        pack,
        completedStepIds: [],
        createdAt: existingDraft?.createdAt ?? now,
        updatedAt: now,
        seriesId: isSeries
          ? existingDraft?.seriesId ?? `series-${Date.now().toString(36)}`
          : undefined,
        episodeNumber: isSeries ? pack.episode?.number ?? 1 : undefined,
      };
      upsertProject(project);
      if (!isMarketing && health.llmAvailable && !usedLlm) {
        pushToast('Penulis naskah AI sedang sibuk, jadi dipakai naskah sederhana dari idemu. Cek dulu sebelum generate.', 'info');
      } else {
        pushToast('Naskah & prompt siap. Tekan Generate Video untuk membuatnya.', 'success');
      }
      navigate(`/proyek/${project.id}`);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Gagal membuat panduan', 'danger');
    } finally {
      setGenerating(false);
    }
  };

  const avatarPhotoMissing =
    answers.cast === 'person' && sellingStyle !== 'sinematik' && avatarSource === 'photo' && !answers.avatarPhotoId;

  const goNext = () => {
    if (step === 1 && !subjectFilled) {
      pushToast(isMarketing ? 'Ketik nama produkmu dulu' : 'Tulis idemu dulu, satu atau dua kalimat cukup', 'danger');
      return;
    }
    if (step === 1 && isHaul && !haulItems.some((x) => x.product.trim())) {
      pushToast('Try-On Haul butuh minimal 2 produk. Isi nama produk ke-2 dulu.', 'danger');
      return;
    }
    if (step >= 2 && avatarPhotoMissing) {
      setStep(2);
      pushToast('Unggah foto avatar dulu, atau pilih "Karakter jadi"', 'danger');
      return;
    }
    if (step < 3) {
      setStep(step + 1);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      handleGeneratePack();
    }
  };

  const goBack = () => {
    if (step > 1) {
      setStep(step - 1);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleOpenSample = () => {
    const sample = seedSampleProject();
    navigate(`/proyek/${sample.id}`);
  };

  const isCinematic = isMarketing && sellingStyle === 'sinematik';
  const activeCtaSuggestions = isMarketing
    ? isCinematic
      ? CINEMATIC_CTA_SUGGESTIONS
      : sellingStyle === 'hard'
        ? HARD_SELLING_CTA_SUGGESTIONS
        : SOFT_SELLING_CTA_SUGGESTIONS
    : [];

  const allAdvantageChips = useMemo(() => {
    const merged = new Set([...MARKETING_ADVANTAGE_SUGGESTIONS, ...answers.advantages]);
    return Array.from(merged);
  }, [answers.advantages]);

  const currentVideoStyle = VIDEO_STYLES[answers.videoStyle || 'real-live'];

  // Naskah otomatis per adegan, dipakai sebagai contoh & titik awal saat pengguna menulis naskah sendiri.
  const { sceneScripts: _scripts, ...answersWithoutScripts } = answers;
  const previewKey = step === 3 ? JSON.stringify(answersWithoutScripts) : '';
  const previewPack = useMemo(() => {
    if (!previewKey) return null;
    try {
      return generateOfflinePack(activeTemplate, JSON.parse(previewKey) as Answers);
    } catch {
      return null;
    }
  }, [activeTemplate, previewKey]);
  const hasCustomScripts = Boolean(answers.sceneScripts?.some((x) => x.mode !== 'auto'));
  const speakerLabel =
    answers.voice === 'dialog'
      ? isMarketing
        ? `Diucapkan ${previewPack?.bible.characterName || 'karakter'}`
        : 'Diucapkan tokohnya'
      : answers.voice === 'narasi'
        ? 'Suara narator'
        : 'Suara bicara mati';

  const setSceneScript = (idx: number, patch: Partial<SceneScript>, autoLine = '') => {
    setAnswers((prev) => {
      const list: SceneScript[] = [...(prev.sceneScripts ?? [])];
      while (list.length <= idx) list.push({ mode: 'auto' });
      const next: SceneScript = { ...list[idx], ...patch };
      if (patch.mode === 'custom' && !next.text) next.text = autoLine;
      list[idx] = next;
      // Menulis naskah butuh suara: nyalakan karakter bicara, atau narator kalau tanpa karakter / sinematik.
      const voiceOn =
        next.mode === 'custom' && prev.voice === 'none'
          ? { voice: (prev.cast === 'person' && !isCinematic ? 'dialog' : 'narasi') as VoiceChoice }
          : {};
      return { ...prev, sceneScripts: list, ...voiceOn };
    });
  };

  return (
    <AppShell>
      <div className="mx-auto flex max-w-[680px] flex-col gap-5">
        {/* Video tutorial paling atas (hanya di langkah 1) */}
        {step === 1 && !existingDraft && isMarketing && <TutorialVideoCard />}

        {/* Top Context Banner (Only on Step 1) */}
        {step === 1 && latestProject && !existingDraft && (
          <Link
            to={
              latestProject.pack
                ? `/proyek/${latestProject.id}`
                : `/buat?draft=${latestProject.id}`
            }
            className="fx-card flex flex-wrap items-center justify-between gap-3 rounded-2xl px-5 py-4 transition-transform"
          >
            <div className="min-w-0 flex-1">
              <span className="text-[12px] text-[var(--text-tertiary)]">Proyek terakhir</span>
              <div className="mt-1 truncate font-display text-[16px] font-bold text-[var(--text-primary)]">
                {latestProject.name}
              </div>
            </div>

            {latestProject.pack && (
              <div className="hidden sm:block w-32">
                <ProgressBar
                  fraction={
                    latestProject.completedStepIds.length /
                    Math.max(1, latestProject.pack.steps.length)
                  }
                  height={10}
                />
                <div className="mt-1 text-right text-[11px] font-bold text-[var(--text-primary)] tnum">
                  {latestProject.completedStepIds.length}/{latestProject.pack.steps.length} selesai
                </div>
              </div>
            )}

            <span className="fx-btn inline-flex h-10 items-center gap-1.5 rounded-xl bg-[var(--brand-primary)] px-4 text-[13px] font-bold text-[#111111]">
              <span>Lanjutkan</span>
              <ArrowRight size={14} strokeWidth={2} />
            </span>
          </Link>
        )}

        {/* Pertama kali: jelaskan cara kerjanya dalam bahasa sehari-hari */}
        {/* Datang dari Mulai dengan jenis cerita terpilih: langsung ke isian. */}
        {step === 1 && !latestProject && !searchParams.get('genre') && (
          <div className="fx-card rounded-2xl p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="font-display text-[18px] font-medium text-[var(--text-primary)]">Cara kerjanya</h2>
                <p className="mt-0.5 text-[13.5px] text-[var(--text-secondary)]">
                  Tidak perlu jago AI. Videonya dibuat langsung di sini.
                </p>
              </div>
              {isMarketing && (
                <Button variant="secondary" size="sm" icon={<Eye size={14} />} onClick={handleOpenSample}>
                  Lihat contoh jadi
                </Button>
              )}
            </div>
            <ol className="mt-4 grid gap-2.5 sm:grid-cols-3">
              {[
                isMarketing
                  ? ['Ceritakan produkmu', 'Isi nama dan kelebihannya, pilih gaya video. Sekitar 2 menit.']
                  : ['Tulis idemu', 'Pilih jenis cerita, tulis idenya dengan bahasa sehari-hari.'],
                ['Naskah disiapkan otomatis', 'Kami susun naskah dan kalimat perintah (prompt) untuk tiap adegan.'],
                ['Generate & unduh', 'Tekan Generate, videonya jadi per adegan. Tinggal unduh dan posting.'],
              ].map(([t, d], i) => (
                <li key={t} className="flex gap-3 rounded-xl bg-[var(--bg-subtle)] p-3.5">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white text-[12px] font-medium text-[#111111]">
                    {i + 1}
                  </span>
                  <div>
                    <div className="text-[14px] font-medium text-[var(--text-primary)]">{t}</div>
                    <p className="mt-0.5 text-[12.5px] leading-snug text-[var(--text-secondary)]">{d}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        )}

        {/* Progres 3 langkah */}
        <div className="fx-card rounded-2xl p-4">
          <div className="mb-3 flex items-center justify-between">
            <span className="text-[13px] text-[var(--text-secondary)]">
              Langkah {step} dari 3 · <span className="text-[var(--text-primary)]">{GUIDED_STEPS[step - 1].label}</span>
            </span>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {GUIDED_STEPS.map((gs) => {
              const isCurrent = step === gs.num;
              const isDone = step > gs.num;
              const canJump = gs.num <= step || subjectFilled;
              return (
                <button
                  key={gs.num}
                  type="button"
                  disabled={!canJump}
                  onClick={() => canJump && setStep(gs.num)}
                  className="flex flex-col gap-1.5 text-left disabled:opacity-40"
                >
                  <div
                    className={`h-1.5 w-full rounded-full transition-colors ${
                      isCurrent ? 'bg-white' : isDone ? 'bg-[var(--accent-fg)]' : 'bg-[var(--state-hover)]'
                    }`}
                  />
                  <span
                    className={`truncate text-[12px] sm:text-[13px] ${
                      isCurrent ? 'font-medium text-[var(--text-primary)]' : 'text-[var(--text-tertiary)]'
                    }`}
                  >
                    {gs.num}. {gs.label}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* ==================== KARTU LANGKAH ==================== */}
        <div className="fx-card rounded-2xl p-6">
          {/* LANGKAH 1: APA YANG MAU DIBUAT */}
          {step === 1 && (
            <div className="flex flex-col gap-6">
              {!existingDraft && (
                <VideoKindPicker value={kind} onChange={(k) => navigate(VIDEO_KIND_PATH[k], { replace: true })} />
              )}
              <div>
                <h1 className="font-display text-[22px] sm:text-[26px] font-normal leading-tight text-[var(--text-primary)]">
                  {isMarketing ? 'Apa yang mau kamu iklankan?' : 'Mau bikin cerita apa?'}
                </h1>
                <p className="mt-1.5 text-[14.5px] leading-relaxed text-[var(--text-secondary)]">
                  {isMarketing
                    ? 'Cukup isi namanya. Bagian lain boleh dilewati, nanti diisi otomatis.'
                    : 'Pilih jenisnya, lalu tulis idemu. Adegan, tokoh, dan dialognya disusun otomatis.'}
                </p>
              </div>

              {!isMarketing && (
                <FreeIdeaStep
                  answers={answers}
                  onGenre={handleSwitchGenre}
                  onChange={(patch) => setAnswers((prev) => ({ ...prev, ...patch }))}
                />
              )}

              {isMarketing && (
              <>
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-[14px] font-bold text-[var(--text-primary)]">
                    Nama produk, jasa, atau aplikasimu
                  </label>
                  <button
                    type="button"
                    onClick={handleSaveProductToLibrary}
                    className="inline-flex items-center gap-1 text-[12px] font-bold text-[var(--accent-fg)] hover:underline"
                  >
                    <BookmarkPlus size={14} strokeWidth={2} />
                    <span>Simpan Produk</span>
                  </button>
                </div>
                <input
                  type="text"
                  autoFocus
                  value={answers.product}
                  onChange={(e) => updateAnswer('product', e.target.value)}
                  placeholder="Contoh: Aplikasi Keuangan FokusKu, Earbuds Wireless AeroPro, atau Jasa Desain Website"
                  className="h-12 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 text-[15px] font-semibold text-[var(--text-primary)] placeholder:font-normal placeholder:text-[var(--text-tertiary)] focus:outline-none focus:shadow-[var(--focus-ring)]"
                />
              </div>

              {isMarketing && (
                <div className="flex flex-col gap-2">
                  <label className="text-[14px] font-bold text-[var(--text-primary)]">
                    Foto produknya <span className="font-normal text-[var(--text-tertiary)]">· disarankan</span>
                  </label>
                  <PhotoPicker
                    photoId={answers.productPhotoId}
                    onChange={(id) =>
                      setAnswers((prev) => ({ ...prev, productPhotoId: id, hasPhoto: Boolean(id) }))
                    }
                    emptyTitle="Unggah foto produk"
                    emptyHint="Tampak depan, terang, latar polos. Supaya produk di video sama persis."
                    onError={(m) => pushToast(m, 'danger')}
                  />
                  {!answers.productPhotoId && (
                    <p className="text-[12.5px] leading-snug text-[var(--text-tertiary)]">
                      Belum punya foto? Lewati saja. AI buatkan gambar produknya, tapi hanya mirip.
                    </p>
                  )}
                </div>
              )}

              {isMarketing && (
                <div className="flex flex-col gap-2">
                  <label className="text-[14px] font-bold text-[var(--text-primary)]">
                    Produknya ditampilkan bagaimana?
                  </label>
                  <SegmentedControl<ProductUse>
                    fullWidth
                    tall
                    value={answers.productUse === 'wear' ? 'wear' : 'hold'}
                    onChange={handleSwitchProductUse}
                    items={[
                      { value: 'hold', label: 'Dipegang / ditunjukkan', sub: 'Skincare, makanan, gadget, aplikasi' },
                      { value: 'wear', label: 'Dipakai di badan', sub: 'Baju, hijab, sepatu, tas, aksesoris' },
                    ]}
                  />
                  {answers.productUse === 'wear' && (
                    <div className="flex flex-col gap-2 pt-1">
                      <span className="text-[13px] font-bold text-[var(--text-primary)]">Dipakai di mana?</span>
                      <div className="flex flex-wrap gap-2">
                        {WEAR_SLOT_ORDER.map((id) => (
                          <Chip
                            key={id}
                            label={WEAR_SLOTS[id].label}
                            selected={(answers.wearSlot ?? 'atasan') === id}
                            onClick={() => updateAnswer('wearSlot', id)}
                          />
                        ))}
                      </div>
                      <p className="text-[12.5px] leading-snug text-[var(--text-secondary)]">
                        Contoh: {WEAR_SLOTS[answers.wearSlot ?? 'atasan'].examples}. Orang di video akan{' '}
                        <strong className="text-[var(--text-primary)]">memakai</strong> produk ini, bukan cuma memegangnya.
                      </p>

                      <span className="pt-2 text-[13px] font-bold text-[var(--text-primary)]">Format videonya</span>
                      <div className="grid gap-2 sm:grid-cols-3">
                        {(
                          [
                            ['review', 'Review biasa', 'Kreator cerita sambil memakai produk'],
                            ['outfit-check', 'Outfit Check', 'Mirror selfie, putar badan, detail bahan'],
                            ['haul', 'Try-On Haul', '2–4 produk dicoba bergantian'],
                          ] as const
                        ).map(([val, title, desc]) => (
                          <RadioOption
                            key={val}
                            title={title}
                            description={desc}
                            selected={(tryOnFormat ?? 'review') === val}
                            onClick={() => handleSwitchFormat(val)}
                          />
                        ))}
                      </div>
                      {isHaul && (
                        <TryOnItemsEditor
                          items={haulItems}
                          onChange={(next) => setAnswers((prev) => ({ ...prev, tryOnExtras: next }))}
                          onError={(m) => pushToast(m, 'danger')}
                        />
                      )}
                    </div>
                  )}
                </div>
              )}

              <div className="flex flex-col gap-1.5">
                <label className="text-[14px] font-bold text-[var(--text-primary)]">
                  {isCinematic
                    ? 'Bahan, komponen, atau elemen khas produk · sangat disarankan'
                    : 'Masalah apa yang diselesaikan produkmu? (boleh dikosongkan)'}
                </label>
                <input
                  type="text"
                  value={answers.story || ''}
                  onChange={(e) => updateAnswer('story', e.target.value)}
                  placeholder={
                    isCinematic
                      ? 'Contoh: salmon segar dan labu madu · biji kopi arabika sangrai · daun teh hijau dan madu'
                      : 'Contoh: Membantu pekerja sibuk merapikan catatan keuangan otomatis tanpa ribet...'
                  }
                  className="h-11 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 text-[13.5px] font-medium placeholder:text-[var(--text-tertiary)] focus:outline-none focus:shadow-[var(--focus-ring)]"
                />
              </div>

              <div className="flex flex-col gap-2">
                <label className="text-[14px] font-bold text-[var(--text-primary)]">
                  Apa kelebihan produkmu? Pilih 2–3
                </label>
                <div className="flex flex-wrap gap-2">
                  {allAdvantageChips.map((adv) => (
                    <Chip
                      key={adv}
                      label={adv}
                      selected={answers.advantages.includes(adv)}
                      onClick={() => toggleAdvantage(adv)}
                    />
                  ))}
                </div>
                <div className="flex items-center gap-2 mt-1">
                  <input
                    type="text"
                    value={customAdvInput}
                    onChange={(e) => setCustomAdvInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        addCustomAdvantage();
                      }
                    }}
                    placeholder="Tambah keunggulan produk lain..."
                    className="h-10.5 min-w-0 flex-1 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 text-[13.5px] font-medium focus:outline-none focus:shadow-[var(--focus-ring)]"
                  />
                  <Button
                    variant="secondary"
                    size="md"
                    icon={<Plus size={15} strokeWidth={2} />}
                    onClick={addCustomAdvantage}
                  >
                    Tambah
                  </Button>
                </div>
              </div>
              </>
              )}
            </div>
          )}

          {/* LANGKAH 2: GAYA VIDEO */}
          {step === 2 && (
            <div className="flex flex-col gap-6">
              <div>
                <h1 className="font-display text-[22px] sm:text-[26px] font-normal leading-tight text-[var(--text-primary)]">Videonya mau seperti apa?</h1>
                <p className="mt-1.5 text-[14.5px] leading-relaxed text-[var(--text-secondary)]">
                  Pilih gaya gambarnya. Semua contoh memakai matahari yang sama supaya bedanya mudah terlihat.
                </p>
              </div>

              {isMarketing && (
                <div className="flex flex-col gap-2 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-subtle)] p-3.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[13px] font-bold text-[var(--text-primary)]">
                      Cara menawarkan produknya:
                    </span>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-3">
                    {(
                      [
                        ['soft', 'Bercerita dulu', 'Produk muncul di akhir, terasa alami'],
                        ['hard', 'Langsung promo', 'Produk tampil sejak awal'],
                        ['sinematik', 'Iklan ala TV', 'Dari foto produk, tanpa orang'],
                      ] as [SellingStyle, string, string][]
                    ).map(([val, title, desc]) => (
                      <RadioOption
                        key={val}
                        title={title}
                        description={desc}
                        selected={sellingStyle === val}
                        onClick={() => handleSwitchSellingStyle(val)}
                      />
                    ))}
                  </div>
                </div>
              )}

              <div className="grid gap-3.5 sm:grid-cols-2">
                {(isMarketing ? VIDEO_STYLE_ORDER : FREE_STYLE_ORDER).map((styleId) => {
                  const st = VIDEO_STYLES[styleId];
                  const selected = (answers.videoStyle || 'real-live') === styleId;
                  return (
                    <div
                      key={styleId}
                      role="button"
                      tabIndex={0}
                      aria-pressed={selected}
                      onClick={() => updateAnswer('videoStyle', styleId)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          updateAnswer('videoStyle', styleId);
                        }
                      }}
                      className={`group flex w-full min-w-0 cursor-pointer flex-col overflow-hidden rounded-xl border border-[var(--border-strong)] text-left transition-all ${
                        selected
                          ? 'fx-selected'
                          : 'bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)]'
                      }`}
                    >
                      {/* 16:9 Sun Visual Preview */}
                      <div className="relative aspect-[16/9] w-full overflow-hidden border-b border-[var(--border-default)] bg-[#111111]">
                        <img
                          src={resolveAssetUrl(st.previewImage)}
                          alt={`Preview style ${st.name} dengan objek Matahari`}
                          width={800}
                          height={450}
                          decoding="async"
                          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                        />

                        {/* Top-left Status / Subject Pill */}
                        <span
                          className={`absolute left-2.5 top-2.5 inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10.5px] font-bold ${
                            selected
                              ? 'bg-white text-[#111111]'
                              : 'fx-glass text-white'
                          }`}
                        >
                          {selected ? (
                            <>
                              <Check size={11} strokeWidth={3} />
                              <span>Dipilih</span>
                            </>
                          ) : (
                            <>
                              <Sun size={11} strokeWidth={2} />
                              <span>Preview Matahari</span>
                            </>
                          )}
                        </span>

                        {/* Top-right Zoom Button */}
                        <button
                          type="button"
                          aria-label={`Perbesar preview ${st.name}`}
                          title={`Perbesar preview ${st.name}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            setPreviewStyleModal(styleId);
                          }}
                          className="absolute right-2.5 top-2.5 flex h-8 w-8 items-center justify-center rounded-full fx-glass text-white transition-transform hover:scale-105"
                        >
                          <Maximize2 size={13} strokeWidth={2} />
                        </button>
                      </div>

                      {/* Style Info */}
                      <div className="flex items-start gap-3 p-3.5">
                        <span
                          className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--border-default)] ${
                            selected
                              ? 'bg-white text-[#111111]'
                              : 'bg-[var(--bg-subtle)] text-[var(--text-primary)]'
                          }`}
                        >
                          {VIDEO_STYLE_ICONS[styleId]}
                        </span>

                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <span className="font-display text-[14.5px] font-bold leading-tight">
                              {st.name}
                            </span>
                            <Tag tone={selected ? 'accent' : 'neutral'}>{st.badge}</Tag>
                          </div>
                          <p
                            className={`mt-1 text-[12.5px] leading-snug ${
                              selected
                                ? 'text-[var(--text-secondary)]'
                                : 'text-[var(--text-secondary)]'
                            }`}
                          >
                            {st.shortDesc}
                          </p>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="text-[14px] font-bold text-[var(--text-primary)]">
                  {isMarketing ? (
                    'Foto produk'
                  ) : (
                    <>
                      Gambar tempat atau benda penting{' '}
                      <span className="font-normal text-[var(--text-tertiary)]">· boleh kosong</span>
                    </>
                  )}
                </label>
                {isMarketing ? (
                  <>
                  {answers.hasPhoto ? (
                    <p className="text-[13px] leading-snug text-[var(--text-secondary)]">
                      {answers.productPhotoId
                        ? 'Sudah diunggah di Langkah 1. Produk di video dibuat sama persis dengan foto.'
                        : 'Unggah foto produk asli di Langkah 1 supaya produk di video sama persis.'}
                    </p>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-3">
                      <p className="min-w-0 flex-1 text-[13px] leading-snug text-[var(--text-secondary)]">
                        Belum ada foto. AI buatkan gambar produknya, tapi hanya mirip.
                      </p>
                      <Button variant="secondary" size="sm" onClick={() => setStep(1)}>
                        Unggah di Langkah 1
                      </Button>
                    </div>
                  )}
                  </>
                ) : (
                  <PhotoPicker
                    photoId={answers.productPhotoId}
                    onChange={(id) => setAnswers((prev) => ({ ...prev, productPhotoId: id, hasPhoto: Boolean(id) }))}
                    emptyTitle="Unggah gambar acuan"
                    emptyHint="Misalnya rumah, jalan, atau benda di ceritamu. Kalau kosong, AI yang buatkan."
                    savedHint="Dipakai sebagai acuan tempat dan suasana di semua adegan."
                    onError={(m) => pushToast(m, 'danger')}
                  />
                )}
                {isCinematic && answers.hasPhoto && (
                  <div className="mt-1 rounded-xl border border-[var(--border-strong)] bg-[var(--brand-soft)] p-3.5">
                    <div className="flex items-center gap-2 text-[13px] font-bold text-[var(--text-primary)]">
                      <Camera size={15} strokeWidth={2} />
                      Syarat foto produk supaya iklannya mirip aslinya
                    </div>
                    <ul className="mt-2 grid gap-1 text-[12.5px] font-semibold leading-snug text-[var(--text-secondary)] sm:grid-cols-2">
                      {[
                        'Tampak depan lurus, label menghadap kamera',
                        'Cahaya terang merata, tidak buram',
                        'Latar polos, tanpa tangan atau jari',
                        'Tanpa stiker promo, tulisan, atau watermark',
                      ].map((t) => (
                        <li key={t} className="flex items-start gap-1.5">
                          <Check size={13} strokeWidth={3} className="mt-[2px] shrink-0 text-[var(--accent-fg)]" />
                          {t}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>

              {isCinematic && (
                <div className="flex items-start gap-3 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-subtle)] p-4">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--border-strong)] bg-[var(--brand-primary)] text-[#111111]">
                    <Clapperboard size={17} strokeWidth={2} />
                  </span>
                  <div>
                    <div className="text-[14px] font-bold text-[var(--text-primary)]">Produk jadi bintang, tanpa presenter</div>
                    <p className="mt-0.5 text-[12.5px] font-semibold leading-snug text-[var(--text-secondary)]">
                      Iklan sinematik memakai suara narator. Setiap prompt mengunci bentuk kemasan, logo, dan tulisan label
                      sesuai foto, lalu menyisakan ruang kosong untuk teks manfaat dan slogan yang kamu tambahkan saat edit.
                    </p>
                  </div>
                </div>
              )}

              {/* LOCKED CHARACTER CONSISTENCY SECTION */}
              {!isCinematic && (
              <div className="flex flex-col gap-3 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-subtle)] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-[14px] font-bold text-[var(--text-primary)]">
                    {isMarketing ? 'Siapa yang tampil di video?' : 'Tokoh utamanya siapa?'}
                  </label>
                </div>

                <SegmentedControl<CastChoice>
                  fullWidth
                  tall
                  value={answers.cast}
                  onChange={(val) => {
                    if (activeTemplate.cast === 'person' && val === 'product') {
                      pushToast('Tujuan video ini mewajibkan karakter/presenter', 'info');
                      return;
                    }
                    if (val === 'product' && isMarketing && answers.productUse === 'wear') {
                      pushToast('Produk yang dipakai di badan butuh orang di video', 'info');
                      return;
                    }
                    setAnswers((prev) => ({
                      ...prev,
                      cast: val,
                      voice: val === 'product' && prev.voice === 'dialog' ? 'narasi' : prev.voice,
                    }));
                  }}
                  items={[
                    {
                      value: 'person',
                      label: isMarketing ? 'Ada orangnya' : 'Ada tokohnya',
                      sub: isMarketing ? 'Wajahnya sama di semua adegan' : 'Penampilannya sama di semua adegan',
                    },
                    {
                      value: 'product',
                      label: isMarketing ? 'Tanpa orang' : 'Tanpa tokoh',
                      sub: isMarketing ? 'Hanya produk atau pemandangan' : 'Hanya tempat, benda, atau alam',
                    },
                  ]}
                />

                {answers.cast === 'person' && (
                  <div className="flex flex-col gap-2.5 pt-1">
                    <SegmentedControl<AvatarSource>
                      fullWidth
                      tall
                      value={avatarSource}
                      onChange={handleSwitchAvatarSource}
                      items={
                        isMarketing
                          ? [
                              { value: 'photo', label: 'Foto avatar', sub: 'Unggah sendiri' },
                              { value: 'preset', label: 'Karakter jadi', sub: 'Pilih dari daftar' },
                              { value: 'custom', label: 'Tulis ciri', sub: 'Ketik sendiri' },
                            ]
                          : [
                              { value: 'custom', label: 'Ikut cerita', sub: 'AI yang rancang' },
                              { value: 'preset', label: 'Karakter jadi', sub: 'Pilih dari daftar' },
                              { value: 'photo', label: 'Foto avatar', sub: 'Unggah sendiri' },
                            ]
                      }
                    />

                    {avatarSource === 'photo' && (
                      <div className="flex flex-col gap-2.5">
                        <PhotoPicker
                          portrait
                          photoId={answers.avatarPhotoId}
                          onChange={(id) => updateAnswer('avatarPhotoId', id)}
                          emptyTitle="Unggah foto avatar"
                          emptyHint="Wajah jelas menghadap kamera. Pakai wajahmu sendiri atau avatar buatan AI."
                          onError={(m) => pushToast(m, 'danger')}
                        />
                        <div className="flex items-center gap-3">
                          <span className="text-[13px] font-bold text-[var(--text-primary)]">Suaranya</span>
                          <SegmentedControl<AvatarGender>
                            value={answers.avatarGender ?? 'female'}
                            onChange={(g) => updateAnswer('avatarGender', g)}
                            items={[
                              { value: 'female', label: 'Cewek' },
                              { value: 'male', label: 'Cowok' },
                            ]}
                          />
                        </div>
                      </div>
                    )}

                    {avatarSource === 'preset' && (
                    <CustomSelect<string>
                      value={answers.characterId && answers.characterId !== 'custom' ? answers.characterId : 'sinta'}
                      onChange={(val) => {
                        const fromLib = savedCharacters.find((c) => c.id === val);
                        if (fromLib) {
                          setAnswers((prev) => ({
                            ...prev,
                            characterId: val,
                            characterCustom: fromLib.lockText,
                          }));
                        } else {
                          setAnswers((prev) => ({
                            ...prev,
                            characterId: val,
                            characterCustom: '',
                          }));
                        }
                      }}
                      options={[
                        ...Object.values(CHARACTERS).map((ch) => ({
                          value: ch.id,
                          label: `${ch.name} — ${ch.desc}`,
                        })),
                        ...savedCharacters
                          .filter((c) => c.id !== 'lib-char-sinta')
                          .map((c) => ({
                            value: c.id,
                            label: `[Pustaka] ${c.name} — ${c.subtitle}`,
                          })),
                      ]}
                    />
                    )}

                    {avatarSource === 'custom' && (
                      <div className="flex flex-col gap-2">
                        <div className="flex items-center justify-between">
                          <span className="text-[12.5px] font-bold text-[var(--text-primary)]">
                            {isMarketing
                              ? 'Tulis detail wajah, rambut, kacamata/hijab & warna baju:'
                              : 'Ciri tokoh utama (kosongkan kalau mau AI yang rancang)'}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              if (!answers.characterCustom?.trim()) {
                                pushToast('Tulis ciri karakter terlebih dahulu', 'danger');
                                return;
                              }
                              const built = buildCustomCharacterLock(
                                answers.characterCustom,
                                currentVideoStyle
                              );
                              upsertLibraryItem({
                                id: `lib-char-${Date.now().toString(36)}`,
                                kind: 'character',
                                name: answers.characterCustom.trim().slice(0, 28),
                                subtitle: answers.characterCustom.trim(),
                                lockText: built.lock,
                                art: 'char-1',
                                createdAt: new Date().toISOString(),
                              });
                            }}
                            className="inline-flex items-center gap-1 text-[12px] font-bold text-[var(--accent-fg)] hover:underline"
                          >
                            <BookmarkPlus size={13} strokeWidth={2} />
                            <span>Simpan Karakter</span>
                          </button>
                        </div>
                        <input
                          type="text"
                          value={answers.characterCustom || ''}
                          onChange={(e) => updateAnswer('characterCustom', e.target.value)}
                          placeholder={
                            isMarketing
                              ? 'Contoh: Cowok 24 thn rambut ikal pendek, kacamata bulat tipis, pakai hoodie hitam'
                              : 'Contoh: Dina, 27 tahun, rambut dikuncir, jaket denim, syal hijau'
                          }
                          className="h-11 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 text-[13.5px] font-medium focus:outline-none focus:shadow-[var(--focus-ring)]"
                        />
                      </div>
                    )}

                    <p className="text-[12px] font-semibold text-[var(--text-secondary)] leading-snug">
                      {isMarketing && answers.productUse === 'wear'
                        ? `Orang ini akan memakai produkmu (${WEAR_SLOTS[answers.wearSlot ?? 'atasan'].label.toLowerCase()}) dan terlihat sama di setiap adegan.`
                        : 'Wajah, rambut, baju, dan suara orang ini otomatis dibuat sama di setiap adegan.'}
                    </p>
                  </div>
                )}
              </div>
              )}
            </div>
          )}

          {/* LANGKAH 3: UKURAN & BUAT (pengaturan lanjutan disembunyikan) */}
          {step === 3 && (
            <div className="flex flex-col gap-6">
              <div>
                <h1 className="font-display text-[22px] sm:text-[26px] font-normal leading-tight text-[var(--text-primary)]">Terakhir: ukuran dan panjang video</h1>
                <p className="mt-1.5 text-[14.5px] leading-relaxed text-[var(--text-secondary)]">
                  Tekan <strong>Buat Video</strong> di bawah. Naskah tiap adegan disiapkan, lalu kamu tinggal generate
                  videonya di sini.
                </p>
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="text-[14px] font-bold text-[var(--text-primary)]">
                  Mau diunggah di mana?
                </label>
                <div className="grid gap-3 sm:grid-cols-2">
                  <RadioOption
                    selected={answers.aspect === '9:16'}
                    onClick={() => updateAnswer('aspect', '9:16' as AspectRatio)}
                    title="TikTok, Reels, Shorts"
                    description="Tegak untuk HP (9:16)"
                    icon={<Smartphone size={19} strokeWidth={2} />}
                  />
                  <RadioOption
                    selected={answers.aspect === '16:9'}
                    onClick={() => updateAnswer('aspect', '16:9' as AspectRatio)}
                    title="YouTube atau website"
                    description="Mendatar (16:9)"
                    icon={<Monitor size={19} strokeWidth={2} />}
                  />
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="text-[14px] font-bold text-[var(--text-primary)]">
                  Panjang video
                </label>
                {isHaul ? (
                  <p className="rounded-xl bg-[var(--bg-subtle)] px-3.5 py-3 text-[13px] leading-snug text-[var(--text-secondary)]">
                    Try-On Haul: panjangnya mengikuti jumlah produk. {haulScenes - 1} produk = <strong className="text-[var(--text-primary)]">{haulScenes} adegan</strong>{' '}
                    (pembuka, satu adegan per produk, penutup).
                  </p>
                ) : (
                  <SegmentedControl<DurationChoice>
                    fullWidth
                    tall
                    value={answers.durationS}
                    onChange={(val) => updateAnswer('durationS', val)}
                    items={([15, 20, 30, 60] as DurationChoice[]).map((d) => ({
                      value: d,
                      label: d === 60 ? '1 menit' : `${d} detik`,
                      sub: `${getPlanForDuration(activeTemplate, d).roles.length} adegan`,
                    }))}
                  />
                )}
              </div>

              {/* Video berseri hanya untuk Video Bebas; Video Affiliate selalu sekali jadi. */}
              {!isMarketing && (
              <div className="flex flex-col gap-2 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-subtle)] p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[13px] font-bold text-[var(--text-primary)]">
                    Sekali jadi atau bersambung?
                  </span>
                  <Tag tone={isSeries ? 'brand' : 'neutral'}>
                    {isSeries ? 'Bisa dilanjut Part 2, 3, dst.' : 'Sekali jadi'}
                  </Tag>
                </div>
                <SegmentedControl<SeriesMode>
                  fullWidth
                  tall
                  value={seriesMode}
                  onChange={(val) => updateAnswer('seriesMode', val)}
                  items={[
                    {
                      value: 'single',
                      label: 'Video Biasa',
                      sub: 'Satu video utuh, selesai di satu bagian',
                    },
                    {
                      value: 'series',
                      label: 'Video Berseri (Episode)',
                      sub: 'Cerita bersambung, tiap part ditutup cliffhanger',
                    },
                  ]}
                />
                {isSeries && (
                  <div className="mt-1 grid gap-3 sm:grid-cols-2">
                    <div className="flex flex-col gap-1.5">
                      <label
                        htmlFor="series-title"
                        className="text-[13px] font-bold text-[var(--text-primary)]"
                      >
                        Judul seri · opsional
                      </label>
                      <input
                        id="series-title"
                        type="text"
                        value={answers.seriesTitle ?? ''}
                        onChange={(e) => updateAnswer('seriesTitle', e.target.value)}
                        placeholder="Contoh: Diary Anak Kos"
                        className="h-11 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 text-[14px] font-semibold text-[var(--text-primary)] placeholder:font-normal placeholder:text-[var(--text-tertiary)] focus:outline-none focus:shadow-[var(--focus-ring)]"
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <label
                        htmlFor="episode-goal"
                        className="text-[13px] font-bold text-[var(--text-primary)]"
                      >
                        Apa yang terjadi di Part 1? · opsional
                      </label>
                      <input
                        id="episode-goal"
                        type="text"
                        value={answers.episodeGoal ?? ''}
                        onChange={(e) => updateAnswer('episodeGoal', e.target.value)}
                        placeholder="Contoh: Hari pertama pindah ke kos baru"
                        className="h-11 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 text-[14px] font-semibold text-[var(--text-primary)] placeholder:font-normal placeholder:text-[var(--text-tertiary)] focus:outline-none focus:shadow-[var(--focus-ring)]"
                      />
                    </div>
                    <p className="text-[12.5px] leading-snug text-[var(--text-secondary)] sm:col-span-2">
                      Karakter, latar, dan cahaya dari Part 1 dikunci. Setelah videonya siap, tekan{' '}
                      <strong>Buat Part 2</strong> di halaman proyek untuk melanjutkan cerita.
                    </p>
                  </div>
                )}
              </div>
              )}

              {/* Ringkasan dengan bahasa sehari-hari */}
              <div className="rounded-2xl bg-[var(--bg-subtle)] p-4">
                <div className="text-[14px] font-medium text-[var(--text-primary)]">Ringkasan videomu</div>
                <dl className="mt-2.5 grid gap-x-4 gap-y-2 text-[13.5px] sm:grid-cols-2">
                  {[
                    [isMarketing ? 'Produk' : `Judul · ${genre?.name}`, videoTitle || '(belum diisi)'],
                    ['Gaya gambar', currentVideoStyle.name],
                    [
                      'Panjang',
                      isHaul
                        ? `${sceneCount} adegan · ${haulScenes - 1} produk`
                        : `${answers.durationS === 60 ? '1 menit' : `${answers.durationS} detik`} · ${plan.roles.length} adegan`,
                    ],
                    ['Ukuran', answers.aspect === '9:16' ? 'Tegak, untuk HP' : 'Mendatar, untuk YouTube'],
                  ].map(([k, v]) => (
                    <div key={k} className="flex flex-col">
                      <dt className="text-[12px] text-[var(--text-tertiary)]">{k}</dt>
                      <dd className="text-[var(--text-primary)]">{v}</dd>
                    </div>
                  ))}
                </dl>
                <p className="mt-3 border-t border-[var(--border-soft)] pt-3 text-[13px] leading-snug text-[var(--text-secondary)]">
                  Biaya generate: <strong>{sceneCount} kredit</strong> (1 kredit per adegan). Gambar bahan (karakter &{' '}
                  {isMarketing ? 'produk' : 'tempat'}) gratis.
                </p>
              </div>

              {wantOwnScript && (
                <p className="rounded-xl bg-[var(--bg-subtle)] px-3.5 py-3 text-[13px] leading-snug text-[var(--text-secondary)]">
                  Kamu memilih <strong className="text-[var(--text-primary)]">tulis naskah sendiri</strong>. Isi kalimat tiap adegan di
                  bagian "Kalimat yang diucapkan di tiap adegan" di bawah.
                </p>
              )}
              <details className="group rounded-2xl border border-[var(--border-default)]" open={wantOwnScript || undefined}>
                <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3.5 [&::-webkit-details-marker]:hidden">
                  <span>
                    <span className="block text-[14.5px] font-medium text-[var(--text-primary)]">
                      Atur lebih detail (opsional)
                    </span>
                    <span className="mt-0.5 block text-[12.5px] leading-snug text-[var(--text-tertiary)]">
                      Alur cerita, kalimat pembuka, {isMarketing ? 'ajakan' : 'penutup'}, warna, suara, dan naskah. Semuanya sudah
                      diisi otomatis.
                    </span>
                  </span>
                  <ChevronDown size={18} strokeWidth={2} className="shrink-0 text-[var(--text-secondary)] transition-transform group-open:rotate-180" />
                </summary>
                <div className="flex flex-col gap-6 border-t border-[var(--border-soft)] p-4">
                  <section className="flex flex-col gap-3">
                    <div>
                      <div className="text-[14px] font-medium text-[var(--text-primary)]">Alur cerita</div>
                      <p className="mt-0.5 text-[12.5px] text-[var(--text-tertiary)]">Urutan isi video dari awal sampai akhir.</p>
                    </div>
              <div className="grid gap-3 sm:grid-cols-2">
                {modeTemplates.map((tpl) => {
                  const selected = templateId === tpl.id;
                  const roleLabels = (tpl.plans['20']?.roles ?? [])
                    .map((rKey) => tpl.roles.find((r) => r.role === rKey)?.label)
                    .filter(Boolean);

                  return (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => setTemplateId(tpl.id)}
                      className={`flex min-h-[100px] w-full min-w-0 flex-col justify-between gap-2.5 overflow-hidden rounded-xl border border-[var(--border-strong)] p-4 text-left transition-all ${
                        selected
                          ? 'fx-selected'
                          : 'bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="font-display text-[15.5px] font-bold">
                            {tpl.name}
                          </div>
                          <p
                            className={`mt-1 text-[12.5px] leading-snug ${
                              selected ? 'text-[var(--text-secondary)]' : 'text-[var(--text-secondary)]'
                            }`}
                          >
                            {tpl.description}
                          </p>
                        </div>
                        <span
                          className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-[var(--border-default)] ${
                            selected ? 'bg-white text-[#111111]' : 'bg-[var(--bg-surface)]'
                          }`}
                        >
                          {selected && <Check size={14} strokeWidth={3} />}
                        </span>
                      </div>

                      <div
                        className={`truncate text-[11px] font-bold ${
                          selected ? 'text-[var(--text-secondary)]' : 'text-[var(--text-tertiary)]'
                        }`}
                      >
                        {roleLabels.join(' -> ')}
                      </div>
                    </button>
                  );
                })}
              </div>
                  </section>

                  <section className="flex flex-col gap-3">
                    <div>
                      <div className="text-[14px] font-medium text-[var(--text-primary)]">Cara membuka video (3 detik pertama)</div>
                      <p className="mt-0.5 text-[12.5px] text-[var(--text-tertiary)]">Bagian paling penting supaya penonton tidak langsung menggeser videomu.</p>
                    </div>
              {/* Cerita punya pembukanya sendiri; jurus hook hanya untuk alur yang memakainya. */}
              {!activeTemplate.ownHook && (
              <div className="flex flex-col gap-3">
                {HOOK_ORDER.map((hookId) => {
                  const hk = HOOK_STRATEGIES[hookId];
                  const selected = (answers.hookStyle || 'visual-kejutan') === hookId;

                  return (
                    <button
                      key={hookId}
                      type="button"
                      onClick={() => updateAnswer('hookStyle', hookId)}
                      className={`flex items-start gap-3.5 rounded-xl border border-[var(--border-strong)] p-4 text-left transition-all ${
                        selected
                          ? 'bg-[var(--brand-soft)]'
                          : 'bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)]'
                      }`}
                    >
                      <span
                        className={`mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[var(--border-strong)] ${
                          selected
                            ? 'bg-[var(--brand-primary)] text-[#111111]'
                            : 'bg-[var(--bg-subtle)] text-[var(--text-primary)]'
                        }`}
                      >
                        {HOOK_ICONS[hookId]}
                      </span>

                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-display text-[15.5px] font-bold text-[var(--text-primary)]">
                            {isMarketing
                              ? sellingStyle === 'soft'
                                ? hk.softSellingName
                                : hk.marketingName
                              : hk.name}
                          </span>
                          <Tag tone={selected ? 'accent' : 'neutral'}>{hk.tag}</Tag>
                        </div>
                        <p className="mt-1 text-[13.5px] font-semibold text-[var(--text-primary)] leading-snug">
                          {isMarketing
                            ? sellingStyle === 'soft'
                              ? hk.softSellingShortDesc
                              : hk.marketingShortDesc
                            : hk.shortDesc}
                        </p>
                        <p className="mt-1 text-[12px] font-medium text-[var(--text-secondary)]">
                          Alasan berhasil: {hk.whyItWorks}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
              )}
              <div className="flex flex-col gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-subtle)] p-4">
                <label className="text-[13px] font-bold text-[var(--text-primary)]">
                  {activeTemplate.ownHook ? 'Tulis' : 'Atau tulis'} kalimat pembukamu sendiri (boleh dikosongkan)
                </label>
                <input
                  type="text"
                  value={answers.customHookLine || ''}
                  onChange={(e) => updateAnswer('customHookLine', e.target.value)}
                  placeholder="Kosongkan saja, kalimatnya dibuat otomatis"
                  className="h-11 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 text-[13.5px] font-medium focus:outline-none focus:shadow-[var(--focus-ring)]"
                />
              </div>
                  </section>

              <div className="flex flex-col gap-1.5">
                <label className="text-[14px] font-bold text-[var(--text-primary)]">
                  {isMarketing
                    ? 'Kalimat ajakan di akhir video'
                    : 'Kalimat penutup (boleh kosong)'}
                </label>
                <input
                  type="text"
                  value={answers.cta}
                  onChange={(e) => updateAnswer('cta', e.target.value)}
                  className="h-11 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 text-[14px] font-semibold focus:outline-none focus:shadow-[var(--focus-ring)]"
                />
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {activeCtaSuggestions.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => updateAnswer('cta', s)}
                      className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2.5 py-1 text-[12px] font-bold text-[var(--text-primary)] hover:bg-[var(--brand-soft)]"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-col gap-2">
                <label className="text-[14px] font-bold text-[var(--text-primary)]">
                  Suasana warna
                </label>
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                  {(Object.keys(VIBES) as VibeId[]).map((vId) => {
                    const v = VIBES[vId];
                    const selected = answers.vibe === vId;
                    return (
                      <button
                        key={vId}
                        type="button"
                        onClick={() => updateAnswer('vibe', vId)}
                        className={`flex flex-col gap-2 rounded-xl border border-[var(--border-strong)] p-3 text-left transition-all ${
                          selected
                            ? 'bg-[var(--brand-soft)]'
                            : 'bg-[var(--bg-surface)]'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-[13px] font-bold text-[var(--text-primary)]">
                            {v.name}
                          </span>
                          {selected && <Check size={15} strokeWidth={3} />}
                        </div>
                        <VibePalettePreview vibeId={vId} />
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div className="flex flex-col gap-1.5">
                  <label className="text-[13.5px] font-bold text-[var(--text-primary)]">
                    Suara
                  </label>
                  <CustomSelect<VoiceChoice>
                    value={answers.voice}
                    onChange={(val) => {
                      setAnswers((prev) => ({
                        ...prev,
                        voice: val,
                        cast: val === 'dialog' ? 'person' : prev.cast,
                      }));
                    }}
                    options={[
                      ...(isCinematic
                        ? []
                        : [{ value: 'dialog' as VoiceChoice, label: isMarketing ? 'Orangnya berbicara' : 'Tokohnya berbicara' }]),
                      { value: 'narasi', label: 'Suara narator' },
                      { value: 'none', label: 'Tanpa suara bicara' },
                    ]}
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <label className="text-[13.5px] font-bold text-[var(--text-primary)]">
                    Musik latar
                  </label>
                  <CustomSelect<MusicChoice>
                    value={answers.music}
                    onChange={(val) => updateAnswer('music', val)}
                    options={(Object.keys(MUSIC_LABELS) as MusicChoice[]).map((m) => ({
                      value: m,
                      label: MUSIC_LABELS[m],
                    }))}
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <label className="text-[13.5px] font-bold text-[var(--text-primary)]">
                    Model video (khusus Google Flow)
                  </label>
                  <CustomSelect<QualityTier>
                    value={answers.quality}
                    onChange={(val) => updateAnswer('quality', val)}
                    options={MODEL_CHOICES.map((m) => ({
                      value: m.id,
                      label: `${m.title} (±${m.credits * plan.roles.length} kredit)`,
                    }))}
                  />
                </div>
              </div>

              {/* NASKAH PER ADEGAN: atur ucapan karakter / dubbing sebelum prompt disusun */}
              {previewPack && (
                <div className="flex flex-col gap-3 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-subtle)] p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="text-[14px] font-bold text-[var(--text-primary)]">
                        Kalimat yang diucapkan di tiap adegan
                      </div>
                      <p className="mt-0.5 text-[12.5px] font-medium leading-snug text-[var(--text-secondary)]">
                        Biarkan otomatis, atau tulis sendiri kalimat yang diucapkan di tiap adegan. Naskahmu dipakai
                        apa adanya di prompt.
                      </p>
                    </div>
                    <Tag tone={answers.voice === 'none' ? 'neutral' : 'accent'}>{speakerLabel}</Tag>
                  </div>
                  {answers.voice === 'none' && (
                    <p className="text-[12.5px] font-semibold text-[var(--text-secondary)]">
                      Suara bicara sedang mati. Memilih "Tulis sendiri" otomatis menyalakan suara.
                    </p>
                  )}
                  {previewPack.scenes.map((sc, i) => {
                    const script = answers.sceneScripts?.[i];
                    const mode: SceneScriptMode = script?.mode ?? 'auto';
                    const words = scriptWordCount(script?.text);
                    const tone =
                      words > 28
                        ? 'text-[var(--danger-fg)]'
                        : words > 25 || (words > 0 && words < 8)
                          ? 'text-[var(--warning-fg)]'
                          : 'text-[var(--success-fg)]';
                    const hint =
                      words > 28
                        ? 'terlalu panjang, bisa terpotong di klip 8 detik'
                        : words > 25
                          ? 'agak panjang untuk 8 detik'
                          : words > 0 && words < 8
                            ? 'agak pendek, klip bisa banyak diam'
                            : 'pas untuk klip 8 detik';
                    return (
                      <div
                        key={sc.id}
                        className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-3.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[13.5px] font-bold text-[var(--text-primary)]">
                            Adegan {i + 1} · {i === 0 ? 'Pembuka' : sc.label}
                          </span>
                          <span className=" text-[11px] font-bold text-[var(--text-tertiary)]">
                            8 detik
                          </span>
                        </div>
                        <div className="mt-2">
                          <SegmentedControl<SceneScriptMode>
                            fullWidth
                            value={mode}
                            onChange={(val) => setSceneScript(i, { mode: val }, sc.dialogue || '')}
                            items={[
                              { value: 'auto', label: 'Otomatis' },
                              { value: 'custom', label: 'Tulis sendiri' },
                              { value: 'mute', label: 'Tanpa suara' },
                            ]}
                          />
                        </div>
                        {mode === 'auto' && (
                          <p className="mt-2 text-[12.5px] font-medium italic leading-relaxed text-[var(--text-secondary)]">
                            {!isMarketing && health.llmAvailable && answers.voice !== 'none'
                              ? 'Ditulis AI dari idemu saat kamu menekan Buat Video.'
                              : sc.dialogue
                                ? `"${sc.dialogue}"`
                                : 'Tanpa suara bicara di adegan ini.'}
                          </p>
                        )}
                        {mode === 'custom' && (
                          <div className="mt-2 flex flex-col gap-1.5">
                            <textarea
                              value={script?.text || ''}
                              onChange={(e) => setSceneScript(i, { text: e.target.value })}
                              rows={3}
                              placeholder="Tulis kalimat yang diucapkan di adegan ini..."
                              className="w-full resize-y rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 py-2.5 text-[13.5px] font-medium leading-relaxed focus:outline-none focus:shadow-[var(--focus-ring)]"
                            />
                            <span className={`text-[12px] font-bold ${tone}`}>
                              {words} kata · {hint} (ideal 15–25 kata)
                            </span>
                          </div>
                        )}
                        {mode === 'mute' && (
                          <p className="mt-2 text-[12.5px] font-medium text-[var(--text-secondary)]">
                            Adegan ini tanpa ucapan. Musik dan efek suara tetap ada.
                          </p>
                        )}
                      </div>
                    );
                  })}
                  {hasCustomScripts && (
                    <button
                      type="button"
                      onClick={() => updateAnswer('sceneScripts', undefined)}
                      className="self-start text-[12.5px] font-bold text-[var(--accent-fg)] hover:underline"
                    >
                      Kembalikan semua ke naskah otomatis
                    </button>
                  )}
                </div>
              )}
                </div>
              </details>
            </div>
          )}


          {/* Step Footer */}
          <div className="mt-7 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-strong)] pt-5">
            {step > 1 ? (
              <Button
                variant="secondary"
                size="lg"
                icon={<ArrowLeft size={16} strokeWidth={2} />}
                onClick={goBack}
              >
                Kembali
              </Button>
            ) : (
              <span className="text-[13px] text-[var(--text-tertiary)]">Langkah 1 dari 3</span>
            )}

            {step < 3 ? (
              <Button
                size="lg"
                iconRight={<ArrowRight size={17} strokeWidth={2} />}
                onClick={goNext}
              >
                Lanjut: {GUIDED_STEPS[step].label}
              </Button>
            ) : (
              <Button
                size="lg"
                loading={generating}
                iconRight={<ArrowRight size={17} strokeWidth={2} />}
                onClick={handleGeneratePack}
              >
                {generating ? 'Menyiapkan naskah...' : 'Buat Video'}
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* Full-Size Sun Style Preview Lightbox Modal */}
      {previewStyleModal && (
        <CustomModal
          open={Boolean(previewStyleModal)}
          onClose={() => setPreviewStyleModal(null)}
          title={VIDEO_STYLES[previewStyleModal].name}
          description={VIDEO_STYLES[previewStyleModal].previewCaption}
          maxWidth="max-w-xl"
          footer={
            <>
              <Button variant="secondary" onClick={() => setPreviewStyleModal(null)}>
                Tutup
              </Button>
              <Button
                icon={<Check size={15} strokeWidth={2} />}
                onClick={() => {
                  updateAnswer('videoStyle', previewStyleModal);
                  setPreviewStyleModal(null);
                }}
              >
                Pakai Style Ini
              </Button>
            </>
          }
        >
          <div className="overflow-hidden rounded-xl border border-[var(--border-default)] bg-[#111111]">
            <img
              src={resolveAssetUrl(VIDEO_STYLES[previewStyleModal].previewImage)}
              alt={`Preview ukuran penuh ${VIDEO_STYLES[previewStyleModal].name}`}
              width={800}
              height={450}
              className="aspect-[16/9] w-full object-cover"
            />
          </div>
          <p className="mt-3 text-[13px] font-medium text-[var(--text-secondary)]">
            {VIDEO_STYLES[previewStyleModal].shortDesc}
          </p>
        </CustomModal>
      )}
    </AppShell>
  );
}
