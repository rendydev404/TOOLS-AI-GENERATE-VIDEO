import { Download } from 'lucide-react';
import { downloadPhoto, photoFileName, usePhotoUrl } from '@/lib/photos';

function PhotoTile({ id, label, fileLabel }: { id?: string; label: string; fileLabel: string }) {
  const url = usePhotoUrl(id);
  return (
    <div className="flex w-[132px] flex-col gap-2">
      <div className="relative aspect-[3/4] overflow-hidden rounded-xl border border-[var(--border-strong)] bg-[var(--bg-subtle)]">
        {url ? (
          <img src={url} alt={label} className="h-full w-full object-cover" />
        ) : (
          <div className="flex h-full items-center justify-center p-3 text-center text-[11.5px] leading-snug text-[var(--text-tertiary)]">
            {url === undefined ? '' : 'Foto ada di perangkat tempat proyek dibuat. Pakai foto aslinya dari galeri.'}
          </div>
        )}
        <span className="absolute left-2 top-2 rounded-full bg-black/60 px-2 py-0.5 text-[11px] font-bold text-white">
          {label}
        </span>
      </div>
      {url && (
        <button
          type="button"
          onClick={() => downloadPhoto(url, photoFileName(fileLabel))}
          className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-[var(--border-strong)] text-[12.5px] font-bold text-[var(--text-primary)] hover:bg-[var(--state-hover)]"
        >
          <Download size={14} />
          Unduh
        </button>
      )}
    </div>
  );
}

/** Foto yang diunggah di wizard, ditampilkan di langkah "Unggah foto" supaya file yang sama dipakai di Google Flow. */
export function StepPhotos({
  kinds,
  avatarPhotoId,
  productPhotoId,
  productName,
}: {
  kinds: Array<'avatar' | 'product'>;
  avatarPhotoId?: string;
  productPhotoId?: string;
  productName: string;
}) {
  const shown = kinds.filter((k) => (k === 'avatar' ? avatarPhotoId : productPhotoId));
  if (shown.length === 0) return null;
  return (
    <div className="rounded-2xl bg-[var(--bg-subtle)] p-4">
      <div className="mb-3 text-[13px] font-bold text-[var(--text-primary)]">
        {shown.length === 2 ? 'Ini 2 foto yang diunggah:' : 'Ini foto yang diunggah:'}
      </div>
      <div className="flex flex-wrap gap-3">
        {shown.map((k) =>
          k === 'avatar' ? (
            <PhotoTile key={k} id={avatarPhotoId} label="Foto avatar" fileLabel="foto-avatar" />
          ) : (
            <PhotoTile key={k} id={productPhotoId} label="Foto produk" fileLabel={`foto-produk-${productName}`} />
          )
        )}
      </div>
    </div>
  );
}
