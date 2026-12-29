// Editor video ala aplikasi edit di HP: pratinjau di atas, timeline dengan garis putar di tengah, alat di bawah.
// Di layar lebar tata letaknya seperti editor desktop (panel kiri, pratinjau tengah, pengaturan kanan).
// Semua perubahan langsung terlihat di browser (gratis); server baru merender saat Ekspor (gratis, tanpa kredit).
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  ChevronLeft,
  Copy,
  Crop as CropIcon,
  Diamond,
  Film,
  Gauge,
  Layers,
  Loader2,
  Minus,
  Move,
  Music2,
  Palette,
  Pause,
  Pencil,
  Play,
  Plus,
  Redo2,
  RectangleVertical,
  Repeat,
  Scissors,
  Snowflake,
  SlidersHorizontal,
  Sparkles,
  Sticker,
  Trash2,
  Type,
  Undo2,
  Volume2,
  Wand2,
  X,
  AudioLines,
  Captions,
  Frame,
} from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { ToastViewport } from '@/components/ui/Primitives';
import { useSession } from '@/lib/session';
import type { SavedVideo } from '@/lib/videos';
import { Clock, useClockPlaying, useClockTime } from '@/lib/editor/clock';
import { mediaFromVideo, resolveRefs } from '@/lib/editor/api';
import { captionCues, type CaptionItem } from '@/lib/editor/captions';
import {
  MAX_CLIPS,
  MAX_EFFECTS,
  MAX_LAYERS,
  MAX_TOTAL,
  NO_TRANSFORM,
  STICKER_RATIO,
  TEXT_TEMPLATES,
  checkExport,
  clamp,
  clipFrom,
  duplicateItem,
  formatTime,
  interpKeys,
  isStill,
  layerFrom,
  listKey,
  loadDrafts,
  newDraft,
  placeClips,
  r3,
  removeItem,
  saveDraft,
  splitAt,
  styleOf,
  totalDuration,
  uid,
  type AudioItem,
  type ClipItem,
  type Draft,
  type EffectItem,
  type LayerItem,
  type MediaRef,
  type SelKind,
  type Selection,
  type TextItem,
  type Transform,
} from '@/lib/editor/model';
import { CaptionPanel, type CaptionPatch, type CaptionTab } from '@/components/editor/Captions';
import { Stage } from '@/components/editor/Stage';
import { MAX_PPS, MIN_PPS, Timeline } from '@/components/editor/Timeline';
import {
  AdjustPanel,
  AnimPanel,
  AudioItemPanel,
  AudioPanel,
  CanvasPanel,
  CropPanel,
  EffectPanel,
  FilterPanel,
  LayerPanel,
  MediaPanel,
  RatioPanel,
  SheetDone,
  SpeedPanel,
  StickerPanel,
  Tabs,
  TextAddPanel,
  TextInspector,
  TransformPanel,
  TransitionPanel,
  VolumePanel,
  type TextTab,
} from '@/components/editor/Panels';
import { ExportDialog } from '@/components/editor/ExportDialog';

type Panel =
  | 'media'
  | 'replace'
  | 'overlay'
  | 'audio'
  | 'text'
  | 'captions'
  | 'sticker'
  | 'effect'
  | 'filter'
  | 'adjust'
  | 'canvas'
  | 'ratio'
  | 'transition'
  | 'speed'
  | 'volume'
  | 'anim'
  | 'crop'
  | 'transform'
  | 'text-edit'
  | 'layer'
  | 'audio-item'
  | 'effect-item'
  | null;
type Phase = 'start' | 'move' | 'end';
type ClipTab = 'dasar' | 'animasi' | 'warna' | 'posisi';

// ---------------------------------------------------------------- Riwayat urungkan

interface Hist {
  past: Draft[];
  present: Draft;
  future: Draft[];
}

function useDraftHistory(initial: Draft) {
  const [h, setH] = useState<Hist>({ past: [], present: initial, future: [] });
  const set = useCallback((fn: (d: Draft) => Draft, record = true) => {
    setH((s) => {
      const next = fn(s.present);
      if (next === s.present) return s;
      const stamped = { ...next, updatedAt: Date.now() };
      return record ? { past: [...s.past.slice(-79), s.present], present: stamped, future: [] } : { ...s, present: stamped };
    });
  }, []);
  /** Titik simpan sebelum perubahan beruntun (geser, ketik, penggeser). */
  const checkpoint = useCallback(() => setH((s) => ({ past: [...s.past.slice(-79), s.present], present: s.present, future: [] })), []);
  const undo = useCallback(() => setH((s) => (s.past.length ? { past: s.past.slice(0, -1), present: s.past[s.past.length - 1], future: [s.present, ...s.future] } : s)), []);
  const redo = useCallback(() => setH((s) => (s.future.length ? { past: [...s.past, s.present], present: s.future[0], future: s.future.slice(1) } : s)), []);
  const reset = useCallback((d: Draft) => setH({ past: [], present: d, future: [] }), []);
  return { draft: h.present, canUndo: h.past.length > 0, canRedo: h.future.length > 0, set, checkpoint, undo, redo, reset };
}

