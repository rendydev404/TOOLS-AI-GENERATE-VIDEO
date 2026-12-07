import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Camera,
  ChevronDown,
  Clapperboard,
  Download,
  ExternalLink,
  Loader2,
  Headphones,
  House,
  Package,
  Shirt,
  Sparkles,
  UtensilsCrossed,
  Users,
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
import { Button, Chip, CopyButton, CustomCheckbox, ProgressBar, SegmentedControl, Tag } from '@/components/ui/Primitives';
import { PhotoPicker } from '@/components/ui/PhotoPicker';
import { StepPhotos } from '@/components/ui/StepPhotos';
import { downloadTextFile, generateProductPhotoApi } from '@/lib/api';
import { copyPhoto, deletePhoto, downloadPhoto, photoFileName, saveBlob, usePhotoUrl } from '@/lib/photos';

const FLOW_URL = 'https://flow.google.com/?hl=en';
const STORE_KEY = 'ugc_foto_produk_v1';

const CATEGORY_ICONS: Record<PhotoCategory, React.ReactNode> = {
  kemasan: <Package size={19} strokeWidth={1.9} />,
  makanan: <UtensilsCrossed size={19} strokeWidth={1.9} />,
  elektronik: <Headphones size={19} strokeWidth={1.9} />,
  rumah: <House size={19} strokeWidth={1.9} />,
  fashion: <Shirt size={19} strokeWidth={1.9} />,
};

interface SavedState {
  answers: PhotoAnswers;
  done: PhotoShotId[];
  generated: boolean;
  /** Foto hasil generate per sudut (id di IndexedDB), terbaru di depan. */
  results: Record<string, string[]>;
}

function loadSaved(): SavedState {
  const fresh: SavedState = { answers: defaultPhotoAnswers(), done: [], generated: false, results: {} };
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return fresh;
    const parsed = JSON.parse(raw) as Partial<SavedState>;
    return {
      answers: { ...fresh.answers, ...(parsed.answers ?? {}) },
      done: Array.isArray(parsed.done) ? parsed.done : [],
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
  const ratio = { '1:1': 'aspect-square', '3:4': 'aspect-[3/4]', '9:16': 'aspect-[9/16]', '16:9': 'aspect-video' }[aspect];
  if (url === null) return null;
  return (
    <div className="flex w-[148px] shrink-0 flex-col gap-1.5">
      <div className={`relative overflow-hidden rounded-xl border border-[var(--border-strong)] bg-[var(--bg-subtle)] ${ratio}`}>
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
          className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-[var(--border-strong)] text-[12.5px] font-medium text-[var(--text-primary)] hover:bg-[var(--state-hover)]"
        >
          <Download size={13} />
          Unduh
        </button>
      )}
    </div>
  );
}

interface ShotGen {
  available: boolean;
  busy: boolean;
  error?: string;
  results: string[];
  aspect: PhotoAspect;
  fileBase: string;
  onGenerate: () => void;
  onRemove: (id: string) => void;
}

