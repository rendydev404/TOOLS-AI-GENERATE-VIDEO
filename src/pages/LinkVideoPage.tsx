// Video dari link produk (/buat/link): tempel link -> langsung jadi video (link/VideoStages). Yang mau mengatur sendiri bisa
// lewat info produk dan naskah dulu. Info produk juga tampil bila datanya tidak terbaca dari link.
// Data tersimpan di server, jadi halaman boleh ditutup dan dibuka lagi lewat /buat/link/{id}.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, ClipboardPaste, Clapperboard, ImagePlus, Link2, Loader2, PenLine, RefreshCw, X } from 'lucide-react';
import { AppShell } from '@/components/layout/AppShell';
import { PageFallback } from '@/components/ui/PageFallback';
import { Button, CopyButton, Notice, SegmentedControl, Tag } from '@/components/ui/Primitives';
import { useApp } from '@/context/AppContext';
import {
  addLinkPhoto,
  createLinkProject,
  deleteLinkPhoto,
  getLinkProject,
  linkPhotoUrl,
  makeLinkVideoDirect,
  saveLinkScript,
  updateLinkProject,
  useLinkVideoVisible,
  writeLinkScript,
  type LinkProject,
  type ScriptEdit,
} from '@/lib/linkVideo';
import { useSession } from '@/lib/session';
import { CreditLine, PhotoChoiceStep, Rendering, Result, useApprove, useLinkCost } from '@/pages/link/VideoStages';
import { parseProductLink, type Marketplace } from '@shared/link/product-url';
import {
  DEFAULT_SETTINGS,
  effectiveDuration,
  estimateSpeechSeconds,
  maxSpeechSeconds,
  minSpeechSeconds,
  type VideoScript,
} from '@shared/link/video-rules';

const MAX_PHOTOS = 4;
const MAX_WISH = 300;
const STEPS = ['Link', 'Info produk', 'Naskah', 'Foto & video'];

const field =
  'w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 text-[14px] text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] focus:outline-none focus:shadow-[var(--focus-ring)] disabled:opacity-60';
const area = `${field} resize-y py-3 leading-relaxed`;

const WISH_LABEL = 'Keinginanmu untuk videonya (boleh kosong)';
const WISH_EXAMPLE = 'Contoh: presenternya laki-laki, di dapur, gayanya santai';

const message = (e: unknown) => (e instanceof Error ? e.message : 'Terjadi kesalahan. Coba lagi.');

function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-[13.5px] font-bold text-[var(--text-primary)]">
        {label}
      </label>
      {children}
      {hint && <span className="text-[12px] leading-snug text-[var(--text-tertiary)]">{hint}</span>}
    </div>
  );
}

