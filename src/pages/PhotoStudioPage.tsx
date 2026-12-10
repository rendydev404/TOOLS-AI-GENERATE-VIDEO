import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Clapperboard,
  Download,
  Headphones,
  House,
  Loader2,
  Lock,
  Package,
  RefreshCw,
  Shirt,
  Sparkles,
  Users,
  UtensilsCrossed,
  Wand2,
  X,
} from 'lucide-react';
import { WEAR_SLOTS, WEAR_SLOT_ORDER } from '@shared/director';
import {
  buildPhotoPack,
  defaultPhotoAnswers,
  defaultShotsFor,
  PHOTO_ASPECTS,
  PHOTO_CATEGORIES,
  PHOTO_CATEGORY_ORDER,
  PHOTO_MODELS,
  PHOTO_SHOTS,
  PHOTO_STYLES,
  PHOTO_STYLE_ORDER,
  shotsForCategory,
  type PhotoAnswers,
  type PhotoAspect,
  type PhotoCategory,
  type PhotoModel,
  type PhotoShotId,
} from '@shared/photo-director';
import type { WearSlot } from '@shared/types';
import { useApp } from '@/context/AppContext';
import { AppShell } from '@/components/layout/AppShell';
import { Button, Chip, ProgressBar, SegmentedControl, Tag } from '@/components/ui/Primitives';
import { PhotoPicker } from '@/components/ui/PhotoPicker';
import { generateProductPhotoApi } from '@/lib/api';
import { GenerateError } from '@/lib/generate';
import { useCreditUpdater } from '@/lib/session';
import { copyPhoto, deletePhoto, downloadPhoto, photoFileName, saveBlob, usePhotoUrl } from '@/lib/photos';

const STORE_KEY = 'ugc_foto_produk_v1';
/** Hasil per sudut yang disimpan di browser; yang lebih lama dihapus supaya penyimpanan tidak penuh. */
const MAX_RESULTS_PER_SHOT = 4;

const CATEGORY_ICONS: Record<PhotoCategory, React.ReactNode> = {
  kemasan: <Package size={19} strokeWidth={1.9} />,
  makanan: <UtensilsCrossed size={19} strokeWidth={1.9} />,
  elektronik: <Headphones size={19} strokeWidth={1.9} />,
  rumah: <House size={19} strokeWidth={1.9} />,
  fashion: <Shirt size={19} strokeWidth={1.9} />,
};

const RATIO_CLASS: Record<PhotoAspect, string> = {
  '1:1': 'aspect-square',
  '3:4': 'aspect-[3/4]',
  '9:16': 'aspect-[9/16]',
  '16:9': 'aspect-video',
};

interface SavedState {
  answers: PhotoAnswers;
  generated: boolean;
  /** Foto hasil per sudut (id di IndexedDB), terbaru di depan. */
  results: Record<string, string[]>;
}

function loadSaved(): SavedState {
  const fresh: SavedState = { answers: defaultPhotoAnswers(), generated: false, results: {} };
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return fresh;
    const parsed = JSON.parse(raw) as Partial<SavedState>;
    return {
      answers: { ...fresh.answers, ...(parsed.answers ?? {}) },
      generated: Boolean(parsed.generated),
      results: parsed.results && typeof parsed.results === 'object' ? parsed.results : {},
    };
  } catch {
    return fresh;
  }
}

function SectionTitle({ num, title, hint }: { num: number; title: string; hint?: string }) {
  return (
    <div className="flex items-start gap-3">
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--state-active)] text-[13px] font-medium tnum text-[var(--text-primary)]">
        {num}
      </span>
      <div className="min-w-0">
        <h2 className="font-display text-[18px] font-medium leading-7 text-[var(--text-primary)]">{title}</h2>
        {hint && <p className="mt-0.5 text-[13.5px] leading-snug text-[var(--text-secondary)]">{hint}</p>}
      </div>
    </div>
  );
}

function OptionCard({
  selected,
  onClick,
  icon,
  title,
  sub,
}: {
  selected: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  title: string;
  sub: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      className={`flex min-w-0 flex-col gap-2 rounded-2xl border p-3.5 text-left transition-colors ${
        selected
          ? 'border-[var(--text-primary)] bg-[var(--state-hover)]'
          : 'border-[var(--border-default)] bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)]'
      }`}
    >
      {icon}
      <span className="min-w-0">
        <span className="block text-[14px] font-medium leading-snug text-[var(--text-primary)]">{title}</span>
        <span className="mt-0.5 block text-[12px] leading-snug text-[var(--text-secondary)]">{sub}</span>
      </span>
    </button>
  );
}

