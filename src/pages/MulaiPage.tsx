// Halaman Mulai: pilih tipe video dulu. Affiliate = alur terpandu jualan: 1) pilih/buat avatar (foto orang, bukan teks)
// 2) Generate Foto atau Generate Video. Bebas = pilih jenis cerita lalu lanjut ke /bebas, atau Text to Video.
// Panduan pop-up muncul sekali dan bisa dibuka lagi.
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Camera, Check, Clapperboard, HelpCircle, Loader2, RefreshCw, Sparkles, Type, UserRound } from 'lucide-react';
import { AppShell } from '@/components/layout/AppShell';
import { Button, Chip, RadioOption, SegmentedControl, Tag } from '@/components/ui/Primitives';
import { PhotoPicker } from '@/components/ui/PhotoPicker';
import { MulaiGuideModal, isMulaiGuideHidden } from '@/components/MulaiGuideModal';
import { GenreGrid, VideoKindPicker, type VideoKind } from '@/components/VideoType';
import { useApp } from '@/context/AppContext';
import { useCreditUpdater } from '@/lib/session';
import { usePhotoUrl } from '@/lib/photos';
import { GenerateError, generateImageApi } from '@/lib/generate';
import { setCurrentAvatar, storeAvatarImage, useCurrentAvatar, type AvatarOrigin } from '@/lib/avatar';
import {
  DEFAULT_AVATARS,
  avatarImagePath,
  avatarThumbPath,
  buildAvatarPhotoPrompt,
  type AvatarAge,
  type AvatarStyle,
} from '@shared/avatars';
import type { AvatarGender } from '@shared/types';

type PickTab = 'siap' | 'ai' | 'upload';
const ORIGIN_LABEL: Record<AvatarOrigin, string> = { default: 'Avatar siap pakai', ai: 'Dibuat dengan AI', upload: 'Foto unggahan' };

function GenderToggle({ value, onChange }: { value: AvatarGender; onChange: (g: AvatarGender) => void }) {
  return (
    <SegmentedControl<AvatarGender>
      value={value}
      onChange={onChange}
      items={[
        { value: 'female', label: 'Cewek' },
        { value: 'male', label: 'Cowok' },
      ]}
    />
  );
}

