// Text to Video: ketik apa yang mau dibuat -> 1 video (Omni Flash t2v, 1 kredit). Riwayat tersimpan di browser ini
// (keterangan di localStorage, file video di IndexedDB). Job yang belum selesai dilanjutkan bila halaman dimuat ulang.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Download, Loader2, Scissors, Sparkles, Trash2, Type } from 'lucide-react';
import { AppShell } from '@/components/layout/AppShell';
import { Button, Chip, SegmentedControl, Tag } from '@/components/ui/Primitives';
import { useApp } from '@/context/AppContext';
import { useCreditUpdater, useSession } from '@/lib/session';
import {
  GenerateError,
  deleteMedia,
  downloadVideoBlob,
  loadMedia,
  mediaKey,
  saveMedia,
  submitVideoJob,
  withBusyRetry,
  waitForVideoJob,
} from '@/lib/generate';
import { OMNI_PROMPT_MAX, type VideoAspect, type VideoEngine } from '@shared/nexabot';

const OWNER = 'teks-video';
const HISTORY_KEY = 'ugc-t2v-history';
const PENDING_KEY = 'ugc-t2v-pending';
const NO_TEXT = ' No subtitles, captions or on-screen text.';
const DURATIONS = [5, 8, 10, 15] as const;

const EXAMPLES = [
  'Video vertikal gaya kamera HP: seorang wanita Indonesia 25 tahun di kamar yang terang, menatap kamera dan berkata santai "Jujur, aku nyesel baru tahu cara ini sekarang!" lalu tersenyum.',
  'Close-up sinematik secangkir kopi susu gula aren di meja kayu, uap tipis naik, cahaya pagi dari jendela, kamera bergerak pelan mendekat.',
  'Drama pendek: seorang pria pulang kerja lelah, membuka pintu rumah, lalu terkejut melihat kejutan ulang tahun dari keluarganya. Ekspresi haru, kamera handheld.',
  'Pemandangan sawah hijau di pagi hari dengan kabut tipis, burung terbang melintas, kamera drone bergerak maju perlahan, suasana tenang.',
];

interface HistoryItem {
  id: string;
  prompt: string;
  aspect: VideoAspect;
  durationS: number;
  createdAt: string;
  /** Rujukan untuk editor ("omni-…"). Video lama sebelum fitur editor tidak punya. */
  ref?: string;
}

interface Pending extends HistoryItem {
  engine: VideoEngine;
  jobId: string;
}

const readJson = <T,>(key: string, fallback: T): T => {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
};
const writeJson = (key: string, v: unknown) => {
  try {
    if (v === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* abaikan */
  }
};

function HistoryCard({ item, onDelete }: { item: HistoryItem; onDelete: () => void }) {
  const [url, setUrl] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let u: string | null = null;
    void loadMedia(mediaKey(OWNER, item.id)).then((b) => {
      u = b ? URL.createObjectURL(b) : null;
      setUrl(u);
    });
    return () => {
      if (u) URL.revokeObjectURL(u);
    };
  }, [item.id]);
  return (
    <div className="fx-card flex flex-col gap-2.5 rounded-2xl p-3">
      <div className={`overflow-hidden rounded-xl bg-[var(--bg-subtle)] ${item.aspect === '9:16' ? 'aspect-[9/16]' : 'aspect-video'}`}>
        {url ? (
          <video src={url} controls playsInline preload="metadata" className="h-full w-full object-cover" />
        ) : (
          <div className="flex h-full items-center justify-center p-3 text-center text-[12px] text-[var(--text-tertiary)]">
            {url === undefined ? 'Memuat…' : 'File video tidak ada di browser ini.'}
          </div>
        )}
      </div>
      <p className="line-clamp-3 text-[12.5px] leading-snug text-[var(--text-secondary)]">{item.prompt}</p>
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11.5px] text-[var(--text-tertiary)]">
          {item.aspect} · {item.durationS} dtk
        </span>
        <div className="flex gap-1.5">
          {url && item.ref && (
            <Link
              to={`/edit?src=${encodeURIComponent(item.ref)}`}
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[var(--border-strong)] px-3 text-[12.5px] font-medium text-[var(--text-primary)] hover:bg-[var(--state-hover)]"
            >
              <Scissors size={13} />
              Edit
            </Link>
          )}
          {url && (
            <a
              href={url}
              download={`teks-video-${item.id}.mp4`}
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[var(--border-strong)] px-3 text-[12.5px] font-medium text-[var(--text-primary)] hover:bg-[var(--state-hover)]"
            >
              <Download size={13} />
              Unduh
            </a>
          )}
          <button
            type="button"
            onClick={onDelete}
            aria-label="Hapus video"
            className="inline-flex h-8 w-8 items-center justify-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--state-hover)]"
          >
            <Trash2 size={14} />
          </button>
        </div>
      </div>
    </div>
  );
}