function Progress({ step }: { step: number }) {
  return (
    <div className="fx-card rounded-2xl p-4">
      <ol className="grid grid-cols-4 gap-2">
        {STEPS.map((label, i) => (
          <li key={label} aria-current={i === step ? 'step' : undefined} className="flex min-w-0 flex-col gap-1.5">
            <span className={`h-1.5 w-full rounded-full ${i === step ? 'bg-white' : i < step ? 'bg-[var(--accent-fg)]' : 'bg-[var(--state-hover)]'}`} />
            <span className={`truncate text-[12px] sm:text-[13px] ${i === step ? 'font-medium text-[var(--text-primary)]' : 'text-[var(--text-tertiary)]'}`}>
              {label}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

// ---------------------------------------------------------------- 1. Tempel link

function PasteStep() {
  const navigate = useNavigate();
  const { user } = useSession();
  const cost = useLinkCost();
  const [params] = useSearchParams();
  const [link, setLink] = useState(params.get('link') ?? '');
  const [wish, setWish] = useState('');
  const [busy, setBusy] = useState<'direct' | 'script' | 'manual' | null>(null);
  const [error, setError] = useState('');
  const poor = (user?.credits.balance ?? 0) < cost;

  const create = useCallback(
    async (kind: 'direct' | 'script' | 'manual', raw = '', wanted = '') => {
      setError('');
      try {
        const url = kind === 'manual' ? undefined : parseProductLink(raw).url;
        setBusy(kind);
        const project = await createLinkProject(url, { direct: kind === 'direct', wish: wanted });
        navigate(`/buat/link/${project.id}`, { replace: true });
      } catch (e) {
        setError(message(e));
        setBusy(null);
      }
    },
    [navigate]
  );

  // Datang dari landing page: linknya sudah terisi, tinggal satu klik (memotong kredit, jadi tidak pernah jalan sendiri
  // hanya karena sebuah alamat dibuka). "Belum punya link" langsung dibukakan, sekali saja.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (!params.get('link') && params.get('cara') === 'foto') void create('manual');
  }, [params, create]);

  const paste = async () => {
    try {
      setLink((await navigator.clipboard.readText()).trim());
      setError('');
    } catch {
      setError('Browser tidak mengizinkan. Tekan lama di kotaknya, lalu pilih Tempel.');
    }
  };

  return (
    <>
      <Progress step={0} />
      <form
        className="fx-card flex flex-col gap-5 rounded-2xl p-5 sm:p-6"
        onSubmit={(e) => {
          e.preventDefault();
          if (!poor) void create('direct', link, wish);
        }}
      >
        <div>
          <h1 className="font-display text-[24px] font-bold leading-tight text-[var(--text-primary)]">Tempel link, langsung jadi video</h1>
          <p className="mt-1.5 text-[14px] leading-relaxed text-[var(--text-secondary)]">
            Buka produknya di aplikasi TikTok, Tokopedia, atau Shopee, ketuk <b className="text-[var(--text-primary)]">Bagikan</b>, lalu salin linknya. Naskah, foto, dan
            videonya dibuatkan sampai jadi.
          </p>
        </div>
        <div className="flex flex-col gap-2">
          <label htmlFor="link-produk" className="sr-only">
            Link produk
          </label>
          <div className="relative">
            <Link2 size={18} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--text-tertiary)]" />
            <input
              id="link-produk"
              type="text"
              inputMode="url"
              autoComplete="off"
              value={link}
              disabled={busy !== null}
              onChange={(e) => {
                setLink(e.target.value);
                setError('');
              }}
              placeholder="https://vt.tokopedia.com/t/..."
              aria-invalid={Boolean(error)}
              aria-describedby={error ? 'link-galat' : undefined}
              className={`${field} h-12 pl-10 pr-28`}
            />
            <button
              type="button"
              onClick={paste}
              disabled={busy !== null}
              className="absolute right-1.5 top-1.5 inline-flex h-9 items-center gap-1.5 rounded-lg bg-[var(--state-active)] px-3 text-[13px] font-bold text-[var(--text-primary)] hover:bg-[var(--state-hover)] disabled:opacity-50"
            >
              <ClipboardPaste size={14} />
              Tempel
            </button>
          </div>
          {error && (
            <p id="link-galat" role="alert" className="text-[13px] leading-snug text-[var(--danger-fg)]">
              {error}
            </p>
          )}
        </div>
        <Field id="keinginan" label={WISH_LABEL}>
          <textarea
            id="keinginan"
            rows={2}
            maxLength={MAX_WISH}
            value={wish}
            disabled={busy !== null}
            onChange={(e) => setWish(e.target.value)}
            placeholder={WISH_EXAMPLE}
            className={area}
          />
        </Field>
        <div className="flex flex-col gap-2">
          <Button type="submit" size="lg" fullWidth loading={busy === 'direct'} disabled={!link.trim() || busy !== null || poor} iconRight={<Clapperboard size={17} />}>
            {busy === 'direct' ? 'Membaca produknya, sekitar 10 detik' : `Langsung buat videonya (${cost} kredit)`}
          </Button>
          <CreditLine cost={cost} />
        </div>
        <p className="text-center text-[13px] leading-relaxed text-[var(--text-secondary)]">
          <button
            type="button"
            disabled={!link.trim() || busy !== null}
            onClick={() => void create('script', link, wish)}
            className="font-bold text-[var(--accent-fg)] hover:underline disabled:opacity-50"
          >
            {busy === 'script' ? 'Membaca produknya…' : 'Atur sendiri naskahnya dulu'}
          </button>
          <span aria-hidden="true"> · </span>
          Belum punya link?{' '}
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void create('manual')}
            className="font-bold text-[var(--accent-fg)] hover:underline disabled:opacity-50"
          >
            {busy === 'manual' ? 'Membuka…' : 'Isi nama dan foto sendiri'}
          </button>
        </p>
      </form>
    </>
  );
}

