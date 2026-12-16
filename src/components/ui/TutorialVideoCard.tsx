import { useState } from 'react';
import { ChevronDown, PlayCircle } from 'lucide-react';

// Video yang sama dengan di landing page (public/lp), satu salinan untuk keduanya. preload="none": tidak ada byte
// video yang diunduh sebelum tombol putar diklik, hanya poster ±34 KB.
const VIDEO_SRC = `${import.meta.env.BASE_URL}lp/tutorial-lengkap.mp4`;
const POSTER_SRC = `${import.meta.env.BASE_URL}lp/tutorial-lengkap-poster.webp`;
const HIDE_KEY = 'ugc.tutorialHidden';

function readHidden(): boolean {
  try {
    return localStorage.getItem(HIDE_KEY) === '1';
  } catch {
    return false;
  }
}

/** Kartu "Bingung cara pakainya?" dengan video tutorial lengkap (±2 menit). Bisa diciutkan; pilihannya diingat. */
export function TutorialVideoCard() {
  const [hidden, setHidden] = useState(readHidden);

  const toggle = () => {
    const next = !hidden;
    setHidden(next);
    try {
      localStorage.setItem(HIDE_KEY, next ? '1' : '0');
    } catch {
      /* mode privat: abaikan */
    }
  };

  return (
    <section className="fx-card rounded-2xl p-5" aria-labelledby="tutorial-title">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="tutorial-title" className="font-display text-[18px] font-medium text-[var(--text-primary)]">
            Bingung cara pakainya?
          </h2>
          <p className="mt-0.5 text-[13.5px] text-[var(--text-secondary)]">
            {hidden
              ? 'Tonton tutorial 2 menit: dari isi nama produk, edit, sampai pakai lewat ChatGPT atau Claude.'
              : 'Tonton dulu 2 menit ini: isi data produk, pilih gaya dan avatar, Generate, edit gratis di editor, lalu bonus bikin video langsung dari ChatGPT atau Claude.'}
          </p>
        </div>
        <button
          type="button"
          onClick={toggle}
          aria-expanded={!hidden}
          aria-label={hidden ? 'Tonton video tutorial' : 'Sembunyikan video tutorial'}
          className="fx-btn inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl border border-[var(--border-soft)] px-2.5 text-[13px] font-medium text-[var(--text-primary)] sm:px-3"
        >
          {hidden ? (
            <>
              <PlayCircle size={15} strokeWidth={2} />
              <span>Tonton</span>
            </>
          ) : (
            <>
              <span className="hidden sm:inline">Sembunyikan</span>
              <ChevronDown size={15} strokeWidth={2} className="rotate-180" />
            </>
          )}
        </button>
      </div>

      {!hidden && (
        <div className="mt-4 overflow-hidden rounded-xl border border-[var(--border-soft)] bg-black">
          <video
            src={VIDEO_SRC}
            poster={POSTER_SRC}
            controls
            playsInline
            preload="none"
            className="block aspect-video w-full"
            aria-label="Tutorial 2 menit membuat, mengedit, dan memakai Video Jualan lewat ChatGPT atau Claude"
          />
        </div>
      )}
    </section>
  );
}