/** Avatar bawaan: 5 cewek + 5 cowok, foto dimuat malas (lazy) supaya halaman tetap ringan. */
function DefaultAvatarGrid({ onPicked }: { onPicked: () => void }) {
  const { pushToast } = useApp();
  const [gender, setGender] = useState<AvatarGender>('female');
  const [busy, setBusy] = useState<string | null>(null);
  const list = DEFAULT_AVATARS.filter((a) => a.gender === gender);

  const pick = async (id: string) => {
    const av = DEFAULT_AVATARS.find((a) => a.id === id)!;
    setBusy(id);
    try {
      const photoId = await storeAvatarImage(avatarImagePath(id));
      setCurrentAvatar({ photoId, gender: av.gender, name: av.name, origin: 'default', presetId: id });
      onPicked();
    } catch (e) {
      pushToast(e instanceof Error ? e.message : 'Avatar gagal dipilih.', 'danger');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <GenderToggle value={gender} onChange={setGender} />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {list.map((av) => (
          <button
            key={av.id}
            type="button"
            disabled={Boolean(busy)}
            onClick={() => pick(av.id)}
            className="group flex flex-col overflow-hidden rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] text-left transition-colors hover:bg-[var(--bg-subtle)] disabled:opacity-60"
          >
            <div className="relative aspect-[3/4] w-full overflow-hidden bg-[var(--bg-subtle)]">
              <img
                src={avatarThumbPath(av.id)}
                alt={`Avatar ${av.name}`}
                loading="lazy"
                decoding="async"
                width={360}
                height={480}
                className="h-full w-full object-cover object-top transition-transform duration-300 group-hover:scale-[1.03]"
              />
              {busy === av.id && (
                <span className="absolute inset-0 flex items-center justify-center bg-black/40">
                  <Loader2 size={22} className="animate-spin text-white" />
                </span>
              )}
            </div>
            <div className="px-3 py-2">
              <div className="text-[13.5px] font-bold text-[var(--text-primary)]">{av.name}</div>
              <div className="text-[11.5px] text-[var(--text-tertiary)]">{av.tagline}</div>
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}

/** Buat avatar baru dengan AI dari pilihan sederhana (tanpa mengetik). Memakai jatah gambar gratis harian. */
function AiAvatarMaker({ onPicked }: { onPicked: () => void }) {
  const { pushToast } = useApp();
  const updateCredits = useCreditUpdater();
  const [gender, setGender] = useState<AvatarGender>('female');
  const [age, setAge] = useState<AvatarAge>('18-25');
  const [hijab, setHijab] = useState(false);
  const [style, setStyle] = useState<AvatarStyle>('kasual');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ blob: Blob; url: string } | null>(null);

  useEffect(() => () => {
    if (result) URL.revokeObjectURL(result.url);
  }, [result]);

  const make = async () => {
    setBusy(true);
    try {
      const r = await generateImageApi(buildAvatarPhotoPrompt({ gender, age, hijab, style }), '9:16', [], 'asset');
      updateCredits(r.credits);
      setResult({ blob: r.blob, url: URL.createObjectURL(r.blob) });
    } catch (e) {
      pushToast(e instanceof GenerateError || e instanceof Error ? e.message : 'Avatar gagal dibuat.', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const use = async () => {
    if (!result) return;
    setBusy(true);
    try {
      const photoId = await storeAvatarImage(result.blob);
      setCurrentAvatar({ photoId, gender, name: gender === 'female' ? 'Avatar AI (cewek)' : 'Avatar AI (cowok)', origin: 'ai' });
      onPicked();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-4 sm:grid-cols-[1fr_200px]">
      <div className="flex flex-col gap-3">
        <GenderToggle value={gender} onChange={(g) => { setGender(g); if (g === 'male') setHijab(false); }} />
        <div className="flex flex-col gap-1.5">
          <span className="text-[13px] font-bold text-[var(--text-primary)]">Usia</span>
          <div className="flex flex-wrap gap-2">
            {(['18-25', '26-35', '36-45'] as AvatarAge[]).map((v) => (
              <Chip key={v} label={`${v} th`} selected={age === v} onClick={() => setAge(v)} />
            ))}
          </div>
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="text-[13px] font-bold text-[var(--text-primary)]">Gaya</span>
          <div className="flex flex-wrap gap-2">
            {(
              [
                ['kasual', 'Kasual'],
                ['rapi', 'Rapi'],
                ['sporty', 'Sporty'],
              ] as [AvatarStyle, string][]
            ).map(([v, l]) => (
              <Chip key={v} label={l} selected={style === v} onClick={() => setStyle(v)} />
            ))}
            {gender === 'female' && <Chip label="Berhijab" selected={hijab} onClick={() => setHijab(!hijab)} />}
          </div>
        </div>
        <div className="flex flex-wrap gap-2 pt-1">
          <Button icon={<Sparkles size={15} />} loading={busy && !result} onClick={make} disabled={busy}>
            {result ? 'Buat lagi' : 'Buat avatar'}
          </Button>
          {result && (
            <Button variant="secondary" icon={<Check size={15} />} onClick={use} disabled={busy}>
              Pakai avatar ini
            </Button>
          )}
        </div>
        <p className="text-[12px] leading-snug text-[var(--text-tertiary)]">
          Gratis, memakai jatah gambar harian. Hasilnya orang fiktif dengan foto ala kamera HP.
        </p>
      </div>
      <div className="relative aspect-[9/16] w-full overflow-hidden rounded-xl border border-[var(--border-strong)] bg-[var(--bg-subtle)] sm:w-[200px]">
        {result ? (
          <img src={result.url} alt="Avatar hasil AI" className="h-full w-full object-cover" />
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-2 p-4 text-center text-[12px] text-[var(--text-tertiary)]">
            {busy ? <Loader2 size={22} className="animate-spin" /> : <UserRound size={26} />}
            {busy ? 'Membuat avatar… ±20 detik' : 'Hasil avatar muncul di sini'}
          </div>
        )}
      </div>
    </div>
  );
}

/** Unggah foto sendiri / orang lain (dengan izin). */
function UploadAvatar({ onPicked }: { onPicked: () => void }) {
  const { pushToast } = useApp();
  const [photoId, setPhotoId] = useState<string | undefined>();
  const [gender, setGender] = useState<AvatarGender>('female');
  const [consent, setConsent] = useState(false);

  return (
    <div className="flex flex-col gap-3">
      <PhotoPicker
        photoId={photoId}
        onChange={setPhotoId}
        portrait
        emptyTitle="Unggah foto avatar"
        emptyHint="Setengah badan, wajah jelas menghadap kamera, terang. Satu orang saja."
        savedHint="Foto ini dipakai sebagai wajah avatar di semua adegan."
        onError={(m) => pushToast(m, 'danger')}
      />
      <div className="flex flex-col gap-1.5">
        <span className="text-[13px] font-bold text-[var(--text-primary)]">Suara avatar</span>
        <GenderToggle value={gender} onChange={setGender} />
      </div>
      <label className="flex cursor-pointer items-start gap-2.5 rounded-xl bg-[var(--bg-subtle)] p-3 text-[12.5px] leading-snug text-[var(--text-secondary)]">
        <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]" />
        <span>
          Ini fotoku sendiri, atau aku sudah dapat izin dari orang di foto ini. Bukan foto artis, tokoh terkenal, atau orang lain
          tanpa izin.
        </span>
      </label>
      <div>
        <Button
          icon={<Check size={15} />}
          disabled={!photoId || !consent}
          onClick={() => {
            if (!photoId) return;
            setCurrentAvatar({ photoId, gender, name: 'Avatar dari foto', origin: 'upload' });
            onPicked();
          }}
        >
          Pakai foto ini
        </Button>
      </div>
    </div>
  );
}

function CurrentAvatarTile({ onChange }: { onChange: () => void }) {
  const avatar = useCurrentAvatar();
  const url = usePhotoUrl(avatar?.photoId);
  if (!avatar) return null;
  return (
    <div className="flex items-center gap-4 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-3">
      <div className="h-24 w-[72px] shrink-0 overflow-hidden rounded-lg bg-[var(--bg-subtle)]">
        {url ? <img src={url} alt={avatar.name} className="h-full w-full object-cover object-top" /> : null}
      </div>
      <div className="min-w-0 flex-1">
        <div className="text-[15px] font-bold text-[var(--text-primary)]">{avatar.name}</div>
        <div className="mt-0.5 flex flex-wrap gap-1.5">
          <Tag tone="neutral">{ORIGIN_LABEL[avatar.origin]}</Tag>
          <Tag tone="neutral">{avatar.gender === 'female' ? 'Suara cewek' : 'Suara cowok'}</Tag>
        </div>
        {url === null && (
          <p className="mt-1 text-[12px] text-[var(--warning-fg)]">Foto avatar tidak ada di browser ini. Pilih ulang avatarnya.</p>
        )}
      </div>
      <Button variant="secondary" size="sm" icon={<RefreshCw size={14} />} onClick={onChange}>
        Ganti
      </Button>
    </div>
  );
}

export function MulaiPage() {
  const navigate = useNavigate();
  const avatar = useCurrentAvatar();
  const [guideOpen, setGuideOpen] = useState(() => !isMulaiGuideHidden());
  const [picking, setPicking] = useState(!avatar);
  const [tab, setTab] = useState<PickTab>('siap');
  const [ownScript, setOwnScript] = useState(false);
  const [format, setFormat] = useState<'ugc-affiliate' | 'drama-iklan'>('ugc-affiliate');
  const [kind, setKind] = useState<VideoKind>('affiliate');
  const picked = () => setPicking(false);

  return (
    <AppShell>
      <div className="flex flex-col gap-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="font-display text-[25px] font-bold text-[var(--text-primary)]">Mau bikin video apa?</h1>
            <p className="mt-1 text-[14px] font-medium text-[var(--text-secondary)]">
              Pilih tipenya dulu: untuk jualan, atau bebas sesuai idemu.
            </p>
          </div>
          <Button variant="secondary" size="sm" icon={<HelpCircle size={15} />} onClick={() => setGuideOpen(true)}>
            Panduan
          </Button>
        </div>

        <VideoKindPicker value={kind} onChange={setKind} />

        {kind === 'affiliate' && (
        <>
        {/* 1. Avatar */}
        <section className="fx-card flex flex-col gap-4 rounded-2xl p-5 sm:p-6">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[17px] font-bold text-[var(--text-primary)]">1. Avatar kamu</h2>
            {avatar && picking && (
              <button type="button" onClick={() => setPicking(false)} className="text-[13px] font-bold text-[var(--accent-fg)] hover:underline">
                Batal
              </button>
            )}
          </div>
          {!picking && avatar ? (
            <CurrentAvatarTile onChange={() => setPicking(true)} />
          ) : (
            <>
              <SegmentedControl<PickTab>
                fullWidth
                value={tab}
                onChange={setTab}
                items={[
                  { value: 'siap', label: 'Siap pakai' },
                  { value: 'ai', label: 'Buat dengan AI' },
                  { value: 'upload', label: 'Upload foto' },
                ]}
              />
              {tab === 'siap' && <DefaultAvatarGrid onPicked={picked} />}
              {tab === 'ai' && <AiAvatarMaker onPicked={picked} />}
              {tab === 'upload' && <UploadAvatar onPicked={picked} />}
            </>
          )}
        </section>

        {/* 2. Foto atau video */}
        <section className={`fx-card flex flex-col gap-4 rounded-2xl p-5 sm:p-6 ${avatar ? '' : 'pointer-events-none opacity-50'}`} aria-disabled={!avatar}>
          <div>
            <h2 className="text-[17px] font-bold text-[var(--text-primary)]">2. Mau bikin apa?</h2>
            {!avatar && <p className="mt-1 text-[13px] text-[var(--text-tertiary)]">Pilih avatar dulu di atas.</p>}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-3 rounded-xl border border-[var(--border-strong)] p-4">
              <div className="flex items-center gap-2.5">
                <Camera size={20} />
                <span className="text-[15px] font-bold text-[var(--text-primary)]">Generate Foto Produk</span>
              </div>
              <p className="text-[13px] leading-snug text-[var(--text-secondary)]">
                Ubah foto produk dari HP jadi foto ala studio: tampak depan, serong, detail, sampai dipakai model.
              </p>
              <div className="mt-auto">
                <Button variant="secondary" disabled={!avatar} iconRight={<ArrowRight size={15} />} onClick={() => navigate('/foto')}>
                  Buat foto produk
                </Button>
              </div>
            </div>
            <div className="flex flex-col gap-3 rounded-xl border border-[var(--border-strong)] p-4">
              <div className="flex items-center gap-2.5">
                <Clapperboard size={20} />
                <span className="text-[15px] font-bold text-[var(--text-primary)]">Generate Video</span>
              </div>
              <p className="text-[13px] leading-snug text-[var(--text-secondary)]">
                Video dengan avatarmu yang berbicara. Pilih formatnya, lalu siapa yang menulis naskah.
              </p>
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    ['ugc-affiliate', 'Review UGC'],
                    ['drama-iklan', 'Drama iklan'],
                  ] as const
                ).map(([id, label]) => (
                  <Chip key={id} label={label} selected={format === id} onClick={() => setFormat(id)} />
                ))}
              </div>
              <div className="grid gap-2">
                <RadioOption title="Dibuatkan sistem" description="AI menulis naskah tiap adegan" selected={!ownScript} onClick={() => setOwnScript(false)} />
                <RadioOption title="Tulis sendiri" description="Kalimatmu dipakai apa adanya" selected={ownScript} onClick={() => setOwnScript(true)} />
              </div>
              <div className="mt-auto">
                <Button disabled={!avatar} iconRight={<ArrowRight size={15} />} onClick={() => navigate(`/buat?avatar=1&template=${format}${ownScript ? '&naskah=sendiri' : ''}`)}>
                  Lanjut buat video
                </Button>
              </div>
            </div>
          </div>
        </section>

        </>
        )}

        {kind === 'bebas' && (
        <>
        <section className="fx-card flex flex-col gap-4 rounded-2xl p-5 sm:p-6">
          <div>
            <h2 className="text-[17px] font-bold text-[var(--text-primary)]">Pilih jenis ceritanya</h2>
            <p className="mt-1 text-[13px] leading-snug text-[var(--text-secondary)]">
              Setelah itu tulis idemu. Tokoh, adegan, dan dialognya disusun otomatis, 3 sampai 8 adegan.
            </p>
          </div>
          <GenreGrid onChange={(g) => navigate(`/bebas?genre=${g}`)} />
        </section>

        {/* Satu adegan saja: langsung dari teks */}
        <section className="fx-card flex flex-col gap-3 rounded-2xl p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--state-active)] text-[var(--text-primary)]">
              <Type size={19} />
            </span>
            <div>
              <div className="text-[15px] font-bold text-[var(--text-primary)]">Cuma butuh satu adegan? Text to Video</div>
              <p className="mt-0.5 text-[13px] leading-snug text-[var(--text-secondary)]">
                Ketik videonya mau seperti apa, langsung jadi satu klip 5 sampai 15 detik. 1 kredit per video.
              </p>
            </div>
          </div>
          <Button variant="secondary" iconRight={<ArrowRight size={15} />} onClick={() => navigate('/teks-video')}>
            Coba Text to Video
          </Button>
        </section>
        </>
        )}
      </div>
      <MulaiGuideModal open={guideOpen} onClose={() => setGuideOpen(false)} />
    </AppShell>
  );
}
