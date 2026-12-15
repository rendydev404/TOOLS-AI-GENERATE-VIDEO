// Draf editor yang tersimpan di browser ini, ditampilkan di Proyek Saya supaya bisa dilanjutkan.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Film, Scissors, X } from 'lucide-react';
import { useSession } from '@/lib/session';
import { mediaThumb } from '@/lib/editor/api';
import { deleteDraft, formatTime, loadDrafts, totalDuration } from '@/lib/editor/model';

const when = (ms: number) => new Date(ms).toLocaleString('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export function DraftStrip() {
  const { user } = useSession();
  const userId = user?.id ?? 0;
  const [drafts, setDrafts] = useState(() => loadDrafts(userId).filter((d) => d.clips.length));
  if (!drafts.length) return null;
  return (
    <section aria-label="Draf edit">
      <div className="mb-2.5 flex items-center gap-2 text-[14px] font-medium text-[var(--text-primary)]">
        <Scissors size={15} /> Lanjutkan edit
      </div>
      <div className="-mx-1 flex gap-3 overflow-x-auto px-1 pb-1">
        {drafts.map((d) => {
          const first = d.media[d.clips[0].source];
          const thumb = first ? mediaThumb(first) : null;
          return (
            <div key={d.id} className="fx-card relative flex w-[150px] shrink-0 flex-col overflow-hidden rounded-2xl">
              <Link to={`/edit/${d.id}`} className="flex flex-col">
                <span className="flex aspect-[4/5] items-center justify-center overflow-hidden bg-[#0b0b0c]">
                  {thumb ? <img src={thumb} alt="" loading="lazy" className="h-full w-full object-cover" /> : <Film size={22} className="text-[var(--text-tertiary)]" />}
                </span>
                <span className="px-2.5 pb-2.5 pt-2">
                  <span className="block truncate text-[13px] font-medium text-[var(--text-primary)]">{d.title || 'Draf tanpa judul'}</span>
                  <span className="block truncate text-[11.5px] text-[var(--text-tertiary)]">
                    {formatTime(totalDuration(d))} · {when(d.updatedAt)}
                  </span>
                </span>
              </Link>
              <button
                type="button"
                aria-label={`Hapus draf ${d.title || ''}`}
                onClick={() => {
                  deleteDraft(userId, d.id);
                  setDrafts((x) => x.filter((y) => y.id !== d.id));
                }}
                className="absolute right-1.5 top-1.5 flex h-7 w-7 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80"
              >
                <X size={14} />
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
}
