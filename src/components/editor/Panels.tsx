// Panel editor: tambah media, musik, efek suara, rekam suara, teks, stiker, efek, transisi, filter, serta pengaturan
// item terpilih (kecepatan, volume, animasi, warna, potong & putar, gaya teks, overlay). Panel yang sama tampil di
// samping (desktop) atau sebagai lembar bawah (HP).
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Check, FlipHorizontal2, FlipVertical2, ImagePlus, Loader2, Mic, Music2, Play, RotateCw, Square, Undo2, Upload } from 'lucide-react';
import { fetchVideos, videoThumbUrl, type SavedVideo } from '@/lib/videos';
import { MAX_UPLOAD_MB, mediaFromVideo, uploadMedia, type UploadResult } from '@/lib/editor/api';
import {
  CLIP_ANIMS,
  EFFECTS,
  FILTERS,
  FONTS,
  NO_ADJUST,
  SFX,
  SPEEDS,
  STICKERS,
  TEXT_ANIMS,
  TEXT_COLORS,
  TEXT_STYLES,
  TEXT_TEMPLATES,
  TRANSITIONS,
  VOICES,
  colorMatrix,
  fontFamily,
  formatTime,
  styleOf,
  type Adjust,
  type Aspect,
  type AudioItem,
  type ClipAnim,
  type ClipItem,
  type LayerItem,
  type MediaRef,
  type TextItem,
  type TextStyleId,
  type Transform,
  type Voice,
} from '@/lib/editor/model';

// ---------------------------------------------------------------- Komponen dasar

export function PanelTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-2.5 flex items-center justify-between gap-2">
      <h3 className="text-[12px] font-medium uppercase tracking-wide text-white/55">{children}</h3>
      {action}
    </div>
  );
}

export function Chip({ active, onClick, children, label, disabled }: { active: boolean; onClick: () => void; children: ReactNode; label?: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className={`h-9 shrink-0 whitespace-nowrap rounded-full px-3.5 text-[13px] font-medium transition-colors disabled:opacity-35 ${
        active ? 'bg-white text-black' : 'bg-white/[0.08] text-white/85 hover:bg-white/[0.14]'
      }`}
    >
      {children}
    </button>
  );
}

export function Toggle({ on, onChange, label, hint }: { on: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <button type="button" onClick={() => onChange(!on)} aria-pressed={on} className="flex w-full items-center gap-3 rounded-2xl bg-white/[0.06] px-4 py-3 text-left hover:bg-white/[0.1]">
      <span className="flex-1 text-[13.5px]">
        {label}
        {hint && <span className="block text-[12px] text-white/50">{hint}</span>}
      </span>
      <span className={`flex h-6 w-10 shrink-0 items-center rounded-full p-0.5 transition-colors ${on ? 'bg-white' : 'bg-white/20'}`}>
        <span className={`h-5 w-5 rounded-full transition-transform ${on ? 'translate-x-4 bg-black' : 'bg-white'}`} />
      </span>
    </button>
  );
}

/** Penggeser dengan titik simpan urungkan saat mulai digeser. */
export function Slider(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  format: (v: number) => string;
  onStart: () => void;
  onChange: (v: number) => void;
}) {
  return (
    <label className="block">
      <span className="mb-1 flex items-center justify-between text-[13px] text-white/75">
        {props.label}
        <span className="tabular-nums text-white">{props.format(props.value)}</span>
      </span>
      <input
        type="range"
        min={props.min}
        max={props.max}
        step={props.step}
        value={props.value}
        onPointerDown={props.onStart}
        onKeyDown={props.onStart}
        onChange={(e) => props.onChange(Number(e.target.value))}
        className="vj-range w-full"
      />
    </label>
  );
}

export function Grid({ children, cols = 4 }: { children: ReactNode; cols?: 3 | 4 | 5 }) {
  return <div className={`grid gap-2 ${cols === 3 ? 'grid-cols-3' : cols === 5 ? 'grid-cols-5' : 'grid-cols-4'}`}>{children}</div>;
}

function Tile({ active, onClick, children, label }: { active?: boolean; onClick: () => void; children: ReactNode; label: string }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`flex min-h-[68px] flex-col items-center justify-center gap-1.5 rounded-xl px-1 py-2 text-center text-[11.5px] leading-tight ${
        active ? 'bg-white/[0.16] text-white ring-2 ring-white' : 'bg-white/[0.06] text-white/80 hover:bg-white/[0.1]'
      }`}
    >
      {children}
      <span className="line-clamp-2">{label}</span>
    </button>
  );
}

export function Tabs<T extends string>({ items, value, onChange }: { items: Array<{ id: T; label: string }>; value: T; onChange: (v: T) => void }) {
  return (
    <div className="-mx-1 mb-4 flex gap-1 overflow-x-auto px-1">
      {items.map((it) => (
        <button
          key={it.id}
          type="button"
          onClick={() => onChange(it.id)}
          className={`h-8 shrink-0 rounded-full px-3 text-[12.5px] font-medium ${value === it.id ? 'bg-white text-black' : 'text-white/70 hover:bg-white/[0.08]'}`}
        >
          {it.label}
        </button>
      ))}
    </div>
  );
}

function ApplyAll({ onClick, label = 'Terapkan ke semua klip' }: { onClick: () => void; label?: string }) {
  return (
    <button type="button" onClick={onClick} className="flex h-10 w-full items-center justify-center gap-2 rounded-full border border-white/20 text-[13px] font-medium hover:bg-white/[0.06]">
      <Check size={15} /> {label}
    </button>
  );
}

// ---------------------------------------------------------------- Unggah

interface Upl {
  name: string;
  pct: number;
}

function useUploader(onDone: (r: UploadResult) => void, onError: (msg: string) => void) {
  const [busy, setBusy] = useState<Upl[]>([]);
  const upload = async (files: FileList | File[] | null) => {
    for (const f of Array.from(files ?? [])) {
      setBusy((b) => [...b, { name: f.name, pct: 0 }]);
      try {
        const r = await uploadMedia(f, (pct) => setBusy((b) => b.map((x) => (x.name === f.name ? { ...x, pct } : x))));
        onDone(r);
      } catch (e) {
        onError(e instanceof Error ? e.message : 'Unggahan gagal.');
      } finally {
        setBusy((b) => b.filter((x) => x.name !== f.name));
      }
    }
  };
  return { busy, upload };
}

