// Semua generate pengguna ("god mode"): prompt, model, ukuran, status, kredit, dan pratinjau hasil.
// Bisa disaring per pengguna lewat ?user=ID (dibuka dari laci detail pengguna).
import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Check, Copy, Film, ImageIcon, Play, Search, X } from 'lucide-react';
import { Chip, Tag } from '@/components/ui/Primitives';
import { ApiError } from '@/lib/session';
import { PageHeader } from './AdminApp';
import { Card, Empty, Modal, Pager, Skeleton, useDebounced, useInterval } from './ui';
import { adminApi, ago, dateTime, ENGINE_LABEL, num, type AdminJob, type Paged } from './api';

const KINDS = [
  { value: 'all', label: 'Semua' },
  { value: 'video', label: 'Video' },
  { value: 'image', label: 'Gambar' },
] as const;

const STATES = [
  { value: 'all', label: 'Semua status' },
  { value: 'done', label: 'Selesai' },
  { value: 'running', label: 'Diproses' },
  { value: 'failed', label: 'Gagal' },
] as const;

const MODE_LABEL: Record<string, string> = { t2v: 'Teks ke video', i2v: 'Foto ke video', sfv: 'Sambungan adegan' };
const PURPOSE_LABEL: Record<string, string> = { asset: 'Bahan video', photo: 'Foto produk', scene: 'Adegan' };

function StateTag({ job }: { job: AdminJob }) {
  if (job.state === 'done') return <Tag tone="success">Selesai</Tag>;
  if (job.state === 'failed') return <Tag tone="danger">{job.refunded && job.credits > 0 ? 'Gagal · kredit kembali' : 'Gagal'}</Tag>;
  return <Tag tone="warning">Diproses</Tag>;
}

/** Ringkasan pengaturan: "9:16 · 8 dtk · 720p · 2 foto acuan". */
function paramsText(job: AdminJob): string {
  const p = job.params ?? {};
  const parts: string[] = [];
  if (job.kind === 'video' && p.mode) parts.push(MODE_LABEL[p.mode] ?? p.mode);
  if (job.kind === 'image') parts.push(PURPOSE_LABEL[job.purpose] ?? job.purpose);
  if (p.aspect && p.aspect !== 'auto') parts.push(p.aspect);
  if (p.durationS) parts.push(`${p.durationS} dtk`);
  if (p.resolution) parts.push(`${p.resolution}p`);
  if (p.refs) parts.push(`${p.refs} foto acuan`);
  return parts.join(' · ');
}

/** Salinan di server (72 jam) dulu; kalau tidak ada, tautan hasil dari layanan AI. */
const imageSrc = (job: AdminJob) => (job.stored ? adminApi.jobFileUrl(job.id) : job.resultUrl);

const NO_FILE = 'File tidak ada lagi: dibuat sebelum penyimpanan 72 jam aktif, atau sudah lewat 72 jam.';

function Thumb({ job, size = 56 }: { job: AdminJob; size?: number }) {
  const [broken, setBroken] = useState(false);
  const style = { width: size, height: size };
  const src = job.kind === 'image' ? imageSrc(job) : null;
  if (src && !broken) {
    return <img src={src} alt="" loading="lazy" onError={() => setBroken(true)} className="shrink-0 rounded-xl bg-[var(--bg-muted)] object-cover" style={style} />;
  }
  const Icon = job.kind === 'video' ? Film : ImageIcon;
  return (
    <span className="relative grid shrink-0 place-items-center rounded-xl bg-[var(--bg-muted)] text-[var(--text-tertiary)]" style={style}>
      <Icon size={20} strokeWidth={1.7} />
      {job.playable && (
        <span className="absolute bottom-1 right-1 grid size-5 place-items-center rounded-full bg-[var(--accent)] text-white">
          <Play size={10} fill="currentColor" strokeWidth={0} />
        </span>
      )}
    </span>
  );
}

