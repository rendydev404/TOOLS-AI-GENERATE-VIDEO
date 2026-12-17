import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  ChevronDown,
  Download,
  Film,
  ImagePlus,
  Loader2,
  Move3d,
  Sparkles,
  Upload,
  Video,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { AppShell } from '@/components/layout/AppShell';
import { Button, SegmentedControl, Tag } from '@/components/ui/Primitives';
import { useApp } from '@/context/AppContext';
import { useCreditUpdater, useSession } from '@/lib/session';
import {
  downloadVideoBlob,
  submitMotionJob,
  waitForVideoJob,
  withBusyRetry,
  type MotionRequest,
} from '@/lib/generate';

const MODELS: Array<{ id: NonNullable<MotionRequest['modelId']>; label: string; desc: string }> = [
  { id: 'weavy_kling_26_std', label: 'Kling 2.6 Standard', desc: 'Cepat & hemat kredit' },
  { id: 'weavy_kling_26_pro', label: 'Kling 2.6 Pro', desc: 'Detail gerakan lebih halus' },
  { id: 'weavy_kling_30_std', label: 'Kling 3.0 Standard', desc: 'Generasi terbaru seimbang' },
  { id: 'weavy_kling_30_pro', label: 'Kling 3.0 Pro', desc: 'Kualitas sinematik tertinggi' },
];

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Gagal membaca file.'));
    reader.readAsDataURL(file);
  });
}

