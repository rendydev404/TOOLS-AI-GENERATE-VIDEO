import { ArrowRight, Plus, Sparkles } from 'lucide-react';
import type { GuideStep } from '@shared/types';

/* Tiruan sederhana kotak ketik Google Flow, dengan penanda bernomor pada bagian yang dipakai di langkah ini.
   Orang yang belum pernah membuka Flow bisa mencocokkan gambar ini dengan layar aslinya. */

export type FlowPart = 'add' | 'start' | 'prompt' | 'settings' | 'agent' | 'generate';

const LEGEND: Record<FlowPart, string> = {
  add: 'Tombol + bulat: tambahkan gambar karakter atau foto produk',
  start: 'Kotak "Start": gambar awal adegan',
  prompt: 'Kotak ketik: tempel prompt di sini',
  settings: 'Tombol pengaturan: pilih Image/Video, ukuran layar, dan model',
  agent: 'Saklar bintang: harus mati (abu-abu)',
  generate: 'Tombol panah: mulai membuat',
};

/** Bagian layar Flow yang dipakai di sebuah langkah panduan (kosong = langkah ini tidak memakai kotak ketik). */
export function flowPartsForStep(step: GuideStep): FlowPart[] {
  const labels = step.buttons.map((b) => b.label);
  if (step.phase === 'persiapan') return ['agent'];
  if (step.phase === 'rakit' || !step.prompt) return [];
  if (labels.includes('Start')) return ['start', 'prompt', 'settings', 'generate'];
  if (labels.includes('+')) return ['add', 'prompt', 'settings', 'generate'];
  return ['prompt', 'settings', 'generate'];
}

function Marker({ n }: { n: number }) {
  return (
    <span className="absolute -top-2.5 -right-2 z-10 flex h-5 min-w-5 items-center justify-center rounded-full bg-[var(--accent)] px-1 text-[11px] font-medium text-white shadow">
      {n}
    </span>
  );
}

export function FlowScreenHint({ parts }: { parts: FlowPart[] }) {
  if (parts.length === 0) return null;
  const order = parts.filter((p, i) => parts.indexOf(p) === i);
  const num = (p: FlowPart) => order.indexOf(p) + 1;
  const on = (p: FlowPart) => order.includes(p);
  const ring = (p: FlowPart) => (on(p) ? 'ring-2 ring-[var(--accent-fg)] ring-offset-2 ring-offset-[#1e1f20]' : 'opacity-60');
  const frames = on('start');

  return (
    <figure className="rounded-2xl border border-[var(--border-soft)] bg-black p-4">
      <figcaption className="mb-3 text-[12.5px] text-[var(--text-tertiary)]">
        Bagian bawah layar Google Flow (gambar sederhana). Cari yang bernomor:
      </figcaption>

      <div aria-hidden className="rounded-3xl border border-[var(--border-soft)] bg-[#1e1f20] p-3">
        {frames && (
          <div className="mb-2 flex items-center gap-2">
            <span className={`relative flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--border-default)] text-[10px] text-[var(--text-secondary)] ${ring('start')}`}>
              Start
              {on('start') && <Marker n={num('start')} />}
            </span>
            <span className="flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--border-default)] text-[10px] text-[var(--text-tertiary)] opacity-60">
              End
            </span>
          </div>
        )}
        <div className="flex items-center gap-2">
          {!frames && (
            <span className={`relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--state-hover)] text-[var(--text-primary)] ${ring('add')}`}>
              <Plus size={16} strokeWidth={2} />
              {on('add') && <Marker n={num('add')} />}
            </span>
          )}
          <span className={`relative min-w-0 flex-1 rounded-lg px-1 py-1 text-[13px] text-[var(--text-tertiary)] ${on('prompt') ? 'ring-2 ring-[var(--accent-fg)] ring-offset-2 ring-offset-[#1e1f20]' : ''}`}>
            <span className="block truncate">What do you want to create?</span>
            {on('prompt') && <Marker n={num('prompt')} />}
          </span>
          <span className={`relative hidden shrink-0 items-center rounded-full bg-[var(--state-hover)] px-2.5 py-1 text-[11px] text-[var(--text-secondary)] min-[420px]:inline-flex ${ring('settings')}`}>
            Video · 720p · 8s
            {on('settings') && <Marker n={num('settings')} />}
          </span>
          <span className={`relative inline-flex shrink-0 items-center rounded-full bg-[var(--state-hover)] px-2 py-1 text-[11px] text-[var(--text-secondary)] min-[420px]:hidden ${ring('settings')}`}>
            Video ·…
            {on('settings') && <Marker n={num('settings')} />}
          </span>
          <span className={`relative flex h-7 w-10 shrink-0 items-center justify-center rounded-full border border-[var(--border-strong)] text-[var(--text-tertiary)] ${ring('agent')}`}>
            <Sparkles size={13} strokeWidth={2} />
            {on('agent') && <Marker n={num('agent')} />}
          </span>
          <span className={`relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--state-hover)] text-[var(--text-primary)] ${ring('generate')}`}>
            <ArrowRight size={15} strokeWidth={2} />
            {on('generate') && <Marker n={num('generate')} />}
          </span>
        </div>
      </div>

      <ol className="mt-3.5 grid gap-1.5 sm:grid-cols-2">
        {order.map((p) => (
          <li key={p} className="flex items-start gap-2 text-[13px] leading-snug text-[var(--text-secondary)]">
            <span className="mt-[1px] flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-[11px] font-medium text-white">
              {num(p)}
            </span>
            <span>{LEGEND[p]}</span>
          </li>
        ))}
      </ol>
    </figure>
  );
}