/** Satu baris generate. showUser=false di laci detail pengguna (pemiliknya sudah jelas). */
export function JobRow({ job, showUser = true, onOpen }: { job: AdminJob; showUser?: boolean; onOpen: (j: AdminJob) => void }) {
  return (
    <li>
      <button type="button" onClick={() => onOpen(job)} className="flex w-full items-start gap-3 px-4 py-3.5 text-left hover:bg-[var(--state-hover)] md:px-5">
        <Thumb job={job} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            {showUser && <span className="max-w-[220px] truncate text-[13.5px] font-medium text-[var(--text-primary)]">{job.name || job.email}</span>}
            <span className="text-[12.5px] text-[var(--text-secondary)]">{ENGINE_LABEL[job.engine] ?? job.engine}</span>
            <StateTag job={job} />
          </div>
          <p className={`mt-1 line-clamp-2 text-[13px] leading-5 ${job.prompt ? 'text-[var(--text-secondary)]' : 'italic text-[var(--text-tertiary)]'}`}>
            {job.prompt ?? 'Prompt tidak tercatat (dibuat sebelum fitur ini ada).'}
          </p>
          <div className="mt-1 truncate text-[12px] text-[var(--text-tertiary)]">{paramsText(job)}</div>
        </div>
        <div className="shrink-0 text-right">
          <div className="text-[12.5px] text-[var(--text-secondary)]">{ago(job.createdAt)}</div>
          <div className="num mt-0.5 text-[12px] text-[var(--text-tertiary)]">{job.credits > 0 ? `${job.credits} kr` : 'gratis'}</div>
        </div>
      </button>
    </li>
  );
}

function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        });
      }}
      className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--state-hover)] hover:text-[var(--text-primary)]"
    >
      {done ? <Check size={13} /> : <Copy size={13} />}
      {done ? 'Disalin' : 'Salin'}
    </button>
  );
}

function VideoPreview({ job }: { job: AdminJob }) {
  const [failed, setFailed] = useState(false);
  const tall = job.params?.aspect === '9:16';
  if (!job.playable || failed) {
    const why =
      job.state === 'failed'
        ? 'Video gagal dibuat, tidak ada file.'
        : job.state !== 'done'
          ? 'Video masih diproses.'
          : NO_FILE;
    return (
      <div className={`grid place-items-center rounded-2xl bg-[var(--bg-muted)] px-6 text-center text-[13px] text-[var(--text-tertiary)] ${tall ? 'mx-auto aspect-[9/16] h-[min(52dvh,480px)] max-w-full' : 'aspect-video'}`}>
        <div>
          <Film size={22} className="mx-auto mb-2" strokeWidth={1.6} />
          {why}
        </div>
      </div>
    );
  }
  return (
    <video
      src={adminApi.jobFileUrl(job.id)}
      controls
      playsInline
      preload="metadata"
      onError={() => setFailed(true)}
      className={`rounded-2xl bg-black ${tall ? 'mx-auto block aspect-[9/16] h-[min(52dvh,480px)] max-w-full' : 'aspect-video w-full'}`}
    />
  );
}

