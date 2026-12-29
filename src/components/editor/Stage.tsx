// Pratinjau editor: memutar timeline langsung di browser (tanpa render server). Satu <video> per sumber, diputar &
// dipindah sesuai jam. Posisi, warna, animasi, transisi, overlay, efek, dan teks dihitung dengan rumus yang sama
// dengan render ffmpeg di server (lib/editor/model.ts), lalu digambar di ukuran keluaran dan diperkecil sesuai layar.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { ImageOff, RotateCw } from 'lucide-react';
import { mediaUrl } from '@/lib/editor/api';
import { CaptionLayer, type CaptionPatch } from './Captions';
import { type Clock, useClockPlaying, useClockTime } from '@/lib/editor/clock';
import {
  FONT_CSS,
  STICKER_RATIO,
  audioLength,
  clamp,
  clipAt,
  clipMotion,
  dims,
  effectiveAdjust,
  fontFamily,
  interpKeys,
  isNeutral,
  isStill,
  styleOf,
  textAnim,
  textLayout,
  type Adjust,
  type ClipItem,
  type Draft,
  type LayerItem,
  type Motion,
  type PlacedClip,
  type Selection,
  type TextItem,
  type Transform,
} from '@/lib/editor/model';

type Phase = 'start' | 'move' | 'end';

interface StageProps {
  draft: Draft;
  placed: PlacedClip[];
  total: number;
  clock: Clock;
  missing: Set<string>;
  selection: Selection;
  onSelect: (sel: Selection) => void;
  onTextChange: (id: string, patch: Partial<TextItem>, phase: Phase) => void;
  onLayerChange: (id: string, patch: Partial<LayerItem>, phase: Phase) => void;
  /** Geser/perbesar/putar klip di layar (EditorPage menyimpan ke transform atau keyframe). */
  onClipTransform: (id: string, tf: Transform, phase: Phase) => void;
  onMediaError: (source: string) => void;
  onCaptionOpen: () => void;
  onCaptionChange: CaptionPatch;
  onEmptyClick?: () => void;
}

function rgba(hex: string, a: number) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.replace(/./g, '$&$&') : h.slice(0, 6), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

/** Ukuran sumber (piksel asli). */
function srcSize(el: HTMLVideoElement | HTMLImageElement | undefined, fallback: { width?: number; height?: number }, W: number, H: number): [number, number] {
  if (el instanceof HTMLVideoElement && el.videoWidth) return [el.videoWidth, el.videoHeight];
  if (el instanceof HTMLImageElement && el.naturalWidth) return [el.naturalWidth, el.naturalHeight];
  return [fallback.width || W, fallback.height || H];
}

export interface ClipBox {
  /** Pusat & ukuran kotak klip di piksel keluaran (sebelum skala/putar dari motion). */
  cx: number;
  cy: number;
  w: number;
  h: number;
  m: Motion;
  /** Ukuran & letak elemen video/gambar di dalam kotak (untuk potong tepi). */
  innerW: number;
  innerH: number;
  innerL: number;
  innerT: number;
}

/** Letak klip pada detik lokal `lt` (sama dengan scale/crop/overlay di server). */
export function clipBox(c: ClipItem, d: number, lt: number, sw: number, sh: number, W: number, H: number): ClipBox {
  const l = c.crop.left / 100;
  const t = c.crop.top / 100;
  const r = c.crop.right / 100;
  const b = c.crop.bottom / 100;
  const cw = sw * (1 - l - r);
  const ch = sh * (1 - t - b);
  const k = c.fit === 'contain' ? Math.min(W / cw, H / ch) : Math.max(W / cw, H / ch);
  const m = clipMotion(c, d, lt);
  return {
    cx: W / 2 + (m.x * W) / 100,
    cy: H / 2 + (m.y * H) / 100,
    w: cw * k,
    h: ch * k,
    m,
    innerW: sw * k,
    innerH: sh * k,
    innerL: -sw * l * k,
    innerT: -sh * t * k,
  };
}

/** Filter warna klip sebagai filter CSS (stabil untuk <video> di semua browser) + lapisan "multiply" untuk suhu
 * warna. Rumusnya mengikuti eq/hue/colorchannelmixer di server. */
export function cssColor(a: Adjust): { filter: string; tint: string } {
  const parts: string[] = [];
  let tint = '';
  if (a.temperature !== 0) {
    const t = a.temperature;
    const g = [1 + 0.16 * t, 1 + 0.04 * t, 1 - 0.18 * t];
    const gmax = Math.max(...g);
    tint = `rgb(${g.map((v) => Math.round((255 * v) / gmax)).join(',')})`;
    parts.push(`brightness(${gmax.toFixed(3)})`);
  }
  if (a.brightness !== 0) parts.push(`brightness(${Math.max(0, 1 + 2 * a.brightness).toFixed(3)})`);
  if (a.contrast !== 1) parts.push(`contrast(${a.contrast})`);
  if (a.saturation !== 1) parts.push(`saturate(${a.saturation})`);
  if (a.hue !== 0) parts.push(`hue-rotate(${a.hue}deg)`);
  if (a.sepia > 0) parts.push(`sepia(${a.sepia})`);
  if (a.blur > 0) parts.push(`blur(${(a.blur * 0.6).toFixed(1)}px)`);
  return { filter: parts.join(' '), tint };
}

/** Pola bintik film untuk efek "grain". */
function GrainDefs() {
  return (
    <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden>
      <defs>
        <filter id="vjfx-grain">
          <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" stitchTiles="stitch" />
          <feColorMatrix type="saturate" values="0" />
        </filter>
      </defs>
    </svg>
  );
}

