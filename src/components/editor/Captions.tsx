// Subtitle di editor: lapisan pratinjau (rumusnya sama dengan `ass_captions` di server) dan panel pengaturannya.
import { useMemo, useRef, type PointerEvent as RPointerEvent } from 'react';
import {
  CAPTION_PRESETS,
  activeWord,
  captionCues,
  captionLayout,
  hasCaptions,
  isLook,
  retext,
  type CaptionMode,
  type CaptionStyle,
} from '@/lib/editor/captions';
import { useClockTime, type Clock } from '@/lib/editor/clock';
import { FONTS, clamp, fontFamily, formatTime, type Draft } from '@/lib/editor/model';
import { Chip, ColorRow, Grid, PanelTitle, Slider, Tabs, Toggle } from './Panels';

type Phase = 'start' | 'move' | 'end';
export type CaptionPatch = (p: Partial<CaptionStyle>, phase: Phase | 'once') => void;

export function CaptionLayer({ draft, W, H, scale, clock, onOpen, onChange }: { draft: Draft; W: number; H: number; scale: number; clock: Clock; onOpen: () => void; onChange: CaptionPatch }) {
  const t = useClockTime(clock);
  const cues = useMemo(() => captionCues({ clips: draft.clips, media: draft.media }), [draft.clips, draft.media]);
  const drag = useRef<{ y0: number; from: number; moved: boolean } | null>(null);
  const s = draft.captions;
  const cue = s.on ? cues.find((c) => t >= c.start && t < c.end) : undefined;
  if (!cue) return null;

  const L = captionLayout(s, W);
  const now = activeWord(cue, t);
  const words = s.mode === 'word' ? [cue.words[now]] : cue.words;
  const pop = s.mode === 'word' ? 0.7 + 0.3 * clamp((t - (now ? cue.words[now].start : cue.start)) / 0.09, 0, 1) : 1;
  const lit = (i: number) => (s.mode === 'highlight' ? i === now : s.mode === 'karaoke' && i <= now);

  const onDown = (e: RPointerEvent) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { y0: e.clientY, from: s.y, moved: false };
  };
  const onMove = (e: RPointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dy = e.clientY - d.y0;
    if (!d.moved) {
      if (Math.abs(dy) < 4) return;
      d.moved = true;
      onChange({}, 'start');
    }
    onChange({ y: Math.round(clamp(d.from + (dy / scale / H) * 100, 5, 95) * 10) / 10 }, 'move');
  };
  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (d.moved) onChange({}, 'end');
    else onOpen();
  };

  return (
    <div
      role="button"
      aria-label={`Subtitle: ${cue.text}`}
      data-caption="1"
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      className="absolute cursor-ns-resize touch-none select-none text-center"
      style={{
        left: L.margin,
        width: W - L.margin * 2,
        top: (H * s.y) / 100,
        transform: `translateY(calc(-50% + ${L.shift}px)) scale(${pop})`,
        fontFamily: fontFamily(s.font),
        fontSize: L.fs,
        lineHeight: `${L.lineH}px`,
        color: s.color,
        textWrap: 'balance',
        WebkitTextStroke: s.box ? undefined : `${L.edge * 2}px #000`,
        paintOrder: 'stroke fill',
      }}
    >
      <span style={s.box ? { background: s.box, padding: `${L.padY}px ${L.edge}px`, boxDecorationBreak: 'clone', WebkitBoxDecorationBreak: 'clone' } : undefined}>
        {words.map((w, i) => (
          <span key={i} style={{ color: lit(i) ? s.highlight : undefined }}>
            {i > 0 && ' '}
            {s.upper ? w.text.toUpperCase() : w.text}
          </span>
        ))}
      </span>
    </div>
  );
}

// ---------------------------------------------------------------- Panel

const MODES: Array<{ id: CaptionMode; label: string }> = [
  { id: 'highlight', label: 'Kata menyala' },
  { id: 'karaoke', label: 'Karaoke' },
  { id: 'word', label: 'Satu kata' },
  { id: 'plain', label: 'Tanpa gerak' },
];
const SPOTS = [
  { label: 'Atas', y: 16 },
  { label: 'Tengah', y: 50 },
  { label: 'Bawah', y: 70.8 },
];

export type CaptionTab = 'gaya' | 'huruf' | 'isi';

function Sample({ look }: { look: Pick<CaptionStyle, 'mode' | 'font' | 'color' | 'highlight' | 'box' | 'upper'> }) {
  const cased = (t: string) => (look.upper ? t.toUpperCase() : t);
  return (
    <span
      className="whitespace-nowrap rounded-[3px] px-1.5 text-[15px] leading-[1.5]"
      style={{ fontFamily: fontFamily(look.font), color: look.color, background: look.box ?? undefined, WebkitTextStroke: look.box ? undefined : '3px #000', paintOrder: 'stroke fill' }}
    >
      {look.mode !== 'word' && <span style={{ color: look.mode === 'plain' ? undefined : look.highlight }}>{cased('Cek ')}</span>}
      {cased('ini')}
    </span>
  );
}