/** Detail satu generate: hasil, prompt lengkap, pengaturan, pemilik. */
export function JobDetailModal({ job, onClose, onUser }: { job: AdminJob | null; onClose: () => void; onUser?: (userId: number) => void }) {
  return (
    <Modal open={job != null} title={job ? `${ENGINE_LABEL[job.engine] ?? job.engine} #${job.id}` : ''} onClose={onClose} width={560}>
      {job && (
        <>
          {job.kind === 'video' ? (
            <VideoPreview job={job} />
          ) : job.state === 'done' && imageSrc(job) ? (
            <img src={imageSrc(job) ?? undefined} alt="" className="mx-auto max-h-[52dvh] rounded-2xl bg-[var(--bg-muted)] object-contain" />
          ) : (
            <div className="grid aspect-video place-items-center rounded-2xl bg-[var(--bg-muted)] px-6 text-center text-[13px] text-[var(--text-tertiary)]">
              {job.state === 'failed' ? 'Gambar gagal dibuat, tidak ada file.' : job.state === 'done' ? NO_FILE : 'Gambar masih diproses.'}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <StateTag job={job} />
            <span className="text-[12.5px] text-[var(--text-secondary)]">{paramsText(job)}</span>
          </div>
          {job.error && <p className="rounded-xl bg-[var(--danger-soft)] px-3 py-2 text-[13px] text-[var(--danger-fg)]">{job.error}</p>}

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-[12.5px] text-[var(--text-secondary)]">Prompt</span>
              {job.prompt && <CopyButton text={job.prompt} />}
            </div>
            <p className="max-h-56 overflow-y-auto whitespace-pre-wrap rounded-xl bg-[var(--bg-subtle)] p-3 text-[13px] leading-5 text-[var(--text-primary)]">
              {job.prompt ?? 'Tidak tercatat (dibuat sebelum fitur ini ada).'}
            </p>
          </div>

          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-[13px]">
            <dt className="text-[var(--text-tertiary)]">Pengguna</dt>
            <dd className="min-w-0 truncate text-right">
              {onUser ? (
                <button type="button" onClick={() => onUser(job.userId)} className="text-[var(--accent-fg)] hover:underline">
                  {job.email}
                </button>
              ) : (
                job.email
              )}
            </dd>
            <dt className="text-[var(--text-tertiary)]">Dibuat</dt>
            <dd className="text-right">{dateTime(job.createdAt)}</dd>
            <dt className="text-[var(--text-tertiary)]">Selesai</dt>
            <dd className="text-right">{dateTime(job.finishedAt)}</dd>
            {job.storedUntil && (
              <>
                <dt className="text-[var(--text-tertiary)]">File disimpan sampai</dt>
                <dd className="text-right">{dateTime(job.storedUntil)}</dd>
              </>
            )}
            <dt className="text-[var(--text-tertiary)]">Kredit</dt>
            <dd className="num text-right">{job.credits > 0 ? `${job.credits}${job.refunded ? ' (dikembalikan)' : ''}` : 'Gratis'}</dd>
          </dl>
        </>
      )}
    </Modal>
  );
}

export function GenerationsPage() {
  const [params, setParams] = useSearchParams();
  const userId = Number(params.get('user')) || undefined;
  const [q, setQ] = useState('');
  const [kind, setKind] = useState('all');
  const [state, setState] = useState('all');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Paged<AdminJob> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<AdminJob | null>(null);
  const query = useDebounced(q, 300);

  const load = useCallback(async () => {
    try {
      setData(await adminApi.jobs({ user: userId, kind, state, q: query, page }));
      setError(null);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Data tidak bisa dimuat.');
    }
  }, [userId, kind, state, query, page]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => setPage(1), [userId, kind, state, query]);
  // Segarkan berkala hanya di halaman pertama (generate baru muncul di atas); halaman lain tidak bergeser.
  useInterval(() => page === 1 && void load(), 20_000);

  const owner = userId && data?.items[0]?.userId === userId ? data.items[0].email : null;

  return (
    <>
      <PageHeader title="Generate" sub={data ? `${num(data.total)} hasil${userId ? ' dari 1 pengguna' : ' dari semua pengguna'}` : 'Memuat…'} />
      <div className="space-y-4 px-5 pt-3 md:px-8">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
          <span className="flex h-10 items-center gap-2 rounded-full border border-[var(--border-default)] bg-[var(--bg-subtle)] px-3.5 lg:w-80">
            <Search size={16} className="text-[var(--text-tertiary)]" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cari email, nama, atau isi prompt" className="h-full min-w-0 flex-1 bg-transparent text-[14px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-tertiary)]" />
          </span>
          <div className="-mx-5 flex gap-2 overflow-x-auto px-5 pb-1 lg:mx-0 lg:px-0 lg:pb-0">
            {KINDS.map((f) => (
              <span key={f.value} className="shrink-0">
                <Chip label={f.label} selected={kind === f.value} onClick={() => setKind(f.value)} />
              </span>
            ))}
            <span className="mx-1 w-px shrink-0 self-stretch bg-[var(--border-soft)]" />
            {STATES.map((f) => (
              <span key={f.value} className="shrink-0">
                <Chip label={f.label} selected={state === f.value} onClick={() => setState(f.value)} />
              </span>
            ))}
          </div>
        </div>
        {userId && (
          <div className="flex items-center gap-2 text-[13px] text-[var(--text-secondary)]">
            <span>
              Pengguna: <span className="text-[var(--text-primary)]">{owner ?? `#${userId}`}</span>
            </span>
            <button
              type="button"
              onClick={() => {
                params.delete('user');
                setParams(params);
              }}
              className="inline-flex items-center gap-1 rounded-full border border-[var(--border-default)] px-2.5 py-1 text-[12px] hover:bg-[var(--state-hover)]"
            >
              <X size={12} /> Semua pengguna
            </button>
          </div>
        )}

        {error && <p className="text-[13.5px] text-[var(--danger-fg)]">{error}</p>}

        <Card pad={false} className="overflow-hidden">
          {!data ? (
            <div className="space-y-2 p-4">
              {[0, 1, 2, 3, 4].map((i) => (
                <Skeleton key={i} className="h-16" />
              ))}
            </div>
          ) : data.items.length === 0 ? (
            <Empty title="Belum ada generate" sub={q || kind !== 'all' || state !== 'all' ? 'Coba ubah filter atau kata kunci.' : 'Hasil generate pengguna akan muncul di sini.'} />
          ) : (
            <ul className="divide-y divide-[var(--border-soft)]">
              {data.items.map((j) => (
                <JobRow key={j.id} job={j} showUser={!userId} onOpen={setOpen} />
              ))}
            </ul>
          )}
        </Card>
        {data && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
      </div>
      <JobDetailModal
        job={open}
        onClose={() => setOpen(null)}
        onUser={(id) => {
          setOpen(null);
          setParams({ user: String(id) });
        }}
      />
    </>
  );
}