function UploadButton({ accept, label, icon, upload, busy }: { accept: string; label: string; icon: ReactNode; upload: (f: FileList | null) => void; busy: Upl[] }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div>
      <button
        type="button"
        onClick={() => input.current?.click()}
        className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-white/25 text-[14px] font-medium text-white hover:bg-white/[0.05]"
      >
        {icon} {label}
      </button>
      <input
        ref={input}
        type="file"
        accept={accept}
        multiple
        hidden
        onChange={(e) => {
          upload(e.target.files);
          e.target.value = '';
        }}
      />
      <p className="mt-1.5 text-center text-[11.5px] text-white/45">Maks {MAX_UPLOAD_MB} MB per file. Tersimpan 48 jam untuk diedit.</p>
      <BusyList busy={busy} />
    </div>
  );
}

function BusyList({ busy }: { busy: Upl[] }) {
  return (
    <>
      {busy.map((b) => (
        <div key={b.name} className="mt-2 flex items-center gap-2 rounded-xl bg-white/[0.06] px-3 py-2 text-[12.5px] text-white/80">
          <Loader2 size={14} className="shrink-0 animate-spin" />
          <span className="min-w-0 flex-1 truncate">{b.name}</span>
          <span className="tabular-nums">{b.pct}%</span>
        </div>
      ))}
    </>
  );
}

const uploadToMedia = (r: UploadResult): MediaRef => ({
  source: r.source,
  kind: r.kind,
  name: r.name.replace(/\.[a-z0-9]+$/i, ''),
  durationS: r.durationS,
  width: r.width ?? undefined,
  height: r.height ?? undefined,
});

// ---------------------------------------------------------------- Media (video & foto)