function ResultThumb({
  id,
  aspect,
  fileName,
  onRemove,
}: {
  id: string;
  aspect: PhotoAspect;
  fileName: string;
  onRemove: () => void;
}) {
  const url = usePhotoUrl(id);
  if (url === null) return null;
  return (
    <div className="flex w-[168px] shrink-0 flex-col gap-1.5">
      <div className={`relative overflow-hidden rounded-xl border border-[var(--border-strong)] bg-[var(--bg-subtle)] ${RATIO_CLASS[aspect]}`}>
        {url && (
          <a href={url} target="_blank" rel="noreferrer">
            <img src={url} alt="Hasil foto produk" className="h-full w-full object-cover" />
          </a>
        )}
        <button
          type="button"
          onClick={onRemove}
          aria-label="Hapus foto ini"
          className="absolute right-1.5 top-1.5 flex h-7 w-7 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80"
        >
          <X size={14} />
        </button>
      </div>
      {url && (
        <button
          type="button"
          onClick={() => downloadPhoto(url, fileName)}
          className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-[var(--border-strong)] text-[13px] font-medium text-[var(--text-primary)] hover:bg-[var(--state-hover)]"
        >
          <Download size={14} />
          Unduh
        </button>
      )}
    </div>
  );
}

function ShotResultCard({
  num,
  title,
  use,
  hasPerson,
  aspect,
  busy,
  error,
  results,
  fileBase,
  waitText,
  onGenerate,
  onRemove,
}: {
  num: number;
  title: string;
  use: string;
  hasPerson: boolean;
  aspect: PhotoAspect;
  busy: boolean;
  error?: string;
  results: string[];
  fileBase: string;
  waitText: string;
  onGenerate: () => void;
  onRemove: (id: string) => void;
}) {
  const empty = results.length === 0 && !busy;
  return (
    <div className="fx-card rounded-2xl p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[13px] font-medium tnum text-[var(--accent-fg)]">
            {num}
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-[15.5px] font-medium text-[var(--text-primary)]">{title}</h3>
              {hasPerson && <Tag icon={<Users size={11} />}>Ada orang</Tag>}
            </div>
            <p className="mt-0.5 text-[13px] leading-snug text-[var(--text-secondary)]">{use}</p>
          </div>
        </div>
        <Button
          size="md"
          variant={results.length > 0 ? 'secondary' : 'primary'}
          onClick={onGenerate}
          loading={busy}
          icon={results.length > 0 ? <RefreshCw size={15} /> : <Wand2 size={15} />}
        >
          {results.length > 0 ? 'Buat lagi' : 'Buat foto ini'}
        </Button>
      </div>

      {!empty && (
        <div className="mt-4 flex gap-3 overflow-x-auto pb-1">
          {busy && (
            <div
              className={`flex w-[168px] shrink-0 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-subtle)] p-3 text-center text-[12.5px] text-[var(--text-secondary)] ${RATIO_CLASS[aspect]}`}
            >
              <Loader2 size={20} className="animate-spin" />
              {waitText}
            </div>
          )}
          {results.map((id, i) => (
            <ResultThumb
              key={id}
              id={id}
              aspect={aspect}
              fileName={`${fileBase}-${num}-${results.length - i}.png`}
              onRemove={() => onRemove(id)}
            />
          ))}
        </div>
      )}
      {error && <p className="mt-3 text-[13px] leading-snug text-[var(--danger-fg)]">{error}</p>}
    </div>
  );
}

/** Tampilan saat API gambar belum dipasang: fitur dikunci, form hanya pratinjau buram yang tidak bisa disentuh. */
function LockedNotice() {
  return (
    <div className="fx-card flex flex-col items-center gap-3 rounded-2xl px-6 py-10 text-center">
      <span className="flex h-14 w-14 items-center justify-center rounded-full bg-[var(--state-active)] text-[var(--text-primary)]">
        <Lock size={24} strokeWidth={1.9} />
      </span>
      <Tag tone="warning">Segera hadir</Tag>
      <h2 className="font-display text-[22px] font-normal leading-tight text-[var(--text-primary)]">
        Foto Produk AI sedang disiapkan
      </h2>
      <p className="max-w-[520px] text-[14px] leading-relaxed text-[var(--text-secondary)]">
        Sebentar lagi kamu bisa membuat foto produk ala studio langsung di sini dari 1 foto HP: tampak depan, serong 45°,
        dari atas, close-up, sampai dipakai model. Tinggal klik, lalu unduh.
      </p>
      <Link
        to="/buat"
        className="mt-1 inline-flex h-10 items-center gap-2 rounded-full border border-[var(--border-strong)] px-4 text-[14px] font-medium text-[var(--text-primary)] hover:bg-[var(--state-hover)]"
      >
        <Clapperboard size={16} />
        Sambil menunggu, buat video iklan
      </Link>
    </div>
  );
}

