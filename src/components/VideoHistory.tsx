// Riwayat video akun di halaman Proyek Saya. Daftar hanya memuat gambar kecil (±15 KB); videonya baru diunduh saat
// dibuka. Selama ada video yang sedang dibuat, halaman pertama disegarkan tiap 5 detik (berhenti saat tab tersembunyi).
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, Clock, Download, Film, Loader2, Play, RotateCw, Scissors } from 'lucide-react';
import { Button } from '@/components/ui/Primitives';
import { CustomModal } from '@/components/ui/CustomControls';
import { fetchVideos, timeLeft, videoThumbUrl, videoTitle, videoUrl, type SavedVideo } from '@/lib/videos';

const POLL_MS = 5_000;

export interface VideoHistoryState {
  /** null = belum dimuat. */
  videos: SavedVideo[] | null;
  hasMore: boolean;
  error: string;
  loadingMore: boolean;
  reload: () => void;
  loadMore: () => void;
}

export function useVideoHistory(): VideoHistoryState {
  const [videos, setVideos] = useState<SavedVideo[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState('');
  const [loadingMore, setLoadingMore] = useState(false);
  const alive = useRef(true);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    try {
      const page = await fetchVideos(undefined, signal);
      if (!alive.current) return;
      setError('');
      // Halaman lanjutan yang sudah dimuat tetap ada; halaman pertama diganti dengan yang terbaru.
      setVideos((prev) => {
        const last = page.videos[page.videos.length - 1]?.id ?? 0;
        const older = page.hasMore ? (prev ?? []).filter((v) => v.id < last) : [];
        if (!older.length) setHasMore(page.hasMore);
        return [...page.videos, ...older];
      });
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return;
      if (alive.current) setError(e instanceof Error ? e.message : 'Riwayat video tidak bisa dimuat.');
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    const ctrl = new AbortController();
    void refresh(ctrl.signal);
    return () => {
      alive.current = false;
      ctrl.abort();
    };
  }, [refresh]);

  const busy = videos?.some((v) => v.state === 'processing') ?? false;
  useEffect(() => {
    if (!busy) return;
    const t = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refresh();
    }, POLL_MS);
    return () => window.clearInterval(t);
  }, [busy, refresh]);

  const loadMore = async () => {
    const last = videos?.[videos.length - 1];
    if (!last || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await fetchVideos(last.id);
      setVideos((prev) => [...(prev ?? []), ...page.videos.filter((v) => !prev?.some((p) => p.id === v.id))]);
      setHasMore(page.hasMore);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Riwayat video tidak bisa dimuat.');
    } finally {
      setLoadingMore(false);
    }
  };

  return { videos, hasMore, error, loadingMore, reload: () => void refresh(), loadMore: () => void loadMore() };
}