/** Gaya tambahan saat transisi (xfade di server ditiru dengan CSS). */
function transitionStyles(type: string, p: number, W: number, H: number) {
  const prev = { opacity: 1, tx: 0, ty: 0, scale: 1, clip: '', z: 1, blur: 0 };
  const cur = { opacity: 1, tx: 0, ty: 0, scale: 1, clip: '', z: 2, blur: 0 };
  let white = 0;
  switch (type) {
    case 'fadeblack':
      prev.opacity = clamp(1 - 2 * p, 0, 1);
      cur.opacity = clamp(2 * p - 1, 0, 1);
      break;
    case 'fadewhite':
      white = 1 - Math.abs(2 * p - 1);
      prev.opacity = p < 0.5 ? 1 : 0;
      cur.opacity = p < 0.5 ? 0 : 1;
      break;
    case 'slideleft':
    case 'smoothleft':
      cur.tx = (1 - p) * W;
      prev.tx = -p * W;
      break;
    case 'slideright':
    case 'smoothright':
      cur.tx = -(1 - p) * W;
      prev.tx = p * W;
      break;
    case 'slideup':
      cur.ty = (1 - p) * H;
      prev.ty = -p * H;
      break;
    case 'slidedown':
      cur.ty = -(1 - p) * H;
      prev.ty = p * H;
      break;
    case 'wipeleft':
      cur.clip = `inset(0 0 0 ${(1 - p) * 100}%)`;
      break;
    case 'wiperight':
      cur.clip = `inset(0 ${(1 - p) * 100}% 0 0)`;
      break;
    case 'wipeup':
      cur.clip = `inset(${(1 - p) * 100}% 0 0 0)`;
      break;
    case 'wipedown':
      cur.clip = `inset(0 0 ${(1 - p) * 100}% 0)`;
      break;
    case 'circleopen':
      cur.clip = `circle(${p * 75}% at 50% 50%)`;
      break;
    case 'circleclose':
      prev.z = 3;
      prev.clip = `circle(${(1 - p) * 75}% at 50% 50%)`;
      break;
    case 'zoomin':
      prev.z = 3;
      prev.scale = 1 + p;
      prev.opacity = 1 - p;
      break;
    case 'hblur':
      cur.opacity = p;
      cur.blur = (1 - p) * 20;
      prev.blur = p * 20;
      break;
    default:
      cur.opacity = p;
  }
  return { prev, cur, white };
}

/** Kunci warna (green screen) di pratinjau, mirip filter chromakey: jarak warna di bidang UV. */
function keyFrame(ctx: CanvasRenderingContext2D, w: number, h: number, color: string, similarity: number) {
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  const n = parseInt(color.replace('#', '').slice(0, 6), 16);
  const kr = (n >> 16) & 255;
  const kg = (n >> 8) & 255;
  const kb = n & 255;
  const ku = -0.169 * kr - 0.331 * kg + 0.5 * kb;
  const kv = 0.5 * kr - 0.419 * kg - 0.081 * kb;
  const blend = 0.08;
  for (let i = 0; i < d.length; i += 4) {
    const u = -0.169 * d[i] - 0.331 * d[i + 1] + 0.5 * d[i + 2];
    const v = 0.5 * d[i] - 0.419 * d[i + 1] - 0.081 * d[i + 2];
    const diff = Math.sqrt((u - ku) ** 2 + (v - kv) ** 2) / (255 * Math.SQRT2);
    if (diff < similarity) d[i + 3] = 0;
    else if (diff < similarity + blend) d[i + 3] = Math.round((255 * (diff - similarity)) / blend);
  }
  ctx.putImageData(img, 0, 0);
}