function ShotCard({
  num,
  title,
  use,
  prompt,
  hasPerson,
  done,
  onToggleDone,
  onCopy,
  gen,
}: {
  num: number;
  title: string;
  use: string;
  prompt: string;
  hasPerson: boolean;
  done: boolean;
  onToggleDone: () => void;
  onCopy: (text: string, toastMsg?: string) => Promise<boolean>;
  gen: ShotGen;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className={`fx-card rounded-2xl p-4 sm:p-5 ${done && gen.results.length === 0 ? 'opacity-70' : ''}`}>
      <div className="flex items-start gap-3">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[13px] font-medium tnum text-[var(--accent-fg)]">
          {num}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-[15.5px] font-medium text-[var(--text-primary)]">{title}</h3>
            {hasPerson && <Tag icon={<Users size={11} />}>Ada orang</Tag>}
          </div>
          <p className="mt-0.5 text-[13px] leading-snug text-[var(--text-secondary)]">{use}</p>
        </div>
      </div>

      {(gen.results.length > 0 || gen.busy) && (
        <div className="mt-3 flex gap-2.5 overflow-x-auto pb-1">
          {gen.busy && (
            <div className="flex w-[148px] shrink-0 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-subtle)] p-3 text-center text-[12px] text-[var(--text-secondary)]">
              <Loader2 size={18} className="animate-spin" />
              Sedang dibuat, ±15 detik
            </div>
          )}
          {gen.results.map((id, i) => (
            <ResultThumb
              key={id}
              id={id}
              aspect={gen.aspect}
              fileName={`${gen.fileBase}-${num}-${gen.results.length - i}.png`}
              onRemove={() => gen.onRemove(id)}
            />
          ))}
        </div>
      )}
      {gen.error && <p className="mt-2 text-[12.5px] leading-snug text-[var(--danger-fg)]">{gen.error}</p>}

      <div className="relative mt-3">
        <p
          className={`whitespace-pre-wrap break-words rounded-xl bg-[var(--bg-subtle)] p-3 font-mono text-[12px] leading-relaxed text-[var(--text-secondary)] ${
            open ? '' : 'max-h-[86px] overflow-hidden'
          }`}
        >
          {prompt}
        </p>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="mt-1.5 inline-flex items-center gap-1 text-[12.5px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
        >
          <ChevronDown size={14} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
          {open ? 'Tutup prompt' : 'Lihat prompt lengkap'}
        </button>
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {gen.available ? (
            <>
              <Button size="md" onClick={gen.onGenerate} loading={gen.busy} icon={<Wand2 size={15} />}>
                {gen.results.length > 0 ? 'Buat lagi' : 'Buat Foto'}
              </Button>
              <CopyButton text={prompt} onCopy={onCopy} label="Salin Prompt" size="md" variant="secondary" />
            </>
          ) : (
            <>
              <CopyButton text={prompt} onCopy={onCopy} label="Salin Prompt" size="md" />
              <Button
                size="md"
                variant="secondary"
                disabled
                icon={<Wand2 size={15} />}
                title="Segera hadir: foto dibuat langsung di sini tanpa buka Google Flow"
              >
                Buat di sini
              </Button>
              <Tag tone="warning">Segera hadir</Tag>
            </>
          )}
        </div>
        <div className="inline-flex items-center gap-2 text-[13.5px] text-[var(--text-secondary)]">
          <CustomCheckbox checked={done} onChange={onToggleDone} label={`Foto ${num} sudah dibuat`} />
          <button type="button" onClick={onToggleDone} className="hover:text-[var(--text-primary)]">
            Sudah
          </button>
        </div>
      </div>
    </div>
  );
}