export function TextToVideoPage() {
  const { pushToast } = useApp();
  const { user } = useSession();
  const updateCredits = useCreditUpdater();
  const [prompt, setPrompt] = useState('');
  const [sending, setSending] = useState(false);
  const [aspect, setAspect] = useState<VideoAspect>('9:16');
  const [durationS, setDurationS] = useState<number>(8);
  const [noText, setNoText] = useState(true);
  const [history, setHistory] = useState<HistoryItem[]>(() => readJson(HISTORY_KEY, []));
  const [running, setRunning] = useState<Pending | null>(() => readJson<Pending | null>(PENDING_KEY, null));
  const [progress, setProgress] = useState('');
  const abortRef = useRef<AbortController | null>(null);
  const balance = user?.credits.video ?? 0;
  const max = OMNI_PROMPT_MAX - (noText ? NO_TEXT.length : 0);
  const tooLong = prompt.length > max;

  const finish = useCallback(
    async (job: Pending) => {
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      try {
        const s = await waitForVideoJob(job.engine, job.jobId, { signal: ctrl.signal, onUpdate: (st) => setProgress(st.progress) });
        if (s.state === 'failed') throw new GenerateError(s.error || 'Video gagal dibuat. Kredit dikembalikan.');
        const blob = await downloadVideoBlob(job.engine, job.jobId, ctrl.signal);
        await saveMedia(mediaKey(OWNER, job.id), blob);
        const { engine: _e, jobId: _j, ...rest } = job;
        const item: HistoryItem = { ...rest, ref: `${job.engine}-${job.jobId}` };
        setHistory((h) => {
          const next = [item, ...h.filter((x) => x.id !== item.id)].slice(0, 30);
          writeJson(HISTORY_KEY, next);
          return next;
        });
        pushToast('Video jadi! Tambah teks atau musik lewat tombol Edit.', 'success');
      } catch (e) {
        if (e instanceof DOMException && e.name === 'AbortError') return;
        pushToast(e instanceof Error ? e.message : 'Video gagal dibuat.', 'danger');
      } finally {
        if (!ctrl.signal.aborted) {
          writeJson(PENDING_KEY, null);
          setRunning(null);
          setProgress('');
        }
      }
    },
    [pushToast]
  );

  // Lanjutkan job yang masih berjalan saat halaman dibuka lagi.
  useEffect(() => {
    if (running) void finish(running);
    return () => abortRef.current?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const generate = async () => {
    const text = prompt.trim();
    if (!text) {
      pushToast('Tulis dulu video apa yang mau dibuat.', 'danger');
      return;
    }
    if (tooLong || sending) return;
    setSending(true);
    try {
      let told = false;
      const job = await withBusyRetry(
        () =>
          submitVideoJob({
            engine: 'omni',
            mode: 't2v',
            prompt: text + (noText ? NO_TEXT : ''),
            aspect,
            durationS,
            resolution: 720,
            title: text.slice(0, 120),
            media: [],
          }),
        {
          maxWaitMs: 5 * 60_000,
          onWait: (msg) => {
            if (!told) pushToast(msg, 'info');
            told = true;
          },
        }
      );
      updateCredits(job.credits);
      const pending: Pending = {
        id: `t2v-${Date.now().toString(36)}`,
        prompt: text,
        aspect,
        durationS,
        createdAt: new Date().toISOString(),
        engine: job.engine,
        jobId: job.jobId,
      };
      writeJson(PENDING_KEY, pending);
      setRunning(pending);
      setProgress('Dikirim ke mesin AI…');
      void finish(pending);
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Gagal mengirim.';
      pushToast(msg, 'danger');
    } finally {
      setSending(false);
    }
  };

  const remove = (id: string) => {
    void deleteMedia(mediaKey(OWNER, id));
    setHistory((h) => {
      const next = h.filter((x) => x.id !== id);
      writeJson(HISTORY_KEY, next);
      return next;
    });
  };

  return (
    <AppShell>
      <div className="mx-auto flex max-w-[860px] flex-col gap-5">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="font-display text-[25px] font-bold text-[var(--text-primary)]">Text to Video</h1>
            <Tag tone="brand">Baru</Tag>
          </div>
          <p className="mt-1 text-[14px] font-medium text-[var(--text-secondary)]">
            Ketik video apa yang mau dibuat, langsung jadi. Cocok untuk B-roll, pemandangan, adegan drama, atau ide konten cepat.
          </p>
        </div>

        <section className="fx-card flex flex-col gap-4 rounded-2xl p-5 sm:p-6">
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="t2v" className="text-[14px] font-bold text-[var(--text-primary)]">
                Mau video seperti apa?
              </label>
              <span className={`text-[12px] tnum ${tooLong ? 'text-[var(--danger-fg)]' : 'text-[var(--text-tertiary)]'}`}>
                {prompt.length}/{max}
              </span>
            </div>
            <textarea
              id="t2v"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              rows={5}
              placeholder="Contoh: Seorang pria Indonesia di warung kopi, menatap kamera dan berkata santai 'Ini rahasia kopi enak di rumah', kamera HP handheld, cahaya sore."
              className="w-full resize-y rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-3.5 text-[14px] leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] focus:outline-none focus:shadow-[var(--focus-ring)]"
            />
            <p className="text-[12px] leading-snug text-[var(--text-tertiary)]">
              Tips: sebut siapa/apa, di mana, gerakan kamera, dan kalimat yang diucapkan dalam tanda kutip. Boleh Bahasa Indonesia.
            </p>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-[13px] font-bold text-[var(--text-primary)]">Contoh, klik untuk dipakai</span>
            <div className="flex flex-wrap gap-2">
              {['Kreator ngomong ke kamera', 'Produk sinematik', 'Adegan drama', 'Pemandangan'].map((label, i) => (
                <Chip key={label} label={label} selected={prompt === EXAMPLES[i]} onClick={() => setPrompt(EXAMPLES[i])} />
              ))}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <span className="text-[13px] font-bold text-[var(--text-primary)]">Ukuran</span>
              <SegmentedControl<VideoAspect>
                fullWidth
                value={aspect}
                onChange={setAspect}
                items={[
                  { value: '9:16', label: 'Tegak 9:16' },
                  { value: '16:9', label: 'Mendatar 16:9' },
                ]}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <span className="text-[13px] font-bold text-[var(--text-primary)]">Durasi</span>
              <SegmentedControl<number>
                fullWidth
                value={durationS}
                onChange={setDurationS}
                items={DURATIONS.map((d) => ({ value: d, label: `${d} dtk` }))}
              />
            </div>
          </div>

          <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] text-[var(--text-secondary)]">
            <input type="checkbox" checked={noText} onChange={(e) => setNoText(e.target.checked)} className="h-4 w-4 accent-[var(--accent)]" />
            Tanpa tulisan / subtitle di dalam video
          </label>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-soft)] pt-4">
            <span className="text-[13px] text-[var(--text-secondary)]">
              Biaya <strong className="text-[var(--text-primary)]">1 kredit</strong> · saldo kamu{' '}
              <Link to="/kredit" className={`font-medium hover:underline ${balance < 1 ? 'text-[var(--warning-fg)]' : 'text-[var(--accent-fg)]'}`}>
                {balance} kredit
              </Link>
            </span>
            <Button
              icon={running || sending ? <Loader2 size={15} className="animate-spin" /> : <Sparkles size={15} />}
              disabled={Boolean(running) || sending || !prompt.trim() || tooLong}
              onClick={generate}
            >
              {running ? 'Sedang dibuat…' : sending ? 'Mengirim…' : 'Generate video'}
            </Button>
          </div>
          {running && (
            <div className="flex items-start gap-3 rounded-xl bg-[var(--bg-subtle)] p-3.5">
              <Loader2 size={18} className="mt-0.5 shrink-0 animate-spin text-[var(--text-secondary)]" />
              <div className="min-w-0">
                <div className="text-[13.5px] font-bold text-[var(--text-primary)]">{progress || 'Memproses…'}</div>
                <p className="mt-0.5 line-clamp-2 text-[12.5px] text-[var(--text-secondary)]">{running.prompt}</p>
                <p className="mt-1 text-[12px] text-[var(--text-tertiary)]">Biasanya 1–3 menit. Halaman boleh ditutup, nanti dilanjutkan otomatis.</p>
              </div>
            </div>
          )}
        </section>

        <section className="flex flex-col gap-3">
          <div className="flex items-center gap-2">
            <Type size={16} className="text-[var(--text-secondary)]" />
            <h2 className="text-[16px] font-bold text-[var(--text-primary)]">Video kamu</h2>
            <span className="text-[12.5px] text-[var(--text-tertiary)]">tersimpan di browser ini</span>
          </div>
          {history.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-[var(--border-strong)] p-6 text-center text-[13px] text-[var(--text-tertiary)]">
              Belum ada video. Tulis idemu di atas lalu tekan Generate.
            </p>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {history.map((item) => (
                <HistoryCard key={item.id} item={item} onDelete={() => remove(item.id)} />
              ))}
            </div>
          )}
        </section>
      </div>
    </AppShell>
  );
}