const dateText = (iso: string) =>
  new Date(iso).toLocaleString('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

const DAY = 24 * 3600_000;

function VideoCard({ v, onOpen }: { v: SavedVideo; onOpen: () => void }) {
  const [noThumb, setNoThumb] = useState(false);
  const title = videoTitle(v);
  const meta = [dateText(v.createdAt), v.durationS ? `${Math.round(v.durationS)} dtk` : '', v.kind === 'edit' ? 'Hasil edit' : '']
    .filter(Boolean)
    .join(' · ');
  const soon = v.expiresAt ? new Date(v.expiresAt).getTime() - Date.now() < DAY : false;
  return (
    <article className="fx-card flex min-w-0 flex-col overflow-hidden rounded-2xl">
      <button
        type="button"
        disabled={v.state !== 'done'}
        onClick={onOpen}
        aria-label={v.state === 'done' ? `Putar ${title}` : title}
        className="group relative aspect-[4/5] w-full overflow-hidden bg-[#0b0b0c] disabled:cursor-default"
      >
        {v.state === 'done' && !noThumb && (
          <img
            src={videoThumbUrl(v.id)}
            alt=""
            loading="lazy"
            decoding="async"
            width={360}
            height={450}
            onError={() => setNoThumb(true)}
            className={`h-full w-full transition-transform duration-300 group-hover:scale-[1.03] ${
              v.height >= v.width ? 'object-cover' : 'object-contain'
            }`}
          />
        )}
        {v.state === 'done' && (
          <span className="absolute inset-0 flex items-center justify-center">
            <span className="fx-glass flex h-11 w-11 items-center justify-center rounded-full text-white transition-transform group-hover:scale-105">
              <Play size={18} fill="currentColor" strokeWidth={0} className="ml-0.5" />
            </span>
          </span>
        )}
        {v.state === 'processing' && (
          <span className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 p-4 text-center text-[12.5px] leading-snug text-[var(--text-secondary)]">
            <Loader2 size={22} className="animate-spin" />
            {v.progress}
          </span>
        )}
        {v.state === 'failed' && (
          <span className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 p-4 text-center text-[12.5px] leading-snug text-[var(--text-secondary)]">
            <AlertCircle size={22} className="text-[var(--danger-fg)]" />
            {v.error || 'Video gagal dibuat. Kredit dikembalikan.'}
          </span>
        )}
      </button>
      <div className="flex flex-1 flex-col gap-2 p-3">
        <div className="line-clamp-2 min-h-[2.6em] break-words text-[13.5px] font-medium leading-snug text-[var(--text-primary)]">{title}</div>
        <div className="truncate text-[11.5px] text-[var(--text-tertiary)]">{meta}</div>
        {v.state === 'done' && v.expiresAt && (
          <div className="mt-auto flex items-center justify-between gap-2 pt-1">
            <span
              className={`inline-flex min-w-0 items-center gap-1 text-[11.5px] leading-tight ${
                soon ? 'text-[var(--warning-fg)]' : 'text-[var(--text-secondary)]'
              }`}
              title={`Dihapus permanen ${dateText(v.expiresAt)}`}
            >
              <Clock size={12} className="shrink-0" />
              <span>Sisa {timeLeft(v.expiresAt)}</span>
            </span>
            <span className="flex shrink-0 gap-1.5">
              {v.ref && (
                <Link
                  to={`/edit?src=${encodeURIComponent(v.ref)}`}
                  aria-label={`Edit ${title}`}
                  title="Edit video"
                  className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-[var(--border-strong)] text-[var(--text-primary)] hover:bg-[var(--state-hover)]"
                >
                  <Scissors size={15} />
                </Link>
              )}
              <a
                href={videoUrl(v.id)}
                download={`video-jualan-${v.id}.mp4`}
                aria-label={`Unduh ${title}`}
                className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-[var(--border-strong)] text-[var(--text-primary)] hover:bg-[var(--state-hover)]"
              >
                <Download size={15} />
              </a>
            </span>
          </div>
        )}
      </div>
    </article>
  );
}

export function VideoHistory({ state, search, onCreate }: { state: VideoHistoryState; search: string; onCreate: () => void }) {
  const { videos, hasMore, error, loadingMore, reload, loadMore } = state;
  const [openId, setOpenId] = useState<number | null>(null);
  const open = videos?.find((v) => v.id === openId);

  if (!videos) {
    if (error) {
      return (
        <div className="fx-card flex flex-col items-center gap-3 rounded-2xl px-6 py-12 text-center">
          <AlertCircle size={26} className="text-[var(--danger-fg)]" />
          <p className="text-[14px] text-[var(--text-secondary)]">{error}</p>
          <Button variant="secondary" icon={<RotateCw size={15} />} onClick={reload}>
            Coba lagi
          </Button>
        </div>
      );
    }
    return (
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4" aria-busy="true" aria-label="Memuat video">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="aspect-[4/6.4] animate-pulse rounded-2xl bg-[var(--bg-subtle)]" />
        ))}
      </div>
    );
  }

  const q = search.trim().toLowerCase();
  const shown = q ? videos.filter((v) => `${videoTitle(v)} ${v.prompt ?? ''}`.toLowerCase().includes(q)) : videos;

  if (!shown.length) {
    return (
      <div className="fx-card flex flex-col items-center justify-center rounded-2xl px-6 py-14 text-center">
        <Film size={28} strokeWidth={1.8} className="text-[var(--accent-fg)]" />
        <h2 className="mt-3 font-display text-[18px] font-bold text-[var(--text-primary)]">
          {q ? 'Tidak ada video yang cocok' : 'Belum ada video'}
        </h2>
        <p className="mt-1 max-w-[420px] text-[13.5px] font-medium leading-relaxed text-[var(--text-secondary)]">
          {q
            ? 'Coba kata kunci lain.'
            : 'Semua video yang kamu buat, termasuk lewat ChatGPT atau Claude, muncul di sini selama 72 jam.'}
        </p>
        {!q && (
          <Button className="mt-4" onClick={onCreate}>
            Mulai Buat Video
          </Button>
        )}
      </div>
    );
  }

  return (
    <>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {shown.map((v) => (
          <VideoCard key={v.id} v={v} onOpen={() => setOpenId(v.id)} />
        ))}
      </div>
      {hasMore && !q && (
        <Button variant="secondary" loading={loadingMore} onClick={loadMore} className="self-center">
          Tampilkan lebih banyak
        </Button>
      )}

      <CustomModal
        open={Boolean(open)}
        onClose={() => setOpenId(null)}
        title={open?.kind === 'edit' ? 'Hasil edit' : 'Video kamu'}
        description={
          open?.expiresAt ? `Dihapus permanen ${dateText(open.expiresAt)} (${timeLeft(open.expiresAt)} lagi). Unduh kalau masih dibutuhkan.` : undefined
        }
        maxWidth={open && open.width > open.height ? 'max-w-2xl' : 'max-w-md'}
        footer={
          open && (
            <div className="flex flex-wrap justify-end gap-2">
              {open.ref && (
                <Link
                  to={`/edit?src=${encodeURIComponent(open.ref)}`}
                  className="inline-flex h-11 items-center gap-2 rounded-full border border-[var(--border-strong)] px-5 text-[14px] font-medium text-[var(--text-primary)] hover:bg-[var(--state-hover)]"
                >
                  <Scissors size={16} /> Edit video
                </Link>
              )}
            <a
              href={videoUrl(open.id)}
              download={`video-jualan-${open.id}.mp4`}
              className="inline-flex h-11 items-center gap-2 rounded-full bg-[var(--brand-primary)] px-5 text-[14px] font-medium text-[var(--text-on-brand)] hover:bg-[var(--brand-hover)]"
            >
              <Download size={16} /> Unduh video
            </a>
            </div>
          )
        }
      >
        {open && (
          <div className="flex flex-col gap-3">
            <video
              key={open.id}
              src={videoUrl(open.id)}
              poster={videoThumbUrl(open.id)}
              controls
              autoPlay
              playsInline
              className="mx-auto max-h-[56vh] w-auto max-w-full rounded-xl bg-black"
              style={{ aspectRatio: `${open.width} / ${open.height}` }}
            />
            <p className="line-clamp-2 text-[13.5px] leading-snug text-[var(--text-secondary)]">{videoTitle(open)}</p>
          </div>
        )}
      </CustomModal>
    </>
  );
}
