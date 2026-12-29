// Timeline ala aplikasi edit di HP: garis putar diam di tengah, isi timeline digeser. Geser = maju/mundur,
// cubit / Ctrl+scroll = zoom, ketuk = pilih, tarik pegangan putih = potong, tekan lama klip = pindah urutan.
// Jalur: video utama (dengan tombol transisi di sambungan), overlay & stiker, teks, efek, audio.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { Captions, Diamond, Layers, Music2, Plus, Rewind, Snowflake, Sparkles, Type, VolumeX } from 'lucide-react';
import { mediaThumb } from '@/lib/editor/api';
import { captionCues } from '@/lib/editor/captions';
import type { Clock } from '@/lib/editor/clock';
import {
  EFFECTS,
  MIN_CLIP,
  MIN_TEXT,
  MAX_TOTAL,
  audioLength,
  clamp,
  formatTime,
  isStill,
  lanes,
  type AudioItem,
  type ClipItem,
  type Draft,
  type EffectItem,
  type LayerItem,
  type PlacedClip,
  type SelKind,
  type Selection,
  type TextItem,
} from '@/lib/editor/model';

type Phase = 'start' | 'move' | 'end';

interface TimelineProps {
  draft: Draft;
  placed: PlacedClip[];
  total: number;
  clock: Clock;
  selection: Selection;
  missing: Set<string>;
  pps: number;
  onZoom: (pps: number) => void;
  onSelect: (sel: Selection) => void;
  onClip: (id: string, patch: Partial<ClipItem>, phase: Phase) => void;
  onReorder: (from: number, to: number) => void;
  onText: (id: string, patch: Partial<TextItem>, phase: Phase) => void;
  onAudio: (id: string, patch: Partial<AudioItem>, phase: Phase) => void;
  onLayer: (id: string, patch: Partial<LayerItem>, phase: Phase) => void;
  onEffect: (id: string, patch: Partial<EffectItem>, phase: Phase) => void;
  onCaption: () => void;
  onAddMedia: () => void;
  onAddText: () => void;
  onAddAudio: () => void;
}

const RULER = 24;
const VIDEO = 52;
const ROW = 26;
const AUDIO = 30;
const GAP = 8;
export const MIN_PPS = 8;
export const MAX_PPS = 240;

type Kind = 'clip' | 'text' | 'audio' | 'layer' | 'effect';
interface Gesture {
  pointerId: number;
  pointerType: string;
  x0: number;
  y0: number;
  t0: number;
  kind: Kind | 'caption' | 'bg' | 'ruler' | 'transition';
  id?: string;
  handle?: 'l' | 'r';
  mode: 'none' | 'pan' | 'trim' | 'move' | 'reorder';
  started: boolean;
  orig?: ClipItem | TextItem | AudioItem | LayerItem | EffectItem;
  longPress?: number;
  snaps: number[];
}

function rulerStep(pps: number): number {
  for (const s of [0.5, 1, 2, 5, 10, 15, 30, 60]) if (s * pps >= 64) return s;
  return 60;
}

const round = (v: number) => Math.round(v * 1000) / 1000;