function useIsDesktop() {
  const q = '(min-width: 1024px)';
  const [v, setV] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const on = () => setV(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return v;
}

// ---------------------------------------------------------------- Halaman

export function EditorPage() {
  const { user } = useSession();
  const { pushToast, toasts } = useApp();
  const navigate = useNavigate();
  const { draftId } = useParams();
  const [search] = useSearchParams();
  const desktop = useIsDesktop();
  const userId = user?.id ?? 0;

  const hist = useDraftHistory(newDraft());
  const { draft, set, checkpoint } = hist;
  const [ready, setReady] = useState(false);
  const [loadingNote, setLoadingNote] = useState('');
  const [selection, setSelection] = useState<Selection>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [pps, setPps] = useState(40);
  const [missing, setMissing] = useState<Set<string>>(new Set());
  const [exporting, setExporting] = useState(false);
  const [freshText, setFreshText] = useState<string | null>(null);
  const [textTab, setTextTab] = useState<TextTab>('teks');
  const [captionTab, setCaptionTab] = useState<CaptionTab>('gaya');
  const [clipTab, setClipTab] = useState<ClipTab>('dasar');
  /** Panel kiri desktop (tetap terbuka walau item lain dipilih). */
  const [leftTab, setLeftTab] = useState<Panel>('media');

  const clock = useMemo(() => new Clock(), []);
  useEffect(() => () => clock.dispose(), [clock]);

  const placed = useMemo(() => placeClips(draft), [draft]);
  const total = useMemo(() => totalDuration(draft), [draft]);
  useEffect(() => clock.setTotal(total), [clock, total]);

  const toast = useCallback((msg: string, kind: 'info' | 'error' = 'info') => pushToast(msg, kind === 'error' ? 'danger' : 'info'), [pushToast]);

  // ------------------------------------------------------------ Buka draf / video dari tautan

  useEffect(() => {
    let cancelled = false;
    const ctrl = new AbortController();
    const open = async () => {
      if (draftId) {
        const found = loadDrafts(userId).find((d) => d.id === draftId);
        if (found) {
          hist.reset(found);
          setReady(true);
          return;
        }
      }
      const refs = (search.get('src') ?? '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, MAX_CLIPS);
      const d = newDraft();
      if (refs.length) {
        setLoadingNote('Menyiapkan video…');
        // Video yang baru selesai bisa butuh beberapa detik sampai tersimpan di server.
        let found = new Map<string, SavedVideo>();
        for (let attempt = 0; attempt < 8 && !cancelled; attempt++) {
          try {
            found = await resolveRefs(refs, ctrl.signal);
          } catch {
            /* coba lagi */
          }
          if (refs.every((r) => found.get(r)?.state === 'done' || found.get(r)?.state === 'failed')) break;
          setLoadingNote('Video masih disimpan server, tunggu sebentar…');
          await new Promise((r) => setTimeout(r, 3000));
        }
        if (cancelled) return;
        const media = refs.map((r) => found.get(r)).map((v) => (v ? mediaFromVideo(v) : null));
        media.forEach((m) => {
          if (!m) return;
          d.media[m.source] = m;
          d.clips.push(clipFrom(m));
        });
        const first = media.find(Boolean);
        if (first?.width && first.height && first.width > first.height) d.aspect = '16:9';
        else if (first?.width && first.height && first.width === first.height) d.aspect = '1:1';
        if (first) d.title = first.name.slice(0, 80);
        if (media.some((m) => !m)) toast('Sebagian video tidak ditemukan atau sudah terhapus (lewat 72 jam).', 'error');
      }
      if (cancelled) return;
      if (d.clips.length && userId) saveDraft(userId, d);
      hist.reset(d);
      setReady(true);
      setLoadingNote('');
      const cue = captionCues(d)[0];
      if (cue) {
        setLeftTab('captions');
        // Mulai di subtitle pertama, supaya ganti gayanya langsung kelihatan.
        clock.setTotal(totalDuration(d));
        clock.seek(cue.start + 0.02);
      }
      if (!d.clips.length) setPanel('media');
      navigate(`/edit/${d.id}`, { replace: true });
    };
    void open();
    return () => {
      cancelled = true;
      ctrl.abort();
    };
    // Hanya saat halaman dibuka.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Simpan draf otomatis.
  useEffect(() => {
    if (!ready || !userId) return;
    if (!draft.clips.length && !draft.texts.length && !draft.audios.length) return;
    const t = window.setTimeout(() => saveDraft(userId, draft), 400);
    return () => window.clearTimeout(t);
  }, [draft, ready, userId]);

  // Pilihan yang itemnya sudah terhapus (mis. setelah urungkan) dilepas.
  useEffect(() => {
    if (!selection) return;
    const key = selection.kind === 'transition' ? 'clips' : listKey(selection.kind);
    if (!key || !(draft[key] as Array<{ id: string }>).some((x) => x.id === selection.id)) setSelection(null);
  }, [draft, selection]);

  // ------------------------------------------------------------ Bantuan

  const curPlaced = () => {
    const t = Math.min(clock.t, Math.max(0, total - 1e-3));
    for (let i = placed.length - 1; i >= 0; i--) if (t >= placed[i].start && t < placed[i].end) return placed[i];
    return placed[placed.length - 1];
  };
  /** Klip yang dikenai filter/latar dari bilah utama: yang dipilih, atau yang ada di garis putar. */
  const targetClip = (): ClipItem | undefined =>
    (selection?.kind === 'clip' ? draft.clips.find((c) => c.id === selection.id) : undefined) ?? curPlaced()?.clip;

  const select = (sel: Selection, open = true) => {
    setSelection(sel);
    if (!sel) {
      setPanel(null);
      return;
    }
    if (sel.kind === 'transition') setPanel('transition');
    else if (desktop && open) setPanel(null);
    else if (!desktop) setPanel(null);
    if (sel.kind === 'text') setTextTab('teks');
  };

  const patch = <K extends 'clips' | 'texts' | 'audios' | 'layers' | 'effects'>(key: K, id: string, p: Partial<Draft[K][number]>, phase: Phase | 'once') => {
    if (phase === 'start') {
      checkpoint();
      return;
    }
    if (phase === 'end') return;
    set((d) => ({ ...d, [key]: (d[key] as Array<{ id: string }>).map((x) => (x.id === id ? { ...x, ...p } : x)) }), phase === 'once');
  };
  const onClip = (id: string, p: Partial<ClipItem>, phase: Phase | 'once') => patch('clips', id, p, phase);
  const onText = (id: string, p: Partial<TextItem>, phase: Phase | 'once') => patch('texts', id, p, phase);
  const onAudio = (id: string, p: Partial<AudioItem>, phase: Phase | 'once') => patch('audios', id, p, phase);
  const onLayer = (id: string, p: Partial<LayerItem>, phase: Phase | 'once') => patch('layers', id, p, phase);
  const onEffect = (id: string, p: Partial<EffectItem>, phase: Phase | 'once') => patch('effects', id, p, phase);

  const onCaptions: CaptionPatch = (p, phase) => {
    if (phase === 'start') checkpoint();
    else if (phase !== 'end') set((d) => ({ ...d, captions: { ...d.captions, ...p } }), phase === 'once');
  };
  const onCaptionText = (source: string, id: string, next: (c: CaptionItem) => CaptionItem, phase: Phase) => {
    if (phase === 'start') checkpoint();
    else if (phase === 'move')
      set((d) => ({ ...d, media: { ...d.media, [source]: { ...d.media[source], captions: d.media[source].captions?.map((c) => (c.id === id ? next(c) : c)) } } }), false);
  };
  const openCaptions = () => {
    setSelection(null);
    setLeftTab('captions');
    setPanel(desktop ? null : 'captions');
  };

  /** Posisi klip: disimpan ke keyframe di garis putar bila klip punya keyframe, kalau tidak ke transform. */
  const onClipTransform = (id: string, tf: Transform, phase: Phase) => {
    if (phase === 'start') {
      checkpoint();
      return;
    }
    if (phase === 'end') return;
    const pc = placed.find((x) => x.clip.id === id);
    const tfv = { scale: tf.scale, x: tf.x, y: tf.y, rotate: tf.rotate };
    set((d) => ({
      ...d,
      clips: d.clips.map((c) => {
        if (c.id !== id) return c;
        if (!c.keyframes.length || !pc) return { ...c, transform: tfv };
        const lt = r3(clamp(clock.t - pc.start, 0, pc.end - pc.start));
        const i = c.keyframes.findIndex((k) => Math.abs(k.time - lt) < 0.05);
        const keyframes = i >= 0 ? c.keyframes.map((k, j) => (j === i ? { ...k, ...tfv } : k)) : [...c.keyframes, { time: lt, ...tfv }];
        return { ...c, keyframes };
      }),
    }), false);
  };

  // ------------------------------------------------------------ Tambah

  const addMedia = (list: MediaRef[]) => {
    if (!list.length) return;
    const room = MAX_CLIPS - draft.clips.length;
    if (room <= 0) {
      toast(`Maksimal ${MAX_CLIPS} klip.`, 'error');
      return;
    }
    const items = list.slice(0, room);
    const cur = draft.clips.length ? curPlaced() : undefined;
    const at = cur ? cur.index + 1 : draft.clips.length;
    const clips = items.map(clipFrom);
    const startT = cur ? cur.end : total;
    set((d) => {
      const media = { ...d.media };
      items.forEach((m) => (media[m.source] = m));
      const next = [...d.clips];
      next.splice(at, 0, ...clips);
      let aspect = d.aspect;
      if (!d.clips.length && items[0].width && items[0].height) {
        aspect = items[0].width > items[0].height ? '16:9' : items[0].width === items[0].height ? '1:1' : '9:16';
      }
      return { ...d, media, clips: next, aspect, title: d.title || items[0].name.slice(0, 80) };
    });
    clock.pause();
    window.setTimeout(() => clock.seek(startT), 0);
    setSelection({ kind: 'clip', id: clips[0].id });
    setPanel(null);
  };

  const replaceClip = (list: MediaRef[]) => {
    const m = list[0];
    const c = selection?.kind === 'clip' ? draft.clips.find((x) => x.id === selection.id) : undefined;
    if (!m || !c) return;
    const old = draft.media[c.source];
    const oldLen = old?.kind === 'image' || c.freeze ? c.duration : (c.trimEnd - c.trimStart) / c.speed;
    set((d) => ({
      ...d,
      media: { ...d.media, [m.source]: m },
      clips: d.clips.map((x) =>
        x.id !== c.id
          ? x
          : {
              ...x,
              source: m.source,
              freeze: false,
              reverse: false,
              trimStart: 0,
              trimEnd: m.kind === 'image' ? 0 : r3(Math.min(m.durationS ?? oldLen, oldLen * x.speed)),
              duration: r3(Math.min(oldLen, 15)),
            }
      ),
    }));
    setPanel(null);
    toast('Klip diganti.');
  };

  const addOverlay = (list: MediaRef[]) => {
    const m = list[0];
    if (!m) return;
    if (draft.layers.length >= MAX_LAYERS) {
      toast(`Maksimal ${MAX_LAYERS} overlay & stiker.`, 'error');
      return;
    }
    const start = total > 0 && clock.t >= total - 0.3 ? Math.max(0, total - 3) : clock.t;
    const len = m.kind === 'video' ? Math.min(m.durationS ?? 3, Math.max(1, (total || 5) - start)) : Math.min(3, Math.max(1, (total || 3) - start));
    const l = layerFrom(m, start, len);
    set((d) => ({ ...d, media: { ...d.media, [m.source]: m }, layers: [...d.layers, l] }));
    setSelection({ kind: 'layer', id: l.id });
    setPanel(desktop ? null : null);
  };

  const addSticker = (id: string) => {
    const ratio = STICKER_RATIO[id] ?? 1;
    addOverlay([{ source: `sticker:${id}`, kind: 'image', name: 'Stiker', durationS: null, width: Math.round(500 * ratio), height: 500 }]);
  };

  const addText = (tpl?: (typeof TEXT_TEMPLATES)[number]) => {
    const st = styleOf(tpl?.style ?? 'outline');
    const start = total > 0 && clock.t >= total - 0.3 ? Math.max(0, total - 3) : clock.t;
    const item: TextItem = {
      id: uid(),
      text: tpl?.text ?? 'Ketik teks',
      start: r3(start),
      end: r3(Math.min(start + 3, total > 0 ? Math.max(total, start + 1) : start + 3, MAX_TOTAL)),
      x: 50,
      y: tpl?.y ?? 50,
      size: tpl?.size ?? 7,
      style: st.id,
      color: tpl?.color ?? st.color,
      animation: tpl?.animation ?? 'fade',
      animationOut: 'fade',
      font: tpl?.font ?? 'montserrat',
      outlineWidth: 1,
      outlineColor: '#000000',
      shadow: st.id === 'plain',
      background: null,
      backgroundOpacity: 0.85,
    };
    set((d) => ({ ...d, texts: [...d.texts, item] }));
    setSelection({ kind: 'text', id: item.id });
    setFreshText(item.id);
    setTextTab('teks');
    setPanel(desktop ? null : 'text-edit');
  };

  const addAudio = (m: MediaRef) => {
    const dur = m.durationS ?? 10;
    const start = clock.t < total - 0.1 ? r3(clock.t) : 0;
    const room = total > 0 ? total - start : dur;
    const sfx = m.source.startsWith('sfx:');
    const item: AudioItem = {
      id: uid(),
      source: m.source,
      start,
      trimStart: 0,
      trimEnd: r3(sfx ? dur : Math.min(dur, Math.max(room, 1))),
      volume: 1,
      fadeIn: 0,
      fadeOut: 0,
      denoise: false,
      voice: 'none',
      duck: false,
    };
    set((d) => ({ ...d, media: { ...d.media, [m.source]: m }, audios: [...d.audios, item] }));
    setSelection({ kind: 'audio', id: item.id });
    if (!desktop) setPanel(null);
  };

  const addEffect = (type: string) => {
    if (selection?.kind === 'effect') {
      onEffect(selection.id, { type }, 'once');
      return;
    }
    if (draft.effects.length >= MAX_EFFECTS) {
      toast(`Maksimal ${MAX_EFFECTS} efek.`, 'error');
      return;
    }
    const start = total > 0 && clock.t >= total - 0.3 ? Math.max(0, total - 2) : clock.t;
    const e: EffectItem = { id: uid(), type, start: r3(start), end: r3(Math.min(start + 2, Math.max(total, start + 0.5))) };
    set((d) => ({ ...d, effects: [...d.effects, e] }));
    setSelection({ kind: 'effect', id: e.id });
    if (!desktop) setPanel(null);
  };

  const extractAudio = () => {
    const c = targetClip();
    const m = c ? draft.media[c.source] : undefined;
    if (!c || !m || m.kind !== 'video' || isStill(c, draft.media)) {
      toast('Pilih klip video dulu.', 'error');
      return;
    }
    if (c.speed !== 1 || c.reverse) {
      toast('Ekstrak suara hanya untuk klip berkecepatan normal (1x) dan tidak mundur.', 'error');
      return;
    }
    const pc = placed.find((x) => x.clip.id === c.id)!;
    const item: AudioItem = {
      id: uid(),
      source: c.source,
      start: r3(pc.start),
      trimStart: c.trimStart,
      trimEnd: c.trimEnd,
      volume: c.volume || 1,
      fadeIn: 0,
      fadeOut: 0,
      denoise: c.denoise,
      voice: c.voice,
      duck: false,
    };
    set((d) => ({
      ...d,
      media: { ...d.media, [c.source]: { ...m } },
      audios: [...d.audios, item],
      clips: d.clips.map((x) => (x.id === c.id ? { ...x, volume: 0 } : x)),
    }));
    setSelection({ kind: 'audio', id: item.id });
    toast('Suara dipisah ke jalur audio. Klip dibisukan.');
  };

  const freezeFrame = () => {
    const c = targetClip();
    const pc = c ? placed.find((x) => x.clip.id === c.id) : undefined;
    if (!c || !pc || isStill(c, draft.media)) {
      toast('Letakkan garis putar di klip video.', 'error');
      return;
    }
    if (draft.clips.length >= MAX_CLIPS) {
      toast(`Maksimal ${MAX_CLIPS} klip.`, 'error');
      return;
    }
    const lt = clamp(clock.t - pc.start, 0, pc.end - pc.start);
    const at = r3(c.reverse ? c.trimEnd - lt * c.speed : c.trimStart + lt * c.speed);
    const frozen: ClipItem = { ...c, id: uid(), freeze: true, reverse: false, trimStart: at, duration: 2, transition: null, animIn: null, animOut: null, keyframes: [] };
    const split = lt > 0.3 && lt < pc.end - pc.start - 0.3 ? splitAt(draft, { kind: 'clip', id: c.id }, clock.t) : null;
    set((d) => {
      const base = split ? split.draft : d;
      const clips = [...base.clips];
      const idx = clips.findIndex((x) => x.id === c.id);
      clips.splice(idx + 1, 0, frozen);
      return { ...base, clips };
    });
    setSelection({ kind: 'clip', id: frozen.id });
    toast('Frame dibekukan 2 detik.');
  };

  const toggleKeyframe = () => {
    const c = selection?.kind === 'clip' ? draft.clips.find((x) => x.id === selection.id) : undefined;
    const pc = c ? placed.find((x) => x.clip.id === c.id) : undefined;
    if (!c || !pc || clock.t < pc.start || clock.t > pc.end) {
      toast('Pilih klip dan letakkan garis putar di klip itu.', 'error');
      return;
    }
    const lt = r3(clamp(clock.t - pc.start, 0, pc.end - pc.start));
    const i = c.keyframes.findIndex((k) => Math.abs(k.time - lt) < 0.05);
    if (i >= 0) {
      onClip(c.id, { keyframes: c.keyframes.filter((_, j) => j !== i) }, 'once');
      return;
    }
    const cur = interpKeys(c.keyframes, lt, c.transform);
    onClip(c.id, { keyframes: [...c.keyframes, { time: lt, scale: cur.scale, x: cur.x, y: cur.y, rotate: cur.rotate }] }, 'once');
    if (c.keyframes.length === 0) toast('Keyframe ditambah. Pindah garis putar, ubah posisi/ukuran, lalu tambah keyframe lagi.');
  };

  const reorder = (from: number, to: number) =>
    set((d) => {
      const clips = [...d.clips];
      const [c] = clips.splice(from, 1);
      clips.splice(to, 0, c);
      return { ...d, clips: clips.map((x, i) => (i === 0 ? { ...x, transition: null } : x)) };
    });

  const split = () => {
    let sel = selection;
    if (!sel || sel.kind === 'transition') {
      const cur = placed.find((p) => clock.t > p.start && clock.t < p.end);
      sel = cur ? { kind: 'clip', id: cur.clip.id } : null;
    }
    const r = splitAt(draft, sel, clock.t);
    if (!r) {
      toast('Letakkan garis putar di tengah item yang mau dipisah.', 'error');
      return;
    }
    set(() => r.draft);
    if (sel) setSelection({ kind: sel.kind, id: r.id });
  };
  const remove = () => {
    if (!selection) return;
    set((d) => removeItem(d, selection));
    setSelection(null);
    setPanel(null);
  };
  const duplicate = () => {
    const r = duplicateItem(draft, selection);
    if (!r || !selection) return;
    set(() => r.draft);
    setSelection({ kind: selection.kind, id: r.id });
  };

  const applyAll = (fields: Array<keyof ClipItem>) => {
    const c = targetClip();
    if (!c) return;
    set((d) => ({ ...d, clips: d.clips.map((x) => ({ ...x, ...Object.fromEntries(fields.map((f) => [f, c[f]])) })) }));
    toast('Diterapkan ke semua klip.');
  };

  const videoClips = draft.clips.filter((c) => draft.media[c.source]?.kind === 'video' && !c.freeze);
  const allMuted = videoClips.length > 0 && videoClips.every((c) => c.volume <= 0);
  const toggleMute = () => set((d) => ({ ...d, clips: d.clips.map((c) => (d.media[c.source]?.kind === 'video' ? { ...c, volume: allMuted ? 1 : 0 } : c)) }));

  const onMediaError = useCallback((source: string) => setMissing((m) => (m.has(source) ? m : new Set(m).add(source))), []);

  const startExport = () => {
    clock.pause();
    const check = checkExport(draft, missing);
    if (!check.ok) {
      toast(check.message!, 'error');
      return;
    }
    setExporting(true);
  };

  // ------------------------------------------------------------ Pintasan keyboard

  const actions = useRef({ split, remove, duplicate, undo: hist.undo, redo: hist.redo, toggleKeyframe });
  actions.current = { split, remove, duplicate, undo: hist.undo, redo: hist.redo, toggleKeyframe };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (e.code === 'Space') {
        e.preventDefault();
        clock.toggle();
      } else if (mod && k === 'z') {
        e.preventDefault();
        if (e.shiftKey) actions.current.redo();
        else actions.current.undo();
      } else if (mod && k === 'y') {
        e.preventDefault();
        actions.current.redo();
      } else if ((mod && k === 'b') || (!mod && k === 's')) {
        e.preventDefault();
        actions.current.split();
      } else if (mod && k === 'd') {
        e.preventDefault();
        actions.current.duplicate();
      } else if (!mod && k === 'k') {
        actions.current.toggleKeyframe();
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        actions.current.remove();
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        clock.pause();
        clock.seek(clock.t + (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 1 : 1 / 30));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [clock]);

  // ------------------------------------------------------------ Isi panel

  const selClip = selection?.kind === 'clip' ? draft.clips.find((c) => c.id === selection.id) : undefined;
  const selText = selection?.kind === 'text' ? draft.texts.find((c) => c.id === selection.id) : undefined;
  const selAudio = selection?.kind === 'audio' ? draft.audios.find((c) => c.id === selection.id) : undefined;
  const selLayer = selection?.kind === 'layer' ? draft.layers.find((c) => c.id === selection.id) : undefined;
  const selEffect = selection?.kind === 'effect' ? draft.effects.find((c) => c.id === selection.id) : undefined;
  const selTrans = selection?.kind === 'transition' ? draft.clips.find((c) => c.id === selection.id) : undefined;
  const tClip = targetClip();
  const tStill = tClip ? isStill(tClip, draft.media) : false;

  const clipEdit = (c: ClipItem) => (p: Partial<ClipItem>) => onClip(c.id, p, 'move');

  const panelBody = (p: Panel): ReactNode => {
    switch (p) {
      case 'media':
        return <MediaPanel onAdd={addMedia} onError={(m) => toast(m, 'error')} />;
      case 'replace':
        return <MediaPanel onAdd={replaceClip} onError={(m) => toast(m, 'error')} title="Pilih pengganti" />;
      case 'overlay':
        return <MediaPanel onAdd={addOverlay} onError={(m) => toast(m, 'error')} title="Tambah sebagai overlay" />;
      case 'audio':
        return (
          <AudioPanel
            media={draft.media}
            allMuted={allMuted}
            hasVideoClips={videoClips.length > 0}
            canExtract={!!tClip && draft.media[tClip.source]?.kind === 'video' && !tStill}
            onAddAudio={addAudio}
            onExtract={extractAudio}
            onToggleMute={toggleMute}
            onError={(m) => toast(m, 'error')}
          />
        );
      case 'text':
        return <TextAddPanel onAdd={addText} />;
      case 'captions':
        return <CaptionPanel draft={draft} clock={clock} tab={captionTab} onTab={setCaptionTab} onStyle={onCaptions} onText={onCaptionText} />;
      case 'sticker':
        return <StickerPanel onAdd={addSticker} />;
      case 'effect':
      case 'effect-item':
        return <EffectPanel value={selEffect?.type} onPick={addEffect} />;
      case 'ratio':
        return <RatioPanel value={draft.aspect} onChange={(aspect) => set((d) => ({ ...d, aspect }))} />;
      case 'canvas':
        return (
          <CanvasPanel
            fit={tClip?.fit ?? null}
            canvas={draft.canvas}
            bgColor={draft.bgColor}
            onFit={(fit) => tClip && onClip(tClip.id, { fit }, 'once')}
            onCanvas={(canvas) => set((d) => ({ ...d, canvas }))}
            onColor={(bgColor) => set((d) => ({ ...d, bgColor }))}
            onAllFit={() => applyAll(['fit'])}
          />
        );
      case 'filter':
        return tClip ? <FilterPanel clip={tClip} onStart={checkpoint} onChange={clipEdit(tClip)} onAll={() => applyAll(['filter', 'filterAmount'])} /> : <NoClip />;
      case 'adjust':
        return tClip ? <AdjustPanel clip={tClip} onStart={checkpoint} onChange={clipEdit(tClip)} onAll={() => applyAll(['adjust'])} /> : <NoClip />;
      case 'transition':
        return selTrans ? (
          <TransitionPanel
            value={selTrans.transition?.type ?? null}
            duration={selTrans.transition?.duration ?? 0.5}
            onPick={(type) => onClip(selTrans.id, { transition: { type, duration: selTrans.transition?.duration ?? 0.5 } }, 'once')}
            onDuration={(duration) => onClip(selTrans.id, { transition: { type: selTrans.transition?.type ?? 'fade', duration } }, 'move')}
            onStart={checkpoint}
            onRemove={() => onClip(selTrans.id, { transition: null }, 'once')}
            onAll={() => {
              const tr = selTrans.transition;
              set((d) => ({ ...d, clips: d.clips.map((c, i) => (i === 0 ? c : { ...c, transition: tr ? { ...tr } : null })) }));
              toast('Transisi dipasang di semua sambungan.');
            }}
          />
        ) : null;
      case 'speed':
        return selClip ? <SpeedPanel clip={selClip} still={isStill(selClip, draft.media)} onStart={checkpoint} onChange={clipEdit(selClip)} onFreeze={freezeFrame} /> : null;
      case 'volume':
        return selClip ? (
          <VolumePanel
            value={selClip.volume}
            onVolume={(volume) => onClip(selClip.id, { volume }, 'move')}
            denoise={selClip.denoise}
            onDenoise={(denoise) => onClip(selClip.id, { denoise }, 'move')}
            voice={selClip.voice}
            onVoice={(voice) => onClip(selClip.id, { voice }, 'move')}
            onStart={checkpoint}
          />
        ) : null;
      case 'anim':
        return selClip ? <AnimPanel clip={selClip} onStart={checkpoint} onChange={clipEdit(selClip)} /> : null;
      case 'crop':
        return selClip ? (
          <CropPanel
            clip={selClip}
            onStart={checkpoint}
            onChange={clipEdit(selClip)}
            onRotate90={() => {
              checkpoint();
              const cur = selClip.transform;
              onClipTransform(selClip.id, { ...cur, rotate: (Math.round(cur.rotate / 90) * 90 + 90) % 360 }, 'move');
            }}
          />
        ) : null;
      case 'transform':
        if (!selClip) return null;
        {
          const pc = placed.find((x) => x.clip.id === selClip.id);
          const lt = pc ? clamp(clock.t - pc.start, 0, pc.end - pc.start) : 0;
          const tf = selClip.keyframes.length ? interpKeys(selClip.keyframes, lt, selClip.transform) : selClip.transform;
          return (
            <TransformPanel
              tf={{ scale: tf.scale, x: tf.x, y: tf.y, rotate: tf.rotate }}
              keyed={selClip.keyframes.length > 0}
              onStart={checkpoint}
              onChange={(t) => onClipTransform(selClip.id, t, 'move')}
              onReset={() => onClip(selClip.id, { transform: { ...NO_TRANSFORM }, keyframes: [] }, 'once')}
            />
          );
        }
      case 'text-edit':
        return selText ? (
          <TextInspector key={selText.id} item={selText} tab={textTab} onTab={setTextTab} autoFocus={freshText === selText.id && !desktop && textTab === 'teks'} onStart={checkpoint} onChange={(p) => onText(selText.id, p, 'move')} />
        ) : null;
      case 'layer':
        return selLayer ? <LayerPanel layer={selLayer} media={draft.media[selLayer.source]} onStart={checkpoint} onChange={(p) => onLayer(selLayer.id, p, 'move')} /> : null;
      case 'audio-item':
        return selAudio ? <AudioItemPanel item={selAudio} media={draft.media[selAudio.source]} onStart={checkpoint} onChange={(p) => onAudio(selAudio.id, p, 'move')} /> : null;
      default:
        return null;
    }
  };
  const panelTitle: Record<Exclude<Panel, null>, string> = {
    media: 'Tambah video & foto',
    replace: 'Ganti klip',
    overlay: 'Overlay (video di atas video)',
    audio: 'Audio',
    text: 'Teks',
    captions: 'Subtitle',
    sticker: 'Stiker',
    effect: 'Efek video',
    'effect-item': 'Efek video',
    filter: 'Filter',
    adjust: 'Sesuaikan warna',
    canvas: 'Latar & ukuran',
    ratio: 'Rasio layar',
    transition: 'Transisi',
    speed: tStill ? 'Durasi' : 'Kecepatan',
    volume: 'Volume & suara',
    anim: 'Animasi klip',
    crop: 'Potong, putar & cermin',
    transform: 'Posisi & ukuran',
    'text-edit': 'Edit teks',
    layer: 'Overlay',
    'audio-item': 'Audio',
  };

  if (!ready) {
    return (
      <div className="fixed inset-0 flex flex-col items-center justify-center gap-3 bg-[#0a0a0b] text-[14px] text-white/70">
        <Loader2 size={26} className="animate-spin" />
        {loadingNote || 'Membuka editor…'}
      </div>
    );
  }

  const header = (
    <header className="flex h-[52px] shrink-0 items-center gap-2 border-b border-white/[0.06] px-2 sm:px-3">
      <button type="button" aria-label="Keluar dari editor" onClick={() => navigate('/proyek')} className="flex h-10 w-10 items-center justify-center rounded-full text-white hover:bg-white/10">
        {desktop ? <ArrowLeft size={19} /> : <X size={21} />}
      </button>
      {desktop ? (
        <input
          value={draft.title}
          onFocus={checkpoint}
          onChange={(e) => set((d) => ({ ...d, title: e.target.value.slice(0, 80) }), false)}
          placeholder="Draf tanpa judul"
          aria-label="Judul draf"
          className="h-9 w-[280px] rounded-lg bg-transparent px-2 text-[14.5px] text-white outline-none placeholder:text-white/40 hover:bg-white/[0.05] focus:bg-white/[0.08]"
        />
      ) : (
        <span className="min-w-0 flex-1" />
      )}
      {desktop && <span className="flex-1" />}
      <button
        type="button"
        onClick={() => setPanel(panel === 'ratio' && !desktop ? null : 'ratio')}
        className="flex h-9 items-center gap-1.5 rounded-full bg-white/[0.08] px-3 text-[13px] font-medium text-white hover:bg-white/[0.14]"
      >
        <RectangleVertical size={14} /> {draft.aspect}
      </button>
      <button type="button" onClick={startExport} disabled={!draft.clips.length} className="h-9 rounded-full bg-white px-4 text-[14px] font-medium text-black hover:bg-white/85 disabled:opacity-40">
        Ekspor
      </button>
    </header>
  );

  const stage = (
    <Stage
      draft={draft}
      placed={placed}
      total={total}
      clock={clock}
      missing={missing}
      selection={selection}
      onSelect={(s) => select(s)}
      onTextChange={(id, p, phase) => onText(id, p, phase)}
      onLayerChange={(id, p, phase) => onLayer(id, p, phase)}
      onClipTransform={onClipTransform}
      onMediaError={onMediaError}
      onCaptionOpen={openCaptions}
      onCaptionChange={onCaptions}
      onEmptyClick={() => setPanel('media')}
    />
  );

  const timeline = (
    <Timeline
      draft={draft}
      placed={placed}
      total={total}
      clock={clock}
      selection={selection}
      missing={missing}
      pps={pps}
      onZoom={setPps}
      onSelect={(s) => select(s)}
      onClip={onClip}
      onReorder={reorder}
      onText={onText}
      onAudio={onAudio}
      onLayer={onLayer}
      onEffect={onEffect}
      onCaption={openCaptions}
      onAddMedia={() => setPanel('media')}
      onAddText={() => (desktop ? setPanel('text') : addText())}
      onAddAudio={() => setPanel('audio')}
    />
  );

  const keyframeBtn = selClip ? <KeyframeButton clock={clock} clip={selClip} placed={placed} onClick={toggleKeyframe} /> : null;
  const controls = <Controls clock={clock} total={total} canUndo={hist.canUndo} canRedo={hist.canRedo} onUndo={hist.undo} onRedo={hist.redo} compact={!desktop} extra={keyframeBtn} />;

  // ------------------------------------------------------------ Desktop

  if (desktop) {
    const tabs: Array<{ id: Exclude<Panel, null>; label: string; icon: ReactNode }> = [
      { id: 'media', label: 'Media', icon: <Film size={18} /> },
      { id: 'audio', label: 'Audio', icon: <Music2 size={18} /> },
      { id: 'text', label: 'Teks', icon: <Type size={18} /> },
      { id: 'captions', label: 'Subtitle', icon: <Captions size={18} /> },
      { id: 'sticker', label: 'Stiker', icon: <Sticker size={18} /> },
      { id: 'overlay', label: 'Overlay', icon: <Layers size={18} /> },
      { id: 'effect', label: 'Efek', icon: <Sparkles size={18} /> },
      { id: 'filter', label: 'Filter', icon: <Wand2 size={18} /> },
      { id: 'adjust', label: 'Warna', icon: <SlidersHorizontal size={18} /> },
      { id: 'canvas', label: 'Latar', icon: <Frame size={18} /> },
    ];
    const leftIds = tabs.map((t) => t.id);
    const leftPanel: Exclude<Panel, null> = panel && leftIds.includes(panel) ? panel : leftTab && leftIds.includes(leftTab) ? leftTab : 'media';
    const setLeftPanel = (p: Panel) => {
      setLeftTab(p);
      setPanel(null);
    };
    const inspector = selClip ? (
      <>
        <Tabs<ClipTab>
          value={clipTab}
          onChange={setClipTab}
          items={[
            { id: 'dasar', label: 'Dasar' },
            { id: 'animasi', label: 'Animasi' },
            { id: 'warna', label: 'Warna' },
            { id: 'posisi', label: 'Posisi' },
          ]}
        />
        {clipTab === 'dasar' && (
          <div className="flex flex-col gap-6">
            {panelBody('speed')}
            {!isStill(selClip, draft.media) && panelBody('volume')}
            <div className="grid grid-cols-2 gap-2">
              <SideBtn icon={<Repeat size={15} />} label="Ganti klip" onClick={() => setPanel('replace')} />
              <SideBtn icon={<AudioLines size={15} />} label="Ekstrak suara" onClick={extractAudio} disabled={isStill(selClip, draft.media)} />
            </div>
          </div>
        )}
        {clipTab === 'animasi' && panelBody('anim')}
        {clipTab === 'warna' && (
          <div className="flex flex-col gap-6">
            {panelBody('filter')}
            {panelBody('adjust')}
          </div>
        )}
        {clipTab === 'posisi' && (
          <div className="flex flex-col gap-6">
            {panelBody('transform')}
            {panelBody('crop')}
            {panelBody('canvas')}
          </div>
        )}
      </>
    ) : selText ? (
      panelBody('text-edit')
    ) : selLayer ? (
      panelBody('layer')
    ) : selAudio ? (
      panelBody('audio-item')
    ) : selEffect ? (
      panelBody('effect-item')
    ) : selTrans ? (
      panelBody('transition')
    ) : null;
    const inspectorTitle = selClip
      ? isStill(selClip, draft.media)
        ? selClip.freeze
          ? 'Frame beku'
          : 'Foto'
        : 'Klip video'
      : selText
        ? 'Teks'
        : selLayer
          ? selLayer.source.startsWith('sticker:')
            ? 'Stiker'
            : 'Overlay'
          : selAudio
            ? 'Audio'
            : selEffect
              ? 'Efek'
              : selTrans
                ? 'Transisi'
                : '';
    return (
      <div className="fixed inset-0 flex flex-col bg-[#0a0a0b] text-white">
        {header}
        <div className="flex min-h-0 flex-1">
          <aside className="flex w-[356px] shrink-0 border-r border-white/[0.06]">
            <nav className="flex w-[68px] shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-white/[0.06] p-1.5" aria-label="Panel editor">
              {tabs.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  aria-pressed={leftPanel === t.id}
                  onClick={() => setLeftPanel(t.id)}
                  className={`flex flex-col items-center gap-1 rounded-xl py-2 text-[11px] ${leftPanel === t.id ? 'bg-white/[0.1] text-white' : 'text-white/60 hover:bg-white/[0.05] hover:text-white'}`}
                >
                  {t.icon}
                  {t.label}
                </button>
              ))}
            </nav>
            <div className="min-w-0 flex-1 overflow-y-auto p-4">
              <h3 className="mb-3 text-[15px] font-medium">{panelTitle[leftPanel]}</h3>
              {(leftPanel === 'filter' || leftPanel === 'adjust' || leftPanel === 'canvas') && tClip && (
                <p className="-mt-1.5 mb-3 text-[12px] text-white/45">Untuk klip di garis putar. Pilih klip lain di timeline untuk mengubahnya.</p>
              )}
              {panelBody(leftPanel)}
            </div>
          </aside>
          <main className="flex min-w-0 flex-1 flex-col">
            <div className="min-h-0 flex-1 p-3">{stage}</div>
            {controls}
          </main>
          <aside className="w-[312px] shrink-0 overflow-y-auto border-l border-white/[0.06] p-4">
            {panel === 'ratio' ? (
              <>
                <h3 className="mb-3 text-[15px] font-medium">Rasio layar</h3>
                {panelBody('ratio')}
              </>
            ) : panel === 'replace' ? (
              <>
                <h3 className="mb-3 text-[15px] font-medium">Ganti klip</h3>
                {panelBody('replace')}
              </>
            ) : inspector ? (
              <>
                <h3 className="mb-3 text-[15px] font-medium">{inspectorTitle}</h3>
                {inspector}
              </>
            ) : (
              <div className="flex flex-col gap-3 text-[13px] leading-relaxed text-white/55">
                <h3 className="text-[15px] font-medium text-white">Pengaturan</h3>
                <p>Klik klip, teks, stiker, efek, musik, atau tombol sambungan di timeline untuk mengaturnya.</p>
                <ul className="space-y-1.5 text-[12.5px]">
                  <li><Kbd>Spasi</Kbd> putar / jeda</li>
                  <li><Kbd>S</Kbd> atau <Kbd>Ctrl B</Kbd> pisah di garis putar</li>
                  <li><Kbd>K</Kbd> tambah/hapus keyframe klip</li>
                  <li><Kbd>Delete</Kbd> hapus yang dipilih</li>
                  <li><Kbd>Ctrl D</Kbd> duplikat</li>
                  <li><Kbd>Ctrl Z</Kbd> urungkan · <Kbd>Ctrl Y</Kbd> ulangi</li>
                  <li><Kbd>Ctrl</Kbd> + scroll di timeline untuk zoom</li>
                </ul>
                <p className="text-[12.5px]">Durasi {formatTime(total)} dari maksimal {formatTime(MAX_TOTAL)}.</p>
              </div>
            )}
          </aside>
        </div>
        <div className="flex h-[300px] shrink-0 flex-col border-t border-white/[0.06]">
          <div className="flex h-11 shrink-0 items-center gap-1 px-3">
            <ToolBtn label="Urungkan (Ctrl Z)" icon={<Undo2 size={17} />} disabled={!hist.canUndo} onClick={hist.undo} />
            <ToolBtn label="Ulangi (Ctrl Y)" icon={<Redo2 size={17} />} disabled={!hist.canRedo} onClick={hist.redo} />
            <span className="mx-1.5 h-5 w-px bg-white/10" />
            <ToolBtn label="Pisah (S)" icon={<Scissors size={17} />} disabled={!draft.clips.length} onClick={split} />
            <ToolBtn label="Duplikat (Ctrl D)" icon={<Copy size={17} />} disabled={!selection || selection.kind === 'transition'} onClick={duplicate} />
            <ToolBtn label="Hapus (Delete)" icon={<Trash2 size={17} />} disabled={!selection} onClick={remove} />
            <ToolBtn label="Bekukan frame" icon={<Snowflake size={17} />} disabled={!tClip || tStill} onClick={freezeFrame} />
            <ToolBtn label="Keyframe (K)" icon={<Diamond size={16} />} disabled={!selClip} onClick={toggleKeyframe} />
            <span className="flex-1" />
            <ToolBtn label="Perkecil" icon={<Minus size={16} />} onClick={() => setPps((p) => Math.max(MIN_PPS, p / 1.4))} />
            <input
              type="range"
              aria-label="Zoom timeline"
              min={Math.log(MIN_PPS)}
              max={Math.log(MAX_PPS)}
              step={0.01}
              value={Math.log(pps)}
              onChange={(e) => setPps(Math.exp(Number(e.target.value)))}
              className="vj-range w-28"
            />
            <ToolBtn label="Perbesar" icon={<Plus size={16} />} onClick={() => setPps((p) => Math.min(MAX_PPS, p * 1.4))} />
          </div>
          <div className="min-h-0 flex-1">{timeline}</div>
        </div>
        {exporting && <ExportDialog draft={draft} onResolution={(resolution) => set((d) => ({ ...d, resolution }))} onClose={() => setExporting(false)} />}
        <ToastViewport toasts={toasts} />
      </div>
    );
  }

  // ------------------------------------------------------------ HP

  const kind: SelKind | 'image' | null = selClip ? (isStill(selClip, draft.media) ? 'image' : 'clip') : selection?.kind ?? null;
  const back = <ToolIcon label="Kembali" icon={<ChevronLeft size={22} />} onClick={() => select(null)} />;
  const open = (p: Panel) => () => setPanel(p);
  const common = (
    <>
      <ToolIcon label="Duplikat" icon={<Copy size={21} />} onClick={duplicate} />
      <ToolIcon label="Hapus" icon={<Trash2 size={21} />} onClick={remove} />
    </>
  );
  const tools: ReactNode =
    kind === 'clip' || kind === 'image' ? (
      <>
        {back}
        <ToolIcon label="Pisah" icon={<Scissors size={21} />} onClick={split} />
        <ToolIcon label={kind === 'image' ? 'Durasi' : 'Kecepatan'} icon={<Gauge size={21} />} onClick={open('speed')} />
        {kind === 'clip' && <ToolIcon label="Volume" icon={<Volume2 size={21} />} onClick={open('volume')} />}
        <ToolIcon label="Animasi" icon={<Sparkles size={21} />} onClick={open('anim')} />
        <ToolIcon label="Filter" icon={<Wand2 size={21} />} onClick={open('filter')} />
        <ToolIcon label="Sesuaikan" icon={<SlidersHorizontal size={21} />} onClick={open('adjust')} />
        <ToolIcon label="Posisi" icon={<Move size={21} />} onClick={open('transform')} />
        <ToolIcon label="Potong" icon={<CropIcon size={21} />} onClick={open('crop')} />
        <ToolIcon label="Latar" icon={<Frame size={21} />} onClick={open('canvas')} />
        <ToolIcon label="Ganti" icon={<Repeat size={21} />} onClick={open('replace')} />
        {kind === 'clip' && <ToolIcon label="Ekstrak suara" icon={<AudioLines size={21} />} onClick={extractAudio} />}
        {kind === 'clip' && <ToolIcon label="Bekukan" icon={<Snowflake size={21} />} onClick={freezeFrame} />}
        {common}
      </>
    ) : kind === 'text' ? (
      <>
        {back}
        {(['teks', 'huruf', 'gaya', 'animasi'] as TextTab[]).map((t) => (
          <ToolIcon
            key={t}
            label={t === 'teks' ? 'Edit' : t[0].toUpperCase() + t.slice(1)}
            icon={t === 'teks' ? <Pencil size={21} /> : t === 'huruf' ? <Type size={21} /> : t === 'gaya' ? <Palette size={21} /> : <Sparkles size={21} />}
            onClick={() => {
              setTextTab(t);
              setPanel('text-edit');
            }}
          />
        ))}
        <ToolIcon label="Pisah" icon={<Scissors size={21} />} onClick={split} />
        {common}
      </>
    ) : kind === 'layer' ? (
      <>
        {back}
        <ToolIcon label="Atur" icon={<SlidersHorizontal size={21} />} onClick={open('layer')} />
        <ToolIcon label="Pisah" icon={<Scissors size={21} />} onClick={split} />
        {common}
      </>
    ) : kind === 'audio' ? (
      <>
        {back}
        <ToolIcon label="Volume" icon={<Volume2 size={21} />} onClick={open('audio-item')} />
        <ToolIcon label="Pisah" icon={<Scissors size={21} />} onClick={split} />
        {common}
      </>
    ) : kind === 'effect' ? (
      <>
        {back}
        <ToolIcon label="Ganti efek" icon={<Sparkles size={21} />} onClick={open('effect-item')} />
        <ToolIcon label="Pisah" icon={<Scissors size={21} />} onClick={split} />
        {common}
      </>
    ) : kind === 'transition' ? (
      <>
        {back}
        <ToolIcon label="Transisi" icon={<Sparkles size={21} />} onClick={open('transition')} />
        <ToolIcon label="Hapus" icon={<Trash2 size={21} />} onClick={remove} />
      </>
    ) : (
      <>
        <ToolIcon
          label="Edit"
          icon={<Scissors size={21} />}
          onClick={() => {
            const cur = curPlaced();
            if (cur) setSelection({ kind: 'clip', id: cur.clip.id });
            else setPanel('media');
          }}
        />
        <ToolIcon label="Audio" icon={<Music2 size={21} />} onClick={open('audio')} />
        <ToolIcon label="Teks" icon={<Type size={21} />} onClick={open('text')} />
        <ToolIcon label="Subtitle" icon={<Captions size={21} />} onClick={open('captions')} />
        <ToolIcon label="Stiker" icon={<Sticker size={21} />} onClick={open('sticker')} />
        <ToolIcon label="Overlay" icon={<Layers size={21} />} onClick={open('overlay')} />
        <ToolIcon label="Efek" icon={<Sparkles size={21} />} onClick={open('effect')} />
        <ToolIcon label="Filter" icon={<Wand2 size={21} />} onClick={open('filter')} />
        <ToolIcon label="Sesuaikan" icon={<SlidersHorizontal size={21} />} onClick={open('adjust')} />
        <ToolIcon label="Latar" icon={<Frame size={21} />} onClick={open('canvas')} />
        <ToolIcon label="Rasio" icon={<RectangleVertical size={21} />} onClick={open('ratio')} />
      </>
    );

  const sheetBody = panel ? panelBody(panel) : null;
  return (
    <div className="fixed inset-0 flex flex-col bg-[#0a0a0b] text-white">
      {header}
      {/* Panel subtitle: video mengecil di atasnya, supaya gaya yang dipilih langsung kelihatan di layar. */}
      <div className={panel === 'captions' ? 'h-[calc(48dvh-56px)] shrink-0 py-1' : 'min-h-0 flex-1 py-1'}>{stage}</div>
      {controls}
      <div className="h-[clamp(168px,29dvh,236px)] shrink-0">{timeline}</div>
      <nav className="flex h-[66px] shrink-0 items-stretch overflow-x-auto border-t border-white/[0.06] px-1 pb-[env(safe-area-inset-bottom)]" aria-label="Alat edit">
        {tools}
      </nav>
      {panel && sheetBody && (
        <>
          <div className={`fixed inset-0 z-30 ${panel === 'captions' ? '' : 'bg-black/30'}`} onClick={() => setPanel(null)} />
          <section className={`fixed inset-x-0 bottom-0 z-40 flex flex-col rounded-t-3xl bg-[#161718] shadow-[0_-12px_40px_rgba(0,0,0,0.55)] ${panel === 'captions' ? 'h-[52dvh]' : 'max-h-[62dvh]'}`} aria-label={panelTitle[panel]}>
            <div className="flex shrink-0 items-center justify-between px-4 pb-2 pt-3">
              <h2 className="text-[15px] font-medium">{panelTitle[panel]}</h2>
              <SheetDone onClick={() => setPanel(null)} />
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-[max(16px,env(safe-area-inset-bottom))]">{sheetBody}</div>
          </section>
        </>
      )}
      {exporting && <ExportDialog draft={draft} onResolution={(resolution) => set((d) => ({ ...d, resolution }))} onClose={() => setExporting(false)} />}
      <ToastViewport toasts={toasts} />
    </div>
  );
}

// ---------------------------------------------------------------- Komponen kecil

function NoClip() {
  return <p className="text-[13px] text-white/55">Tambahkan klip dulu.</p>;
}

function KeyframeButton({ clock, clip, placed, onClick }: { clock: Clock; clip: ClipItem; placed: ReturnType<typeof placeClips>; onClick: () => void }) {
  const t = useClockTime(clock);
  const pc = placed.find((x) => x.clip.id === clip.id);
  const inside = !!pc && t >= pc.start && t <= pc.end;
  const on = inside && clip.keyframes.some((k) => Math.abs(k.time - (t - pc!.start)) < 0.05);
  return (
    <button
      type="button"
      title="Keyframe (K)"
      aria-label={on ? 'Hapus keyframe' : 'Tambah keyframe'}
      disabled={!inside}
      onClick={onClick}
      className="flex h-9 w-9 items-center justify-center rounded-lg text-white hover:bg-white/10 disabled:opacity-30"
    >
      <Diamond size={17} className={on ? 'fill-white' : ''} />
    </button>
  );
}

function Controls({ clock, total, canUndo, canRedo, onUndo, onRedo, compact, extra }: { clock: Clock; total: number; canUndo: boolean; canRedo: boolean; onUndo: () => void; onRedo: () => void; compact: boolean; extra?: ReactNode }) {
  const t = useClockTime(clock);
  const playing = useClockPlaying(clock);
  return (
    <div className="grid h-11 shrink-0 grid-cols-[1fr_auto_1fr] items-center px-3">
      <span className="text-[12.5px] tabular-nums text-white/85">
        {formatTime(t)} <span className="text-white/40">/ {formatTime(total)}</span>
      </span>
      <button
        type="button"
        aria-label={playing ? 'Jeda' : 'Putar'}
        disabled={total <= 0}
        onClick={() => clock.toggle()}
        className="flex h-10 w-10 items-center justify-center rounded-full text-white hover:bg-white/10 disabled:opacity-30"
      >
        {playing ? <Pause size={22} fill="currentColor" strokeWidth={0} /> : <Play size={22} fill="currentColor" strokeWidth={0} className="ml-0.5" />}
      </button>
      <span className="flex justify-end gap-1">
        {extra}
        {compact && (
          <>
            <ToolBtn label="Urungkan" icon={<Undo2 size={18} />} disabled={!canUndo} onClick={onUndo} />
            <ToolBtn label="Ulangi" icon={<Redo2 size={18} />} disabled={!canRedo} onClick={onRedo} />
          </>
        )}
      </span>
    </div>
  );
}

function ToolBtn({ label, icon, onClick, disabled }: { label: string; icon: ReactNode; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" title={label} aria-label={label} disabled={disabled} onClick={onClick} className="flex h-9 w-9 items-center justify-center rounded-lg text-white/85 hover:bg-white/10 disabled:opacity-30">
      {icon}
    </button>
  );
}

function SideBtn({ label, icon, onClick, disabled }: { label: string; icon: ReactNode; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" disabled={disabled} onClick={onClick} className="flex h-10 items-center justify-center gap-2 rounded-full border border-white/20 text-[13px] font-medium hover:bg-white/[0.06] disabled:opacity-35">
      {icon} {label}
    </button>
  );
}

function ToolIcon({ label, icon, onClick }: { label: string; icon: ReactNode; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="flex min-w-[66px] shrink-0 flex-col items-center justify-center gap-1 px-1 text-[11px] text-white/85 active:bg-white/[0.06]">
      {icon}
      <span className="whitespace-nowrap">{label}</span>
    </button>
  );
}

function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="rounded-md bg-white/[0.1] px-1.5 py-0.5 text-[11px] text-white/80">{children}</kbd>;
}