export function PhotoStudioPage() {
  const navigate = useNavigate();
  const { pushToast, health } = useApp();
  const updateCredits = useCreditUpdater();
  // undefined = status server belum dicek. Fitur terbuka otomatis begitu server bisa generate (NEXABOT_API_KEY).
  const genState = health.photoGenAvailable === undefined ? 'cek' : health.photoGenAvailable ? 'buka' : 'kunci';
  const locked = genState !== 'buka';
  // Sementara (10 Des 2026) foto dibuat lewat jalur cepat tanpa foto acuan: prompt dari nama & ciri produk, ukuran 3:4 tidak ada.
  const fastOnly = health.photoFastOnly === true;
  const initial = useMemo(loadSaved, []);
  const [answers, setAnswers] = useState<PhotoAnswers>(initial.answers);
  const [generated, setGenerated] = useState(initial.generated);
  const [results, setResults] = useState<Record<string, string[]>>(initial.results);
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [bulkRunning, setBulkRunning] = useState(false);
  const resultsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const t = window.setTimeout(() => {
      try {
        localStorage.setItem(STORE_KEY, JSON.stringify({ answers, generated, results }));
      } catch {
        // Penyimpanan penuh: form tetap jalan, hanya tidak diingat.
      }
    }, 250);
    return () => window.clearTimeout(t);
  }, [answers, generated, results]);

  const update = <K extends keyof PhotoAnswers>(key: K, value: PhotoAnswers[K]) =>
    setAnswers((prev) => ({ ...prev, [key]: value }));

  const allowedShots = useMemo(
    () => shotsForCategory(answers.category, answers.wearSlot),
    [answers.category, answers.wearSlot]
  );
  const aspect: PhotoAspect = fastOnly && answers.aspect === '3:4' ? '1:1' : answers.aspect;
  const pack = useMemo(
    () => buildPhotoPack(fastOnly ? { ...answers, aspect, hasPhoto: false } : answers),
    [answers, aspect, fastOnly]
  );
  const shotCount = pack.shots.length;
  const showModel = pack.shots.some((s) => s.hasPerson && s.id !== 'tangan');
  const hijabProduct = answers.category === 'fashion' && answers.wearSlot === 'hijab';
  const canBuild = !locked && answers.product.trim().length > 0 && shotCount > 0;
  const fileBase = photoFileName(`foto-${answers.product}`).replace(/\.jpg$/, '');
  const madeCount = pack.shots.filter((s) => (results[s.id] ?? []).length > 0).length;
  const missing = pack.shots.filter((s) => (results[s.id] ?? []).length === 0);
  const anyBusy = bulkRunning || Object.values(busy).some(Boolean);

  /** Buat satu foto untuk satu sudut. true = berhasil. */
  const generateShot = async (shotId: PhotoShotId, prompt: string): Promise<boolean> => {
    setBusy((b) => ({ ...b, [shotId]: true }));
    setErrors((e) => ({ ...e, [shotId]: '' }));
    try {
      const { blob, credits } = await generateProductPhotoApi(prompt, aspect, fastOnly ? undefined : answers.productPhotoId);
      updateCredits(credits);
      const id = await saveBlob(blob);
      setResults((r) => {
        const list = [id, ...(r[shotId] ?? [])];
        for (const old of list.slice(MAX_RESULTS_PER_SHOT)) void deletePhoto(old);
        return { ...r, [shotId]: list.slice(0, MAX_RESULTS_PER_SHOT) };
      });
      return true;
    } catch (err) {
      const noCredits = err instanceof GenerateError && err.code === 'no_credits';
      setErrors((e) => ({
        ...e,
        [shotId]: noCredits ? 'Kredit habis. Beli paket di menu Kredit untuk lanjut (1 foto = 1 kredit).' : err instanceof Error ? err.message : 'Gagal membuat foto.',
      }));
      return false;
    } finally {
      setBusy((b) => ({ ...b, [shotId]: false }));
    }
  };

  /** Buat foto untuk semua sudut, 2 sekaligus (batas server 12 foto/menit); berhenti begitu ada yang gagal, mis. kredit habis. */
  const generateMany = async (shots: typeof pack.shots) => {
    setBulkRunning(true);
    let made = 0;
    let next = 0;
    let stop = false;
    const worker = async () => {
      while (!stop && next < shots.length) {
        const s = shots[next++];
        if (await generateShot(s.id, s.prompt)) made += 1;
        else stop = true;
      }
    };
    await Promise.all([worker(), worker()]);
    setBulkRunning(false);
    if (made > 0) pushToast(`${made} foto selesai dibuat`, 'success');
  };

  const removeResult = (shotId: PhotoShotId, id: string) => {
    void deletePhoto(id);
    setResults((r) => ({ ...r, [shotId]: (r[shotId] ?? []).filter((x) => x !== id) }));
  };

  const setCategory = (category: PhotoCategory) => {
    if (category === answers.category) return;
    setAnswers((prev) => ({ ...prev, category, shots: defaultShotsFor(category, prev.wearSlot) }));
  };
  const setWearSlot = (slot: WearSlot) =>
    setAnswers((prev) => ({ ...prev, wearSlot: slot, shots: defaultShotsFor('fashion', slot) }));
  const toggleShot = (id: PhotoShotId) =>
    setAnswers((prev) => ({
      ...prev,
      shots: prev.shots.includes(id) ? prev.shots.filter((x) => x !== id) : [...prev.shots, id],
    }));

  const build = () => {
    if (!canBuild || anyBusy) return;
    setGenerated(true);
    window.setTimeout(() => resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
    // Sudut yang belum punya foto dibuat dulu; kalau semua sudah ada, buat ulang semuanya (mis. setelah ganti gaya).
    void generateMany(missing.length > 0 ? missing : pack.shots);
  };

  const toVideo = async () => {
    const params = new URLSearchParams({ product: answers.product.trim() });
    if (answers.productPhotoId) {
      // Salinan sendiri supaya Ganti/Hapus foto di wizard tidak menghapus foto di halaman ini.
      const copied = await copyPhoto(answers.productPhotoId);
      if (copied) params.set('photo', copied);
    }
    if (answers.category === 'fashion' && answers.wearSlot) params.set('wear', answers.wearSlot);
    navigate(`/buat?${params.toString()}`);
    window.scrollTo(0, 0);
  };

  const buildLabel = !answers.product.trim()
    ? 'Isi nama produk dulu'
    : shotCount === 0
      ? 'Pilih minimal 1 sudut'
      : missing.length > 0
        ? `Buat ${missing.length} Foto`
        : `Buat Ulang ${shotCount} Foto`;

  const form = (
    <>
      {/* 1. PRODUK */}
      <section className="fx-card flex flex-col gap-5 rounded-2xl p-5 sm:p-6">
        <SectionTitle num={1} title="Produknya" />
        <div className="flex flex-col gap-1.5">
          <label htmlFor="foto-nama" className="text-[14px] font-bold text-[var(--text-primary)]">
            Nama produk
          </label>
          <input
            id="foto-nama"
            type="text"
            value={answers.product}
            onChange={(e) => update('product', e.target.value)}
            placeholder="Contoh: Serum Glow Up 30ml, Kaos Oversize Senja, Sambal Bawang Mak Ijah"
            className="h-12 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 text-[15px] font-semibold text-[var(--text-primary)] placeholder:font-normal placeholder:text-[var(--text-tertiary)] focus:outline-none focus:shadow-[var(--focus-ring)]"
          />
        </div>

        <div className="flex flex-col gap-2">
          <label className="text-[14px] font-bold text-[var(--text-primary)]">
            Foto produknya <span className="font-normal text-[var(--text-tertiary)]">· sangat disarankan</span>
          </label>
          <PhotoPicker
            photoId={answers.productPhotoId}
            onChange={(id) => setAnswers((prev) => ({ ...prev, productPhotoId: id, hasPhoto: Boolean(id) }))}
            emptyTitle="Unggah foto produk"
            emptyHint={
              fastOnly
                ? 'Foto HP biasa cukup: tampak depan, terang, tidak buram.'
                : 'Foto HP biasa cukup: tampak depan, terang, tidak buram. Hasil studio meniru produk di foto ini.'
            }
            savedHint={fastOnly ? 'Disimpan untuk Buat Video.' : 'Dipakai sebagai acuan supaya produk di semua foto sama persis.'}
            onError={(m) => pushToast(m, 'danger')}
          />
          {fastOnly ? (
            <p className="rounded-xl border border-[var(--border-strong)] bg-[var(--warning-soft)] px-3.5 py-2.5 text-[12.5px] leading-snug text-[var(--text-secondary)]">
              <span className="font-bold text-[var(--text-primary)]">Sementara:</span> foto dibuat dari nama dan ciri produk,
              belum meniru foto unggahanmu. Tulis ciri produk selengkap mungkin supaya hasilnya mirip.
            </p>
          ) : (
            !answers.productPhotoId && (
              <p className="text-[12.5px] leading-snug text-[var(--text-tertiary)]">
                Tanpa foto, AI membuat produk yang hanya mirip. Untuk jualan, pakai foto asli.
              </p>
            )
          )}
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="foto-ciri" className="text-[14px] font-bold text-[var(--text-primary)]">
            Ciri produk <span className="font-normal text-[var(--text-tertiary)]">· opsional</span>
          </label>
          <input
            id="foto-ciri"
            type="text"
            value={answers.details ?? ''}
            onChange={(e) => update('details', e.target.value)}
            placeholder="Contoh: botol kaca amber, tutup pipet emas, label krem"
            className="h-11 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 text-[14px] text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] focus:outline-none focus:shadow-[var(--focus-ring)]"
          />
        </div>

        <div className="flex flex-col gap-2">
          <span className="text-[14px] font-bold text-[var(--text-primary)]">Jenis produk</span>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            {PHOTO_CATEGORY_ORDER.map((id) => (
              <OptionCard
                key={id}
                selected={answers.category === id}
                onClick={() => setCategory(id)}
                icon={CATEGORY_ICONS[id]}
                title={PHOTO_CATEGORIES[id].label}
                sub={PHOTO_CATEGORIES[id].sub}
              />
            ))}
          </div>
        </div>

        {answers.category === 'fashion' && (
          <div className="flex flex-col gap-2">
            <span className="text-[14px] font-bold text-[var(--text-primary)]">Dipakai di mana?</span>
            <div className="flex flex-wrap gap-2">
              {WEAR_SLOT_ORDER.map((slot) => (
                <Chip
                  key={slot}
                  label={WEAR_SLOTS[slot].label}
                  selected={(answers.wearSlot ?? 'atasan') === slot}
                  onClick={() => setWearSlot(slot)}
                />
              ))}
            </div>
          </div>
        )}
      </section>

      {/* 2. GAYA */}
      <section className="fx-card flex flex-col gap-4 rounded-2xl p-5 sm:p-6">
        <SectionTitle num={2} title="Gaya foto" hint="Latar dan cahaya untuk semua foto." />
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
          {PHOTO_STYLE_ORDER.map((id) => {
            const st = PHOTO_STYLES[id];
            return (
              <OptionCard
                key={id}
                selected={answers.style === id}
                onClick={() => update('style', id)}
                icon={
                  <span className="flex h-7 w-fit overflow-hidden rounded-lg border border-[var(--border-default)]">
                    {st.swatch.map((c) => (
                      <span key={c} className="h-full w-6" style={{ backgroundColor: c }} />
                    ))}
                  </span>
                }
                title={st.label}
                sub={st.sub}
              />
            );
          })}
        </div>
      </section>

      {/* 3. SUDUT */}
      <section className="fx-card flex flex-col gap-4 rounded-2xl p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <SectionTitle num={3} title="Sudut foto" hint={`${shotCount} foto dipilih. Tiap sudut jadi satu foto.`} />
          <button
            type="button"
            onClick={() => update('shots', defaultShotsFor(answers.category, answers.wearSlot))}
            className="text-[13px] font-medium text-[var(--accent-fg)] hover:underline"
          >
            Pakai yang disarankan
          </button>
        </div>
        <div className="flex flex-wrap gap-2">
          {allowedShots.map((id) => (
            <Chip key={id} label={PHOTO_SHOTS[id].label} selected={answers.shots.includes(id)} onClick={() => toggleShot(id)} />
          ))}
        </div>
        {showModel && (
          <div className="flex flex-col gap-2 border-t border-[var(--border-soft)] pt-4">
            <span className="text-[14px] font-bold text-[var(--text-primary)]">Orang di foto</span>
            {hijabProduct ? (
              <p className="text-[13px] text-[var(--text-secondary)]">Model cewek memakai hijab dari foto produkmu.</p>
            ) : (
              <SegmentedControl<PhotoModel>
                value={answers.model ?? 'cewek'}
                onChange={(m) => update('model', m)}
                items={PHOTO_MODELS}
              />
            )}
            <p className="text-[12.5px] leading-snug text-[var(--text-tertiary)]">Model buatan AI, bukan orang sungguhan.</p>
          </div>
        )}
      </section>

      {/* 4. UKURAN */}
      <section className="fx-card flex flex-col gap-4 rounded-2xl p-5 sm:p-6">
        <SectionTitle num={4} title="Ukuran foto" />
        <SegmentedControl<PhotoAspect>
          fullWidth
          tall
          value={aspect}
          onChange={(v) => update('aspect', v)}
          items={fastOnly ? PHOTO_ASPECTS.filter((a) => a.value !== '3:4') : PHOTO_ASPECTS}
        />
      </section>

      <div className="flex justify-end">
        <Button
          size="lg"
          disabled={!canBuild}
          loading={bulkRunning}
          onClick={build}
          icon={<Wand2 size={17} />}
          className="w-full sm:w-auto"
        >
          {locked ? 'Segera hadir' : buildLabel}
        </Button>
      </div>
    </>
  );

  return (
    <AppShell>
      <div className="flex flex-col gap-5">
        <div>
          <Tag tone={locked ? 'warning' : 'success'} icon={locked ? <Lock size={11} /> : <Sparkles size={11} />}>
            {locked ? 'Segera hadir' : 'Foto studio AI'}
          </Tag>
          <h1 className="mt-3 font-display text-[24px] font-normal leading-tight text-[var(--text-primary)] sm:text-[28px]">
            Foto produk ala studio dari 1 foto HP
          </h1>
          <p className="mt-1.5 max-w-[640px] text-[14.5px] leading-relaxed text-[var(--text-secondary)]">
            Pilih sudut dan gaya fotonya, klik Buat Foto. Fotonya jadi langsung di sini, tinggal unduh.
          </p>
        </div>

        {genState === 'cek' ? (
          <div className="flex items-center justify-center gap-2 py-16 text-[14px] text-[var(--text-secondary)]">
            <Loader2 size={18} className="animate-spin" />
            Menyiapkan...
          </div>
        ) : locked ? (
          <>
            <LockedNotice />
            {/* Pratinjau form: buram, tidak bisa diklik atau diketik, dan dilewati pembaca layar. */}
            <div
              aria-hidden="true"
              inert
              className="pointer-events-none flex max-h-[560px] select-none flex-col gap-5 overflow-hidden opacity-50 blur-[2px]"
            >
              {form}
            </div>
          </>
        ) : (
          <>
            {form}

            {generated && pack.shots.length > 0 && (
              <div ref={resultsRef} className="flex scroll-mt-20 flex-col gap-4 border-t border-[var(--border-default)] pt-6">
                <div className="flex flex-col gap-2">
                  <div className="flex flex-wrap items-end justify-between gap-2">
                    <h2 className="font-display text-[22px] font-normal text-[var(--text-primary)]">{pack.title}</h2>
                    <span className="text-[13.5px] tnum text-[var(--text-secondary)]">
                      {madeCount}/{shotCount} foto jadi · ukuran {aspect}
                    </span>
                  </div>
                  <ProgressBar fraction={shotCount ? madeCount / shotCount : 0} />
                </div>

                {pack.shots.map((s) => (
                  <ShotResultCard
                    key={s.id}
                    num={s.num}
                    title={s.title}
                    use={s.use}
                    hasPerson={s.hasPerson}
                    aspect={aspect}
                    busy={Boolean(busy[s.id])}
                    error={errors[s.id]}
                    results={results[s.id] ?? []}
                    fileBase={fileBase}
                    waitText={fastOnly ? 'Sedang dibuat, ±20 detik' : 'Sedang dibuat, 1–5 menit'}
                    onGenerate={() => void generateShot(s.id, s.prompt)}
                    onRemove={(id) => removeResult(s.id, id)}
                  />
                ))}

                <div className="fx-card flex flex-col gap-3 rounded-2xl p-5 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h3 className="text-[15px] font-medium text-[var(--text-primary)]">Sekalian bikin video iklannya?</h3>
                    <p className="mt-0.5 text-[13px] text-[var(--text-secondary)]">
                      Nama dan foto produk ini langsung terisi di Buat Video.
                    </p>
                  </div>
                  <Button variant="secondary" icon={<Clapperboard size={16} />} onClick={() => void toVideo()}>
                    Buat video dari produk ini
                  </Button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </AppShell>
  );
}