export function Timeline(p: TimelineProps) {
  const { draft, placed, total, clock, selection, missing, pps } = p;
  const wrapRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [cw, setCw] = useState(360);
  const gesture = useRef<Gesture | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ d0: number; pps0: number } | null>(null);
  const [reorder, setReorder] = useState<{ from: number; x: number; to: number } | null>(null);
  const props = useRef(p);
  props.current = p;

  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setCw(el.clientWidth));
    ro.observe(el);
    setCw(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  // Isi timeline digeser tiap frame (tanpa render React).
  useEffect(() => {
    const apply = () => {
      if (contentRef.current) contentRef.current.style.transform = `translate3d(${cw / 2 - clock.t * pps}px,0,0)`;
    };
    apply();
    return clock.subscribe(apply);
  }, [clock, cw, pps]);

  const layerLanes = useMemo(() => lanes(draft.layers, (l) => [l.start, l.start + l.length]), [draft.layers]);
  const textLanes = useMemo(() => lanes(draft.texts, (t) => [t.start, t.end]), [draft.texts]);
  const fxLanes = useMemo(() => lanes(draft.effects, (e) => [e.start, e.end]), [draft.effects]);
  const audioLanes = useMemo(() => lanes(draft.audios, (a) => [a.start, a.start + audioLength(a)]), [draft.audios]);
  const count = (m: Map<string, number>) => (m.size ? Math.max(...m.values()) + 1 : 0);
  const nLayer = count(layerLanes);
  const nText = Math.max(1, count(textLanes));
  const nFx = count(fxLanes);
  const nAudio = Math.max(1, count(audioLanes));
  const layerTop = RULER + VIDEO + GAP;
  const cues = useMemo(() => (draft.captions.on ? captionCues({ clips: draft.clips, media: draft.media }) : []), [draft.clips, draft.media, draft.captions.on]);
  const captionTop = layerTop + nLayer * (ROW + 4) + (nLayer ? GAP - 4 : 0);
  const textTop = captionTop + (cues.length ? ROW + GAP : 0);
  const fxTop = textTop + nText * (ROW + 4) + GAP - 4;
  const audioTop = fxTop + nFx * (ROW + 4) + (nFx ? GAP - 4 : 0);
  const height = audioTop + nAudio * (AUDIO + 4) + 6;

  const step = rulerStep(pps);
  const span = Math.max(total, 1) + cw / 2 / pps;
  const ticks = useMemo(() => {
    const out: number[] = [];
    for (let s = 0; s <= span; s += step) out.push(s);
    return out;
  }, [span, step]);

  const timeAtX = (clientX: number) => {
    const rect = wrapRef.current!.getBoundingClientRect();
    return (clientX - rect.left - cw / 2) / pps + clock.t;
  };

  // ------------------------------------------------------------ Gestur

  const snapPoints = (exclude?: string) => {
    const pts = [0, clock.t, total];
    placed.forEach((c) => pts.push(c.start, c.end));
    draft.texts.forEach((t) => t.id !== exclude && pts.push(t.start, t.end));
    draft.effects.forEach((t) => t.id !== exclude && pts.push(t.start, t.end));
    draft.layers.forEach((l) => l.id !== exclude && pts.push(l.start, l.start + l.length));
    draft.audios.forEach((a) => a.id !== exclude && pts.push(a.start, a.start + audioLength(a)));
    return pts;
  };
  const snap = (v: number, g: Gesture) => {
    const tol = 8 / props.current.pps;
    let best = v;
    let dist = tol;
    g.snaps.forEach((s) => {
      if (Math.abs(s - v) < dist) {
        dist = Math.abs(s - v);
        best = s;
      }
    });
    return best;
  };

  const findItem = (kind: Kind, id: string) => {
    const list = { clip: draft.clips, text: draft.texts, audio: draft.audios, layer: draft.layers, effect: draft.effects }[kind] as Array<{ id: string }>;
    return list.find((x) => x.id === id) as Gesture['orig'];
  };

  const notify = (g: Gesture, patch: object, phase: Phase) => {
    const id = g.id!;
    const P = props.current;
    if (g.kind === 'clip') P.onClip(id, patch, phase);
    if (g.kind === 'text') P.onText(id, patch, phase);
    if (g.kind === 'audio') P.onAudio(id, patch, phase);
    if (g.kind === 'layer') P.onLayer(id, patch, phase);
    if (g.kind === 'effect') P.onEffect(id, patch, phase);
  };

  const onPointerDown = (e: RPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    wrapRef.current?.setPointerCapture(e.pointerId);
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      pinch.current = { d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, pps0: pps };
      if (gesture.current?.longPress) window.clearTimeout(gesture.current.longPress);
      gesture.current = null;
      return;
    }
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-kind]');
    const kind = (el?.dataset.kind as Gesture['kind']) ?? 'bg';
    const id = el?.dataset.id;
    const handle = (e.target as HTMLElement).closest<HTMLElement>('[data-handle]')?.dataset.handle as 'l' | 'r' | undefined;
    const isItem = kind !== 'bg' && kind !== 'ruler' && kind !== 'transition' && kind !== 'caption';
    const orig = id && isItem ? findItem(kind as Kind, id) : undefined;
    const g: Gesture = {
      pointerId: e.pointerId,
      pointerType: e.pointerType,
      x0: e.clientX,
      y0: e.clientY,
      t0: clock.t,
      kind,
      id,
      handle,
      mode: 'none',
      started: false,
      orig: orig ? { ...orig } : undefined,
      snaps: snapPoints(id),
    };
    gesture.current = g;
    if (handle) {
      g.mode = 'trim';
      clock.pause();
    } else if (kind === 'clip' && e.pointerType !== 'mouse') {
      g.longPress = window.setTimeout(() => {
        if (gesture.current === g && !g.started) {
          g.mode = 'reorder';
          g.started = true;
          navigator.vibrate?.(15);
          const from = draft.clips.findIndex((c) => c.id === id);
          setReorder({ from, x: e.clientX, to: from });
        }
      }, 380);
    }
  };

  const onPointerMove = (e: RPointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch.current && pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      props.current.onZoom(clamp((pinch.current.pps0 * d) / pinch.current.d0, MIN_PPS, MAX_PPS));
      return;
    }
    const g = gesture.current;
    if (!g || g.pointerId !== e.pointerId) return;
    const dx = e.clientX - g.x0;
    const dy = e.clientY - g.y0;
    if (g.mode === 'none') {
      if (Math.hypot(dx, dy) < 6) return;
      if (g.longPress) window.clearTimeout(g.longPress);
      const selected = selection?.id === g.id;
      if (g.kind === 'clip' && g.pointerType === 'mouse') {
        g.mode = 'reorder';
        const from = draft.clips.findIndex((c) => c.id === g.id);
        setReorder({ from, x: e.clientX, to: from });
      } else if ((g.kind === 'text' || g.kind === 'audio' || g.kind === 'layer' || g.kind === 'effect') && (g.pointerType === 'mouse' || selected)) {
        g.mode = 'move';
      } else {
        g.mode = 'pan';
      }
      if (g.mode !== 'pan') clock.pause();
    }
    const dt = dx / props.current.pps;
    if (g.mode === 'pan') {
      clock.pause();
      clock.seek(g.t0 - dt);
      return;
    }
    if (g.mode === 'reorder') {
      g.started = true;
      const tt = timeAtX(e.clientX);
      let to = placed.length;
      for (const c of placed) {
        if (tt < (c.start + c.end) / 2) {
          to = c.index;
          break;
        }
      }
      setReorder((r) => (r ? { ...r, x: e.clientX, to } : r));
      return;
    }
    const phase: Phase = g.started ? 'move' : 'start';
    if (!g.started) {
      g.started = true;
      notify(g, {}, 'start');
    }
    if (g.kind === 'clip' && g.orig) {
      const c = g.orig as ClipItem;
      const m = draft.media[c.source];
      const srcDur = m?.durationS ?? c.trimEnd;
      let lenDelta = 0;
      if (isStill(c, draft.media)) {
        const d = g.handle === 'l' ? clamp(c.duration - dt, MIN_CLIP, 60) : clamp(c.duration + dt, MIN_CLIP, 60);
        lenDelta = d - c.duration;
        props.current.onClip(c.id, { duration: Math.round(d * 100) / 100 }, 'move');
      } else if (g.handle === 'l') {
        const ts = clamp(c.trimStart + dt * c.speed, 0, c.trimEnd - MIN_CLIP * c.speed);
        lenDelta = (c.trimStart - ts) / c.speed;
        props.current.onClip(c.id, { trimStart: round(ts) }, 'move');
      } else {
        const te = clamp(c.trimEnd + dt * c.speed, c.trimStart + MIN_CLIP * c.speed, srcDur);
        props.current.onClip(c.id, { trimEnd: round(te) }, 'move');
      }
      // Pegangan kiri: tampilan ikut bergeser supaya pegangan tetap di bawah jari.
      if (g.handle === 'l') clock.seek(Math.max(0, g.t0 + lenDelta));
      return;
    }
    if ((g.kind === 'text' || g.kind === 'effect') && g.orig) {
      const t = g.orig as TextItem | EffectItem;
      const P = props.current;
      const send = (patch: Partial<TextItem>) => (g.kind === 'text' ? P.onText(t.id, patch, phase) : P.onEffect(t.id, patch as Partial<EffectItem>, phase));
      if (g.mode === 'move') {
        const len = t.end - t.start;
        let s = Math.max(0, t.start + dt);
        const sn = snap(s, g);
        if (sn !== s) s = sn;
        else {
          const se = snap(s + len, g);
          if (se !== s + len) s = se - len;
        }
        s = clamp(s, 0, MAX_TOTAL - len);
        send({ start: round(s), end: round(s + len) });
      } else if (g.handle === 'l') {
        send({ start: round(clamp(snap(t.start + dt, g), 0, t.end - MIN_TEXT)) });
      } else {
        send({ end: round(clamp(snap(t.end + dt, g), t.start + MIN_TEXT, MAX_TOTAL)) });
      }
      return;
    }
    if (g.kind === 'layer' && g.orig) {
      const l = g.orig as LayerItem;
      const m = draft.media[l.source];
      const maxLen = m?.kind === 'video' ? Math.max(MIN_TEXT, (m.durationS ?? l.length) - l.trimStart) : 60;
      if (g.mode === 'move') {
        let s = Math.max(0, l.start + dt);
        s = snap(s, g);
        props.current.onLayer(l.id, { start: round(s) }, phase);
      } else if (g.handle === 'l') {
        const lo = m?.kind === 'video' ? Math.max(-l.trimStart, -l.start) : -l.start;
        const d = clamp(dt, lo, l.length - MIN_TEXT);
        props.current.onLayer(l.id, { start: round(l.start + d), length: round(l.length - d), trimStart: round(m?.kind === 'video' ? l.trimStart + d : 0) }, phase);
      } else {
        props.current.onLayer(l.id, { length: round(clamp(snap(l.start + l.length + dt, g) - l.start, MIN_TEXT, maxLen)) }, phase);
      }
      return;
    }
    if (g.kind === 'audio' && g.orig) {
      const a = g.orig as AudioItem;
      const m = draft.media[a.source];
      const srcDur = m?.durationS ?? a.trimEnd;
      if (g.mode === 'move') {
        props.current.onAudio(a.id, { start: round(snap(Math.max(0, a.start + dt), g)) }, phase);
      } else if (g.handle === 'l') {
        const d = clamp(dt, Math.max(-a.trimStart, -a.start), a.trimEnd - a.trimStart - MIN_TEXT);
        props.current.onAudio(a.id, { start: round(a.start + d), trimStart: round(a.trimStart + d) }, phase);
      } else {
        props.current.onAudio(a.id, { trimEnd: round(clamp(a.trimEnd + dt, a.trimStart + MIN_TEXT, srcDur)) }, phase);
      }
    }
  };

  const endGesture = (e: RPointerEvent<HTMLDivElement>, cancelled = false) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
    const g = gesture.current;
    if (!g || g.pointerId !== e.pointerId) return;
    gesture.current = null;
    if (g.longPress) window.clearTimeout(g.longPress);
    if (g.mode === 'reorder') {
      setReorder((r) => {
        if (r && !cancelled && r.to !== r.from && r.to !== r.from + 1) {
          props.current.onReorder(r.from, r.to > r.from ? r.to - 1 : r.to);
        }
        return null;
      });
      return;
    }
    if (g.mode === 'none' && !cancelled) {
      if (g.kind === 'ruler') {
        clock.pause();
        clock.seek(timeAtX(e.clientX));
      } else if (g.kind === 'caption') {
        const cue = cues.find((c) => c.key === g.id);
        clock.pause();
        if (cue) clock.seek(cue.start + 0.02);
        props.current.onCaption();
      } else if (g.kind === 'bg') props.current.onSelect(null);
      else if (g.id) props.current.onSelect({ kind: g.kind as SelKind, id: g.id });
      return;
    }
    if (g.started) notify(g, {}, 'end');
  };

  const onWheel = (e: React.WheelEvent) => {
    if (e.ctrlKey || e.metaKey) {
      props.current.onZoom(clamp(pps * Math.exp(-e.deltaY * 0.004), MIN_PPS, MAX_PPS));
      return;
    }
    const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    clock.pause();
    clock.seek(clock.t + d / pps);
  };

  // Ctrl+scroll di browser = zoom halaman; dicegah hanya di dalam timeline.
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const stop = (e: WheelEvent) => e.preventDefault();
    el.addEventListener('wheel', stop, { passive: false });
    return () => el.removeEventListener('wheel', stop);
  }, []);

  // ------------------------------------------------------------ Tampilan

  const handle = (side: 'l' | 'r', h: number) => (
    <span
      data-handle={side}
      className={`absolute top-0 z-10 flex w-[14px] cursor-ew-resize items-center justify-center bg-white ${side === 'l' ? '-left-[14px] rounded-l-md' : '-right-[14px] rounded-r-md'}`}
      style={{ height: h }}
    >
      <span className="h-3.5 w-[3px] rounded-full bg-black/70" />
      <span className="absolute inset-y-0 -left-2 -right-2" />
    </span>
  );

  const isSel = (kind: SelKind, id: string) => selection?.kind === kind && selection.id === id;

  const chip = (
    kind: Kind,
    item: { id: string },
    left: number,
    width: number,
    top: number,
    h: number,
    cls: string,
    content: React.ReactNode,
    style?: React.CSSProperties
  ) => {
    const sel = isSel(kind, item.id);
    return (
      <div key={item.id} data-kind={kind} data-id={item.id} className="absolute" style={{ left, width: Math.max(6, width), top, height: h }}>
        <div className={`flex h-full items-center gap-1 overflow-hidden rounded-md px-1.5 text-[11px] font-medium ${cls} ${sel ? 'ring-2 ring-white' : ''}`} style={style}>
          {content}
        </div>
        {sel && handle('l', h)}
        {sel && handle('r', h)}
      </div>
    );
  };

  return (
    <div
      ref={wrapRef}
      className="relative h-full w-full touch-none select-none overflow-hidden overflow-y-auto bg-[#0c0c0d]"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(e) => endGesture(e)}
      onPointerCancel={(e) => endGesture(e, true)}
      onWheel={onWheel}
    >
      <div className="relative" style={{ height }}>
        <div ref={contentRef} className="absolute left-0 top-0 will-change-transform" style={{ height }}>
          {/* Penggaris waktu */}
          <div data-kind="ruler" className="absolute left-0 top-0 cursor-pointer" style={{ width: span * pps, height: RULER }}>
            {ticks.map((s) => (
              <div key={s} className="absolute top-0" style={{ left: s * pps }}>
                <span className="absolute left-0 top-1 -translate-x-1/2 text-[10px] tabular-nums text-white/45">{formatTime(s)}</span>
                <span className="absolute left-[-1px] top-[18px] h-1.5 w-[2px] rounded bg-white/25" />
                <span className="absolute top-[20px] h-[3px] w-[3px] rounded-full bg-white/20" style={{ left: (step * pps) / 2 - 1 }} />
              </div>
            ))}
          </div>

          {/* Jalur video utama: klip yang bertransisi digambar berbagi separuh tumpang tindihnya. */}
          {placed.map(({ clip, start, end, index, td }) => {
            const m = draft.media[clip.source];
            const sel = isSel('clip', clip.id);
            const thumb = m ? mediaThumb(m) : null;
            const gone = missing.has(clip.source);
            const dragging = reorder?.from === index;
            const nextTd = placed[index + 1]?.td ?? 0;
            const x0 = (start + td / 2) * pps;
            const w = (end - nextTd / 2 - start - td / 2) * pps;
            return (
              <div
                key={clip.id}
                data-kind="clip"
                data-id={clip.id}
                className={`absolute overflow-visible rounded-md ${dragging ? 'opacity-40' : ''}`}
                style={{ left: x0 + 1, width: Math.max(4, w - 2), top: RULER, height: VIDEO }}
              >
                <div
                  className={`absolute inset-0 overflow-hidden rounded-md ${gone ? 'bg-[#3a1414]' : 'bg-[#26272a]'} ${sel ? 'ring-2 ring-white' : ''}`}
                  style={
                    thumb && !gone
                      ? { backgroundImage: `url("${thumb}")`, backgroundSize: 'auto 100%', backgroundRepeat: 'repeat-x', backgroundPosition: 'left center' }
                      : undefined
                  }
                >
                  <div className="absolute inset-x-0 top-0 flex items-center gap-1 bg-gradient-to-b from-black/75 to-transparent px-1.5 pt-0.5 text-[10px] font-medium text-white">
                    <span className="tabular-nums">{(end - start).toFixed(1)}s</span>
                    {clip.speed !== 1 && !isStill(clip, draft.media) && <span className="rounded bg-white/25 px-1">{clip.speed}x</span>}
                    {clip.volume <= 0 && m?.kind === 'video' && <VolumeX size={11} />}
                    {clip.reverse && <Rewind size={11} />}
                    {clip.freeze && <Snowflake size={11} />}
                    {(clip.animIn || clip.animOut) && <Sparkles size={11} />}
                  </div>
                  {clip.keyframes.map((k, ki) => (
                    <Diamond key={ki} size={10} className="absolute bottom-1 -translate-x-1/2 fill-white text-white" style={{ left: (k.time - td / 2) * pps }} />
                  ))}
                  {gone && <div className="absolute inset-x-1 bottom-1 truncate text-[10px] text-[#f28b82]">Terhapus</div>}
                </div>
                {sel && !reorder && handle('l', VIDEO)}
                {sel && !reorder && handle('r', VIDEO)}
              </div>
            );
          })}
          {/* Tombol transisi di tiap sambungan klip. */}
          {placed.slice(1).map(({ clip, start, td }) => {
            const on = !!clip.transition;
            const sel = isSel('transition', clip.id);
            return (
              <button
                key={`tr-${clip.id}`}
                type="button"
                data-kind="transition"
                data-id={clip.id}
                aria-label={on ? 'Ubah transisi' : 'Tambah transisi'}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => props.current.onSelect({ kind: 'transition', id: clip.id })}
                className={`absolute z-[5] flex h-6 w-6 -translate-x-1/2 items-center justify-center rounded-md border text-black shadow ${
                  sel ? 'border-[#22d3ee] bg-[#22d3ee]' : on ? 'border-white bg-white' : 'border-white/70 bg-white/85'
                }`}
                style={{ left: (start + td / 2) * pps, top: RULER + VIDEO / 2 - 12 }}
              >
                {on ? <span className="text-[12px] font-bold leading-none">⋈</span> : <span className="h-3 w-[2px] rounded bg-black/70" />}
              </button>
            );
          })}
          <button
            type="button"
            aria-label="Tambah video atau foto"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={p.onAddMedia}
            className="absolute flex items-center justify-center rounded-md bg-white text-black hover:bg-white/85"
            style={{ left: total * pps + 10, top: RULER + 8, width: VIDEO - 16, height: VIDEO - 16 }}
          >
            <Plus size={20} strokeWidth={2.4} />
          </button>
          {reorder && (
            <div className="pointer-events-none absolute w-[3px] rounded bg-white" style={{ left: (placed[reorder.to]?.start ?? total) * pps - 1, top: RULER - 4, height: VIDEO + 8 }} />
          )}

          {/* Overlay & stiker */}
          {draft.layers.map((l) => {
            const m = draft.media[l.source];
            const thumb = m ? mediaThumb(m) : null;
            const sticker = l.source.startsWith('sticker:');
            return chip(
              'layer',
              l,
              l.start * pps,
              l.length * pps,
              layerTop + (layerLanes.get(l.id) ?? 0) * (ROW + 4),
              ROW,
              missing.has(l.source) ? 'bg-[#3a1414] text-[#f28b82]' : 'bg-[#1d3557] text-[#a8c7fa]',
              <>
                {thumb ? <img src={thumb} alt="" className="h-5 w-5 shrink-0 rounded object-cover" /> : <Layers size={11} className="shrink-0" />}
                <span className="truncate">{sticker ? 'Stiker' : m?.name ?? 'Overlay'}</span>
              </>
            );
          })}

          {/* Subtitle: letaknya ikut klipnya, jadi tidak bisa digeser sendiri. */}
          {cues.map((c) => (
            <div
              key={c.key}
              data-kind="caption"
              data-id={c.key}
              className="absolute flex items-center gap-1 overflow-hidden rounded-md bg-[#1c4a4d] px-1.5 text-[11px] font-medium text-[#9ff0f2]"
              style={{ left: c.start * pps, width: Math.max(4, (c.end - c.start) * pps - 1), top: captionTop, height: ROW }}
            >
              <Captions size={11} className="shrink-0" />
              <span className="truncate">{c.text}</span>
            </div>
          ))}

          {/* Teks */}
          {draft.texts.map((t) =>
            chip(
              'text',
              t,
              t.start * pps,
              (t.end - t.start) * pps,
              textTop + (textLanes.get(t.id) ?? 0) * (ROW + 4),
              ROW,
              `bg-[#5a4517] text-[#ffd98a] ${t.start >= total ? 'opacity-50' : ''}`,
              <>
                <Type size={11} className="shrink-0" />
                <span className="truncate">{t.text}</span>
              </>
            )
          )}

          {/* Efek */}
          {draft.effects.map((e) =>
            chip(
              'effect',
              e,
              e.start * pps,
              (e.end - e.start) * pps,
              fxTop + (fxLanes.get(e.id) ?? 0) * (ROW + 4),
              ROW,
              'bg-[#4a1d5c] text-[#e5b8ff]',
              <>
                <Sparkles size={11} className="shrink-0" />
                <span className="truncate">{EFFECTS.find((x) => x.id === e.type)?.label ?? e.type}</span>
              </>
            )
          )}

          {/* Audio */}
          {draft.audios.map((a) => {
            const m = draft.media[a.source];
            const gone = missing.has(a.source);
            return chip(
              'audio',
              a,
              a.start * pps,
              audioLength(a) * pps,
              audioTop + (audioLanes.get(a.id) ?? 0) * (AUDIO + 4),
              AUDIO,
              gone ? 'bg-[#3a1414] text-[#f28b82]' : 'bg-[#133d2b] text-[#8ee4a8]',
              <>
                <Music2 size={11} className="shrink-0" />
                <span className="truncate">{gone ? 'Terhapus' : m?.name ?? 'Audio'}</span>
              </>,
              gone
                ? undefined
                : {
                    backgroundImage: 'repeating-linear-gradient(90deg, rgba(142,228,168,0.18) 0 2px, transparent 2px 5px)',
                    backgroundSize: '100% 40%',
                    backgroundPosition: 'left 85%',
                    backgroundRepeat: 'repeat-x',
                  }
            );
          })}
        </div>

        {/* Ajakan tambah teks/audio (menempel di garis putar) */}
        {!draft.texts.length && (
          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={p.onAddText}
            className="absolute flex items-center gap-1 rounded-md bg-white/[0.07] px-2.5 text-[11.5px] text-white/70 hover:bg-white/[0.12]"
            style={{ left: cw / 2 + 8, top: textTop, height: ROW }}
          >
            <Plus size={12} /> Tambah teks
          </button>
        )}
        {!draft.audios.length && (
          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={p.onAddAudio}
            className="absolute flex items-center gap-1 rounded-md bg-white/[0.07] px-2.5 text-[11.5px] text-white/70 hover:bg-white/[0.12]"
            style={{ left: cw / 2 + 8, top: audioTop, height: AUDIO }}
          >
            <Plus size={12} /> Tambah musik
          </button>
        )}

        {/* Garis putar */}
        <div className="pointer-events-none absolute top-0 z-20 w-[2px] -translate-x-1/2 bg-white" style={{ left: cw / 2, height }}>
          <span className="absolute -left-[4px] top-0 h-2.5 w-2.5 rounded-b-sm bg-white" />
        </div>
      </div>
      {reorder && (
        <div
          className="pointer-events-none fixed z-30 h-12 w-12 -translate-x-1/2 -translate-y-1/2 rounded-md bg-white/90 shadow-lg"
          style={{ left: reorder.x, top: (wrapRef.current?.getBoundingClientRect().top ?? 0) + RULER + VIDEO / 2 }}
        />
      )}
    </div>
  );
}
