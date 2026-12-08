// Try-On Haul: daftar produk ke-2 sampai ke-4. Produk ke-1 adalah produk yang diisi di atasnya (nama + foto).
import { Plus, Trash2 } from 'lucide-react';
import { MAX_TRYON_EXTRAS, WEAR_SLOT_ORDER, WEAR_SLOTS } from '@shared/director';
import type { TryOnItem, WearSlot } from '@shared/types';
import { CustomSelect } from '@/components/ui/CustomControls';
import { PhotoPicker } from '@/components/ui/PhotoPicker';
import { deletePhoto } from '@/lib/photos';

const SLOT_OPTIONS = WEAR_SLOT_ORDER.map((id) => ({ value: id, label: WEAR_SLOTS[id].label }));

const inputCls =
  'h-11 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 text-[14px] font-medium text-[var(--text-primary)] placeholder:font-normal placeholder:text-[var(--text-tertiary)] focus:outline-none focus:shadow-[var(--focus-ring)]';

export function TryOnItemsEditor({
  items,
  onChange,
  onError,
}: {
  items: TryOnItem[];
  onChange: (next: TryOnItem[]) => void;
  onError?: (msg: string) => void;
}) {
  const update = (i: number, patch: Partial<TryOnItem>) => onChange(items.map((it, j) => (j === i ? { ...it, ...patch } : it)));
  const remove = (i: number) => {
    const photo = items[i]?.photoId;
    if (photo) void deletePhoto(photo);
    onChange(items.filter((_, j) => j !== i));
  };
  const canAdd = items.length < MAX_TRYON_EXTRAS;

  return (
    <div className="flex flex-col gap-3">
      <p className="text-[12.5px] leading-snug text-[var(--text-secondary)]">
        Produk 1 adalah produk yang kamu isi di atas. Tambah 1–{MAX_TRYON_EXTRAS} produk lagi. Setiap produk dicoba bergantian dengan
        transisi ganti baju.
      </p>

      {items.map((it, i) => {
        const n = i + 2;
        return (
          <div key={i} className="flex flex-col gap-2.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13.5px] font-bold text-[var(--text-primary)]">Produk {n}</span>
              <button
                type="button"
                onClick={() => remove(i)}
                aria-label={`Hapus produk ${n}`}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12.5px] font-bold text-[var(--text-secondary)] hover:bg-[var(--state-hover)]"
              >
                <Trash2 size={13} />
                Hapus
              </button>
            </div>
            <input
              type="text"
              value={it.product}
              maxLength={120}
              onChange={(e) => update(i, { product: e.target.value })}
              placeholder="Nama produk, mis. Celana Kulot Linen"
              className={inputCls}
            />
            <div className="grid gap-2.5 sm:grid-cols-2">
              <CustomSelect<WearSlot>
                value={it.wearSlot}
                options={SLOT_OPTIONS}
                onChange={(slot) => update(i, { wearSlot: slot })}
              />
              <input
                type="text"
                value={it.note ?? ''}
                maxLength={80}
                onChange={(e) => update(i, { note: e.target.value })}
                placeholder="Kelebihan singkat (opsional)"
                className={inputCls}
              />
            </div>
            <PhotoPicker
              photoId={it.photoId}
              onChange={(id) => update(i, { photoId: id })}
              emptyTitle={`Unggah foto produk ${n}`}
              emptyHint="Tampak depan, terang, latar polos. Supaya produk di video sama persis."
              onError={onError}
            />
          </div>
        );
      })}

      {canAdd && (
        <button
          type="button"
          onClick={() => onChange([...items, { product: '', wearSlot: 'bawahan' }])}
          className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-dashed border-[var(--border-strong)] text-[13.5px] font-bold text-[var(--text-primary)] hover:bg-[var(--state-hover)]"
        >
          <Plus size={15} strokeWidth={2.2} />
          Tambah produk ke-{items.length + 2}
        </button>
      )}
    </div>
  );
}
