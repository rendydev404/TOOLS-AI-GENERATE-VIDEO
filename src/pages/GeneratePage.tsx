// Halaman Generate: prompt yang sudah jadi (pack proyek) diubah sistem menjadi daftar tugas yang rapi,
// lalu dijalankan berurutan: bahan gambar dulu, kemudian video per adegan. Hasil disimpan di browser
// (IndexedDB) karena file video di Nexabot dihapus 30 menit setelah selesai.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  Coins,
  Download,
  ImageIcon,
  Loader2,
  Play,
  RotateCcw,
  Scissors,
  Square,
  Video,
} from 'lucide-react';
import { AppShell } from '@/components/layout/AppShell';
import { Button, CopyButton, Notice, Tag } from '@/components/ui/Primitives';
import { useApp } from '@/context/AppContext';
import { loadPhoto } from '@/lib/photos';
import { useCreditUpdater, useSession } from '@/lib/session';
import {
  buildVideoGenerationPlan,
  itemNumber,
  productPhotoIdFor,
  nextRunnableTasks,
  type AssetImageTask,
  type GenerationTask,
  type SceneVideoTask,
  type TaskState,
} from '@shared/generate-plan';
import { finishVideoJob, GenerateError, loadMedia, mediaKey, runTask, saveMedia, type TaskContext } from '@/lib/generate';
import type { VideoEngine } from '@shared/nexabot';

interface TaskView {
  state: TaskState;
  progress?: string;
  error?: string;
  url?: string;
}

const MAX_PARALLEL = 3;
const jobsKey = (projectId: string) => `ugc_gen_jobs_${projectId}`;

type PendingJobs = Record<string, { engine: VideoEngine; jobId: string }>;

function readPending(projectId: string): PendingJobs {
  try {
    return JSON.parse(localStorage.getItem(jobsKey(projectId)) || '{}') as PendingJobs;
  } catch {
    return {};
  }
}

function writePending(projectId: string, jobs: PendingJobs) {
  if (Object.keys(jobs).length) localStorage.setItem(jobsKey(projectId), JSON.stringify(jobs));
  else localStorage.removeItem(jobsKey(projectId));
}

/** Rujukan video adegan yang sudah jadi ("omni-…"), untuk dibuka di editor. Tetap ada setelah job selesai. */
const refsKey = (projectId: string) => `ugc_gen_refs_${projectId}`;
function readRefs(projectId: string): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(refsKey(projectId)) || '{}') as Record<string, string>;
  } catch {
    return {};
  }
}
function writeRef(projectId: string, taskId: string, ref: string) {
  try {
    localStorage.setItem(refsKey(projectId), JSON.stringify({ ...readRefs(projectId), [taskId]: ref }));
  } catch {
    /* penyimpanan penuh */
  }
}

function taskCost(t: GenerationTask): number {
  if (t.kind === 'scene-video') return 1;
  return 0; // gambar bahan video gratis (sampai batas harian); foto unggahan tidak memanggil AI
}

function fileName(projectName: string, t: GenerationTask, ext: string) {
  const slug = projectName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'video';
  const part = t.kind === 'scene-video' ? `adegan-${t.idx + 1}` : t.assetId;
  return `${slug}-${part}.${ext}`;
}

function PromptBox({ prompt, copyText }: { prompt: string; copyText: (t: string, l?: string) => Promise<boolean> }) {
  const [open, setOpen] = useState(false);
  if (!prompt) return null;
  return (
    <div className="mt-3 rounded-xl border border-[var(--border-soft)] bg-[var(--bg-subtle)]">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left text-[13px] text-[var(--text-secondary)]"
      >
        <span>Prompt ({prompt.length.toLocaleString('id-ID')} karakter)</span>
        <ChevronDown size={16} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="border-t border-[var(--border-soft)] px-3.5 pb-3 pt-2.5">
          <p className="max-h-56 overflow-y-auto whitespace-pre-wrap break-words font-mono text-[12px] leading-relaxed text-[var(--text-secondary)]">{prompt}</p>
          <div className="mt-2.5">
            <CopyButton text={prompt} onCopy={copyText} variant="secondary" />
          </div>
        </div>
      )}
    </div>
  );
}