// ---------------------------------------------------------------- 2. Info produk

function Photos({ project, onChange }: { project: LinkProject; onChange: (p: LinkProject) => void }) {
  const { pushToast } = useApp();
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const room = MAX_PHOTOS - project.photos.length;

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    try {
      await work();
    } catch (e) {
      pushToast(message(e), 'danger');
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };
  const upload = (files: File[]) =>
    run(async () => {
      for (const file of files.slice(0, room)) onChange(await addLinkPhoto(project.id, file));
    });

  return (
    <div className="flex flex-col gap-2">
      <span className="text-[13.5px] font-bold text-[var(--text-primary)]">Foto produk</span>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          if (files.length) void upload(files);
        }}
      />
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        {project.photos.map((photo, i) => (
          <div key={photo.id} className="relative aspect-square overflow-hidden rounded-xl border border-[var(--border-strong)] bg-white">
            <img src={linkPhotoUrl(project.id, photo.id)} alt={`Foto produk ${i + 1}`} className="h-full w-full object-contain" />
            <button
              type="button"
              disabled={busy}
              aria-label={`Hapus foto ${i + 1}`}
              onClick={() => void run(async () => onChange(await deleteLinkPhoto(project.id, photo.id)))}
              className="absolute right-1.5 top-1.5 flex h-8 w-8 items-center justify-center rounded-full bg-black/70 text-white hover:bg-black"
            >
              <X size={15} />
            </button>
          </div>
        ))}
        {room > 0 && (
          <button
            type="button"
            disabled={busy}
            onClick={() => inputRef.current?.click()}
            className="flex aspect-square flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-[var(--border-strong)] p-2 text-center text-[12.5px] font-bold text-[var(--text-secondary)] hover:bg-[var(--state-hover)]"
          >
            {busy ? <Loader2 size={20} className="animate-spin" /> : <ImagePlus size={20} />}
            Tambah foto
          </button>
        )}
      </div>
      <span className="text-[12px] leading-snug text-[var(--text-tertiary)]">
        Foto pertama menentukan warna produk di video. Mau warna lain? Hapus foto di depannya. Foto yang penuh tulisan promo sebaiknya dihapus.
      </span>
    </div>
  );
}