export function Stage(props: StageProps) {
  const { draft, placed, total, clock, missing, selection, onSelect, onMediaError, onEmptyClick } = props;
  const [W, H] = dims(draft.aspect, 720);
  const boxRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.3);
  const wrapEls = useRef(new Map<string, HTMLDivElement>());
  const mediaEls = useRef(new Map<string, HTMLVideoElement | HTMLImageElement>());
  const vigEls = useRef(new Map<string, HTMLDivElement>());
  const tintEls = useRef(new Map<string, HTMLDivElement>());
  const layerEls = useRef(new Map<string, HTMLDivElement>());
  const layerMedia = useRef(new Map<string, HTMLVideoElement | HTMLImageElement>());
  const layerCanvas = useRef(new Map<string, HTMLCanvasElement>());
  const audioEls = useRef(new Map<string, HTMLAudioElement>());
  const rootRef = useRef<HTMLDivElement>(null);
  const blurRef = useRef<HTMLCanvasElement>(null);
  const fxRefs = useRef<Record<string, HTMLDivElement | null>>({});

  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const fit = () => setScale(Math.max(0.05, Math.min((el.clientWidth - 16) / W, (el.clientHeight - 16) / H)));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [W, H]);

  const sources = useMemo(() => {
    const v = new Set<string>();
    const i = new Set<string>();
    draft.clips.forEach((c) => (draft.media[c.source]?.kind === 'image' ? i : v).add(c.source));
    return { videos: [...v], images: [...i] };
  }, [draft.clips, draft.media]);

  const stateRef = useRef({ placed, total, draft, W, H });
  stateRef.current = { placed, total, draft, W, H };

  // Sinkronkan elemen media dengan jam (tiap frame & saat timeline berubah).
  useEffect(() => {
    const sync = () => {
      const { placed, total, draft, W, H } = stateRef.current;
      const t = clock.t;
      const playing = clock.playing;
      const tt = Math.min(t, Math.max(0, total - 1e-3));
      const cur = placed.length ? clipAt(placed, tt) : undefined;
      const prev = cur && cur.index > 0 && tt < cur.start + cur.td ? placed[cur.index - 1] : undefined;
      const showPrev = prev && prev.clip.source !== cur?.clip.source ? prev : undefined;
      const tr = showPrev && cur?.clip.transition ? transitionStyles(cur.clip.transition.type, clamp((tt - cur.start) / Math.max(cur.td, 1e-3), 0, 1), W, H) : null;
      const active = new Map<string, { p: PlacedClip; role: 'cur' | 'prev' }>();
      if (cur) active.set(cur.clip.source, { p: cur, role: 'cur' });
      if (showPrev) active.set(showPrev.clip.source, { p: showPrev, role: 'prev' });
      let stalled = false;
      let needBlur: { el: HTMLVideoElement | HTMLImageElement } | null = null;

      wrapEls.current.forEach((wrap, src) => {
        const a = active.get(src);
        const el = mediaEls.current.get(src);
        if (!a || missing.has(src)) {
          // Disembunyikan dengan opacity (bukan visibility): Chrome berhenti menggambar video yang visibility-nya
          // hidden dan tidak menggambar ulang frame saat dimunculkan lagi dalam keadaan jeda.
          wrap.style.opacity = '0';
          if (el instanceof HTMLVideoElement && !el.paused) el.pause();
          return;
        }
        const { p, role } = a;
        const c = p.clip;
        const d = p.end - p.start;
        const lt = clamp(tt - p.start, 0, d);
        const [sw, sh] = srcSize(el, draft.media[src] ?? {}, W, H);
        const b = clipBox(c, d, lt, sw, sh, W, H);
        const ts = tr ? tr[role] : null;
        wrap.style.left = `${b.cx - b.w / 2 + (ts?.tx ?? 0)}px`;
        wrap.style.top = `${b.cy - b.h / 2 + (ts?.ty ?? 0)}px`;
        wrap.style.width = `${b.w}px`;
        wrap.style.height = `${b.h}px`;
        wrap.style.transform = `rotate(${b.m.rotate}deg) scale(${b.m.scale * (ts?.scale ?? 1)})`;
        wrap.style.opacity = String(b.m.opacity * (ts?.opacity ?? 1));
        wrap.style.zIndex = String(ts?.z ?? (role === 'cur' ? 2 : 1));
        wrap.style.clipPath = ts?.clip || '';
        const a2 = effectiveAdjust(c);
        const blurPx = ts?.blur ? ` blur(${ts.blur}px)` : '';
        const col = isNeutral(a2) ? { filter: '', tint: '' } : cssColor(a2);
        wrap.style.filter = (col.filter + blurPx).trim();
        const tintEl = tintEls.current.get(src);
        if (tintEl) tintEl.style.background = col.tint;
        const vig = vigEls.current.get(src);
        if (vig) vig.style.background = a2.vignette > 0.01 ? `radial-gradient(ellipse at center, transparent ${55 - 25 * a2.vignette}%, rgba(0,0,0,${0.35 + 0.6 * a2.vignette}) 100%)` : '';
        if (el) {
          el.style.width = `${b.innerW}px`;
          el.style.height = `${b.innerH}px`;
          el.style.left = `${b.innerL}px`;
          el.style.top = `${b.innerT}px`;
          el.style.transform = c.flip === 'horizontal' ? 'scaleX(-1)' : c.flip === 'vertical' ? 'scaleY(-1)' : '';
        }
        if (role === 'cur' && draft.canvas === 'blur' && (c.fit === 'contain' || b.m.scale < 1 || b.m.x !== 0 || b.m.y !== 0 || b.m.rotate !== 0) && el) needBlur = { el };
        if (el instanceof HTMLVideoElement) {
          if (isStill(c, draft.media)) {
            if (!el.paused) el.pause();
            if (Math.abs(el.currentTime - c.trimStart) > 0.02 && !el.seeking) el.currentTime = c.trimStart;
            return;
          }
          const span = c.trimEnd - c.trimStart;
          // Klip mundur: pratinjau melompat mundur per frame (hasil ekspor memutar mundur dengan mulus).
          const local = c.reverse ? c.trimEnd - Math.min(span, lt * c.speed) : c.trimStart + lt * c.speed;
          el.volume = clamp(c.volume, 0, 1);
          el.muted = c.volume <= 0 || c.reverse;
          if (playing && !c.reverse) {
            if (el.playbackRate !== c.speed) el.playbackRate = c.speed;
            if (Math.abs(el.currentTime - local) > 0.3 && !el.seeking) el.currentTime = local;
            if (el.paused) void el.play().catch(() => {});
            if (role === 'cur') stalled = el.seeking || el.readyState < 3;
          } else {
            if (!el.paused) el.pause();
            if (Math.abs(el.currentTime - local) > (playing ? 0.08 : 0.02) && !el.seeking) el.currentTime = local;
          }
        }
      });
      // Klip berikutnya disiapkan sebelum gilirannya.
      if (playing && cur) {
        const next = placed[cur.index + 1];
        if (next && next.clip.source !== cur.clip.source && next.start - t < 1.2) {
          const n = mediaEls.current.get(next.clip.source);
          if (n instanceof HTMLVideoElement && !isStill(next.clip, draft.media) && Math.abs(n.currentTime - next.clip.trimStart) > 0.1 && !n.seeking) {
            n.currentTime = next.clip.reverse ? next.clip.trimEnd : next.clip.trimStart;
          }
        }
      }
      clock.setStalled(playing && stalled);

      // Latar buram: gambar frame klip aktif ke kanvas kecil lalu diburamkan.
      const bc = blurRef.current;
      if (bc) {
        bc.style.visibility = needBlur ? 'visible' : 'hidden';
        if (needBlur) {
          const ctx = bc.getContext('2d');
          const src = (needBlur as { el: HTMLVideoElement | HTMLImageElement }).el;
          const [sw, sh] = src instanceof HTMLVideoElement ? [src.videoWidth, src.videoHeight] : [src.naturalWidth, src.naturalHeight];
          if (ctx && sw && sh) {
            const k = Math.max(bc.width / sw, bc.height / sh);
            ctx.drawImage(src, (bc.width - sw * k) / 2, (bc.height - sh * k) / 2, sw * k, sh * k);
          }
        }
      }

      // Overlay / stiker.
      draft.layers.forEach((l) => {
        const box = layerEls.current.get(l.id);
        if (!box) return;
        const inside = t >= l.start && t < l.start + l.length && t < total;
        const el = layerMedia.current.get(l.id);
        if (!inside) {
          box.style.opacity = '0';
          box.style.pointerEvents = 'none';
          if (el instanceof HTMLVideoElement && !el.paused) el.pause();
          return;
        }
        const lt = t - l.start;
        let op = l.opacity;
        if (l.fadeIn > 0) op *= clamp(lt / Math.min(l.fadeIn, l.length / 2), 0, 1);
        if (l.fadeOut > 0) op *= clamp((l.length - lt) / Math.min(l.fadeOut, l.length / 2), 0, 1);
        box.style.pointerEvents = '';
        box.style.opacity = String(op);
        if (el instanceof HTMLVideoElement) {
          const local = l.trimStart + lt;
          el.volume = clamp(l.volume, 0, 1);
          el.muted = l.volume <= 0;
          if (playing) {
            if (Math.abs(el.currentTime - local) > 0.3 && !el.seeking) el.currentTime = local;
            if (el.paused) void el.play().catch(() => {});
          } else {
            if (!el.paused) el.pause();
            if (Math.abs(el.currentTime - local) > 0.03 && !el.seeking) el.currentTime = local;
          }
          const cv = layerCanvas.current.get(l.id);
          if (cv && l.chroma && el.videoWidth) {
            const ctx = cv.getContext('2d', { willReadFrequently: true });
            if (ctx) {
              cv.width = Math.min(320, el.videoWidth);
              cv.height = Math.round((cv.width * el.videoHeight) / el.videoWidth);
              ctx.drawImage(el, 0, 0, cv.width, cv.height);
              keyFrame(ctx, cv.width, cv.height, l.chroma.color, l.chroma.similarity);
            }
          }
        }
      });

      // Suara (musik, efek suara, voiceover).
      draft.audios.forEach((a) => {
        const el = audioEls.current.get(a.id);
        if (!el) return;
        const len = audioLength(a);
        const inside = t >= a.start && t < a.start + len && t < total;
        const local = a.trimStart + (t - a.start);
        const rel = t - a.start;
        let fade = 1;
        if (a.fadeIn > 0) fade = Math.min(fade, rel / a.fadeIn);
        if (a.fadeOut > 0) fade = Math.min(fade, (Math.min(len, total - a.start) - rel) / a.fadeOut);
        el.volume = clamp(a.volume * clamp(fade, 0, 1), 0, 1);
        if (playing && inside) {
          if (Math.abs(el.currentTime - local) > 0.3 && !el.seeking) el.currentTime = local;
          if (el.paused) void el.play().catch(() => {});
        } else {
          if (!el.paused) el.pause();
          if (!playing && inside && Math.abs(el.currentTime - local) > 0.05 && !el.seeking) el.currentTime = local;
        }
      });

      // Efek video (di bawah teks).
      const root = rootRef.current;
      if (root) {
        const filters: string[] = [];
        let transform = '';
        let warm = false;
        let flash = 0;
        let vig = false;
        let bars = false;
        let grain = false;
        draft.effects.forEach((e) => {
          if (t < e.start || t >= Math.min(e.end, total)) return;
          const et = t - e.start;
          switch (e.type) {
            case 'shake': {
              const x0 = W * (0.04 + 0.03 * Math.sin(t * 41));
              const y0 = H * (0.04 + 0.025 * Math.cos(t * 37));
              transform += ` scale(${1 / 0.92}) translate(${-x0}px, ${-y0}px)`;
              break;
            }
            case 'zoom_pulse': {
              const z = 1.08 + 0.06 * Math.sin(et * 9);
              transform += ` translate(${(W * (1 - z)) / 2}px, ${(H * (1 - z)) / 2}px) scale(${z})`;
              break;
            }
            case 'flash':
              flash = Math.max(flash, 0.6 * Math.max(0, 1 - (et % 0.5) / 0.2));
              break;
            case 'blur':
              filters.push('blur(9px)');
              break;
            case 'bw':
              filters.push('grayscale(1)');
              break;
            case 'sepia':
              filters.push('sepia(1)');
              break;
            case 'warm':
              warm = true;
              filters.push('brightness(1.15)');
              break;
            case 'glitch':
              filters.push('contrast(1.25) saturate(1.7)');
              transform += ` translate(${Math.round(6 * Math.sin(t * 73))}px, 0)`;
              break;
            case 'invert':
              filters.push('invert(1)');
              break;
            case 'vignette':
              vig = true;
              break;
            case 'letterbox':
              bars = true;
              break;
            case 'grain':
              grain = true;
              break;
          }
        });
        root.style.filter = filters.join(' ');
        root.style.transform = transform.trim();
        const fx = fxRefs.current;
        if (fx.flash) fx.flash.style.opacity = String(flash);
        if (fx.vig) fx.vig.style.opacity = vig ? '1' : '0';
        if (fx.bars) fx.bars.style.opacity = bars ? '1' : '0';
        if (fx.grain) fx.grain.style.opacity = grain ? '0.35' : '0';
        if (fx.white) fx.white.style.opacity = String(tr?.white ?? 0);
        if (fx.warm) fx.warm.style.opacity = warm ? '1' : '0';
      }
    };
    sync();
    const unsub = clock.subscribe(sync);
    const onSeeked = () => !clock.playing && sync();
    const els = [...mediaEls.current.values()].filter((e): e is HTMLVideoElement => e instanceof HTMLVideoElement);
    els.forEach((el) => {
      el.addEventListener('seeked', onSeeked);
      el.addEventListener('loadedmetadata', onSeeked);
    });
    return () => {
      unsub();
      els.forEach((el) => {
        el.removeEventListener('seeked', onSeeked);
        el.removeEventListener('loadedmetadata', onSeeked);
      });
    };
  }, [clock, placed, total, draft, sources, missing]);

  // Berhenti memutar saat editor ditutup.
  useEffect(() => {
    const m = mediaEls.current;
    const a = audioEls.current;
    const l = layerMedia.current;
    return () => {
      [...m.values(), ...l.values()].forEach((el) => el instanceof HTMLVideoElement && el.pause());
      a.forEach((el) => el.pause());
    };
  }, []);

  const ref = <T,>(map: Map<string, T>, key: string) => (el: T | null) => {
    if (el) map.set(key, el);
    else map.delete(key);
  };

  const curClipAtPointer = () => {
    const tt = Math.min(clock.t, Math.max(0, total - 1e-3));
    return placed.length ? clipAt(placed, tt) : undefined;
  };

  return (
    <div ref={boxRef} className="relative flex h-full w-full items-center justify-center overflow-hidden">
      <style>{FONT_CSS}</style>
      <GrainDefs />
      <div className="relative overflow-hidden shadow-[0_0_0_1px_rgba(255,255,255,0.08)]" style={{ width: W * scale, height: H * scale, background: draft.bgColor }}>
        <div
          className="absolute left-0 top-0 origin-top-left"
          style={{ width: W, height: H, transform: `scale(${scale})` }}
          data-stage="1"
          onPointerDown={(e) => {
            if (e.target !== e.currentTarget && !(e.target as HTMLElement).dataset.media) return;
            const cur = curClipAtPointer();
            onSelect(cur ? { kind: 'clip', id: cur.clip.id } : null);
          }}
        >
          <div ref={rootRef} className="absolute inset-0 isolate origin-top-left" data-media="1">
            <canvas ref={blurRef} width={Math.round(W / 8)} height={Math.round(H / 8)} className="pointer-events-none absolute inset-0 h-full w-full" style={{ filter: 'blur(6px)', transform: 'scale(1.08)', visibility: 'hidden' }} />
            {[...sources.videos, ...sources.images].map((src) => {
              const m = draft.media[src];
              if (!m || missing.has(src)) return null;
              return (
                <div key={src} ref={ref(wrapEls.current, src)} className="pointer-events-none absolute overflow-hidden" style={{ opacity: 0 }}>
                  {m.kind === 'image' ? (
                    <img ref={ref(mediaEls.current, src)} src={mediaUrl(m)} alt="" draggable={false} onError={() => onMediaError(src)} className="absolute max-w-none" />
                  ) : (
                    <video ref={ref(mediaEls.current, src)} src={mediaUrl(m)} playsInline preload="auto" onError={() => onMediaError(src)} className="absolute max-w-none" />
                  )}
                  <div ref={ref(tintEls.current, src)} className="absolute inset-0 mix-blend-multiply" />
                  <div ref={ref(vigEls.current, src)} className="absolute inset-0" />
                </div>
              );
            })}
            <MissingLayer placed={placed} clock={clock} total={total} missing={missing} />
            {draft.layers.map((l) => {
              const m = draft.media[l.source];
              if (!m || missing.has(l.source)) return null;
              const ratio = m.width && m.height ? m.width / m.height : STICKER_RATIO[l.source.replace('sticker:', '')] ?? 1;
              const w = (W * l.width) / 100;
              const h = w / ratio;
              return (
                <div
                  key={l.id}
                  ref={ref(layerEls.current, l.id)}
                  className="absolute"
                  style={{
                    left: (W * l.x) / 100 - w / 2,
                    top: (H * l.y) / 100 - h / 2,
                    width: w,
                    height: h,
                    transform: `rotate(${l.rotate}deg)${l.flip === 'horizontal' ? ' scaleX(-1)' : ''}`,
                    opacity: 0,
                    zIndex: 5,
                  }}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    onSelect({ kind: 'layer', id: l.id });
                  }}
                >
                  {m.kind === 'video' ? (
                    <>
                      <video
                        ref={ref(layerMedia.current, l.id)}
                        src={mediaUrl(m)}
                        playsInline
                        preload="auto"
                        onError={() => onMediaError(l.source)}
                        className="h-full w-full object-cover"
                        style={{ visibility: l.chroma ? 'hidden' : 'visible' }}
                      />
                      {l.chroma && <canvas ref={ref(layerCanvas.current, l.id)} className="absolute inset-0 h-full w-full" />}
                    </>
                  ) : (
                    <img ref={ref(layerMedia.current, l.id)} src={mediaUrl(m)} alt="" draggable={false} onError={() => onMediaError(l.source)} className="h-full w-full object-fill" />
                  )}
                </div>
              );
            })}
          </div>
          {/* Lapisan efek di atas video, di bawah teks. */}
          <div ref={(el) => void (fxRefs.current.warm = el)} className="pointer-events-none absolute inset-0 opacity-0 mix-blend-multiply" style={{ background: 'rgb(255,228,182)' }} />
          <div ref={(el) => void (fxRefs.current.white = el)} className="pointer-events-none absolute inset-0 bg-white opacity-0" />
          <div ref={(el) => void (fxRefs.current.flash = el)} className="pointer-events-none absolute inset-0 bg-white opacity-0" />
          <div
            ref={(el) => void (fxRefs.current.vig = el)}
            className="pointer-events-none absolute inset-0 opacity-0"
            style={{ background: 'radial-gradient(ellipse at center, transparent 40%, rgba(0,0,0,0.85) 100%)' }}
          />
          <div ref={(el) => void (fxRefs.current.grain = el)} className="pointer-events-none absolute inset-0 opacity-0 mix-blend-overlay">
            <svg width="100%" height="100%">
              <rect width="100%" height="100%" filter="url(#vjfx-grain)" />
            </svg>
          </div>
          <div ref={(el) => void (fxRefs.current.bars = el)} className="pointer-events-none absolute inset-0 opacity-0">
            <div className="absolute inset-x-0 top-0 bg-black" style={{ height: H * 0.12 }} />
            <div className="absolute inset-x-0 bottom-0 bg-black" style={{ height: H * 0.12 }} />
          </div>
          <TextLayer draft={draft} W={W} H={H} scale={scale} total={total} clock={clock} selected={selection?.kind === 'text' ? selection.id : null} onSelect={onSelect} onChange={props.onTextChange} />
          <CaptionLayer draft={draft} W={W} H={H} scale={scale} clock={clock} onOpen={props.onCaptionOpen} onChange={props.onCaptionChange} />
          <Handles {...props} W={W} H={H} scale={scale} mediaEls={mediaEls} />
        </div>
        {!draft.clips.length && (
          <button type="button" onClick={onEmptyClick} className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-center text-[13px] text-[var(--text-secondary)]">
            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-white text-[22px] font-medium leading-none text-black">+</span>
            Tambahkan video atau foto
          </button>
        )}
      </div>
      {draft.audios.map((a) => {
        const m = draft.media[a.source];
        if (!m || missing.has(a.source)) return null;
        return <audio key={a.id} ref={ref(audioEls.current, a.id)} src={mediaUrl(m)} preload="auto" onError={() => onMediaError(a.source)} />;
      })}
    </div>
  );
}