export function MediaPanel({ onAdd, onError, title = 'Video kamu' }: { onAdd: (m: MediaRef[]) => void; onError: (msg: string) => void; title?: string }) {
  const [videos, setVideos] = useState<SavedVideo[] | null>(null);
  const [err, setErr] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const { busy, upload } = useUploader((r) => onAdd([uploadToMedia(r)]), onError);

  useEffect(() => {
    const ctrl = new AbortController();
    fetchVideos(undefined, ctrl.signal)
      .then((p) => setVideos(p.videos.filter((v) => v.state === 'done' && v.ref)))
      .catch((e) => !(e instanceof DOMException) && setErr(e instanceof Error ? e.message : 'Riwayat tidak bisa dimuat.'));
    return () => ctrl.abort();
  }, []);

  const toggle = (ref: string) => setPicked((p) => (p.includes(ref) ? p.filter((x) => x !== ref) : [...p, ref]));
  const add = () => {
    const list = picked.map((ref) => videos?.find((v) => v.ref === ref)).flatMap((v) => (v ? [mediaFromVideo(v)] : [])).filter((m): m is MediaRef => Boolean(m));
    onAdd(list);
    setPicked([]);
  };

  return (
    <div className="flex flex-col gap-4">
      <UploadButton accept="video/*,image/png,image/jpeg,image/webp" label="Unggah video / foto" icon={<ImagePlus size={17} />} upload={upload} busy={busy} />
      <div>
        <PanelTitle
          action={
            picked.length > 0 && (
              <button type="button" onClick={add} className="h-8 shrink-0 whitespace-nowrap rounded-full bg-white px-3.5 text-[13px] font-medium text-black hover:bg-white/85">
                Tambahkan ({picked.length})
              </button>
            )
          }
        >
          {title}
        </PanelTitle>
        {err && <p className="text-[13px] text-[#f28b82]">{err}</p>}
        {!videos && !err && (
          <div className="flex items-center gap-2 text-[13px] text-white/60">
            <Loader2 size={15} className="animate-spin" /> Memuat…
          </div>
        )}
        {videos && !videos.length && <p className="text-[13px] leading-relaxed text-white/60">Belum ada video. Buat video dulu, atau unggah dari perangkat.</p>}
        <div className="grid grid-cols-3 gap-2">
          {videos?.map((v) => {
            const n = picked.indexOf(v.ref!) + 1;
            return (
              <button
                key={v.id}
                type="button"
                onClick={() => toggle(v.ref!)}
                aria-pressed={n > 0}
                aria-label={`Pilih video ${v.id}`}
                className={`relative aspect-[9/14] overflow-hidden rounded-xl bg-white/[0.06] ${n ? 'ring-2 ring-white' : ''}`}
              >
                <img src={videoThumbUrl(v.id)} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" />
                <span className="absolute bottom-1 right-1 rounded bg-black/70 px-1 text-[10.5px] tabular-nums text-white">{formatTime(v.durationS ?? 0)}</span>
                {v.kind === 'edit' && <span className="absolute left-1 top-1 rounded bg-black/70 px-1 text-[10px] text-white">Edit</span>}
                <span className={`absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-semibold ${n ? 'bg-white text-black' : 'border border-white/70 bg-black/30'}`}>
                  {n || ''}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- Audio: musik, efek suara, rekam suara

function useRecorder(onDone: (f: File) => void, onError: (msg: string) => void) {
  const [rec, setRec] = useState<{ r: MediaRecorder; start: number } | null>(null);
  const [, tick] = useState(0);
  useEffect(() => {
    if (!rec) return;
    const t = window.setInterval(() => tick((x) => x + 1), 250);
    return () => window.clearInterval(t);
  }, [rec]);
  const start = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      const r = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      r.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      r.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const type = r.mimeType || 'audio/webm';
        const ext = type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm';
        onDone(new File(chunks, `rekaman-suara-${new Date().toLocaleTimeString('id-ID').replace(/\D/g, '')}.${ext}`, { type }));
      };
      r.start();
      setRec({ r, start: Date.now() });
    } catch {
      onError('Mikrofon tidak bisa dipakai. Izinkan akses mikrofon di browser.');
    }
  };
  const stop = () => {
    rec?.r.stop();
    setRec(null);
  };
  return { recording: rec ? (Date.now() - rec.start) / 1000 : null, start, stop };
}

export function AudioPanel(props: {
  media: Record<string, MediaRef>;
  allMuted: boolean;
  hasVideoClips: boolean;
  canExtract: boolean;
  onAddAudio: (m: MediaRef) => void;
  onExtract: () => void;
  onToggleMute: () => void;
  onError: (msg: string) => void;
}) {
  const { busy, upload } = useUploader((r) => {
    if (r.kind !== 'audio') {
      props.onError('File itu bukan audio. Pakai MP3, M4A, atau WAV.');
      return;
    }
    props.onAddAudio(uploadToMedia(r));
  }, props.onError);
  const recorder = useRecorder((f) => void upload([f]), props.onError);
  const [tab, setTab] = useState<'musik' | 'efek' | 'rekam'>('musik');
  const preview = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  useEffect(() => () => preview.current?.pause(), []);
  const used = Object.values(props.media).filter((m) => m.kind === 'audio' && !m.source.startsWith('sfx:'));
  const play = (id: string) => {
    preview.current?.pause();
    if (playing === id) {
      setPlaying(null);
      return;
    }
    const a = new Audio(`/sfx/${id}.mp3`);
    a.onended = () => setPlaying(null);
    void a.play();
    preview.current = a;
    setPlaying(id);
  };
  return (
    <div className="flex flex-col gap-4">
      <Tabs
        value={tab}
        onChange={setTab}
        items={[
          { id: 'musik', label: 'Musik' },
          { id: 'efek', label: 'Efek suara' },
          { id: 'rekam', label: 'Rekam & ekstrak' },
        ]}
      />
      {tab === 'musik' && (
        <>
          <UploadButton accept="audio/*,.mp3,.m4a,.wav,.aac,.ogg" label="Unggah musik / suara" icon={<Upload size={17} />} upload={upload} busy={busy} />
          <p className="text-[12px] leading-relaxed text-white/50">Pakai musik yang boleh kamu gunakan (milik sendiri atau bebas royalti) supaya video aman diunggah ke TikTok/Reels.</p>
          {used.length > 0 && (
            <div>
              <PanelTitle>Sudah diunggah</PanelTitle>
              <div className="flex flex-col gap-1.5">
                {used.map((m) => (
                  <button key={m.source} type="button" onClick={() => props.onAddAudio(m)} className="flex items-center gap-2.5 rounded-xl bg-white/[0.06] px-3 py-2.5 text-left text-[13px] hover:bg-white/[0.1]">
                    <Music2 size={15} className="shrink-0 text-[#8ee4a8]" />
                    <span className="min-w-0 flex-1 truncate">{m.name}</span>
                    <span className="text-[12px] tabular-nums text-white/50">{formatTime(m.durationS ?? 0)}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </>
      )}
      {tab === 'efek' && (
        <div className="flex flex-col gap-1.5">
          {SFX.map((s) => (
            <div key={s.id} className="flex items-center gap-2 rounded-xl bg-white/[0.06] px-2 py-1.5">
              <button type="button" aria-label={`Dengar ${s.label}`} onClick={() => play(s.id)} className="flex h-9 w-9 items-center justify-center rounded-full hover:bg-white/10">
                {playing === s.id ? <Square size={14} fill="currentColor" /> : <Play size={15} fill="currentColor" />}
              </button>
              <span className="flex-1 text-[13.5px]">{s.label}</span>
              <span className="text-[12px] tabular-nums text-white/45">{s.durationS.toFixed(1)}s</span>
              <button
                type="button"
                onClick={() => props.onAddAudio({ source: `sfx:${s.id}`, kind: 'audio', name: s.label, durationS: s.durationS })}
                className="h-8 rounded-full bg-white px-3 text-[12.5px] font-medium text-black hover:bg-white/85"
              >
                Pakai
              </button>
            </div>
          ))}
        </div>
      )}
      {tab === 'rekam' && (
        <>
          {recorder.recording === null ? (
            <button type="button" onClick={() => void recorder.start()} className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-[#E60000] text-[14px] font-medium text-white hover:brightness-110">
              <Mic size={17} /> Rekam suara (voiceover)
            </button>
          ) : (
            <button type="button" onClick={recorder.stop} className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-white text-[14px] font-medium text-black">
              <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-[#E60000]" /> Berhenti · {formatTime(recorder.recording)}
            </button>
          )}
          <p className="text-[12px] text-white/50">Rekaman ditaruh di garis putar setelah berhenti.</p>
          <BusyList busy={busy} />
          <button
            type="button"
            disabled={!props.canExtract}
            onClick={props.onExtract}
            className="flex h-11 w-full items-center justify-center gap-2 rounded-2xl border border-white/20 text-[13.5px] font-medium hover:bg-white/[0.06] disabled:opacity-35"
          >
            <Music2 size={16} /> Ekstrak suara dari klip
          </button>
          <p className="text-[12px] text-white/50">Suara klip di garis putar dipisah jadi audio tersendiri, lalu klipnya dibisukan.</p>
        </>
      )}
      {props.hasVideoClips && <Toggle on={props.allMuted} onChange={() => props.onToggleMute()} label="Bisukan suara asli video" hint="Cocok bila diganti musik atau sulih suara" />}
    </div>
  );
}

// ---------------------------------------------------------------- Teks

export function TextAddPanel({ onAdd }: { onAdd: (tpl?: (typeof TEXT_TEMPLATES)[number]) => void }) {
  return (
    <div className="flex flex-col gap-4">
      <button type="button" onClick={() => onAdd()} className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-white text-[14px] font-medium text-black hover:bg-white/85">
        + Tambah teks
      </button>
      <div>
        <PanelTitle>Teks siap pakai</PanelTitle>
        <div className="grid grid-cols-2 gap-2">
          {TEXT_TEMPLATES.map((tpl) => (
            <button key={tpl.label} type="button" onClick={() => onAdd(tpl)} className="flex h-16 items-center justify-center rounded-xl bg-[#1d1e20] px-2 text-center hover:bg-[#26272a]">
              <StyleSample style={tpl.style} text={tpl.label} font={tpl.font} color={tpl.color} />
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function StyleSample({ style, text, color, font }: { style: TextStyleId; text: string; color?: string; font?: string }) {
  const st = styleOf(style);
  return (
    <span
      className="max-w-full truncate rounded-[3px] px-1.5 py-0.5 text-[14px] leading-tight"
      style={{
        fontFamily: fontFamily(font ?? 'montserrat'),
        color: color ?? st.color,
        background: st.background ? `${st.background}${Math.round(st.backgroundOpacity * 255).toString(16).padStart(2, '0')}` : undefined,
        WebkitTextStroke: st.outline ? '3px #000' : undefined,
        paintOrder: 'stroke fill',
        textShadow: !st.outline && !st.background ? '1px 1px 0 rgba(0,0,0,0.6)' : undefined,
      }}
    >
      {text}
    </span>
  );
}

export type TextTab = 'teks' | 'huruf' | 'gaya' | 'animasi';

export function TextInspector({ item, onChange, onStart, autoFocus, tab, onTab }: { item: TextItem; onChange: (p: Partial<TextItem>) => void; onStart: () => void; autoFocus?: boolean; tab: TextTab; onTab: (t: TextTab) => void }) {
  const set = (p: Partial<TextItem>) => {
    onStart();
    onChange(p);
  };
  const st = styleOf(item.style);
  return (
    <div>
      <Tabs
        value={tab}
        onChange={onTab}
        items={[
          { id: 'teks', label: 'Teks' },
          { id: 'huruf', label: 'Huruf' },
          { id: 'gaya', label: 'Gaya' },
          { id: 'animasi', label: 'Animasi' },
        ]}
      />
      {tab === 'teks' && (
        <div className="flex flex-col gap-4">
          <textarea
            value={item.text}
            autoFocus={autoFocus}
            rows={3}
            maxLength={300}
            onFocus={onStart}
            onChange={(e) => onChange({ text: e.target.value })}
            placeholder="Ketik teks…"
            className="w-full resize-none rounded-xl border border-white/15 bg-white/[0.06] px-3 py-2.5 text-[15px] text-white outline-none placeholder:text-white/35 focus:border-white/40"
          />
          <Slider label="Ukuran" value={item.size} min={2.5} max={20} step={0.1} format={(v) => `${Math.round(v * 10)}`} onStart={onStart} onChange={(size) => onChange({ size })} />
          <p className="text-[12px] text-white/45">
            Tampil {formatTime(item.start, true)} – {formatTime(item.end, true)}. Geser teks di layar untuk memindah, tarik pojoknya untuk memperbesar.
          </p>
        </div>
      )}
      {tab === 'huruf' && (
        <Grid cols={3}>
          {FONTS.map((f) => (
            <button
              key={f.id}
              type="button"
              aria-pressed={item.font === f.id}
              onClick={() => set({ font: f.id })}
              className={`flex h-14 items-center justify-center overflow-hidden rounded-xl px-1 text-[15px] ${item.font === f.id ? 'bg-white text-black' : 'bg-white/[0.06] hover:bg-white/[0.1]'}`}
              style={{ fontFamily: fontFamily(f.id) }}
            >
              {f.label}
            </button>
          ))}
        </Grid>
      )}
      {tab === 'gaya' && (
        <div className="flex flex-col gap-4">
          <div>
            <PanelTitle>Gaya</PanelTitle>
            <div className="grid grid-cols-3 gap-2">
              {TEXT_STYLES.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  aria-pressed={item.style === s.id}
                  aria-label={s.label}
                  onClick={() => set({ style: s.id, color: s.color, background: null, shadow: s.id === 'plain' })}
                  className={`flex h-12 items-center justify-center rounded-xl bg-[#1d1e20] px-1 ${item.style === s.id ? 'ring-2 ring-white' : 'hover:bg-[#26272a]'}`}
                >
                  <StyleSample style={s.id} text="Aa" font={item.font} />
                </button>
              ))}
            </div>
          </div>
          <ColorRow label="Warna huruf" value={item.color} onPick={(color) => set({ color })} />
          {st.outline && (
            <>
              <Slider label="Tebal garis tepi" value={item.outlineWidth} min={0} max={3} step={0.1} format={(v) => `${Math.round(v * 100)}%`} onStart={onStart} onChange={(outlineWidth) => onChange({ outlineWidth })} />
              <ColorRow label="Warna garis tepi" value={item.outlineColor} onPick={(outlineColor) => set({ outlineColor })} />
            </>
          )}
          <ColorRow label="Warna kotak latar" value={item.background ?? st.background ?? ''} allowNone onPick={(c) => set({ background: c || null, backgroundOpacity: item.background ? item.backgroundOpacity : 0.85 })} />
          {(item.background ?? st.background) && item.background && (
            <Slider label="Transparansi kotak" value={item.backgroundOpacity} min={0.1} max={1} step={0.05} format={(v) => `${Math.round(v * 100)}%`} onStart={onStart} onChange={(backgroundOpacity) => onChange({ backgroundOpacity })} />
          )}
          <Toggle on={item.shadow} onChange={(shadow) => set({ shadow })} label="Bayangan" />
        </div>
      )}
      {tab === 'animasi' && (
        <div className="flex flex-col gap-4">
          <div>
            <PanelTitle>Masuk</PanelTitle>
            <div className="flex flex-wrap gap-2">
              {TEXT_ANIMS.map((a) => (
                <Chip key={a.id} active={item.animation === a.id} onClick={() => set({ animation: a.id })}>
                  {a.label}
                </Chip>
              ))}
            </div>
          </div>
          <div>
            <PanelTitle>Keluar</PanelTitle>
            <div className="flex flex-wrap gap-2">
              {TEXT_ANIMS.map((a) => (
                <Chip key={a.id} active={item.animationOut === a.id} onClick={() => set({ animationOut: a.id })}>
                  {a.label}
                </Chip>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function ColorRow({ label, value, onPick, allowNone }: { label: string; value: string; onPick: (c: string) => void; allowNone?: boolean }) {
  return (
    <div>
      <PanelTitle>{label}</PanelTitle>
      <div className="flex flex-wrap gap-2">
        {allowNone && (
          <button
            type="button"
            aria-label="Tanpa warna"
            aria-pressed={!value}
            onClick={() => onPick('')}
            className={`relative h-8 w-8 overflow-hidden rounded-full border border-white/30 bg-transparent ${!value ? 'ring-2 ring-white ring-offset-2 ring-offset-[#161718]' : ''}`}
          >
            <span className="absolute left-1/2 top-0 h-full w-[2px] -translate-x-1/2 rotate-45 bg-[#f28b82]" />
          </button>
        )}
        {TEXT_COLORS.map((c) => (
          <button
            key={c}
            type="button"
            aria-label={`Warna ${c}`}
            aria-pressed={value.toUpperCase() === c}
            onClick={() => onPick(c)}
            className={`h-8 w-8 rounded-full border border-white/20 ${value.toUpperCase() === c ? 'ring-2 ring-white ring-offset-2 ring-offset-[#161718]' : ''}`}
            style={{ background: c }}
          />
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- Stiker, efek, transisi

export function StickerPanel({ onAdd }: { onAdd: (id: string) => void }) {
  return (
    <Grid cols={4}>
      {STICKERS.map((s) => (
        <button key={s} type="button" aria-label={`Stiker ${s}`} onClick={() => onAdd(s)} className="flex aspect-square items-center justify-center rounded-xl bg-white/[0.06] p-2 hover:bg-white/[0.12]">
          <img src={`/stickers/${s}.png`} alt="" loading="lazy" className="max-h-full max-w-full object-contain" />
        </button>
      ))}
    </Grid>
  );
}

const EFFECT_ICON: Record<string, string> = {
  shake: '〰️', zoom_pulse: '🔍', flash: '⚡', glitch: '📺', blur: '💧', bw: '⚫', sepia: '📜', warm: '🌅', vignette: '◉', invert: '🔄', letterbox: '🎬', grain: '🎞️',
};

export function EffectPanel({ value, onPick }: { value?: string; onPick: (type: string) => void }) {
  return (
    <div className="flex flex-col gap-3">
      <Grid cols={4}>
        {EFFECTS.map((e) => (
          <Tile key={e.id} active={value === e.id} onClick={() => onPick(e.id)} label={e.label}>
            <span className="text-[20px] leading-none">{EFFECT_ICON[e.id]}</span>
          </Tile>
        ))}
      </Grid>
      <p className="text-[12px] text-white/45">{value ? 'Ketuk efek lain untuk mengganti. Tarik ujung efek di timeline untuk mengatur lamanya.' : 'Efek ditaruh di garis putar selama 2 detik.'}</p>
    </div>
  );
}

export function TransitionPanel({ value, duration, onPick, onDuration, onStart, onRemove, onAll }: {
  value: string | null;
  duration: number;
  onPick: (type: string) => void;
  onDuration: (d: number) => void;
  onStart: () => void;
  onRemove: () => void;
  onAll: () => void;
}) {
  return (
    <div className="flex flex-col gap-4">
      <Grid cols={4}>
        <Tile active={!value} onClick={onRemove} label="Tanpa">
          <span className="text-[18px] leading-none">⊘</span>
        </Tile>
        {TRANSITIONS.map((t) => (
          <Tile key={t.id} active={value === t.id} onClick={() => onPick(t.id)} label={t.label}>
            <TransitionIcon id={t.id} />
          </Tile>
        ))}
      </Grid>
      {value && (
        <>
          <Slider label="Durasi" value={duration} min={0.2} max={2} step={0.1} format={(v) => `${v.toFixed(1)} dtk`} onStart={onStart} onChange={onDuration} />
          <ApplyAll onClick={onAll} label="Terapkan ke semua sambungan" />
        </>
      )}
    </div>
  );
}

function TransitionIcon({ id }: { id: string }) {
  const half = 'absolute inset-y-0 w-1/2';
  return (
    <span className="relative block h-7 w-11 overflow-hidden rounded-[4px] bg-[#3b82f6]">
      {id.startsWith('slide') || id.startsWith('smooth') ? (
        <span className={`${half} right-0 bg-[#f59e0b]`} />
      ) : id.startsWith('wipe') ? (
        <span className={`${half} right-0 bg-gradient-to-r from-[#3b82f6] to-[#f59e0b]`} />
      ) : id.startsWith('circle') ? (
        <span className="absolute left-1/2 top-1/2 h-5 w-5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#f59e0b]" />
      ) : id === 'fadeblack' ? (
        <span className="absolute inset-0 bg-gradient-to-r from-[#3b82f6] via-black to-[#f59e0b]" />
      ) : id === 'fadewhite' ? (
        <span className="absolute inset-0 bg-gradient-to-r from-[#3b82f6] via-white to-[#f59e0b]" />
      ) : (
        <span className="absolute inset-0 bg-gradient-to-r from-[#3b82f6] to-[#f59e0b]" />
      )}
    </span>
  );
}

// ---------------------------------------------------------------- Klip: warna (filter & sesuaikan)

function FilterSwatch({ adjust }: { adjust: Partial<Adjust> }) {
  const a = { ...NO_ADJUST, ...adjust };
  const m = colorMatrix(a);
  const css = [`brightness(${1 + a.brightness})`, `contrast(${a.contrast})`, `saturate(${a.saturation})`, `hue-rotate(${a.hue}deg)`, m ? `sepia(${a.sepia})` : ''].join(' ');
  return (
    <span className="block h-11 w-full overflow-hidden rounded-lg" style={{ filter: css }}>
      <span className="block h-full w-full" style={{ background: `linear-gradient(135deg, #f4a261 0%, #e76f51 30%, #2a9d8f 60%, #264653 100%)` }}>
        {a.temperature !== 0 && <span className="block h-full w-full" style={{ background: a.temperature > 0 ? 'rgba(255,150,40,0.25)' : 'rgba(40,120,255,0.25)' }} />}
      </span>
    </span>
  );
}

export function FilterPanel({ clip, onChange, onStart, onAll }: { clip: ClipItem; onChange: (p: Partial<ClipItem>) => void; onStart: () => void; onAll: () => void }) {
  return (
    <div className="flex flex-col gap-4">
      <Grid cols={4}>
        {FILTERS.map((f) => (
          <Tile
            key={f.id}
            active={clip.filter === f.id}
            onClick={() => {
              onStart();
              onChange({ filter: f.id, filterAmount: 1 });
            }}
            label={f.label}
          >
            <FilterSwatch adjust={f.adjust} />
          </Tile>
        ))}
      </Grid>
      {clip.filter !== 'none' && (
        <Slider label="Kekuatan" value={clip.filterAmount} min={0} max={1} step={0.05} format={(v) => `${Math.round(v * 100)}`} onStart={onStart} onChange={(filterAmount) => onChange({ filterAmount })} />
      )}
      <ApplyAll onClick={onAll} />
    </div>
  );
}

const ADJ: Array<{ key: keyof Adjust; label: string; min: number; max: number; step: number; fmt: (v: number) => string }> = [
  { key: 'brightness', label: 'Kecerahan', min: -0.4, max: 0.4, step: 0.01, fmt: (v) => `${Math.round(v * 250)}` },
  { key: 'contrast', label: 'Kontras', min: 0.5, max: 1.6, step: 0.01, fmt: (v) => `${Math.round((v - 1) * 100)}` },
  { key: 'saturation', label: 'Saturasi', min: 0, max: 2, step: 0.01, fmt: (v) => `${Math.round((v - 1) * 100)}` },
  { key: 'temperature', label: 'Suhu', min: -1, max: 1, step: 0.01, fmt: (v) => `${Math.round(v * 100)}` },
  { key: 'hue', label: 'Rona', min: -180, max: 180, step: 1, fmt: (v) => `${Math.round(v)}°` },
  { key: 'sepia', label: 'Jadul', min: 0, max: 1, step: 0.01, fmt: (v) => `${Math.round(v * 100)}` },
  { key: 'sharpen', label: 'Ketajaman', min: 0, max: 1, step: 0.01, fmt: (v) => `${Math.round(v * 100)}` },
  { key: 'vignette', label: 'Vinyet', min: 0, max: 1, step: 0.01, fmt: (v) => `${Math.round(v * 100)}` },
  { key: 'blur', label: 'Buram', min: 0, max: 10, step: 0.5, fmt: (v) => `${v}` },
];

export function AdjustPanel({ clip, onChange, onStart, onAll }: { clip: ClipItem; onChange: (p: Partial<ClipItem>) => void; onStart: () => void; onAll: () => void }) {
  return (
    <div className="flex flex-col gap-3.5">
      {ADJ.map((a) => (
        <Slider
          key={a.key}
          label={a.label}
          value={clip.adjust[a.key]}
          min={a.min}
          max={a.max}
          step={a.step}
          format={a.fmt}
          onStart={onStart}
          onChange={(v) => onChange({ adjust: { ...clip.adjust, [a.key]: v } })}
        />
      ))}
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => {
            onStart();
            onChange({ adjust: { ...NO_ADJUST } });
          }}
          className="flex h-10 items-center justify-center gap-2 rounded-full border border-white/20 text-[13px] font-medium hover:bg-white/[0.06]"
        >
          <Undo2 size={15} /> Atur ulang
        </button>
        <ApplyAll onClick={onAll} label="Ke semua klip" />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- Klip: kecepatan, volume, animasi, potong & posisi

export function SpeedPanel({ clip, still, onChange, onStart, onFreeze }: { clip: ClipItem; still: boolean; onChange: (p: Partial<ClipItem>) => void; onStart: () => void; onFreeze: () => void }) {
  if (still) {
    return (
      <Slider label="Lama tampil" value={clip.duration} min={0.5} max={15} step={0.1} format={(v) => `${v.toFixed(1)} dtk`} onStart={onStart} onChange={(duration) => onChange({ duration })} />
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <div>
        <PanelTitle>Kecepatan</PanelTitle>
        <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
          {SPEEDS.map((s) => (
            <Chip
              key={s}
              active={clip.speed === s}
              onClick={() => {
                onStart();
                onChange({ speed: s });
              }}
            >
              {s}x
            </Chip>
          ))}
        </div>
      </div>
      <Toggle
        on={clip.reverse}
        onChange={(reverse) => {
          onStart();
          onChange({ reverse });
        }}
        label="Putar mundur"
        hint="Di pratinjau melompat per frame; hasil ekspor mulus (maks 30 dtk)"
      />
      <button type="button" onClick={onFreeze} className="flex h-11 w-full items-center justify-center gap-2 rounded-2xl border border-white/20 text-[13.5px] font-medium hover:bg-white/[0.06]">
        ❄️ Bekukan frame di garis putar (2 dtk)
      </button>
    </div>
  );
}

export function VolumePanel({ value, onVolume, denoise, onDenoise, voice, onVoice, onStart, extra }: {
  value: number;
  onVolume: (v: number) => void;
  denoise: boolean;
  onDenoise: (v: boolean) => void;
  voice: Voice;
  onVoice: (v: Voice) => void;
  onStart: () => void;
  extra?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-4">
      <Slider label="Volume" value={value} min={0} max={2} step={0.05} format={(v) => `${Math.round(v * 100)}%`} onStart={onStart} onChange={onVolume} />
      <Toggle
        on={denoise}
        onChange={(v) => {
          onStart();
          onDenoise(v);
        }}
        label="Kurangi bising"
        hint="Meredam desis & suara latar"
      />
      <div>
        <PanelTitle>Pengubah suara</PanelTitle>
        <div className="flex flex-wrap gap-2">
          {VOICES.map((v) => (
            <Chip
              key={v.id}
              active={voice === v.id}
              onClick={() => {
                onStart();
                onVoice(v.id);
              }}
            >
              {v.label}
            </Chip>
          ))}
        </div>
        <p className="mt-2 text-[12px] text-white/45">Pengubah suara & peredam bising terdengar di hasil ekspor.</p>
      </div>
      {extra}
    </div>
  );
}

export function AnimPanel({ clip, onChange, onStart }: { clip: ClipItem; onChange: (p: Partial<ClipItem>) => void; onStart: () => void }) {
  const [tab, setTab] = useState<'in' | 'out'>('in');
  const key = tab === 'in' ? 'animIn' : 'animOut';
  const cur = clip[key];
  const set = (a: ClipAnim | null) => {
    onStart();
    onChange({ [key]: a } as Partial<ClipItem>);
  };
  return (
    <div className="flex flex-col gap-4">
      <Tabs
        value={tab}
        onChange={setTab}
        items={[
          { id: 'in', label: 'Masuk' },
          { id: 'out', label: 'Keluar' },
        ]}
      />
      <Grid cols={3}>
        <Tile active={!cur} onClick={() => set(null)} label="Tanpa">
          <span className="text-[18px] leading-none">⊘</span>
        </Tile>
        {CLIP_ANIMS.map((a) => (
          <Tile key={a.id} active={cur?.type === a.id} onClick={() => set({ type: a.id, duration: cur?.duration ?? 0.6 })} label={a.label}>
            <span className="text-[18px] leading-none">{a.id === 'fade' ? '◐' : a.id.startsWith('zoom') ? '⤢' : a.id === 'spin' ? '↻' : a.id.endsWith('left') ? '←' : a.id.endsWith('right') ? '→' : a.id.endsWith('up') ? '↑' : '↓'}</span>
          </Tile>
        ))}
      </Grid>
      {cur && <Slider label="Durasi" value={cur.duration} min={0.2} max={2} step={0.1} format={(v) => `${v.toFixed(1)} dtk`} onStart={onStart} onChange={(duration) => onChange({ [key]: { ...cur, duration } } as Partial<ClipItem>)} />}
    </div>
  );
}

export function TransformPanel({ tf, keyed, onChange, onStart, onReset }: { tf: Transform; keyed: boolean; onChange: (t: Transform) => void; onStart: () => void; onReset: () => void }) {
  return (
    <div className="flex flex-col gap-3.5">
      <Slider label="Ukuran" value={tf.scale} min={0.1} max={3} step={0.01} format={(v) => `${Math.round(v * 100)}%`} onStart={onStart} onChange={(scale) => onChange({ ...tf, scale })} />
      <Slider label="Geser kiri-kanan" value={tf.x} min={-100} max={100} step={0.5} format={(v) => `${Math.round(v)}`} onStart={onStart} onChange={(x) => onChange({ ...tf, x })} />
      <Slider label="Geser atas-bawah" value={tf.y} min={-100} max={100} step={0.5} format={(v) => `${Math.round(v)}`} onStart={onStart} onChange={(y) => onChange({ ...tf, y })} />
      <Slider label="Putar" value={tf.rotate} min={-180} max={180} step={1} format={(v) => `${Math.round(v)}°`} onStart={onStart} onChange={(rotate) => onChange({ ...tf, rotate })} />
      <p className="text-[12px] leading-relaxed text-white/45">
        {keyed ? 'Klip ini punya keyframe: perubahan disimpan di keyframe pada garis putar.' : 'Bisa juga langsung digeser, diperbesar (pojok), dan diputar (tombol kiri bawah) di layar. Tekan ◇ untuk keyframe.'}
      </p>
      <button type="button" onClick={onReset} className="flex h-10 items-center justify-center gap-2 rounded-full border border-white/20 text-[13px] font-medium hover:bg-white/[0.06]">
        <Undo2 size={15} /> Atur ulang posisi
      </button>
    </div>
  );
}

export function CropPanel({ clip, onChange, onStart, onRotate90 }: { clip: ClipItem; onChange: (p: Partial<ClipItem>) => void; onStart: () => void; onRotate90: () => void }) {
  const c = clip.crop;
  const set = (k: keyof typeof c, v: number) => onChange({ crop: { ...c, [k]: v } });
  return (
    <div className="flex flex-col gap-3.5">
      <div className="grid grid-cols-3 gap-2">
        <Tile onClick={onRotate90} label="Putar 90°">
          <RotateCw size={18} />
        </Tile>
        <Tile
          active={clip.flip === 'horizontal'}
          onClick={() => {
            onStart();
            onChange({ flip: clip.flip === 'horizontal' ? 'none' : 'horizontal' });
          }}
          label="Cermin"
        >
          <FlipHorizontal2 size={18} />
        </Tile>
        <Tile
          active={clip.flip === 'vertical'}
          onClick={() => {
            onStart();
            onChange({ flip: clip.flip === 'vertical' ? 'none' : 'vertical' });
          }}
          label="Balik atas-bawah"
        >
          <FlipVertical2 size={18} />
        </Tile>
      </div>
      <PanelTitle>Potong tepi</PanelTitle>
      {(
        [
          ['left', 'Kiri'],
          ['right', 'Kanan'],
          ['top', 'Atas'],
          ['bottom', 'Bawah'],
        ] as const
      ).map(([k, label]) => (
        <Slider key={k} label={label} value={c[k]} min={0} max={45} step={0.5} format={(v) => `${Math.round(v)}%`} onStart={onStart} onChange={(v) => set(k, v)} />
      ))}
    </div>
  );
}

export function CanvasPanel(props: {
  fit: 'cover' | 'contain' | null;
  canvas: 'color' | 'blur';
  bgColor: string;
  onFit: (f: 'cover' | 'contain') => void;
  onCanvas: (c: 'color' | 'blur') => void;
  onColor: (c: string) => void;
  onAllFit: () => void;
}) {
  return (
    <div className="flex flex-col gap-4">
      {props.fit && (
        <div>
          <PanelTitle>Ukuran klip</PanelTitle>
          <div className="grid grid-cols-2 gap-2">
            <Chip active={props.fit === 'cover'} onClick={() => props.onFit('cover')}>
              Penuh layar
            </Chip>
            <Chip active={props.fit === 'contain'} onClick={() => props.onFit('contain')}>
              Utuh (ada latar)
            </Chip>
          </div>
          <div className="mt-2">
            <ApplyAll onClick={props.onAllFit} />
          </div>
        </div>
      )}
      <div>
        <PanelTitle>Latar</PanelTitle>
        <div className="grid grid-cols-2 gap-2">
          <Chip active={props.canvas === 'blur'} onClick={() => props.onCanvas('blur')}>
            Buram
          </Chip>
          <Chip active={props.canvas === 'color'} onClick={() => props.onCanvas('color')}>
            Warna
          </Chip>
        </div>
      </div>
      {props.canvas === 'color' && <ColorRow label="Warna latar" value={props.bgColor} onPick={props.onColor} />}
      <p className="text-[12px] text-white/45">Latar terlihat bila klip dibuat utuh, diperkecil, digeser, atau diputar.</p>
    </div>
  );
}

// ---------------------------------------------------------------- Overlay & audio terpilih

export function LayerPanel({ layer, media, onChange, onStart }: { layer: LayerItem; media?: MediaRef; onChange: (p: Partial<LayerItem>) => void; onStart: () => void }) {
  const set = (p: Partial<LayerItem>) => {
    onStart();
    onChange(p);
  };
  const isVideo = media?.kind === 'video';
  return (
    <div className="flex flex-col gap-3.5">
      <Slider label="Ukuran" value={layer.width} min={5} max={100} step={0.5} format={(v) => `${Math.round(v)}%`} onStart={onStart} onChange={(width) => onChange({ width })} />
      <Slider label="Putar" value={layer.rotate} min={-180} max={180} step={1} format={(v) => `${Math.round(v)}°`} onStart={onStart} onChange={(rotate) => onChange({ rotate })} />
      <Slider label="Transparansi" value={layer.opacity} min={0.1} max={1} step={0.05} format={(v) => `${Math.round(v * 100)}%`} onStart={onStart} onChange={(opacity) => onChange({ opacity })} />
      <div className="flex flex-wrap gap-2">
        <Chip active={layer.fadeIn > 0} onClick={() => set({ fadeIn: layer.fadeIn > 0 ? 0 : 0.4 })}>
          Muncul pelan
        </Chip>
        <Chip active={layer.fadeOut > 0} onClick={() => set({ fadeOut: layer.fadeOut > 0 ? 0 : 0.4 })}>
          Hilang pelan
        </Chip>
        <Chip active={layer.flip === 'horizontal'} onClick={() => set({ flip: layer.flip === 'horizontal' ? 'none' : 'horizontal' })}>
          Cermin
        </Chip>
      </div>
      {isVideo && (
        <>
          <Toggle on={!!layer.chroma} onChange={(on) => set({ chroma: on ? { color: '#00FF00', similarity: 0.15 } : null })} label="Hapus latar hijau (green screen)" />
          {layer.chroma && (
            <>
              <div className="flex gap-2">
                {[
                  ['#00FF00', 'Hijau'],
                  ['#0047FF', 'Biru'],
                ].map(([c, l]) => (
                  <Chip key={c} active={layer.chroma?.color === c} onClick={() => set({ chroma: { ...layer.chroma!, color: c } })}>
                    {l}
                  </Chip>
                ))}
              </div>
              <Slider
                label="Kekuatan hapus"
                value={layer.chroma.similarity}
                min={0.02}
                max={0.5}
                step={0.01}
                format={(v) => `${Math.round(v * 100)}`}
                onStart={onStart}
                onChange={(similarity) => onChange({ chroma: { ...layer.chroma!, similarity } })}
              />
            </>
          )}
          <Slider label="Volume" value={layer.volume} min={0} max={2} step={0.05} format={(v) => `${Math.round(v * 100)}%`} onStart={onStart} onChange={(volume) => onChange({ volume })} />
        </>
      )}
    </div>
  );
}

export function AudioItemPanel({ item, media, onChange, onStart }: { item: AudioItem; media?: MediaRef; onChange: (p: Partial<AudioItem>) => void; onStart: () => void }) {
  const set = (p: Partial<AudioItem>) => {
    onStart();
    onChange(p);
  };
  return (
    <VolumePanel
      value={item.volume}
      onVolume={(volume) => onChange({ volume })}
      denoise={item.denoise}
      onDenoise={(denoise) => onChange({ denoise })}
      voice={item.voice}
      onVoice={(voice) => onChange({ voice })}
      onStart={onStart}
      extra={
        <>
          <div className="flex items-center gap-2 text-[13px] text-white/70">
            <Music2 size={15} className="text-[#8ee4a8]" />
            <span className="truncate">{media?.name ?? 'Audio'}</span>
          </div>
          <div className="flex flex-wrap gap-2">
            <Chip active={item.fadeIn > 0} onClick={() => set({ fadeIn: item.fadeIn > 0 ? 0 : 1 })}>
              Awal pelan
            </Chip>
            <Chip active={item.fadeOut > 0} onClick={() => set({ fadeOut: item.fadeOut > 0 ? 0 : 1.5 })}>
              Akhir pelan
            </Chip>
          </div>
          <Toggle on={item.duck} onChange={(duck) => set({ duck })} label="Kecilkan saat ada suara bicara" hint="Untuk musik latar (auto-ducking)" />
        </>
      }
    />
  );
}

// ---------------------------------------------------------------- Rasio

const RATIOS: Array<{ id: Aspect; label: string; w: number; h: number }> = [
  { id: '9:16', label: 'TikTok / Reels', w: 18, h: 32 },
  { id: '1:1', label: 'Kotak', w: 26, h: 26 },
  { id: '4:5', label: 'Feed IG', w: 24, h: 30 },
  { id: '16:9', label: 'YouTube', w: 34, h: 19 },
];

export function RatioPanel({ value, onChange }: { value: Aspect; onChange: (a: Aspect) => void }) {
  return (
    <div className="grid grid-cols-4 gap-2">
      {RATIOS.map((r) => (
        <button
          key={r.id}
          type="button"
          aria-pressed={value === r.id}
          onClick={() => onChange(r.id)}
          className={`flex flex-col items-center gap-2 rounded-xl px-1 py-3 ${value === r.id ? 'bg-white/[0.14] ring-1 ring-white' : 'bg-white/[0.05] hover:bg-white/[0.09]'}`}
        >
          <span className="flex h-9 items-center">
            <span className="rounded-[4px] border-2 border-white/85" style={{ width: r.w, height: r.h }} />
          </span>
          <span className="text-[13px] font-medium">{r.id}</span>
          <span className="text-[10.5px] leading-tight text-white/50">{r.label}</span>
        </button>
      ))}
    </div>
  );
}

export function SheetDone({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" aria-label="Selesai" onClick={onClick} className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-black hover:bg-white/85">
      <Check size={18} strokeWidth={2.6} />
    </button>
  );
}