function StatusLine({ view }: { view: TaskView }) {
  if (view.state === 'running') {
    return (
      <div className="flex items-center gap-2 text-[13px] text-[var(--accent-fg)]">
        <Loader2 size={15} className="animate-spin" /> {view.progress || 'Memproses…'}
      </div>
    );
  }
  if (view.state === 'done') {
    return (
      <div className="flex items-center gap-2 text-[13px] text-[var(--success-fg)]">
        <CheckCircle2 size={15} /> Selesai
      </div>
    );
  }
  if (view.state === 'failed') {
    return (
      <div className="flex items-start gap-2 text-[13px] text-[var(--danger-fg)]">
        <AlertCircle size={15} className="mt-0.5 shrink-0" /> {view.error || 'Gagal.'}
      </div>
    );
  }
  return <div className="text-[13px] text-[var(--text-tertiary)]">Belum dibuat</div>;
}

export function GeneratePage() {
  const { id } = useParams<{ id: string }>();
  const { projects, ready, copyText, pushToast } = useApp();
  const { user } = useSession();
  const updateCredits = useCreditUpdater();
  const project = useMemo(() => projects.find((p) => p.id === id), [projects, id]);
  const plan = useMemo(
    () => (project?.pack ? buildVideoGenerationPlan(project.pack, project.answers) : null),
    [project]
  );
  const allTasks: GenerationTask[] = useMemo(() => (plan ? [...plan.assets, ...plan.scenes] : []), [plan]);

  const [views, setViews] = useState<Record<string, TaskView>>({});
  const [autoRun, setAutoRun] = useState(false);
  const [creditBlock, setCreditBlock] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const urlsRef = useRef<string[]>([]);
  // Adegan video hanya bisa memakai kredit untuk video (kredit paket + sisa klip video Member Area).
  const balance = user?.credits.video ?? 0;
  const balanceRef = useRef(balance);
  balanceRef.current = balance;

  const setView = useCallback((taskId: string, patch: Partial<TaskView>) => {
    setViews((v) => ({ ...v, [taskId]: { ...(v[taskId] ?? { state: 'pending' }), ...patch } }));
  }, []);

  const showResult = useCallback(
    (taskId: string, blob: Blob) => {
      const url = URL.createObjectURL(blob);
      urlsRef.current.push(url);
      setView(taskId, { state: 'done', url, error: undefined, progress: undefined });
    },
    [setView]
  );

  const ctxFor = useCallback(
    (taskId: string): TaskContext => ({
      signal: abortRef.current?.signal,
      projectTitle: project?.name,
      getUserPhoto: async (which) => {
        if (!project) return null;
        const photoId = which === 'avatar' ? project.answers.avatarPhotoId : productPhotoIdFor(project.answers, itemNumber(which));
        return photoId ? loadPhoto(photoId) : null;
      },
      getResult: (tid) => loadMedia(mediaKey(project!.id, tid)),
      onVideoUpdate: (s) => setView(taskId, { progress: s.progress }),
      onProgress: (message) => setView(taskId, { progress: message }),
      onVideoSubmitted: (job) => {
        const pending = readPending(project!.id);
        pending[taskId] = { engine: job.engine, jobId: job.jobId };
        writePending(project!.id, pending);
        writeRef(project!.id, taskId, `${job.engine}-${job.jobId}`);
      },
      onCredits: updateCredits,
    }),
    [project, setView, updateCredits]
  );

  const finish = useCallback(
    async (task: GenerationTask, work: Promise<Blob>) => {
      try {
        const blob = await work;
        await saveMedia(mediaKey(project!.id, task.id), blob);
        showResult(task.id, blob);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          setView(task.id, { state: 'pending', progress: undefined });
          return;
        }
        const e = err instanceof GenerateError ? err : null;
        if (e?.code === 'no_credits') {
          setCreditBlock(true);
          setAutoRun(false);
        }
        setView(task.id, { state: 'failed', error: err instanceof Error ? err.message : 'Gagal.', progress: undefined });
      } finally {
        const pending = readPending(project!.id);
        if (pending[task.id]) {
          delete pending[task.id];
          writePending(project!.id, pending);
        }
      }
    },
    [project, showResult, setView]
  );

  const start = useCallback(
    (task: GenerationTask) => {
      if (taskCost(task) > balanceRef.current) {
        setCreditBlock(true);
        setAutoRun(false);
        return;
      }
      if (!abortRef.current || abortRef.current.signal.aborted) abortRef.current = new AbortController();
      setView(task.id, { state: 'running', error: undefined, progress: task.kind === 'scene-video' ? 'Mengirim ke AI…' : 'Membuat gambar…' });
      void finish(task, runTask(task, ctxFor(task.id)));
    },
    [ctxFor, finish, setView]
  );

  // Muat hasil yang sudah tersimpan + lanjutkan job yang masih berjalan (mis. setelah halaman dimuat ulang).
  useEffect(() => {
    if (!project || !plan) return;
    let alive = true;
    (async () => {
      const pending = readPending(project.id);
      for (const t of allTasks) {
        const blob = await loadMedia(mediaKey(project.id, t.id));
        if (!alive) return;
        if (blob) {
          showResult(t.id, blob);
        } else if (pending[t.id]) {
          const { engine, jobId } = pending[t.id];
          if (!abortRef.current) abortRef.current = new AbortController();
          setView(t.id, { state: 'running', progress: 'Melanjutkan video yang sedang dibuat…' });
          void finish(t, finishVideoJob(engine, jobId, { signal: abortRef.current.signal, onVideoUpdate: (s) => setView(t.id, { progress: s.progress }) }));
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [project?.id, plan]);

  useEffect(
    () => () => {
      abortRef.current?.abort();
      urlsRef.current.forEach((u) => URL.revokeObjectURL(u));
    },
    []
  );

  const states = useMemo(() => Object.fromEntries(allTasks.map((t) => [t.id, views[t.id]?.state ?? 'pending'])), [allTasks, views]);

  // "Generate semua": jalankan tugas berikutnya setiap kali ada yang selesai.
  useEffect(() => {
    if (!autoRun || !plan) return;
    const next = nextRunnableTasks(plan, states, MAX_PARALLEL);
    const running = Object.values(states).filter((s) => s === 'running').length;
    if (next.length === 0 && running === 0) {
      setAutoRun(false);
      const failed = Object.values(states).filter((s) => s === 'failed').length;
      pushToast(failed ? `${failed} langkah gagal. Ulangi yang gagal, kredit sudah dikembalikan.` : 'Semua adegan selesai!', failed ? 'danger' : 'success');
      return;
    }
    next.forEach(start);
  }, [autoRun, plan, states, start, pushToast]);

  if (!ready) return null;
  if (!project || !plan) {
    return (
      <AppShell>
        <Notice kind="warning" title="Proyek tidak ditemukan">
          Proyek ini tidak ada di browser ini atau prompt-nya belum jadi. <Link to="/proyek" className="text-[var(--accent-fg)] hover:underline">Lihat proyek saya</Link>
        </Notice>
      </AppShell>
    );
  }

  const remainingCost = allTasks.filter((t) => states[t.id] !== 'done').reduce((s, t) => s + taskCost(t), 0);
  const doneScenes = plan.scenes.filter((s) => states[s.id] === 'done').length;
  const running = Object.values(states).some((s) => s === 'running');
  const sceneRefs = readRefs(project.id);
  const editRefs = plan.scenes.filter((s) => states[s.id] === 'done' && sceneRefs[s.id]).map((s) => sceneRefs[s.id]);
  const editLink = editRefs.length ? `/edit?src=${editRefs.map(encodeURIComponent).join(',')}` : '';

  const stopAll = () => {
    setAutoRun(false);
    abortRef.current?.abort();
    pushToast('Dihentikan. Video yang sudah dikirim tetap diproses dan bisa dilanjutkan nanti.', 'info');
  };

  const assetCard = (t: AssetImageTask) => {
    const v = views[t.id] ?? { state: 'pending' as TaskState };
    const canRun = t.source === 'generate' && v.state !== 'running';
    return (
      <div key={t.id} className="rounded-2xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-4">
        <div className="flex gap-4">
          <div className="flex h-24 w-24 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-[var(--bg-subtle)]">
            {v.url ? <img src={v.url} alt={t.title} className="h-full w-full object-cover" /> : <ImageIcon size={26} className="text-[var(--text-tertiary)]" />}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[15px] font-medium text-[var(--text-primary)]">{t.title}</span>
              <Tag tone={t.source === 'user-photo' ? 'success' : 'brand'}>{t.source === 'user-photo' ? 'Foto unggahanmu' : 'Dibuat AI · gratis'}</Tag>
            </div>
            <p className="mt-1 text-[13px] leading-relaxed text-[var(--text-secondary)]">{t.purpose}</p>
            <div className="mt-2 flex flex-wrap items-center gap-3">
              <StatusLine view={v} />
              {canRun && (
                <Button size="sm" variant={v.state === 'done' ? 'ghost' : 'secondary'} icon={v.state === 'done' ? <RotateCcw size={14} /> : <Play size={14} />} onClick={() => start(t)}>
                  {v.state === 'done' ? 'Buat ulang' : v.state === 'failed' ? 'Coba lagi' : 'Buat gambar'}
                </Button>
              )}
              {t.source === 'user-photo' && v.state !== 'done' && (
                <Button size="sm" variant="secondary" onClick={() => start(t)}>
                  Pakai foto
                </Button>
              )}
            </div>
          </div>
        </div>
        {t.source === 'generate' && <PromptBox prompt={t.prompt} copyText={copyText} />}
      </div>
    );
  };

  const modeLabel = (t: SceneVideoTask) =>
    t.mode === 'sfv' ? 'Menyambung dari adegan sebelumnya' : t.mode === 'i2v' ? 'Pakai bahan gambar' : 'Dari teks';

  const sceneCard = (t: SceneVideoTask) => {
    const v = views[t.id] ?? { state: 'pending' as TaskState };
    const waiting = v.state === 'pending' && !t.dependsOn.every((d) => states[d] === 'done');
    return (
      <div key={t.id} className="rounded-2xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-4">
        <div className="flex flex-col gap-4 sm:flex-row">
          <div className={`flex shrink-0 items-center justify-center overflow-hidden rounded-xl bg-[var(--bg-subtle)] ${plan.aspect === '9:16' ? 'mx-auto aspect-[9/16] w-44 sm:mx-0 sm:w-36' : 'aspect-video w-full sm:w-56'}`}>
            {v.url ? (
              <video src={v.url} controls playsInline preload="metadata" className="h-full w-full bg-black object-contain" />
            ) : v.state === 'running' ? (
              <Loader2 size={26} className="animate-spin text-[var(--accent-fg)]" />
            ) : (
              <Video size={26} className="text-[var(--text-tertiary)]" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[15px] font-medium text-[var(--text-primary)]">{t.title}</div>
            <div className="mt-1 flex flex-wrap gap-1.5">
              <Tag>{t.durationS} detik</Tag>
              <Tag>{modeLabel(t)}</Tag>
              <Tag tone="brand">1 kredit</Tag>
            </div>
            <p className="mt-2 text-[13.5px] leading-relaxed text-[var(--text-secondary)]">{t.description}</p>
            {t.dialogue && (
              <p className="mt-2 rounded-xl bg-[var(--bg-subtle)] px-3 py-2 text-[13px] italic leading-relaxed text-[var(--text-secondary)]">“{t.dialogue}”</p>
            )}
            <div className="mt-3 flex flex-wrap items-center gap-3">
              {waiting ? <span className="text-[13px] text-[var(--text-tertiary)]">Menunggu {t.mode === 'sfv' ? 'adegan sebelumnya' : 'bahan gambar'} selesai</span> : <StatusLine view={v} />}
              {!waiting && v.state !== 'running' && (
                <Button
                  size="sm"
                  variant={v.state === 'done' ? 'ghost' : 'primary'}
                  icon={v.state === 'done' ? <RotateCcw size={14} /> : <Play size={14} />}
                  onClick={() => start(t)}
                >
                  {v.state === 'done' ? 'Ulangi (1 kredit)' : v.state === 'failed' ? 'Coba lagi' : 'Generate (1 kredit)'}
                </Button>
              )}
              {v.url && sceneRefs[t.id] && (
                <Link
                  to={`/edit?src=${encodeURIComponent(sceneRefs[t.id])}`}
                  className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[var(--border-strong)] px-3.5 text-[13px] font-medium text-[var(--text-primary)] hover:bg-[var(--state-hover)]"
                >
                  <Scissors size={14} /> Edit
                </Link>
              )}
              {v.url && (
                <a
                  href={v.url}
                  download={fileName(project.name, t, 'mp4')}
                  className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[var(--border-strong)] px-3.5 text-[13px] font-medium text-[var(--text-primary)] hover:bg-[var(--state-hover)]"
                >
                  <Download size={14} /> Unduh
                </a>
              )}
            </div>
          </div>
        </div>
        <PromptBox prompt={t.prompt} copyText={copyText} />
      </div>
    );
  };

  return (
    <AppShell>
      <div className="flex flex-col gap-6">
        <div>
          <Link to={`/proyek/${project.id}`} className="inline-flex items-center gap-1.5 text-[13.5px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]">
            <ArrowLeft size={15} /> Kembali ke prompt
          </Link>
          <h1 className="mt-3 font-display text-[24px] font-medium text-[var(--text-primary)]">Generate video</h1>
          <p className="mt-1 text-[14px] text-[var(--text-secondary)]">{project.name}</p>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 rounded-3xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-5">
          <div className="space-y-1">
            <div className="text-[14px] text-[var(--text-secondary)]">
              {doneScenes}/{plan.scenes.length} adegan selesai
              {doneScenes < plan.scenes.length && ` · perkiraan ${plan.estimatedMinutes} menit`}
            </div>
            <div className="flex items-center gap-2 text-[15px] text-[var(--text-primary)]">
              <Coins size={16} /> Butuh <b className="font-medium">{remainingCost} kredit</b> · saldo kamu{' '}
              <Link to="/kredit" className={`font-medium hover:underline ${balance < remainingCost ? 'text-[var(--warning-fg)]' : 'text-[var(--accent-fg)]'}`}>
                {balance} kredit
              </Link>
            </div>
          </div>
          {autoRun || running ? (
            <Button variant="secondary" icon={<Square size={15} />} onClick={stopAll}>
              Berhenti
            </Button>
          ) : (
            <Button
              size="lg"
              icon={<Play size={17} />}
              disabled={plan.missingPhotos.length > 0 || remainingCost === 0 && doneScenes === plan.scenes.length}
              onClick={() => {
                setCreditBlock(false);
                abortRef.current = new AbortController();
                setAutoRun(true);
              }}
            >
              {doneScenes === plan.scenes.length ? 'Semua selesai' : doneScenes > 0 ? 'Lanjutkan semua' : 'Generate semua'}
            </Button>
          )}
        </div>

        {editLink && !running && (
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-3xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-5">
            <div className="min-w-0 space-y-1">
              <div className="flex items-center gap-2 text-[15px] font-medium text-[var(--text-primary)]">
                <Scissors size={16} /> {doneScenes === plan.scenes.length ? 'Semua adegan selesai! Gabungkan jadi satu video' : 'Gabungkan adegan yang sudah jadi'}
              </div>
              <p className="text-[13.5px] text-[var(--text-secondary)]">
                Buka editor: urutkan & potong adegan, tambah teks harga, musik, lalu ekspor jadi satu video siap posting.
              </p>
            </div>
            <Link
              to={editLink}
              className="inline-flex h-11 shrink-0 items-center gap-2 rounded-full bg-[var(--brand-primary)] px-5 text-[14px] font-medium text-[var(--text-on-brand)] hover:bg-[var(--brand-hover)]"
            >
              <Scissors size={16} /> Edit & gabungkan ({editRefs.length})
            </Link>
          </div>
        )}

        {creditBlock && (
          <Notice
            kind="warning"
            title="Kredit tidak cukup"
            action={
              <Link to="/kredit" className="text-[13.5px] font-medium text-[var(--accent-fg)] hover:underline">
                Beli kredit
              </Link>
            }
          >
            Prompt tetap bisa kamu salin dan pakai di Google Flow, atau tambah kredit untuk lanjut generate di sini.
          </Notice>
        )}
        {plan.missingPhotos.length > 0 && (
          <Notice kind="warning" title="Foto belum ada di browser ini">
            {plan.notes.find((n) => n.startsWith('Unggah')) ?? 'Unggah foto yang dibutuhkan dulu.'} Buka{' '}
            <Link to={project?.pack?.bible.contentMode === 'creator' ? '/bebas' : '/buat'} className="text-[var(--accent-fg)] hover:underline">Buat Video</Link> dan unggah ulang fotonya.
          </Notice>
        )}
        {plan.notes.filter((n) => !n.startsWith('Unggah')).map((n) => (
          <Notice key={n} kind="info">{n}</Notice>
        ))}

        <section>
          <h2 className="mb-3 text-[17px] font-medium text-[var(--text-primary)]">1. Bahan gambar</h2>
          <div className="grid gap-3">{plan.assets.map(assetCard)}</div>
        </section>

        <section>
          <h2 className="mb-3 text-[17px] font-medium text-[var(--text-primary)]">2. Video per adegan</h2>
          <div className="grid gap-3">{plan.scenes.map(sceneCard)}</div>
        </section>

        <p className="text-[12.5px] leading-relaxed text-[var(--text-tertiary)]">
          Hasil disimpan di browser ini dan di Proyek Saya selama 72 jam. Gabungkan langsung di editor, atau unduh videonya. Kalau generate gagal, kreditnya dikembalikan otomatis.
        </p>
      </div>
    </AppShell>
  );
}