function MissingLayer({ placed, clock, total, missing }: { placed: PlacedClip[]; clock: Clock; total: number; missing: Set<string> }) {
  const t = useClockTime(clock);
  if (!missing.size || !placed.length) return null;
  const cur = clipAt(placed, Math.min(t, Math.max(0, total - 1e-3)));
  if (!cur || !missing.has(cur.clip.source)) return null;
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-[#1a0d0d] text-center text-[34px] text-[#f28b82]">
      <ImageOff size={90} />
      Bahan sudah terhapus
    </div>
  );
}

// ---------------------------------------------------------------- Pegangan geser/perbesar/putar

type DragMode = 'move' | 'size' | 'rotate';

function useDrag<T>(onMove: (start: T, dx: number, dy: number, e: PointerEvent, phase: Phase) => void) {
  const st = useRef<{ x0: number; y0: number; start: T; moved: boolean } | null>(null);
  return (e: RPointerEvent, start: T) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    const target = e.currentTarget as HTMLElement;
    target.setPointerCapture(e.pointerId);
    st.current = { x0: e.clientX, y0: e.clientY, start, moved: false };
    const move = (ev: PointerEvent) => {
      const s = st.current;
      if (!s) return;
      const dx = ev.clientX - s.x0;
      const dy = ev.clientY - s.y0;
      if (!s.moved && Math.hypot(dx, dy) < 3) return;
      if (!s.moved) onMove(s.start, 0, 0, ev, 'start');
      s.moved = true;
      onMove(s.start, dx, dy, ev, 'move');
    };
    const up = (ev: PointerEvent) => {
      const s = st.current;
      st.current = null;
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', up);
      target.removeEventListener('pointercancel', up);
      if (s?.moved) onMove(s.start, 0, 0, ev, 'end');
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', up);
    target.addEventListener('pointercancel', up);
  };
}

