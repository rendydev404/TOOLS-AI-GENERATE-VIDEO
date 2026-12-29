// Video dari link produk setelah naskah disetujui: proses (foto -> video -> cek ucapan), pilihan saat pembuat foto mati, dan hasil.
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { AudioLines, Check, Clapperboard, Download, ImageIcon, Loader2, PenLine, RefreshCw, Scissors } from 'lucide-react';
import { ConfirmModal } from '@/components/ui/CustomControls';
import { Button, CopyButton, Notice, Tag } from '@/components/ui/Primitives';
import { useApp } from '@/context/AppContext';
import { approveLinkVideo, chooseLinkPhotos, linkPhotoUrl, type LinkProject, type PhotoChoice } from '@/lib/linkVideo';
import { formatDate, useSession } from '@/lib/session';
import { videoThumbUrl, videoUrl } from '@/lib/videos';

const message = (e: unknown) => (e instanceof Error ? e.message : 'Terjadi kesalahan. Coba lagi.');

export function useLinkCost(): number {
  return useSession().config?.linkVideoCredits ?? 5;
}

/** Setujui naskah dan mulai (memotong kredit). `after` = video terakhir yang terlihat, supaya tidak terpotong dua kali. */
export function useApprove(onChange: (p: LinkProject) => void) {
  const { refresh } = useSession();
  const { pushToast } = useApp();
  const [busy, setBusy] = useState(false);
  const approve = async (project: LinkProject) => {
    setBusy(true);
    try {
      onChange(await approveLinkVideo(project.id, project.video?.id ?? null));
      void refresh();
    } catch (e) {
      pushToast(message(e), 'danger');
      setBusy(false);
    }
  };
  return { busy, approve };
}

export function CreditLine({ cost }: { cost: number }) {
  const { user } = useSession();
  const balance = user?.credits.balance ?? 0;
  return (
    <p className="text-center text-[12.5px] text-[var(--text-tertiary)]">
      {balance < cost ? (
        <>
          Kreditmu {balance}, butuh {cost}.{' '}
          <Link to="/kredit" className="font-bold text-[var(--accent-fg)] hover:underline">
            Tambah kredit
          </Link>
        </>
      ) : (
        `Saldomu ${balance} kredit. Kalau gagal, kreditnya kembali otomatis.`
      )}
    </p>
  );
}

// ---------------------------------------------------------------- Proses

