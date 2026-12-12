// Dua tipe video di aplikasi: Affiliate (jualan produk) dan Bebas (drama, horor, komedi, dongeng, dll).
// Kartu pemilih tipe dipakai di halaman Mulai dan di langkah 1 wizard; GenreGrid & FreeIdeaStep khusus Video Bebas.
import type { LucideIcon } from 'lucide-react';
import { Baby, BookOpen, Check, Clapperboard, Flame, Ghost, Laugh, Lightbulb, Mountain, ShoppingBag, Sparkles, Theater } from 'lucide-react';
import { GENRE_ORDER, GENRES } from '@shared/genres';
import { MAX_IDEA_CHARS, MAX_OTHERS_CHARS } from '@shared/director';
import type { Answers, GenreId } from '@shared/types';

export type VideoKind = 'affiliate' | 'bebas';

export const VIDEO_KIND_PATH: Record<VideoKind, string> = { affiliate: '/buat', bebas: '/bebas' };

const KINDS: { id: VideoKind; icon: LucideIcon; title: string; desc: string }[] = [
  { id: 'affiliate', icon: ShoppingBag, title: 'Video Affiliate', desc: 'Jualan produk, jasa, atau aplikasi dari foto produkmu' },
  { id: 'bebas', icon: Clapperboard, title: 'Video Bebas', desc: 'Drama, horor, komedi, dongeng, edukasi, atau ide apa saja' },
];

const selectedBox = 'border-[rgba(218,220,224,0.55)] bg-[var(--state-hover)]';
const idleBox = 'border-[var(--border-default)] bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)]';
const selectedIcon = 'bg-white text-[#111111]';
const idleIcon = 'bg-[var(--state-active)] text-[var(--text-primary)]';

export function VideoKindPicker({ value, onChange }: { value: VideoKind; onChange: (k: VideoKind) => void }) {
  return (
    <div role="radiogroup" aria-label="Tipe video" className="grid grid-cols-2 gap-2.5 sm:gap-3">
      {KINDS.map(({ id, icon: Icon, title, desc }) => {
        const selected = value === id;
        return (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => !selected && onChange(id)}
            className={`relative flex min-w-0 flex-col gap-2.5 rounded-2xl border p-3.5 text-left transition-colors sm:flex-row sm:items-center sm:gap-3.5 sm:p-4 ${
              selected ? selectedBox : idleBox
            }`}
          >
            <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${selected ? selectedIcon : idleIcon}`}>
              <Icon size={20} strokeWidth={1.8} />
            </span>
            <span className="min-w-0">
              <span className="block text-[15px] font-bold leading-snug text-[var(--text-primary)] sm:pr-5">{title}</span>
              <span className="mt-0.5 block text-[12.5px] leading-snug text-[var(--text-secondary)]">{desc}</span>
            </span>
            {selected && (
              <span className="absolute right-3 top-3 flex h-5 w-5 items-center justify-center rounded-full bg-white text-[#111111]">
                <Check size={12} strokeWidth={3} />
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

const GENRE_ICONS: Record<GenreId, LucideIcon> = {
  drama: Theater,
  horor: Ghost,
  komedi: Laugh,
  dongeng: Baby,
  edukasi: BookOpen,
  motivasi: Flame,
  sinematik: Mountain,
  bebas: Lightbulb,
};

export function GenreGrid({ value, onChange }: { value?: GenreId; onChange: (g: GenreId) => void }) {
  return (
    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
      {GENRE_ORDER.map((id) => {
        const Icon = GENRE_ICONS[id];
        const selected = value === id;
        return (
          <button
            key={id}
            type="button"
            aria-pressed={selected}
            onClick={() => onChange(id)}
            className={`flex min-w-0 flex-col gap-2 rounded-xl border p-3 text-left transition-colors ${selected ? selectedBox : idleBox}`}
          >
            <span className={`flex h-9 w-9 items-center justify-center rounded-lg ${selected ? selectedIcon : idleIcon}`}>
              <Icon size={18} strokeWidth={1.8} />
            </span>
            <span>
              <span className="block text-[14px] font-bold text-[var(--text-primary)]">{GENRES[id].name}</span>
              <span className="mt-0.5 block text-[12px] leading-snug text-[var(--text-tertiary)]">{GENRES[id].desc}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

const inputClass =
  'w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 text-[14px] text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] focus:outline-none focus:shadow-[var(--focus-ring)]';

/** Langkah 1 Video Bebas: jenis cerita, ide, lalu tokoh lain & judul (boleh dilewati). */
export function FreeIdeaStep({
  answers,
  onGenre,
  onChange,
}: {
  answers: Answers;
  onGenre: (g: GenreId) => void;
  onChange: (patch: Partial<Answers>) => void;
}) {
  const genre = GENRES[answers.genre ?? 'bebas'];
  const idea = answers.story ?? '';
  return (
    <>
      <div className="flex flex-col gap-2">
        <span className="text-[14px] font-bold text-[var(--text-primary)]">Jenis videonya</span>
        <GenreGrid value={genre.id} onChange={onGenre} />
      </div>

      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor="free-idea" className="text-[14px] font-bold text-[var(--text-primary)]">
            Tulis idemu
          </label>
          {idea !== genre.example.idea && (
            <button
              type="button"
              onClick={() => onChange({ story: genre.example.idea, otherCharacters: genre.example.others ?? '', product: '' })}
              className="inline-flex items-center gap-1 text-[12.5px] font-bold text-[var(--accent-fg)] hover:underline"
            >
              <Sparkles size={13} /> Pakai contoh
            </button>
          )}
        </div>
        <textarea
          id="free-idea"
          rows={5}
          maxLength={MAX_IDEA_CHARS}
          value={idea}
          onChange={(e) => onChange({ story: e.target.value })}
          placeholder={`Contoh: ${genre.example.idea}`}
          className={`${inputClass} resize-y py-3 leading-relaxed`}
        />
        <div className="flex items-start justify-between gap-3 text-[12px] leading-snug text-[var(--text-tertiary)]">
          <span>Siapa tokohnya, apa yang terjadi, dan akhirnya bagaimana. Pakai bahasa sehari-hari saja.</span>
          <span className="shrink-0 tnum">
            {idea.length}/{MAX_IDEA_CHARS}
          </span>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="free-others" className="text-[13.5px] font-bold text-[var(--text-primary)]">
            Tokoh lain <span className="font-normal text-[var(--text-tertiary)]">· boleh kosong</span>
          </label>
          <input
            id="free-others"
            type="text"
            maxLength={MAX_OTHERS_CHARS}
            value={answers.otherCharacters ?? ''}
            onChange={(e) => onChange({ otherCharacters: e.target.value })}
            placeholder="Contoh: Ibu, 55 tahun, daster batik"
            className={`${inputClass} h-11`}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="free-title" className="text-[13.5px] font-bold text-[var(--text-primary)]">
            Judul <span className="font-normal text-[var(--text-tertiary)]">· boleh kosong</span>
          </label>
          <input
            id="free-title"
            type="text"
            maxLength={80}
            value={answers.product}
            onChange={(e) => onChange({ product: e.target.value })}
            placeholder="Diambil dari idemu"
            className={`${inputClass} h-11`}
          />
        </div>
      </div>
    </>
  );
}