interface Box {
  cx: number;
  cy: number;
  w: number;
  h: number;
  rotate: number;
}

function Frame({ box, scale, onDown }: { box: Box; scale: number; onDown: (e: RPointerEvent, mode: DragMode) => void }) {
  const px = (v: number) => v / scale;
  return (
    <div
      className="absolute cursor-move touch-none"
      style={{
        left: box.cx - box.w / 2,
        top: box.cy - box.h / 2,
        width: box.w,
        height: box.h,
        transform: `rotate(${box.rotate}deg)`,
        outline: `${px(2)}px solid #fff`,
        boxShadow: `0 0 0 ${px(1)}px rgba(0,0,0,0.4)`,
      }}
      onPointerDown={(e) => onDown(e, 'move')}
    >
      <span
        aria-label="Ubah ukuran"
        onPointerDown={(e) => onDown(e, 'size')}
        className="absolute flex touch-none items-center justify-center rounded-full bg-white"
        style={{ width: px(26), height: px(26), right: px(4), bottom: px(4), cursor: 'nwse-resize' }}
      >
        <svg viewBox="0 0 10 10" style={{ width: px(10), height: px(10) }}>
          <path d="M2 8 8 2M5 8h3V5M2 5V2h3" stroke="#111" strokeWidth="1.4" fill="none" />
        </svg>
      </span>
      <span
        aria-label="Putar"
        onPointerDown={(e) => onDown(e, 'rotate')}
        className="absolute flex touch-none items-center justify-center rounded-full bg-white text-black"
        style={{ width: px(26), height: px(26), left: px(4), bottom: px(4), cursor: 'grab' }}
      >
        <RotateCw style={{ width: px(13), height: px(13) }} strokeWidth={2.6} />
      </span>
    </div>
  );
}