export function CaptionPanel({ draft, clock, tab, onTab, onStyle, onText }: { draft: Draft; clock: Clock; tab: CaptionTab; onTab: (t: CaptionTab) => void; onStyle: CaptionPatch; onText: (source: string, id: string, next: (c: Parameters<typeof retext>[0]) => ReturnType<typeof retext>, phase: Phase) => void }) {
  const s = draft.captions;
  const start = () => onStyle({}, 'start');
  const move = (p: Partial<CaptionStyle>) => onStyle(p, 'move');
  const set = (p: Partial<CaptionStyle>) => onStyle(p, 'once');
  const sources = [...new Set(draft.clips.map((c) => c.source))].filter((src) => hasCaptions(draft.media[src]));
  const cues = captionCues(draft);

  if (!sources.length) {
    return (
      <p className="text-[13px] leading-relaxed text-white/60">
        Subtitle yang bisa diubah ada di video yang dibuat dari link produk. Untuk video lain, pakai Teks. Kalau subtitle video linkmu sudah menempel di gambarnya, video itu dibuat sebelum fitur ini ada.
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <Toggle on={s.on} onChange={(on) => set({ on })} label="Tampilkan subtitle" />
      {s.on && (
        <div>
          <Tabs
            value={tab}
            onChange={onTab}
            items={[
              { id: 'gaya', label: 'Gaya' },
              { id: 'huruf', label: 'Huruf & posisi' },
              { id: 'isi', label: 'Isi teks' },
            ]}
          />
          {tab === 'gaya' && (
            <div className="flex flex-col gap-4">
              <Grid cols={3}>
                {CAPTION_PRESETS.map((p) => {
                  const on = isLook(s, p.look);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      aria-pressed={on}
                      onClick={() => set(p.look)}
                      className={`flex flex-col items-center gap-1.5 overflow-hidden rounded-xl bg-[#3a3d42] px-1 pb-2 pt-3 text-[11.5px] text-white/85 ${on ? 'ring-2 ring-white' : 'hover:bg-[#45484e]'}`}
                    >
                      <Sample look={p.look} />
                      {p.label}
                    </button>
                  );
                })}
              </Grid>
              <div>
                <PanelTitle>Gerak</PanelTitle>
                <div className="flex flex-wrap gap-2">
                  {MODES.map((m) => (
                    <Chip key={m.id} active={s.mode === m.id} onClick={() => set({ mode: m.id })}>
                      {m.label}
                    </Chip>
                  ))}
                </div>
              </div>
              <ColorRow label="Warna huruf" value={s.color} onPick={(color) => set({ color })} />
              {(s.mode === 'highlight' || s.mode === 'karaoke') && <ColorRow label="Warna kata yang diucapkan" value={s.highlight} onPick={(highlight) => set({ highlight })} />}
              <ColorRow label="Warna kotak latar" value={s.box ?? ''} allowNone onPick={(c) => set({ box: c || null })} />
            </div>
          )}
          {tab === 'huruf' && (
            <div className="flex flex-col gap-4">
              <Grid cols={3}>
                {FONTS.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    aria-pressed={s.font === f.id}
                    onClick={() => set({ font: f.id })}
                    className={`flex h-12 items-center justify-center overflow-hidden rounded-xl px-1 text-[15px] ${s.font === f.id ? 'bg-white text-black' : 'bg-white/[0.06] hover:bg-white/[0.1]'}`}
                    style={{ fontFamily: fontFamily(f.id) }}
                  >
                    {f.label}
                  </button>
                ))}
              </Grid>
              <Toggle on={s.upper} onChange={(upper) => set({ upper })} label="Huruf besar semua" />
              <Slider label="Ukuran" value={s.size} min={2.5} max={16} step={0.1} format={(v) => `${Math.round(v * 10)}`} onStart={start} onChange={(size) => move({ size })} />
              <div>
                <PanelTitle>Posisi</PanelTitle>
                <div className="flex flex-wrap gap-2">
                  {SPOTS.map((p) => (
                    <Chip key={p.label} active={Math.abs(s.y - p.y) < 0.6} onClick={() => set({ y: p.y })}>
                      {p.label}
                    </Chip>
                  ))}
                </div>
                <p className="mt-2 text-[12px] text-white/50">Bisa juga digeser naik atau turun langsung di layar.</p>
              </div>
            </div>
          )}
          {tab === 'isi' && (
            <div className="flex flex-col gap-2">
              {sources.flatMap((src) =>
                (draft.media[src].captions ?? []).map((c) => {
                  const at = cues.find((q) => q.id === c.id);
                  return (
                    <label key={c.id} className={`flex items-center gap-2 ${at || !c.text.trim() ? '' : 'opacity-45'}`}>
                      <span className="w-10 shrink-0 text-[11.5px] tabular-nums text-white/50">{at ? formatTime(at.start, true) : '–'}</span>
                      <input
                        value={c.text}
                        maxLength={120}
                        aria-label={`Teks subtitle ${c.text}`}
                        onFocus={() => {
                          onText(src, c.id, (x) => x, 'start');
                          if (at) {
                            clock.pause();
                            clock.seek(at.start + 0.02);
                          }
                        }}
                        onChange={(e) => onText(src, c.id, (x) => retext(x, e.target.value), 'move')}
                        className="h-10 min-w-0 flex-1 rounded-lg border border-white/15 bg-white/[0.06] px-3 text-[14px] text-white outline-none focus:border-white/40"
                      />
                    </label>
                  );
                })
              )}
              <p className="text-[12px] text-white/50">Kosongkan satu baris untuk menyembunyikannya. Suaranya tidak ikut berubah.</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