function ProductStep({ project, onChange, onNext }: { project: LinkProject; onChange: (p: LinkProject) => void; onNext: () => void }) {
  const { pushToast } = useApp();
  const [title, setTitle] = useState(project.product.title);
  const [description, setDescription] = useState(project.product.description);
  const [settings, setSettings] = useState(project.settings);
  const { user } = useSession();
  const cost = useLinkCost();
  const poor = (user?.credits.balance ?? 0) < cost;
  const [marketplace, setMarketplace] = useState<Marketplace>(project.marketplace);
  const [busy, setBusy] = useState<'direct' | 'script' | null>(null);
  const missing = !title.trim() ? 'Isi nama produknya dulu.' : project.photos.length === 0 ? 'Tambahkan minimal 1 foto produk.' : '';

  const next = async (kind: 'direct' | 'script') => {
    setBusy(kind);
    try {
      let p = await updateLinkProject(project.id, { product: { title, description }, settings, marketplace });
      if (!p.script) p = await (kind === 'direct' ? makeLinkVideoDirect : writeLinkScript)(project.id);
      onChange(p);
      onNext();
    } catch (e) {
      pushToast(message(e), 'danger');
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="fx-card flex flex-col gap-6 rounded-2xl p-5 sm:p-6">
      <div>
        <h1 className="font-display text-[24px] font-bold leading-tight text-[var(--text-primary)]">{missing ? 'Lengkapi produknya' : 'Info produk'}</h1>
        <p className="mt-1.5 text-[14px] leading-relaxed text-[var(--text-secondary)]">
          {missing ? 'Cukup nama dan 1 foto, videonya sudah bisa dibuat.' : 'Ubah kalau perlu. Naskahnya ditulis dari sini.'}
        </p>
      </div>
      {project.product.note && <Notice kind="warning">{project.product.note}</Notice>}

      <Photos project={project} onChange={onChange} />

      <Field id="nama-produk" label="Nama produk">
        <input id="nama-produk" maxLength={300} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Contoh: Sabun muka pria 50 ml" className={`${field} h-11`} />
      </Field>
      <Field id="info-produk" label="Deskripsi dan keunggulan" hint="Naskah hanya memakai fakta dari sini. Makin lengkap, makin bagus.">
        <textarea
          id="info-produk"
          rows={6}
          maxLength={5000}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Contoh: busanya lembut, cocok untuk kulit berminyak, ukuran pas dibawa ke kantor"
          className={area}
        />
      </Field>

      <Field id="keinginan-produk" label={WISH_LABEL}>
        <textarea
          id="keinginan-produk"
          rows={2}
          maxLength={MAX_WISH}
          value={settings.wish ?? ''}
          onChange={(e) => setSettings({ ...settings, wish: e.target.value })}
          placeholder={WISH_EXAMPLE}
          className={area}
        />
      </Field>

      <div className="grid gap-5 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <span className="text-[13.5px] font-bold text-[var(--text-primary)]">Presenter</span>
          <SegmentedControl
            fullWidth
            value={settings.voice}
            onChange={(voice) => setSettings({ ...settings, voice })}
            items={[
              { value: 'auto', label: 'Otomatis' },
              { value: 'female', label: 'Perempuan' },
              { value: 'male', label: 'Laki-laki' },
            ]}
          />
          <span className="text-[12px] leading-snug text-[var(--text-tertiary)]">
            {settings.voice === 'auto' ? 'Dipilihkan sesuai produknya.' : settings.voice === 'female' ? 'Perempuan muda Indonesia.' : 'Laki-laki muda Indonesia.'}
          </span>
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="text-[13.5px] font-bold text-[var(--text-primary)]">Gaya video</span>
          <SegmentedControl
            fullWidth
            value={settings.style}
            onChange={(style) => setSettings({ ...settings, style })}
            items={[
              { value: 'ugc_review', label: 'Review' },
              { value: 'product_showcase', label: 'Produk' },
              { value: 'unboxing', label: 'Unboxing' },
            ]}
          />
        </div>
        {!project.link && (
          <div className="flex flex-col gap-1.5">
            <span className="text-[13.5px] font-bold text-[var(--text-primary)]">Dijual di</span>
            <SegmentedControl
              fullWidth
              value={marketplace}
              onChange={setMarketplace}
              items={[
                { value: 'tiktok', label: 'TikTok Shop' },
                { value: 'shopee', label: 'Shopee' },
              ]}
            />
          </div>
        )}
      </div>

      <div className="flex flex-col gap-2">
        {project.script ? (
          <>
            <Button size="lg" fullWidth loading={busy !== null} disabled={Boolean(missing)} onClick={() => void next('script')} iconRight={<ArrowRight size={17} />}>
              Simpan dan lihat naskah
            </Button>
            <p className="text-center text-[12.5px] text-[var(--text-tertiary)]">{missing || 'Perubahan dipakai saat naskah ditulis ulang.'}</p>
          </>
        ) : (
          <>
            <Button
              size="lg"
              fullWidth
              loading={busy === 'direct'}
              disabled={Boolean(missing) || busy !== null || poor}
              onClick={() => void next('direct')}
              iconRight={<Clapperboard size={17} />}
            >
              Langsung buat videonya ({cost} kredit)
            </Button>
            {missing ? <p className="text-center text-[12.5px] text-[var(--text-tertiary)]">{missing}</p> : <CreditLine cost={cost} />}
            <Button variant="secondary" fullWidth loading={busy === 'script'} disabled={Boolean(missing) || busy !== null} onClick={() => void next('script')}>
              Atur sendiri naskahnya dulu (gratis)
            </Button>
          </>
        )}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- 3. Naskah

function ScriptForm({ project, script, onChange, onBack }: { project: LinkProject; script: VideoScript; onChange: (p: LinkProject) => void; onBack: () => void }) {
  const { pushToast, copyText } = useApp();
  const [draft, setDraft] = useState({ hook: script.hook, voiceover: script.voiceover, cta: script.cta, caption: script.caption, tags: script.hashtags.join(' ') });
  const [busy, setBusy] = useState<'save' | 'rewrite' | null>(null);
  const cost = useLinkCost();
  const { user } = useSession();
  const { busy: starting, approve } = useApprove(onChange);
  const locked = busy !== null || starting;
  const edited: ScriptEdit = { ...draft, hashtags: draft.tags.split(/[\s,]+/).filter(Boolean) };
  const dirty =
    draft.hook !== script.hook ||
    draft.voiceover !== script.voiceover ||
    draft.cta !== script.cta ||
    draft.caption !== script.caption ||
    draft.tags !== script.hashtags.join(' ');
  const set = (key: keyof typeof draft) => (e: { target: { value: string } }) => setDraft((d) => ({ ...d, [key]: e.target.value }));

  const current = { ...script, ...edited };
  const seconds = estimateSpeechSeconds(current);
  const limit = DEFAULT_SETTINGS.duration;
  const tooLong = seconds > maxSpeechSeconds(limit);
  const tooShort = seconds < minSpeechSeconds(limit);
  const videoSeconds = effectiveDuration(current, DEFAULT_SETTINGS);
  const presenter = project.settings.voice === 'auto' ? script.presenter : project.settings.voice;

  const run = async (kind: 'save' | 'rewrite', work: () => Promise<LinkProject>) => {
    setBusy(kind);
    try {
      onChange(await work());
      return true;
    } catch (e) {
      pushToast(message(e), 'danger');
      setBusy(null);
      return false;
    }
  };
  const save = () => run('save', () => saveLinkScript(project.id, edited));
  // Perubahan yang belum disimpan ikut tersimpan dulu, jadi yang diucapkan selalu yang terlihat di layar.
  const start = async () => {
    try {
      await approve(dirty ? await saveLinkScript(project.id, edited) : project);
    } catch (e) {
      pushToast(message(e), 'danger');
    }
  };

  return (
    <section className="fx-card flex flex-col gap-6 rounded-2xl p-5 sm:p-6">
      <div className="flex flex-col gap-3">
        <div>
          <h1 className="font-display text-[24px] font-bold leading-tight text-[var(--text-primary)]">Baca naskahnya dulu</h1>
          <p className="mt-1.5 text-[14px] leading-relaxed text-[var(--text-secondary)]">
            Ini yang diucapkan presenter, berurutan dari atas. Ubah kata-katanya sesukamu.
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Tag tone={tooLong || tooShort ? 'warning' : 'success'}>Ucapan ±{Math.round(seconds)} detik</Tag>
          <Tag>Video {videoSeconds} detik</Tag>
          {presenter && <Tag>{presenter === 'male' ? 'Presenter laki-laki' : 'Presenter perempuan'}</Tag>}
          {script.format && <Tag>Gaya {script.format}</Tag>}
        </div>
      </div>

      {project.error && <Notice kind="danger">{project.error}</Notice>}
      {tooLong && <Notice kind="warning">Naskahnya kepanjangan, presenter bisa terburu-buru. Pendekkan sedikit.</Notice>}
      {tooShort && !tooLong && <Notice>Naskahnya pendek, jadi videonya dibuat {videoSeconds} detik saja supaya tidak ada bagian diam.</Notice>}

      <Field id="naskah-hook" label="Pembuka" hint="3 detik pertama, penentu orang lanjut nonton atau tidak.">
        <textarea id="naskah-hook" rows={2} maxLength={400} value={draft.hook} onChange={set('hook')} className={area} />
      </Field>
      <Field id="naskah-isi" label="Isi">
        <textarea id="naskah-isi" rows={4} maxLength={800} value={draft.voiceover} onChange={set('voiceover')} className={area} />
      </Field>
      <Field id="naskah-cta" label="Ajakan beli">
        <textarea id="naskah-cta" rows={2} maxLength={400} value={draft.cta} onChange={set('cta')} className={area} />
      </Field>

      <div className="flex flex-col gap-4 border-t border-[var(--border-default)] pt-5">
        <div className="flex items-center justify-between gap-3">
          <span className="text-[15px] font-bold text-[var(--text-primary)]">Untuk postingan</span>
          <CopyButton variant="secondary" label="Salin caption" onCopy={copyText} text={`${draft.caption}\n\n${edited.hashtags.join(' ')}`.trim()} />
        </div>
        <Field id="naskah-caption" label="Caption">
          <textarea id="naskah-caption" rows={3} maxLength={2000} value={draft.caption} onChange={set('caption')} className={area} />
        </Field>
        <Field id="naskah-tagar" label="Hashtag" hint="Pisahkan dengan spasi.">
          <input id="naskah-tagar" value={draft.tags} onChange={set('tags')} className={`${field} h-11`} />
        </Field>
      </div>

      <div className="flex flex-col gap-3">
        <Button size="lg" fullWidth loading={starting} disabled={locked || (user?.credits.balance ?? 0) < cost} onClick={start} iconRight={<ArrowRight size={17} />}>
          Setuju, buat videonya ({cost} kredit)
        </Button>
        <CreditLine cost={cost} />
        {dirty && (
          <Button variant="secondary" fullWidth loading={busy === 'save'} disabled={locked} onClick={save}>
            Simpan perubahan saja
          </Button>
        )}
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <Button variant="secondary" icon={<ArrowLeft size={15} />} disabled={locked} onClick={async () => (!dirty || (await save())) && onBack()}>
            Info produk
          </Button>
          <Button
            variant="secondary"
            icon={<RefreshCw size={15} />}
            loading={busy === 'rewrite'}
            disabled={locked || project.scriptsLeft === 0}
            onClick={() => run('rewrite', () => writeLinkScript(project.id))}
          >
            {project.scriptsLeft > 0 ? `Tulis ulang (sisa ${project.scriptsLeft})` : 'Jatah tulis ulang habis'}
          </Button>
        </div>
      </div>
    </section>
  );
}

function Writing() {
  return (
    <section role="status" className="fx-card flex flex-col items-center gap-4 rounded-2xl px-6 py-16 text-center">
      <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--state-active)]">
        <PenLine size={24} className="animate-pulse text-[var(--text-primary)]" />
      </span>
      <div>
        <h1 className="font-display text-[21px] font-bold text-[var(--text-primary)]">AI sedang menulis naskahnya</h1>
        <p className="mt-1.5 text-[14px] leading-relaxed text-[var(--text-secondary)]">
          Biasanya 10 sampai 40 detik. Panjang ucapannya dihitung supaya pas dengan videonya.
        </p>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- Satu produk

function ProjectView({ id }: { id: number }) {
  const navigate = useNavigate();
  const { refresh } = useSession();
  const [project, setProject] = useState<LinkProject | null>(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  /** Video yang hasilnya sudah dilihat dan sekarang naskahnya sedang diubah. */
  const [reopened, setReopened] = useState<number | null>(null);

  useEffect(() => {
    let alive = true;
    getLinkProject(id).then(
      (p) => alive && setProject(p),
      (e) => alive && setError(message(e))
    );
    return () => {
      alive = false;
    };
  }, [id]);

  const writing = project?.status === 'writing';
  const rendering = project?.status === 'photos' || project?.status === 'video';
  useEffect(() => {
    if (!writing && !rendering) return;
    let alive = true;
    const timer = setInterval(() => {
      // Koneksi putus sebentar tidak masalah: dicoba lagi di putaran berikutnya.
      getLinkProject(id).then((p) => alive && setProject(p)).catch(() => undefined);
    }, writing ? 2000 : 5000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [id, writing, rendering]);

  // Pindah layar (naskah -> proses -> hasil) mulai dari atas lagi.
  const screen = project && `${project.status === 'video' ? 'photos' : project.status}-${project.video?.state ?? ''}`;
  useEffect(() => {
    if (screen) window.scrollTo({ top: 0 });
  }, [screen]);

  // Mulai, selesai, atau gagal: saldo di halaman ikut diperbarui (kredit baru terpotong atau dikembalikan).
  const wasRendering = useRef(false);
  useEffect(() => {
    if (project && wasRendering.current !== rendering) void refresh();
    wasRendering.current = rendering;
  }, [project, rendering, refresh]);

  if (error) {
    return (
      <Notice kind="warning" action={<Button size="sm" onClick={() => navigate('/buat/link')}>Tempel link</Button>}>
        {error}
      </Notice>
    );
  }
  if (!project) return <PageFallback />;

  if (writing) {
    return (
      <>
        <Progress step={2} />
        <Writing />
      </>
    );
  }
  if (rendering) {
    return (
      <>
        <Progress step={3} />
        <Rendering project={project} />
      </>
    );
  }
  if (project.status === 'photos_wait') {
    return (
      <>
        <Progress step={3} />
        <PhotoChoiceStep project={project} photos={<Photos project={project} onChange={setProject} />} onChange={setProject} />
      </>
    );
  }
  const finished = project.video?.state === 'done' || project.video?.state === 'expired';
  if (project.video && finished && reopened !== project.video.id) {
    const shown = project.video.id;
    return (
      <>
        <Progress step={3} />
        <Result project={project} onChange={setProject} onEdit={() => setReopened(shown)} />
      </>
    );
  }
  if (project.script && !editing) {
    return (
      <>
        <Progress step={2} />
        {finished && (
          <button type="button" onClick={() => setReopened(null)} className="self-start text-[13.5px] font-bold text-[var(--accent-fg)] hover:underline">
            Lihat video yang sudah jadi
          </button>
        )}
        <ScriptForm key={JSON.stringify(project.script)} project={project} script={project.script} onChange={setProject} onBack={() => setEditing(true)} />
      </>
    );
  }
  return (
    <>
      <Progress step={1} />
      {/* Naskah pertama gagal: kesalahannya ditampilkan di sini karena belum ada naskah untuk dibuka. */}
      {project.error && !project.script && (
        <Notice kind="danger">{project.error}</Notice>
      )}
      <ProductStep project={project} onChange={setProject} onNext={() => setEditing(false)} />
    </>
  );
}

export function LinkVideoPage() {
  const navigate = useNavigate();
  const { id } = useParams();
  const visible = useLinkVideoVisible();
  if (visible === null) return <PageFallback />;
  if (!visible || (id && !/^\d+$/.test(id))) return <Navigate to="/buat" replace />;
  return (
    <AppShell>
      <div className="mx-auto flex w-full max-w-[760px] flex-col gap-5">
        <button
          type="button"
          onClick={() => navigate(id ? '/buat/link' : '/buat')}
          className="inline-flex items-center gap-1.5 self-start text-[13.5px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
        >
          <ArrowLeft size={15} />
          {id ? 'Link lain' : 'Pilihan cara'}
        </button>
        {id ? <ProjectView key={id} id={Number(id)} /> : <PasteStep />}
      </div>
    </AppShell>
  );
}