function Handles(p: StageProps & { W: number; H: number; scale: number; mediaEls: React.MutableRefObject<Map<string, HTMLVideoElement | HTMLImageElement>> }) {
  const { draft, placed, clock, selection, W, H, scale, total } = p;
  const t = useClockTime(clock);
  const playing = useClockPlaying(clock);
  const sel = selection;
  const drag = useDrag<{ mode: DragMode; box: Box; base: Record<string, number>; cx0: number; cy0: number; ex: number; ey: number; id: string; kind: 'clip' | 'layer' }>(
    (s, dx, dy, e, phase) => {
      if (phase === 'start' || phase === 'end') {
        if (s.kind === 'clip') p.onClipTransform(s.id, s.base as unknown as Transform, phase);
        else p.onLayerChange(s.id, {}, phase);
        return;
      }
      const ddx = dx / scale;
      const ddy = dy / scale;
      if (s.kind === 'clip') {
        const b = s.base as unknown as Transform;
        let next: Transform = { ...b };
        if (s.mode === 'move') {
          let x = b.x + (ddx / W) * 100;
          let y = b.y + (ddy / H) * 100;
          if (Math.abs(x) < 1.2) x = 0;
          if (Math.abs(y) < 1) y = 0;
          next = { ...b, x: round1(x), y: round1(y) };
        } else if (s.mode === 'size') {
          const r0 = Math.hypot(s.ex - s.cx0, s.ey - s.cy0) || 1;
          const r1 = Math.hypot(e.clientX - s.cx0, e.clientY - s.cy0);
          next = { ...b, scale: Math.round(clamp(b.scale * (r1 / r0), 0.1, 5) * 100) / 100 };
        } else {
          const a0 = Math.atan2(s.ey - s.cy0, s.ex - s.cx0);
          const a1 = Math.atan2(e.clientY - s.cy0, e.clientX - s.cx0);
          let r = b.rotate + ((a1 - a0) * 180) / Math.PI;
          const snapTo = Math.round(r / 90) * 90;
          if (Math.abs(r - snapTo) < 4) r = snapTo;
          next = { ...b, rotate: round1(r) };
        }
        p.onClipTransform(s.id, next, 'move');
      } else {
        const b = s.base;
        if (s.mode === 'move') p.onLayerChange(s.id, { x: round1(clamp(b.x + (ddx / W) * 100, 0, 100)), y: round1(clamp(b.y + (ddy / H) * 100, 0, 100)) }, 'move');
        else if (s.mode === 'size') {
          const r0 = Math.hypot(s.ex - s.cx0, s.ey - s.cy0) || 1;
          const r1 = Math.hypot(e.clientX - s.cx0, e.clientY - s.cy0);
          p.onLayerChange(s.id, { width: round1(clamp(b.width * (r1 / r0), 5, 100)) }, 'move');
        } else {
          const a0 = Math.atan2(s.ey - s.cy0, s.ex - s.cx0);
          const a1 = Math.atan2(e.clientY - s.cy0, e.clientX - s.cx0);
          let r = b.rotate + ((a1 - a0) * 180) / Math.PI;
          const snapTo = Math.round(r / 90) * 90;
          if (Math.abs(r - snapTo) < 4) r = snapTo;
          p.onLayerChange(s.id, { rotate: round1(r) }, 'move');
        }
      }
    }
  );
  if (playing || !sel) return null;
  const stageRect = (e: RPointerEvent) => (e.currentTarget as HTMLElement).closest('[data-stage]')!.getBoundingClientRect();

  if (sel.kind === 'clip') {
    const pc = placed.find((x) => x.clip.id === sel.id);
    const tt = Math.min(t, Math.max(0, total - 1e-3));
    if (!pc || tt < pc.start || tt >= pc.end) return null;
    const c = pc.clip;
    const d = pc.end - pc.start;
    const el = p.mediaEls.current.get(c.source);
    const [sw, sh] = srcSize(el, draft.media[c.source] ?? {}, W, H);
    const b = clipBox(c, d, tt - pc.start, sw, sh, W, H);
    const box: Box = { cx: b.cx, cy: b.cy, w: b.w * b.m.scale, h: b.h * b.m.scale, rotate: b.m.rotate };
    // Nilai dasar tanpa animasi masuk/keluar, supaya animasi tidak ikut tersimpan.
    const cur = interpKeys(c.keyframes.map((k) => ({ ...k, time: Math.min(k.time, d) })), tt - pc.start, c.transform);
    return (
      <Frame
        box={box}
        scale={scale}
        onDown={(e, mode) => {
          const r = stageRect(e);
          drag(e, { mode, box, base: { scale: cur.scale, x: cur.x, y: cur.y, rotate: cur.rotate } as Record<string, number>, cx0: r.left + box.cx * scale, cy0: r.top + box.cy * scale, ex: e.clientX, ey: e.clientY, id: c.id, kind: 'clip' });
        }}
      />
    );
  }
  if (sel.kind === 'layer') {
    const l = draft.layers.find((x) => x.id === sel.id);
    if (!l || t < l.start || t >= l.start + l.length) return null;
    const m = draft.media[l.source];
    const ratio = m?.width && m.height ? m.width / m.height : STICKER_RATIO[l.source.replace('sticker:', '')] ?? 1;
    const w = (W * l.width) / 100;
    const box: Box = { cx: (W * l.x) / 100, cy: (H * l.y) / 100, w, h: w / ratio, rotate: l.rotate };
    return (
      <Frame
        box={box}
        scale={scale}
        onDown={(e, mode) => {
          const r = stageRect(e);
          drag(e, { mode, box, base: { x: l.x, y: l.y, width: l.width, rotate: l.rotate }, cx0: r.left + box.cx * scale, cy0: r.top + box.cy * scale, ex: e.clientX, ey: e.clientY, id: l.id, kind: 'layer' });
        }}
      />
    );
  }
  return null;
}

