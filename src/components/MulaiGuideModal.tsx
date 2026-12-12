// Pop-up panduan alur di halaman Mulai. Muncul otomatis sekali; "Jangan tampilkan lagi" menyembunyikannya
// untuk seterusnya, dan tombol "Panduan" di halaman Mulai bisa membukanya lagi kapan saja.
import { useState } from 'react';
import { Clapperboard, ImagePlus, PenLine, Shapes, UserRound } from 'lucide-react';
import { CustomModal } from '@/components/ui/CustomControls';
import { Button } from '@/components/ui/Primitives';

const HIDE_KEY = 'ugc-guide-mulai-hidden';

export function isMulaiGuideHidden(): boolean {
  try {
    return localStorage.getItem(HIDE_KEY) === '1';
  } catch {
    return false;
  }
}

function setMulaiGuideHidden(hidden: boolean) {
  try {
    if (hidden) localStorage.setItem(HIDE_KEY, '1');
    else localStorage.removeItem(HIDE_KEY);
  } catch {
    /* abaikan */
  }
}

const SLIDES = [
  {
    icon: Shapes,
    title: '1. Pilih tipe videonya',
    body: 'Video Affiliate untuk jualan produk, jasa, atau aplikasi. Video Bebas untuk drama, horor, komedi, dongeng, edukasi, atau ide apa saja, cukup tulis ceritanya.',
    note: 'Langkah berikutnya menjelaskan alur Video Affiliate.',
  },
  {
    icon: UserRound,
    title: '2. Pilih atau buat avatar',
    body: 'Avatar adalah orang yang tampil di video. Pilih dari 10 avatar siap pakai (cewek atau cowok), buat avatar baru dengan AI, atau unggah fotomu sendiri.',
    note: 'Wajah avatar dipakai sama persis di semua adegan.',
  },
  {
    icon: ImagePlus,
    title: '3. Mau foto atau video?',
    body: 'Pilih Generate Foto kalau mau foto produk yang lebih bagus ala studio. Pilih Generate Video kalau mau langsung bikin video jualan dengan avatar tadi.',
    note: 'Foto produk bisa dipakai lagi sebagai bahan video.',
  },
  {
    icon: PenLine,
    title: '4. Naskah: otomatis atau tulis sendiri',
    body: 'Biarkan sistem menuliskan naskah yang diucapkan avatar, atau tulis kalimatmu sendiri untuk tiap adegan.',
    note: 'Naskah sendiri dipakai apa adanya.',
  },
  {
    icon: Clapperboard,
    title: '5. Generate, lalu unduh',
    body: 'Sistem membuat gambar bahan dan video per adegan. Tinggal unduh hasilnya, lalu gabungkan di CapCut atau editor favoritmu.',
    note: 'Kalau generate gagal, kreditnya dikembalikan otomatis.',
  },
];

export function MulaiGuideModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [i, setI] = useState(0);
  const [dontShow, setDontShow] = useState(isMulaiGuideHidden);
  const slide = SLIDES[i];
  const Icon = slide.icon;
  const last = i === SLIDES.length - 1;

  const close = () => {
    setMulaiGuideHidden(dontShow);
    setI(0);
    onClose();
  };

  return (
    <CustomModal
      open={open}
      onClose={close}
      title="Cara pakai Video Jualan"
      description={`Langkah ${i + 1} dari ${SLIDES.length}`}
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-3">
          <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] text-[var(--text-secondary)]">
            <input
              type="checkbox"
              checked={dontShow}
              onChange={(e) => setDontShow(e.target.checked)}
              className="h-4 w-4 accent-[var(--accent)]"
            />
            Jangan tampilkan lagi
          </label>
          <div className="flex gap-2">
            {i > 0 && (
              <Button variant="secondary" size="md" onClick={() => setI(i - 1)}>
                Kembali
              </Button>
            )}
            <Button size="md" onClick={() => (last ? close() : setI(i + 1))}>
              {last ? 'Mulai' : 'Lanjut'}
            </Button>
          </div>
        </div>
      }
    >
      <div className="flex flex-col items-center gap-3 py-2 text-center">
        <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--state-active)] text-[var(--text-primary)]">
          <Icon size={26} strokeWidth={1.8} />
        </span>
        <h3 className="font-display text-[19px] font-medium text-[var(--text-primary)]">{slide.title}</h3>
        <p className="max-w-[420px] text-[14px] leading-relaxed text-[var(--text-secondary)]">{slide.body}</p>
        <p className="text-[12.5px] text-[var(--text-tertiary)]">{slide.note}</p>
        <div className="mt-1 flex gap-1.5" aria-hidden>
          {SLIDES.map((_, k) => (
            <span
              key={k}
              className={`h-1.5 rounded-full transition-all ${k === i ? 'w-6 bg-[var(--text-primary)]' : 'w-1.5 bg-[var(--border-strong)]'}`}
            />
          ))}
        </div>
      </div>
    </CustomModal>
  );
}