export function Rendering({ project }: { project: LinkProject }) {
  const video = project.video;
  const stage = project.status === 'photos' ? 0 : video?.checking ? 2 : 1;
  const steps = [
    { icon: ImageIcon, title: 'Foto produk', text: 'AI memotret ulang produknya dari foto aslinya.' },
    { icon: Clapperboard, title: 'Video presenter', text: 'Presenter mengucapkan naskahmu sambil menunjukkan produknya.' },
    { icon: AudioLines, title: 'Cek ucapan dan subtitle', text: 'Ucapannya dicocokkan dengan naskah, lalu diberi teks.' },
  ];
  return (
    <section className="fx-card flex flex-col gap-6 rounded-2xl p-5 sm:p-6">
      <div role="status">
        <h1 className="font-display text-[24px] font-bold leading-tight text-[var(--text-primary)]">Videomu sedang dibuat</h1>
        <p className="mt-1.5 text-[14px] leading-relaxed text-[var(--text-secondary)]">
          Biasanya 5 sampai 15 menit, tergantung antrean server AI. Halaman ini boleh ditutup, hasilnya tetap masuk ke Proyek Saya.
        </p>
      </div>
      {video?.attempt === 2 && (
        <Notice>Ucapan di percobaan pertama belum pas, jadi videonya dibuat ulang. Kreditmu tidak dipotong lagi.</Notice>
      )}
      <ol className="flex flex-col gap-2.5">
        {steps.map((s, i) => {
          const done = i < stage;
          const now = i === stage;
          return (
            <li
              key={s.title}
              aria-current={now ? 'step' : undefined}
              className={`flex items-start gap-3.5 rounded-xl border p-3.5 ${now ? 'border-[var(--border-strong)] bg-[var(--state-active)]' : 'border-[var(--border-default)]'}`}
            >
              <span
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${done ? 'bg-[var(--success-soft)] text-[var(--success-fg)]' : 'bg-[var(--state-hover)] text-[var(--text-secondary)]'}`}
              >
                {done ? <Check size={17} /> : now ? <Loader2 size={17} className="animate-spin" /> : <s.icon size={17} />}
              </span>
              <span className="min-w-0">
                <span className={`block text-[14.5px] font-bold ${now || done ? 'text-[var(--text-primary)]' : 'text-[var(--text-tertiary)]'}`}>{s.title}</span>
                <span className="block text-[13px] leading-snug text-[var(--text-secondary)]">{now && i === 1 && video?.progress ? video.progress : s.text}</span>
              </span>
            </li>
          );
        })}
      </ol>
      {stage > 0 && <AiPhotos project={project} />}
    </section>
  );
}

function AiPhotos({ project, title = 'Foto untuk videonya', download = false }: { project: LinkProject; title?: string; download?: boolean }) {
  if (!project.aiPhotos.length) return null;
  return (
    <div className="flex flex-col gap-2">
      <span className="text-[13.5px] font-bold text-[var(--text-primary)]">{title}</span>
      <div className="grid grid-cols-2 gap-2.5 sm:max-w-[360px]">
        {project.aiPhotos.map((id, i) => (
          <div key={id} className="flex flex-col gap-2">
            <img
              src={linkPhotoUrl(project.id, id)}
              alt={`Foto buatan AI ${i + 1}`}
              className="aspect-[9/16] w-full rounded-xl border border-[var(--border-strong)] object-cover"
            />
            {download && (
              <a
                href={linkPhotoUrl(project.id, id)}
                download={`foto-jualan-${project.id}-${i + 1}.jpg`}
                className="inline-flex h-10 items-center justify-center gap-1.5 rounded-full border border-[var(--border-strong)] text-[13.5px] font-medium text-[var(--text-primary)] hover:bg-[var(--state-hover)]"
              >
                <Download size={15} /> Unduh foto
              </a>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- Pembuat foto mati

export function PhotoChoiceStep({ project, photos, onChange }: { project: LinkProject; photos: ReactNode; onChange: (p: LinkProject) => void }) {
  const { refresh } = useSession();
  const { pushToast } = useApp();
  const cost = useLinkCost();
  const [busy, setBusy] = useState<PhotoChoice | null>(null);
  const pick = async (choice: PhotoChoice) => {
    setBusy(choice);
    try {
      onChange(await chooseLinkPhotos(project.id, choice));
      if (choice === 'cancel') void refresh();
    } catch (e) {
      pushToast(message(e), 'danger');
      setBusy(null);
    }
  };
  const row = (choice: PhotoChoice, label: string, text: string, primary = false) => (
    <div className="flex flex-col gap-1.5">
      <Button variant={primary ? 'primary' : 'secondary'} size="lg" fullWidth loading={busy === choice} disabled={busy !== null} onClick={() => void pick(choice)}>
        {label}
      </Button>
      <span className="text-center text-[12.5px] leading-snug text-[var(--text-tertiary)]">{text}</span>
    </div>
  );
  return (
    <section className="fx-card flex flex-col gap-6 rounded-2xl p-5 sm:p-6">
      <div>
        <h1 className="font-display text-[24px] font-bold leading-tight text-[var(--text-primary)]">Foto AI-nya belum jadi</h1>
        <p className="mt-1.5 text-[14px] leading-relaxed text-[var(--text-secondary)]">{project.error} Pilih mau lanjut pakai cara apa.</p>
      </div>
      {photos}
      <div className="flex flex-col gap-4">
        {row('product', 'Pakai foto produk di atas', 'Bentuk produknya paling sesuai aslinya.', true)}
        {row('ai', 'Coba buat foto AI lagi', 'Cocok kalau gangguannya cuma sebentar.')}
        {row('fast', 'Pakai gambar cepat', 'Dibuat tanpa melihat fotomu, jadi bentuk produknya bisa berbeda.')}
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => void pick('cancel')}
          className="self-center text-[13.5px] font-bold text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:underline disabled:opacity-50"
        >
          {busy === 'cancel' ? 'Membatalkan…' : `Batal, kembalikan ${cost} kredit`}
        </button>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- Hasil

export function Result({ project, onChange, onEdit }: { project: LinkProject; onChange: (p: LinkProject) => void; onEdit: () => void }) {
  const { copyText } = useApp();
  const cost = useLinkCost();
  const { busy, approve } = useApprove(onChange);
  const [confirming, setConfirming] = useState(false);
  const { video, script } = project;
  if (!video || !script) return null;
  const ready = video.state === 'done';
  const caption = `${script.caption}\n\n${script.hashtags.join(' ')}`.trim();
  return (
    <section className="fx-card grid gap-6 rounded-2xl p-5 sm:p-6 md:grid-cols-[minmax(0,280px)_1fr]">
      {ready ? (
        <video
          key={video.id}
          src={videoUrl(video.id)}
          poster={videoThumbUrl(video.id)}
          controls
          playsInline
          className="mx-auto aspect-[9/16] w-full max-w-[280px] rounded-xl bg-black"
        />
      ) : (
        <div className="mx-auto flex aspect-[9/16] w-full max-w-[280px] items-center justify-center rounded-xl border border-dashed border-[var(--border-strong)] p-5 text-center text-[13.5px] leading-relaxed text-[var(--text-secondary)]">
          Videonya sudah dihapus karena lewat 72 jam.
        </div>
      )}
      <div className="flex min-w-0 flex-col gap-5">
        <div>
          <h1 className="font-display text-[24px] font-bold leading-tight text-[var(--text-primary)]">{ready ? 'Videonya siap diposting' : 'Video ini sudah lewat'}</h1>
          <p className="mt-1.5 line-clamp-2 text-[14px] leading-relaxed text-[var(--text-secondary)]">{project.product.title}</p>
        </div>
        {ready && (
          <>
            <div className="flex flex-wrap gap-1.5">
              {video.seconds && <Tag>{Math.round(video.seconds)} detik</Tag>}
              {video.expiresAt && <Tag>Tersimpan sampai {formatDate(video.expiresAt)}</Tag>}
            </div>
            {video.issues.length > 0 && (
              <Notice kind="warning" title="Cek dulu sebelum diposting">
                {video.issues.join(' ')}
              </Notice>
            )}
            <a
              href={videoUrl(video.id)}
              download={`video-jualan-${video.id}.mp4`}
              className="inline-flex h-12 items-center justify-center gap-2 rounded-full bg-[var(--brand-primary)] px-6 text-[15px] font-medium text-[var(--text-on-brand)] hover:bg-[var(--brand-hover)]"
            >
              <Download size={17} /> Unduh video
            </a>
            {video.ref && (
              <Link
                to={`/edit?src=${encodeURIComponent(video.ref)}`}
                className="-mt-2 inline-flex h-12 items-center justify-center gap-2 rounded-full border border-[var(--border-strong)] px-6 text-[15px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-muted)]"
              >
                <Scissors size={17} /> Edit video & subtitle
              </Link>
            )}
          </>
        )}
        {caption && (
          <div className="flex flex-col gap-2 rounded-xl border border-[var(--border-default)] p-4">
            <div className="flex items-center justify-between gap-3">
              <span className="text-[14px] font-bold text-[var(--text-primary)]">Caption</span>
              <CopyButton variant="secondary" label="Salin caption" onCopy={copyText} text={caption} />
            </div>
            <p className="whitespace-pre-line break-words text-[13.5px] leading-relaxed text-[var(--text-secondary)]">{caption}</p>
          </div>
        )}
        <AiPhotos project={project} title="Foto produk buatan AI" download />
        <div className="mt-auto flex flex-col gap-2.5">
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <Button variant="secondary" icon={<PenLine size={15} />} disabled={busy} onClick={onEdit}>
              Ubah naskah
            </Button>
            <Button variant="secondary" icon={<RefreshCw size={15} />} loading={busy} onClick={() => setConfirming(true)}>
              Buat video lagi
            </Button>
          </div>
          <CreditLine cost={cost} />
        </div>
      </div>
      <ConfirmModal
        open={confirming}
        onClose={() => setConfirming(false)}
        onConfirm={() => void approve(project)}
        title="Buat video lagi?"
        description={`Naskahnya sama, foto dan videonya baru. Kreditmu terpakai ${cost} lagi.`}
        confirmLabel={`Buat, pakai ${cost} kredit`}
        danger={false}
      />
    </section>
  );
}