const round1 = (v: number) => Math.round(v * 10) / 10;

// ---------------------------------------------------------------- Teks

interface TextLayerProps {
  draft: Draft;
  W: number;
  H: number;
  scale: number;
  total: number;
  clock: Clock;
  selected: string | null;
  onSelect: (sel: Selection) => void;
  onChange: StageProps['onTextChange'];
}

function TextLayer({ draft, W, H, scale, total, clock, selected, onSelect, onChange }: TextLayerProps) {
  const t = useClockTime(clock);
  const playing = useClockPlaying(clock);
  const drag = useRef<{ id: string; mode: 'move' | 'size'; x0: number; y0: number; item: TextItem; moved: boolean; cx: number; cy: number } | null>(null);
  const [guides, setGuides] = useState(false);

  const onDown = (e: RPointerEvent, item: TextItem, mode: 'move' | 'size') => {
    e.stopPropagation();
    if (e.button !== 0) return;
    onSelect({ kind: 'text', id: item.id });
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const rect = (e.currentTarget as HTMLElement).closest('[data-stage]')!.getBoundingClientRect();
    drag.current = { id: item.id, mode, x0: e.clientX, y0: e.clientY, item, moved: false, cx: rect.left + (item.x / 100) * rect.width, cy: rect.top + (item.y / 100) * rect.height };
  };
  const onMove = (e: RPointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x0;
    const dy = e.clientY - d.y0;
    if (!d.moved && Math.hypot(dx, dy) < 3) return;
    if (!d.moved) {
      onChange(d.id, {}, 'start');
      if (d.mode === 'move') setGuides(true);
    }
    d.moved = true;
    if (d.mode === 'move') {
      let x = clamp(d.item.x + (dx / scale / W) * 100, 3, 97);
      let y = clamp(d.item.y + (dy / scale / H) * 100, 3, 97);
      if (Math.abs(x - 50) < 1.5) x = 50;
      if (Math.abs(y - 50) < 1.2) y = 50;
      onChange(d.id, { x: round1(x), y: round1(y) }, 'move');
    } else {
      const r0 = Math.hypot(d.x0 - d.cx, d.y0 - d.cy) || 1;
      const r1 = Math.hypot(e.clientX - d.cx, e.clientY - d.cy);
      onChange(d.id, { size: round1(clamp(d.item.size * (r1 / r0), 2.5, 20)) }, 'move');
    }
  };
  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    setGuides(false);
    if (d?.moved) onChange(d.id, {}, 'end');
  };

  return (
    <>
      {guides && (
        <>
          <div className="pointer-events-none absolute left-1/2 top-0 h-full border-l-2 border-dashed border-[#22d3ee]/70" />
          <div className="pointer-events-none absolute left-0 top-1/2 w-full border-t-2 border-dashed border-[#22d3ee]/70" />
        </>
      )}
      {draft.texts.map((item) => {
        const isSel = item.id === selected;
        const end = Math.min(item.end, total);
        const visible = t >= item.start && t < end;
        if (!visible && !isSel) return null;
        const L = textLayout(item, W, H);
        const st = styleOf(item.style);
        const bg = item.background ?? st.background;
        const bgOp = item.background ? item.backgroundOpacity : st.backgroundOpacity;
        // Saat dijeda, teks yang dipilih selalu tampil penuh supaya mudah diatur (animasi tetap ada di hasil).
        const a = !visible ? { opacity: 0.35, dx: 0, dy: 0, k: 1 } : isSel && !playing ? { opacity: 1, dx: 0, dy: 0, k: 1 } : textAnim({ ...item, end }, t, L.fs, W);
        const cx = (W * item.x) / 100 + a.dx;
        const block = L.lineH * L.lines.length;
        const cyb = L.baseY + block / 2;
        const widest = Math.max(...L.lines.map((l) => [...l].length), 1);
        const boxW = Math.min(W, widest * L.fs * 0.62 + L.pad * 2);
        const top = L.baseY - (bg ? L.pad : 0);
        const boxH = block + (bg ? L.pad * 2 : 0);
        const fs = L.fs * a.k;
        return (
          <div key={item.id}>
            {L.lines.map((line, i) => {
              const y0 = L.baseY + i * L.lineH;
              const y = cyb + (y0 - cyb) * a.k + (L.fs * (1 - a.k)) / 2 + a.dy;
              return (
                <div
                  key={i}
                  className="pointer-events-none absolute whitespace-pre"
                  style={{
                    left: cx,
                    top: y,
                    transform: 'translateX(-50%)',
                    fontFamily: fontFamily(item.font),
                    fontSize: fs,
                    lineHeight: 'normal',
                    color: item.color,
                    opacity: a.opacity,
                    padding: bg ? L.pad * a.k : 0,
                    marginTop: bg ? -L.pad * a.k : 0,
                    background: bg ? rgba(bg, bgOp) : undefined,
                    WebkitTextStroke: st.outline && item.outlineWidth > 0 ? `${L.border * 2 * a.k}px ${item.outlineColor}` : undefined,
                    paintOrder: 'stroke fill',
                    textShadow: item.shadow ? `${Math.max(2, Math.round(L.fs * 0.05))}px ${Math.max(2, Math.round(L.fs * 0.05))}px 0 rgba(0,0,0,0.6)` : undefined,
                  }}
                >
                  {line}
                </div>
              );
            })}
            <div
              role="button"
              aria-label={`Teks: ${item.text}`}
              onPointerDown={(e) => onDown(e, item, 'move')}
              onPointerMove={onMove}
              onPointerUp={onUp}
              onPointerCancel={onUp}
              className="absolute cursor-move touch-none"
              style={{
                left: cx - boxW / 2 - 8 / scale,
                top: top - 8 / scale,
                width: boxW + 16 / scale,
                height: boxH + 16 / scale,
                outline: isSel ? `${2 / scale}px solid #fff` : undefined,
                borderRadius: 4 / scale,
              }}
            >
              {isSel && (
                <span
                  aria-label="Ubah ukuran teks"
                  onPointerDown={(e) => onDown(e, item, 'size')}
                  onPointerMove={onMove}
                  onPointerUp={onUp}
                  onPointerCancel={onUp}
                  className="absolute flex touch-none items-center justify-center rounded-full bg-white"
                  style={{ width: 22 / scale, height: 22 / scale, right: -11 / scale, bottom: -11 / scale, cursor: 'nwse-resize' }}
                >
                  <svg viewBox="0 0 10 10" style={{ width: 10 / scale, height: 10 / scale }}>
                    <path d="M2 8 8 2M5 8h3V5M2 5V2h3" stroke="#111" strokeWidth="1.4" fill="none" />
                  </svg>
                </span>
              )}
            </div>
          </div>
        );
      })}
    </>
  );
}