export function PhotoStudioPage() {
  const navigate = useNavigate();
  const { copyText, pushToast, health } = useApp();
  // Terbuka otomatis begitu server punya PHOTO_GEN_API_KEY; selama belum, tampil "Segera hadir".
  const genOn = Boolean(health.photoGenAvailable);
  const initial = useMemo(loadSaved, []);
  const [answers, setAnswers] = useState<PhotoAnswers>(initial.answers);
  const [done, setDone] = useState<PhotoShotId[]>(initial.done);
  const [generated, setGenerated] = useState(initial.generated);
  const [results, setResults] = useState<Record<string, string[]>>(initial.results);
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [bulkRunning, setBulkRunning] = useState(false);
  const resultsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const t = window.setTimeout(() => {
      try {
        localStorage.setItem(STORE_KEY, JSON.stringify({ answers, done, generated, results }));
      } catch {
        // Penyimpanan penuh: form tetap jalan, hanya tidak diingat.
      }
    }, 250);
    return () => window.clearTimeout(t);
  }, [answers, done, generated, results]);

  const update = <K extends keyof PhotoAnswers>(key: K, value: PhotoAnswers[K]) =>
    setAnswers((prev) => ({ ...prev, [key]: value }));

  const allowedShots = useMemo(
    () => shotsForCategory(answers.category, answers.wearSlot),
    [answers.category, answers.wearSlot]
  );
  const pack = useMemo(() => buildPhotoPack(answers), [answers]);
  const shotCount = pack.shots.length;
  const showModel = pack.shots.some((s) => s.hasPerson && s.id !== 'tangan');
  const hijabProduct = answers.category === 'fashion' && answers.wearSlot === 'hijab';
  const canBuild = answers.product.trim().length > 0 && shotCount > 0;
  const doneCount = pack.shots.filter((s) => done.includes(s.id)).length;
  const fileBase = photoFileName(`foto-${answers.product}`).replace(/\.jpg$/, '');

  /** Buat satu foto untuk satu sudut. true = berhasil. */
  const generateShot = async (shotId: PhotoShotId, prompt: string): Promise<boolean> => {
    setBusy((b) => ({ ...b, [shotId]: true }));
    setErrors((e) => ({ ...e, [shotId]: '' }));
    try {
      const { blob } = await generateProductPhotoApi(prompt, answers.aspect, answers.productPhotoId);
      const id = await saveBlob(blob);
      // Simpan maksimal 4 hasil per sudut supaya penyimpanan browser tidak penuh.
      setResults((r) => {
        const list = [id, ...(r[shotId] ?? [])];
        for (const old of list.slice(4)) void deletePhoto(old);
        return { ...r, [shotId]: list.slice(0, 4) };
      });
      setDone((d) => (d.includes(shotId) ? d : [...d, shotId]));
      return true;
    } catch (err) {
      setErrors((e) => ({ ...e, [shotId]: err instanceof Error ? err.message : 'Gagal membuat foto.' }));
      return false;
    } finally {
      setBusy((b) => ({ ...b, [shotId]: false }));
    }
  };

  const generateAll = async () => {
    setBulkRunning(true);
    let made = 0;
    // Satu per satu supaya tidak kena batas per menit dan urutannya jelas di layar.
    for (const s of pack.shots) {
      if ((results[s.id] ?? []).length > 0) continue;
      const ok = await generateShot(s.id, s.prompt);
      if (!ok) break;
      made += 1;
    }
    setBulkRunning(false);
    if (made > 0) pushToast(`${made} foto selesai dibuat`, 'success');
  };

  const removeResult = (shotId: PhotoShotId, id: string) => {
    void deletePhoto(id);
    setResults((r) => ({ ...r, [shotId]: (r[shotId] ?? []).filter((x) => x !== id) }));
  };
  const missingCount = pack.shots.filter((s) => (results[s.id] ?? []).length === 0).length;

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
  const toggleDone = (id: PhotoShotId) =>
    setDone((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const build = () => {
    if (!canBuild) return;
    setGenerated(true);
    setDone([]);
    window.setTimeout(() => resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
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

  return (
    <AppShell>
      <div className="flex flex-col gap-5">
        <div>
          <Tag tone="success" icon={<Sparkles size={11} />}>
            Gratis di Google Flow
          </Tag>
          <h1 className="mt-3 font-display text-[24px] font-normal leading-tight text-[var(--text-primary)] sm:text-[28px]">
            Foto produk ala studio dari 1 foto HP
          </h1>
          <p className="mt-1.5 max-w-[640px] text-[14.5px] leading-relaxed text-[var(--text-secondary)]">
            Pilih sudut dan gaya fotonya. Kamu dapat prompt siap tempel untuk tiap foto: tampak depan, serong, dari atas,
            close-up, sampai dipakai model.
          </p>
        </div>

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
              emptyHint="Foto HP biasa cukup: tampak depan, terang, tidak buram. Hasil studio meniru produk di foto ini."
              onError={(m) => pushToast(m, 'danger')}
            />
            {!answers.productPhotoId && (
              <p className="text-[12.5px] leading-snug text-[var(--text-tertiary)]">
                Tanpa foto, AI membuat produk yang hanya mirip. Untuk jualan, pakai foto asli.
              </p>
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
          <SectionTitle num={2} title="Gaya foto" hint="Latar dan cahaya untuk semua foto. Bisa diganti kapan saja." />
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
            <SectionTitle num={3} title="Sudut foto" hint={`${shotCount} foto dipilih. Tiap sudut jadi satu prompt.`} />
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
              <Chip
                key={id}
                label={PHOTO_SHOTS[id].label}
                selected={answers.shots.includes(id)}
                onClick={() => toggleShot(id)}
              />
            ))}
          </div>
          {showModel && (
            <div className="flex flex-col gap-2 border-t border-[var(--border-soft)] pt-4">
              <span className="text-[14px] font-bold text-[var(--text-primary)]">Orang di foto</span>
              {hijabProduct ? (
                <p className="text-[13px] text-[var(--text-secondary)]">
                  Model cewek memakai hijab dari foto produkmu.
                </p>
              ) : (
                <SegmentedControl<PhotoModel>
                  value={answers.model ?? 'cewek'}
                  onChange={(m) => update('model', m)}
                  items={PHOTO_MODELS}
                />
              )}
              <p className="text-[12.5px] leading-snug text-[var(--text-tertiary)]">
                Model buatan AI, bukan orang sungguhan, supaya tidak ditolak Flow.
              </p>
            </div>
          )}
        </section>

        {/* 4. UKURAN */}
        <section className="fx-card flex flex-col gap-4 rounded-2xl p-5 sm:p-6">
          <SectionTitle num={4} title="Ukuran foto" />
          <SegmentedControl<PhotoAspect>
            fullWidth
            tall
            value={answers.aspect}
            onChange={(v) => update('aspect', v)}
            items={PHOTO_ASPECTS}
          />
        </section>

        <div className="flex flex-col items-stretch gap-2 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-[13px] text-[var(--text-secondary)]">
            {canBuild
              ? `${shotCount} prompt foto siap dibuat.`
              : answers.product.trim()
                ? 'Pilih minimal 1 sudut foto.'
                : 'Isi nama produk dulu.'}
          </p>
          <Button size="lg" disabled={!canBuild} onClick={build} icon={<Camera size={17} />}>
            {generated ? 'Perbarui Prompt Foto' : 'Buat Prompt Foto'}
          </Button>
        </div>

        {/* HASIL */}
        {generated && canBuild && (
          <div ref={resultsRef} className="flex scroll-mt-20 flex-col gap-5 pt-4">
            <div className="flex flex-wrap items-end justify-between gap-3 border-t border-[var(--border-default)] pt-6">
              <div>
                <h2 className="font-display text-[22px] font-normal text-[var(--text-primary)]">{pack.title}</h2>
                <p className="mt-1 text-[13.5px] text-[var(--text-secondary)]">
                  {shotCount} foto · ukuran {answers.aspect} · gratis, tanpa kredit
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <a
                  href={FLOW_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-10 items-center gap-2 rounded-full bg-[var(--brand-primary)] px-4 text-[14px] font-medium text-[#111111] hover:brightness-95"
                >
                  <ExternalLink size={15} />
                  Buka Google Flow
                </a>
                <Button
                  variant="secondary"
                  icon={<Download size={15} />}
                  onClick={() => downloadTextFile(`prompt-${pack.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.txt`, pack.allText)}
                >
                  Unduh semua
                </Button>
              </div>
            </div>

            <div className="fx-card flex flex-col gap-3 rounded-2xl p-5 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-[15.5px] font-medium text-[var(--text-primary)]">Buat fotonya langsung di sini</h3>
                  {!genOn && <Tag tone="warning">Segera hadir</Tag>}
                </div>
                <p className="mt-0.5 text-[13px] leading-snug text-[var(--text-secondary)]">
                  {genOn
                    ? 'Satu klik, foto jadi di halaman ini tanpa buka Google Flow. Hasilnya bisa langsung diunduh.'
                    : 'Sebentar lagi foto bisa dibuat langsung di halaman ini, tanpa buka Google Flow. Untuk sekarang, ikuti langkah Google Flow di bawah (gratis).'}
                </p>
              </div>
              <Button
                size="lg"
                disabled={!genOn || missingCount === 0}
                loading={bulkRunning}
                onClick={() => void generateAll()}
                icon={<Wand2 size={17} />}
              >
                {genOn && missingCount === 0 ? 'Semua foto sudah dibuat' : `Buat ${genOn ? missingCount : shotCount} foto`}
              </Button>
            </div>

            {genOn ? (
              <details className="group rounded-2xl border border-[var(--border-soft)] px-4 py-3">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-[14px] font-medium text-[var(--text-primary)]">
                  Atau buat gratis di Google Flow
                  <ChevronDown size={16} className="transition-transform group-open:rotate-180" />
                </summary>
                <div className="mt-3">
            <ol className="flex flex-col gap-3">
              {pack.steps.map((step, i) => (
                <li key={step.id} className="fx-card rounded-2xl p-4 sm:p-5">
                  <div className="flex items-start gap-3">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--state-active)] text-[13px] font-medium tnum">
                      {i + 1}
                    </span>
                    <div className="min-w-0 flex-1">
                      <h3 className="text-[15px] font-medium leading-7 text-[var(--text-primary)]">{step.title}</h3>
                      <ul className="mt-1 flex list-disc flex-col gap-1 pl-4 text-[13.5px] leading-relaxed text-[var(--text-secondary)]">
                        {step.substeps.map((s) => (
                          <li key={s}>{s}</li>
                        ))}
                      </ul>
                      {step.showPhoto && (
                        <div className="mt-3">
                          <StepPhotos
                            kinds={['product']}
                            productPhotoId={answers.productPhotoId}
                            productName={answers.product}
                          />
                        </div>
                      )}
                      {step.tips.length > 0 && (
                        <div className="mt-2.5 flex flex-col gap-1">
                          {step.tips.map((t) => (
                            <p key={t} className="text-[12.5px] leading-snug text-[var(--text-tertiary)]">
                              Tips: {t}
                            </p>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </li>
              ))}
            </ol>
                </div>
              </details>
            ) : (
            <ol className="flex flex-col gap-3">
              {pack.steps.map((step, i) => (
                <li key={step.id} className="fx-card rounded-2xl p-4 sm:p-5">
                  <div className="flex items-start gap-3">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--state-active)] text-[13px] font-medium tnum">
                      {i + 1}
                    </span>
                    <div className="min-w-0 flex-1">
                      <h3 className="text-[15px] font-medium leading-7 text-[var(--text-primary)]">{step.title}</h3>
                      <ul className="mt-1 flex list-disc flex-col gap-1 pl-4 text-[13.5px] leading-relaxed text-[var(--text-secondary)]">
                        {step.substeps.map((s) => (
                          <li key={s}>{s}</li>
                        ))}
                      </ul>
                      {step.showPhoto && (
                        <div className="mt-3">
                          <StepPhotos
                            kinds={['product']}
                            productPhotoId={answers.productPhotoId}
                            productName={answers.product}
                          />
                        </div>
                      )}
                      {step.tips.length > 0 && (
                        <div className="mt-2.5 flex flex-col gap-1">
                          {step.tips.map((t) => (
                            <p key={t} className="text-[12.5px] leading-snug text-[var(--text-tertiary)]">
                              Tips: {t}
                            </p>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </li>
              ))}
            </ol>
            )}

            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between text-[13px] text-[var(--text-secondary)]">
                <span className="font-medium text-[var(--text-primary)]">Prompt per foto</span>
                <span className="tnum">
                  {doneCount}/{shotCount} sudah dibuat
                </span>
              </div>
              <ProgressBar fraction={shotCount ? doneCount / shotCount : 0} />
            </div>

            <div className="flex flex-col gap-3">
              {pack.shots.map((s) => (
                <ShotCard
                  key={s.id}
                  num={s.num}
                  title={s.title}
                  use={s.use}
                  prompt={s.prompt}
                  hasPerson={s.hasPerson}
                  done={done.includes(s.id)}
                  onToggleDone={() => toggleDone(s.id)}
                  onCopy={copyText}
                  gen={{
                    available: genOn,
                    busy: Boolean(busy[s.id]),
                    error: errors[s.id],
                    results: results[s.id] ?? [],
                    aspect: answers.aspect,
                    fileBase,
                    onGenerate: () => void generateShot(s.id, s.prompt),
                    onRemove: (id) => removeResult(s.id, id),
                  }}
                />
              ))}
            </div>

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
      </div>
    </AppShell>
  );
}