export function MotionControlPage() {
  const { pushToast } = useApp();
  const { user } = useSession();
  const updateCredits = useCreditUpdater();

  const [imageData, setImageData] = useState('');
  const [imagePreview, setImagePreview] = useState('');
  const [videoInput, setVideoInput] = useState('');
  const [videoName, setVideoName] = useState('');
  const [videoPreviewUrl, setVideoPreviewUrl] = useState('');
  const [prompt, setPrompt] = useState('');
  const [modelId, setModelId] = useState<NonNullable<MotionRequest['modelId']>>('weavy_kling_26_std');
  const [modelOpen, setModelOpen] = useState(false);
  const [orientation, setOrientation] = useState<'video' | 'image'>('video');
  const [keepSound, setKeepSound] = useState(true);

  const [busy, setBusy] = useState(false);
  const [statusText, setStatusText] = useState('');
  const [resultUrl, setResultUrl] = useState('');
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (resultUrl) URL.revokeObjectURL(resultUrl);
    };
  }, [resultUrl]);

  const handleImageFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 4.5 * 1024 * 1024) {
      pushToast('Ukuran foto maksimal 4.5 MB.', 'danger');
      return;
    }
    const url = await readFileAsDataUrl(file);
    setImageData(url);
    setImagePreview(url);
  };

  const handleVideoFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) {
      pushToast('Ukuran video referensi maksimal 20 MB.', 'danger');
      return;
    }
    const url = await readFileAsDataUrl(file);
    setVideoInput(url);
    setVideoName(file.name);
    setVideoPreviewUrl(url);
  };

  const handleGenerate = async () => {
    if (!imageData.trim()) {
      pushToast('Unggah foto karakter atau produk terlebih dahulu.', 'danger');
      return;
    }
    if (!videoInput.trim()) {
      pushToast('Unggah video referensi gerakan atau masukkan URL video MP4.', 'danger');
      return;
    }
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;

    setBusy(true);
    setStatusText('Mengirim ke mesin Josji…');
    if (resultUrl) {
      URL.revokeObjectURL(resultUrl);
      setResultUrl('');
    }

    try {
      const sub = await withBusyRetry(
        () =>
          submitMotionJob({
            image: imageData.trim(),
            video: videoInput.trim(),
            prompt: prompt.trim(),
            modelId,
            keepOriginalSound: keepSound,
            characterOrientation: orientation,
            title: prompt.trim().slice(0, 80) || 'Motion Control',
          }),
        {
          signal: ac.signal,
          onWait: (m) => setStatusText(m),
        }
      );
      if (sub.credits) updateCredits(sub.credits);

      await waitForVideoJob(sub.engine, sub.jobId, {
        signal: ac.signal,
        onUpdate: (st) => {
          if (st.progress) setStatusText(st.progress);
        },
      });

      setStatusText('Mengunduh hasil video…');
      const blob = await downloadVideoBlob(sub.engine, sub.jobId, ac.signal);
      const objectUrl = URL.createObjectURL(blob);
      setResultUrl(objectUrl);
      setStatusText('');
      pushToast('Video Motion Control selesai dibuat dan tersimpan di Proyek Saya.', 'success');
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        pushToast(err instanceof Error ? err.message : 'Gagal membuat video Motion Control.', 'danger');
      }
      setStatusText('');
    } finally {
      setBusy(false);
    }
  };

  const selectedModel = MODELS.find((m) => m.id === modelId) ?? MODELS[0];

  return (
    <AppShell
      breadcrumbs={[{ label: 'Motion Control' }]}
      actions={<Tag tone="neutral">{user?.credits.video ?? 0} kredit</Tag>}
    >
      <div className="mx-auto grid max-w-5xl gap-6 px-4 pb-16 pt-2 lg:grid-cols-12">
        <div className="space-y-5 lg:col-span-7">
          <div className="rounded-3xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-5">
            <div className="mb-3 flex items-center gap-2 text-[14px] font-medium text-[var(--text-primary)]">
              <ImagePlus size={16} />
              <span>1. Foto Karakter / Produk</span>
            </div>
            <label className="flex cursor-pointer flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--border-default)] bg-[var(--bg-muted)] p-5 text-center transition-colors hover:bg-[var(--state-hover)]">
              <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={handleImageFile} />
              {imagePreview ? (
                <img src={imagePreview} alt="Pratinjau foto" className="max-h-52 rounded-xl object-contain" />
              ) : (
                <>
                  <Upload size={22} className="mb-2 text-[var(--text-secondary)]" />
                  <div className="text-[13.5px] font-medium text-[var(--text-primary)]">Pilih foto JPG, PNG, atau WEBP</div>
                  <div className="mt-0.5 text-[12px] text-[var(--text-tertiary)]">Maksimal 4.5 MB</div>
                </>
              )}
            </label>
          </div>

          <div className="rounded-3xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-5">
            <div className="mb-3 flex items-center gap-2 text-[14px] font-medium text-[var(--text-primary)]">
              <Film size={16} />
              <span>2. Video Referensi Gerakan</span>
            </div>
            <label className="flex cursor-pointer flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--border-default)] bg-[var(--bg-muted)] p-5 text-center transition-colors hover:bg-[var(--state-hover)]">
              <input type="file" accept="video/mp4,video/quicktime,video/webm" className="hidden" onChange={handleVideoFile} />
              <Video size={22} className="mb-2 text-[var(--text-secondary)]" />
              <div className="text-[13.5px] font-medium text-[var(--text-primary)]">
                {videoName ? videoName : 'Pilih video referensi MP4 / MOV / WEBM'}
              </div>
              <div className="mt-0.5 text-[12px] text-[var(--text-tertiary)]">Maksimal 20 MB, atau tempel URL MP4 di bawah</div>
            </label>
            <input
              type="url"
              placeholder="Atau tempel URL video MP4 publik (https://...)"
              value={videoInput.startsWith('data:') ? '' : videoInput}
              onChange={(e) => {
                setVideoInput(e.target.value);
                setVideoName('');
                setVideoPreviewUrl(e.target.value);
              }}
              className="mt-3 h-10 w-full rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] px-3 text-[13.5px] text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
            />
          </div>

          <div className="rounded-3xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-5 space-y-4">
            <div className="flex items-center gap-2 text-[14px] font-medium text-[var(--text-primary)]">
              <Move3d size={16} />
              <span>3. Pengaturan & Prompt</span>
            </div>

            <textarea
              rows={3}
              maxLength={1000}
              placeholder="Prompt opsional (mis. pencahayaan studio hangat, latar belakang minimalis)..."
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              className="w-full rounded-2xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-3.5 text-[13.5px] text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
            />

            <div className="relative">
              <div className="mb-1.5 text-[12.5px] text-[var(--text-secondary)]">Model Kling</div>
              <button
                type="button"
                onClick={() => setModelOpen((o) => !o)}
                className="flex h-10 w-full items-center justify-between rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] px-3 text-[13.5px] text-[var(--text-primary)] hover:bg-[var(--state-hover)]"
              >
                <span>
                  {selectedModel.label} <span className="text-[12px] text-[var(--text-tertiary)]">· {selectedModel.desc}</span>
                </span>
                <ChevronDown size={16} className="text-[var(--text-secondary)]" />
              </button>
              {modelOpen && (
                <div className="absolute z-20 mt-1.5 w-full rounded-xl border border-[var(--border-default)] bg-[var(--bg-elevated)] p-1.5 shadow-lg">
                  {MODELS.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        setModelId(m.id);
                        setModelOpen(false);
                      }}
                      className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-[13px] ${
                        modelId === m.id
                          ? 'bg-[var(--bg-muted)] font-medium text-[var(--text-primary)]'
                          : 'text-[var(--text-secondary)] hover:bg-[var(--state-hover)]'
                      }`}
                    >
                      <span>{m.label}</span>
                      <span className="text-[11.5px] text-[var(--text-tertiary)]">{m.desc}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="mb-1 text-[12px] text-[var(--text-secondary)]">Orientasi Karakter</div>
                <SegmentedControl
                  value={orientation}
                  onChange={(v) => setOrientation(v === 'image' ? 'image' : 'video')}
                  items={[
                    { value: 'video', label: 'Ikuti Video' },
                    { value: 'image', label: 'Ikuti Foto' },
                  ]}
                />
              </div>

              <button
                type="button"
                onClick={() => setKeepSound((s) => !s)}
                className="flex h-10 items-center gap-2 rounded-xl border border-[var(--border-default)] px-3.5 text-[13px] text-[var(--text-primary)] hover:bg-[var(--state-hover)]"
              >
                {keepSound ? <Volume2 size={15} /> : <VolumeX size={15} />}
                <span>{keepSound ? 'Suara Asli: Aktif' : 'Suara Asli: Mati'}</span>
              </button>
            </div>

            <Button
              variant="primary"
              fullWidth
              loading={busy}
              icon={!busy ? <Sparkles size={16} /> : undefined}
              onClick={() => void handleGenerate()}
              disabled={busy}
            >
              {busy ? statusText || 'Memproses…' : 'Generate Motion Control (1 kredit)'}
            </Button>
          </div>
        </div>

        <div className="lg:col-span-5">
          <div className="sticky top-6 rounded-3xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-5">
            <div className="mb-3 text-[14px] font-medium text-[var(--text-primary)]">Pratinjau & Hasil</div>
            {resultUrl ? (
              <div className="space-y-3">
                <video src={resultUrl} controls playsInline className="w-full rounded-2xl bg-black" />
                <a
                  href={resultUrl}
                  download="motion-control.mp4"
                  className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-4 text-[13.5px] font-medium text-white"
                >
                  <Download size={16} />
                  Unduh Video MP4
                </a>
              </div>
            ) : busy ? (
              <div className="flex aspect-[9/16] max-h-[420px] flex-col items-center justify-center rounded-2xl bg-[var(--bg-muted)] p-6 text-center">
                <Loader2 size={28} className="mb-3 animate-spin text-[var(--text-secondary)]" />
                <div className="text-[13.5px] font-medium text-[var(--text-primary)]">{statusText || 'Sedang memproses…'}</div>
                <div className="mt-1 text-[12px] text-[var(--text-tertiary)]">Biasanya selesai dalam 1–3 menit.</div>
              </div>
            ) : videoPreviewUrl ? (
              <div className="space-y-2">
                <div className="text-[12px] text-[var(--text-secondary)]">Video Referensi Gerakan</div>
                <video src={videoPreviewUrl} controls muted playsInline className="w-full rounded-2xl bg-black" />
              </div>
            ) : (
              <div className="flex aspect-[9/16] max-h-[420px] flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--border-default)] bg-[var(--bg-muted)] p-6 text-center">
                <Move3d size={28} className="mb-2 text-[var(--text-tertiary)]" />
                <div className="text-[13px] text-[var(--text-secondary)]">Hasil video Motion Control akan tampil di sini.</div>
              </div>
            )}
          </div>
        </div>
      </div>
    </AppShell>
  );
}
