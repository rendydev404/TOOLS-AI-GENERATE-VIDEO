// Pintu menu Video Affiliate (/buat): pilih dari link produk atau isi manual. Alamat lama yang membawa isian
// (?template=, ?product=, ?draft=, …) tetap langsung ke wizard.
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowRight, Check, Link2, PencilLine, type LucideIcon } from 'lucide-react';
import { AppShell } from '@/components/layout/AppShell';
import { VIDEO_KIND_PATH, VideoKindPicker } from '@/components/VideoType';
import { PageFallback } from '@/components/ui/PageFallback';
import { useLinkVideoVisible } from '@/lib/linkVideo';
import { WizardPage } from '@/pages/WizardPage';

const WAYS: { to: string; icon: LucideIcon; title: string; desc: string; points: string[]; action: string }[] = [
  {
    to: '/buat/link',
    icon: Link2,
    title: 'Dari link produk',
    desc: 'Tempel link affiliate, sisanya disiapkan AI.',
    points: ['Nama dan foto produk diambil dari tokonya', 'Naskah, foto, dan videonya langsung dibuat AI', 'Satu video jadi, siap posting'],
    action: 'Tempel link',
  },
  {
    to: '/buat?cara=manual',
    icon: PencilLine,
    title: 'Isi manual',
    desc: 'Kamu yang atur semuanya, langkah demi langkah.',
    points: ['Pilih template, gaya video, dan avatar', 'Bisa beberapa adegan dalam satu iklan', 'Cocok untuk produk sendiri atau jasa'],
    action: 'Isi manual',
  },
];

export function BuatPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const visible = useLinkVideoVisible();

  if (visible === null) return <PageFallback />;
  if (visible) {
    if (params.get('link') || params.get('cara') === 'foto') return <Navigate to={`/buat/link?${params}`} replace />;
    if ([...params.keys()].length === 0) {
      return (
        <AppShell>
          <div className="flex flex-col gap-6">
            <VideoKindPicker value="affiliate" onChange={(k) => navigate(VIDEO_KIND_PATH[k], { replace: true })} />
            <div>
              <h1 className="font-display text-[25px] font-bold text-[var(--text-primary)]">Mau mulai dari mana?</h1>
              <p className="mt-1 text-[14px] font-medium text-[var(--text-secondary)]">
                Punya link produknya? Tempel saja. Kalau mau atur sendiri, pilih isi manual.
              </p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              {WAYS.map(({ to, icon: Icon, title, desc, points, action }) => (
                <button
                  key={to}
                  type="button"
                  onClick={() => navigate(to)}
                  className="fx-card group flex flex-col gap-4 rounded-2xl p-5 text-left transition-colors hover:bg-[var(--bg-subtle)] focus-visible:outline-none focus-visible:shadow-[var(--focus-ring)] sm:p-6"
                >
                  <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-[var(--state-active)] text-[var(--text-primary)]">
                    <Icon size={21} strokeWidth={1.8} />
                  </span>
                  <span>
                    <span className="block text-[18px] font-bold text-[var(--text-primary)]">{title}</span>
                    <span className="mt-1 block text-[13.5px] leading-snug text-[var(--text-secondary)]">{desc}</span>
                  </span>
                  <span className="flex flex-col gap-2">
                    {points.map((p) => (
                      <span key={p} className="flex items-start gap-2 text-[13px] leading-snug text-[var(--text-secondary)]">
                        <Check size={14} strokeWidth={2.4} className="mt-0.5 shrink-0 text-[var(--success-fg)]" />
                        {p}
                      </span>
                    ))}
                  </span>
                  <span className="mt-auto inline-flex items-center gap-1.5 pt-1 text-[14px] font-bold text-[var(--text-primary)]">
                    {action}
                    <ArrowRight size={16} className="transition-transform group-hover:translate-x-1" />
                  </span>
                </button>
              ))}
            </div>
          </div>
        </AppShell>
      );
    }
  }
  return <WizardPage key="affiliate" kind="affiliate" />;
}
