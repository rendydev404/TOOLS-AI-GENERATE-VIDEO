// Ekspor: timeline dikirim ke server (1 kredit), dirender di latar belakang, lalu hasilnya bisa ditonton & diunduh.
// Hasil juga muncul di Proyek Saya selama 72 jam, jadi dialog boleh ditutup saat render berjalan.
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, CheckCircle2, Download, Loader2, X } from 'lucide-react';
import { ApiError, useCreditUpdater, useSession } from '@/lib/session';
import { videoUrl } from '@/lib/videos';
import { renderStatus, startRender } from '@/lib/editor/api';
import { dims, formatTime, toSpec, totalDuration, type Draft } from '@/lib/editor/model';

type Step = { s: 'setup' } | { s: 'rendering'; videoId: string; text: string } | { s: 'done'; id: number } | { s: 'error'; msg: string; noCredits?: boolean };

export function ExportDialog({ draft, onResolution, onClose }: { draft: Draft; onResolution: (r: 720 | 1080) => void; onClose: () => void }) {
  const { user } = useSession();
  const updateCredits = useCreditUpdater();
  const [step, setStep] = useState<Step>({ s: 'setup' });
  const [sending, setSending] = useState(false);
  const alive = useRef(true);
  const balance = user?.credits.video ?? 0;
  const total = totalDuration(draft);
  const [w, h] = dims(draft.aspect, draft.resolution);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const videoId = step.s === 'rendering' ? step.videoId : null;
  useEffect(() => {
    if (!videoId) return;
    const ctrl = new AbortController();
    let timer = 0;
    const poll = async () => {
      try {
        const st = await renderStatus(videoId, ctrl.signal);
        if (!alive.current) return;
        if (st.state === 'done' && st.id) setStep({ s: 'done', id: st.id });
        else if (st.state === 'failed') setStep({ s: 'error', msg: st.error || 'Render gagal. Kredit dikembalikan.' });
        else {
          setStep((cur) => (cur.s === 'rendering' ? { ...cur, text: st.progress || cur.text } : cur));
          timer = window.setTimeout(poll, 2000);
        }
      } catch (e) {
        if (e instanceof DOMException) return;
        timer = window.setTimeout(poll, 4000);
      }
    };
    timer = window.setTimeout(poll, 1500);
    return () => {
      ctrl.abort();
      window.clearTimeout(timer);
    };
  }, [videoId]);

  const start = async () => {
    setSending(true);
    try {
      const r = await startRender(toSpec(draft));
      updateCredits(r.credits);
      setStep({ s: 'rendering', videoId: r.videoId, text: 'Menunggu giliran render…' });
    } catch (e) {
      const err = e instanceof ApiError ? e : null;
      setStep({ s: 'error', msg: err?.message ?? 'Ekspor gagal. Coba lagi.', noCredits: err?.code === 'no_credits' });
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label="Ekspor video">
      <div className="w-full max-w-[440px] rounded-t-3xl bg-[#1b1c1e] p-5 pb-[max(20px,env(safe-area-inset-bottom))] shadow-2xl sm:rounded-3xl">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-[18px] font-medium text-white">
            {step.s === 'done' ? 'Video siap!' : step.s === 'rendering' ? 'Sedang diekspor' : 'Ekspor video'}
          </h2>
          <button type="button" aria-label="Tutup" onClick={onClose} className="flex h-9 w-9 items-center justify-center rounded-full text-white/70 hover:bg-white/10">
            <X size={18} />
          </button>
        </div>

        {step.s === 'setup' && (
          <div className="flex flex-col gap-4">
            <div>
              <div className="mb-2 text-[13px] text-white/60">Resolusi</div>
              <div className="grid grid-cols-2 gap-2">
                {([720, 1080] as const).map((r) => (
                  <button
                    key={r}
                    type="button"
                    aria-pressed={draft.resolution === r}
                    onClick={() => onResolution(r)}
                    className={`rounded-2xl px-3 py-3 text-left ${draft.resolution === r ? 'bg-white text-black' : 'bg-white/[0.07] text-white hover:bg-white/[0.12]'}`}
                  >
                    <div className="text-[15px] font-medium">{r}p</div>
                    <div className={`text-[12px] ${draft.resolution === r ? 'text-black/60' : 'text-white/50'}`}>{r === 720 ? 'Lebih cepat, ringan dikirim' : 'Lebih tajam (HD)'}</div>
                  </button>
                ))}
              </div>
            </div>
            <div className="rounded-2xl bg-white/[0.05] px-4 py-3 text-[13.5px] leading-relaxed text-white/75">
              Durasi <b className="font-medium text-white">{formatTime(total)}</b> · {w}×{h} · {draft.aspect}
              <br />
              Biaya <b className="font-medium text-white">1 kredit</b> · saldo kamu {balance} kredit. Kalau gagal, kredit dikembalikan.
            </div>
            {balance < 1 ? (
              <Link to="/kredit" className="flex h-12 items-center justify-center rounded-full bg-white text-[15px] font-medium text-black hover:bg-white/85">
                Beli kredit dulu
              </Link>
            ) : (
              <button
                type="button"
                disabled={sending}
                onClick={() => void start()}
                className="flex h-12 items-center justify-center gap-2 rounded-full bg-white text-[15px] font-medium text-black hover:bg-white/85 disabled:opacity-60"
              >
                {sending && <Loader2 size={17} className="animate-spin" />} Ekspor sekarang
              </button>
            )}
          </div>
        )}

        {step.s === 'rendering' && (
          <div className="flex flex-col items-center gap-3 py-6 text-center">
            <Loader2 size={34} className="animate-spin text-white" />
            <div className="text-[15px] text-white">{step.text}</div>
            <p className="max-w-[320px] text-[12.5px] leading-relaxed text-white/50">
              Biasanya selesai dalam 1 menit. Boleh ditutup, hasilnya tetap muncul di Proyek Saya.
            </p>
          </div>
        )}

        {step.s === 'done' && (
          <div className="flex flex-col gap-3">
            <video
              src={videoUrl(step.id)}
              controls
              autoPlay
              playsInline
              className="mx-auto max-h-[52vh] w-auto max-w-full rounded-2xl bg-black"
              style={{ aspectRatio: `${w} / ${h}` }}
            />
            <div className="flex items-center gap-2 text-[13px] text-[#6dd58c]">
              <CheckCircle2 size={16} /> Tersimpan di Proyek Saya selama 72 jam. Unduh supaya tidak hilang.
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Link to="/proyek" className="flex h-11 items-center justify-center rounded-full border border-white/25 text-[14px] font-medium text-white hover:bg-white/[0.06]">
                Proyek Saya
              </Link>
              <a
                href={videoUrl(step.id)}
                download={`video-jualan-edit-${step.id}.mp4`}
                className="flex h-11 items-center justify-center gap-2 rounded-full bg-white text-[14px] font-medium text-black hover:bg-white/85"
              >
                <Download size={16} /> Unduh
              </a>
            </div>
          </div>
        )}

        {step.s === 'error' && (
          <div className="flex flex-col gap-4">
            <div className="flex gap-2.5 rounded-2xl bg-[rgba(242,139,130,0.12)] px-4 py-3 text-[13.5px] leading-relaxed text-[#f28b82]">
              <AlertCircle size={18} className="mt-0.5 shrink-0" />
              {step.msg}
            </div>
            {step.noCredits ? (
              <Link to="/kredit" className="flex h-12 items-center justify-center rounded-full bg-white text-[15px] font-medium text-black">
                Beli kredit
              </Link>
            ) : (
              <button type="button" onClick={() => setStep({ s: 'setup' })} className="flex h-12 items-center justify-center rounded-full bg-white text-[15px] font-medium text-black hover:bg-white/85">
                Coba lagi
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
