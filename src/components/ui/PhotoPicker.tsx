import { useRef, useState } from 'react';
import { ImagePlus, Loader2, RefreshCw, Trash2 } from 'lucide-react';
import { deletePhoto, savePhoto, usePhotoUrl } from '@/lib/photos';

/** Kotak unggah satu foto: kosong = tombol besar, terisi = pratinjau + Ganti/Hapus. Foto disimpan di browser ini. */
export function PhotoPicker({
  photoId,
  onChange,
  emptyTitle,
  emptyHint,
  portrait = false,
  savedHint = 'Nanti diunggah lagi di Google Flow. Ada tombol unduhnya di panduan.',
  onError,
}: {
  photoId?: string;
  onChange: (id: string | undefined) => void;
  emptyTitle: string;
  emptyHint: string;
  portrait?: boolean;
  /** Keterangan di bawah "Foto tersimpan". */
  savedHint?: string;
  onError?: (msg: string) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const url = usePhotoUrl(photoId);

  const pick = () => inputRef.current?.click();
  const onFile = async (file?: File) => {
    if (!file) return;
    setBusy(true);
    try {
      const id = await savePhoto(file);
      if (photoId) void deletePhoto(photoId);
      onChange(id);
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'Foto gagal disimpan.');
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const input = (
    <input
      ref={inputRef}
      type="file"
      accept="image/*"
      className="hidden"
      onChange={(e) => onFile(e.target.files?.[0])}
    />
  );

  if (photoId && url !== null) {
    return (
      <div className="flex items-center gap-3.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-2.5">
        {input}
        <div
          className={`shrink-0 overflow-hidden rounded-lg bg-[var(--bg-subtle)] ${portrait ? 'h-24 w-[72px]' : 'h-20 w-20'}`}
        >
          {url ? <img src={url} alt="" className="h-full w-full object-cover" /> : null}
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-[13.5px] font-bold text-[var(--text-primary)]">Foto tersimpan</div>
          <p className="mt-0.5 text-[12px] leading-snug text-[var(--text-secondary)]">
            {savedHint}
          </p>
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              onClick={pick}
              disabled={busy}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] px-3 text-[12.5px] font-bold text-[var(--text-primary)] hover:bg-[var(--state-hover)]"
            >
              {busy ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
              Ganti
            </button>
            <button
              type="button"
              onClick={() => {
                void deletePhoto(photoId);
                onChange(undefined);
              }}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12.5px] font-bold text-[var(--text-secondary)] hover:bg-[var(--state-hover)]"
            >
              <Trash2 size={13} />
              Hapus
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={pick}
      disabled={busy}
      className="flex w-full items-center gap-3.5 rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)] p-3.5 text-left transition-colors hover:bg-[var(--state-hover)]"
    >
      {input}
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-[var(--bg-subtle)] text-[var(--text-primary)]">
        {busy ? <Loader2 size={18} className="animate-spin" /> : <ImagePlus size={18} strokeWidth={2} />}
      </span>
      <span className="min-w-0">
        <span className="block text-[14px] font-bold text-[var(--text-primary)]">{emptyTitle}</span>
        <span className="mt-0.5 block text-[12.5px] leading-snug text-[var(--text-secondary)]">{emptyHint}</span>
      </span>
    </button>
  );
}
