// Grafik SVG ringan untuk dashboard (tanpa library grafik: bundle tetap kecil).
import { useEffect, useId, useMemo, useRef, useState } from 'react';

/** Kurva halus (Catmull-Rom → Bezier) melalui titik-titik. */
function smoothPath(pts: [number, number][]): string {
  if (pts.length === 0) return '';
  if (pts.length === 1) return `M${pts[0][0]},${pts[0][1]}`;
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2] ?? p2;
    const t = 0.18;
    const c1 = [p1[0] + (p2[0] - p0[0]) * t, p1[1] + (p2[1] - p0[1]) * t];
    const c2 = [p2[0] - (p3[0] - p1[0]) * t, p2[1] - (p3[1] - p1[1]) * t];
    d += ` C${c1[0].toFixed(1)},${c1[1].toFixed(1)} ${c2[0].toFixed(1)},${c2[1].toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
  }
  return d;
}

function niceMax(v: number): number {
  if (v <= 0) return 1;
  const pow = 10 ** Math.floor(Math.log10(v));
  const n = v / pow;
  const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10;
  return step * pow;
}

/** Garis kecil di kartu KPI. */
export function Sparkline({ values, color = 'currentColor', height = 34, fill = false }: { values: number[]; color?: string; height?: number; fill?: boolean }) {
  const id = useId();
  const w = 100;
  const max = Math.max(...values, 1);
  const min = Math.min(...values, 0);
  const pts: [number, number][] = values.map((v, i) => [
    values.length === 1 ? w / 2 : (i / (values.length - 1)) * w,
    height - 3 - ((v - min) / (max - min || 1)) * (height - 6),
  ]);
  const d = smoothPath(pts);
  return (
    <svg viewBox={`0 0 ${w} ${height}`} preserveAspectRatio="none" className="block w-full" style={{ height }} aria-hidden>
      {fill && (
        <>
          <defs>
            <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor={color} stopOpacity="0.35" />
              <stop offset="1" stopColor={color} stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d={`${d} L${w},${height} L0,${height} Z`} fill={`url(#${id})`} />
        </>
      )}
      <path d={d} fill="none" stroke={color} strokeWidth="1.6" vectorEffect="non-scaling-stroke" strokeLinecap="round" />
    </svg>
  );
}

/** Grafik area utama dengan sumbu, garis bantu, dan tooltip saat disentuh/diarahkan. */
export function AreaChart({
  points,
  format,
  height = 260,
}: {
  points: { label: string; value: number }[];
  format: (n: number) => string;
  height?: number;
}) {
  const gid = useId();
  const ref = useRef<SVGSVGElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  // Lebar mengikuti wadah (bukan diskalakan), supaya tulisan sumbu tetap terbaca di HP.
  const [W, setW] = useState(720);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const H = W < 480 ? Math.round(height * 0.82) : height;
  const padL = 66;
  const padR = 12;
  const padT = 34;
  const padB = 28;
  const dataMax = Math.max(...points.map((p) => p.value), 0);
  const max = dataMax > 0 ? niceMax(dataMax) : 4;
  // Label sumbu yang sama setelah dibulatkan (mis. angka kecil) cukup ditampilkan sekali.
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => t * max).filter((t, i, all) => i === 0 || format(t) !== format(all[i - 1]));
  const xs = (i: number) => padL + (points.length <= 1 ? (W - padL - padR) / 2 : (i / (points.length - 1)) * (W - padL - padR));
  const ys = (v: number) => padT + (1 - v / max) * (H - padT - padB);
  const pts = useMemo(() => points.map((p, i) => [xs(i), ys(p.value)] as [number, number]), [points, max, W, H]); // eslint-disable-line react-hooks/exhaustive-deps
  const line = smoothPath(pts);
  const labelEvery = Math.max(1, Math.ceil(points.length / Math.max(3, Math.floor((W - padL) / 80))));
  const showLabel = (i: number) => i === points.length - 1 || (i % labelEvery === 0 && points.length - 1 - i >= labelEvery * 0.6);

  const onMove = (clientX: number) => {
    const svg = ref.current;
    if (!svg || points.length === 0) return;
    const r = svg.getBoundingClientRect();
    const x = ((clientX - r.left) / r.width) * W;
    const i = Math.round(((x - padL) / (W - padL - padR)) * (points.length - 1));
    setHover(Math.min(points.length - 1, Math.max(0, i)));
  };

  const hv = hover != null ? points[hover] : null;
  const prev = hover != null && hover > 0 ? points[hover - 1].value : null;
  const change = hv && prev ? Math.round(((hv.value - prev) / prev) * 100) : null;

  return (
    <div ref={box} className="w-full">
    <svg
      ref={ref}
      viewBox={`0 0 ${W} ${H}`}
      width={W}
      height={H}
      className="block max-w-full touch-pan-y select-none"
      onMouseMove={(e) => onMove(e.clientX)}
      onMouseLeave={() => setHover(null)}
      onTouchStart={(e) => onMove(e.touches[0].clientX)}
      onTouchMove={(e) => onMove(e.touches[0].clientX)}
      role="img"
      aria-label="Grafik harian"
    >
      <defs>
        <linearGradient id={gid} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="var(--accent)" stopOpacity="0.22" />
          <stop offset="1" stopColor="var(--accent)" stopOpacity="0" />
        </linearGradient>
      </defs>
      {ticks.map((t) => (
        <g key={t}>
          <line x1={padL} x2={W - padR} y1={ys(t)} y2={ys(t)} stroke="var(--chart-grid)" strokeWidth="1" />
          <text x={padL - 10} y={ys(t) + 4} textAnchor="end" fontSize="11" fill="var(--text-tertiary)">
            {format(t)}
          </text>
        </g>
      ))}
      {points.map((p, i) =>
        showLabel(i) ? (
          <text key={p.label + i} x={xs(i)} y={H - 8} textAnchor={i === points.length - 1 ? 'end' : 'middle'} fontSize="11" fill="var(--text-tertiary)">
            {p.label}
          </text>
        ) : null
      )}
      {pts.length > 0 && <path d={`${line} L${pts[pts.length - 1][0]},${H - padB} L${pts[0][0]},${H - padB} Z`} fill={`url(#${gid})`} />}
      <path d={line} fill="none" stroke="var(--accent)" strokeWidth="2" strokeLinecap="round" />
      {hv && hover != null && (
        <g>
          <rect x={xs(hover) - 7} y={ys(hv.value)} width="14" height={H - padB - ys(hv.value)} rx="3" fill="var(--accent)" opacity="0.14" />
          <circle cx={xs(hover)} cy={ys(hv.value)} r="4.5" fill="var(--panel)" stroke="var(--accent)" strokeWidth="2" />
          <g transform={`translate(${Math.min(W - padR - 72, Math.max(72, xs(hover)))}, ${Math.max(16, ys(hv.value) - 22)})`}>
            <rect x="-70" y="-16" width="140" height="26" rx="8" fill="var(--bg-inverse)" />
            <text x="0" y="1" textAnchor="middle" fontSize="12" fill="var(--panel)" fontWeight="500">
              {hv.label} · {format(hv.value)}
              {change != null ? ` · ${change >= 0 ? '↑' : '↓'}${Math.abs(change)}%` : ''}
            </text>
          </g>
        </g>
      )}
    </svg>
    </div>
  );
}

/** Lingkaran persentase. */
export function Ring({ pct, size = 56, label }: { pct: number; size?: number; label?: string }) {
  const r = (size - 8) / 2;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(100, pct));
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-label={label ?? `${v}%`} role="img">
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--bg-muted)" strokeWidth="4" />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke="var(--accent)"
        strokeWidth="4"
        strokeLinecap="round"
        strokeDasharray={`${(v / 100) * c} ${c}`}
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
        style={{ transition: 'stroke-dasharray .6s ease' }}
      />
      <text x="50%" y="50%" dominantBaseline="central" textAnchor="middle" fontSize="11" fill="var(--text-secondary)">
        {Math.round(v)}%
      </text>
    </svg>
  );
}

/** Batang horizontal sederhana (porsi). */
export function Meter({ value, max, tone = 'accent' }: { value: number; max: number; tone?: 'accent' | 'success' | 'warning' | 'danger' }) {
  const pct = max > 0 ? Math.max(2, Math.min(100, (value / max) * 100)) : 0;
  const color = { accent: 'var(--accent)', success: 'var(--success-fg)', warning: 'var(--warning-fg)', danger: 'var(--danger-fg)' }[tone];
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-muted)]">
      <div className="h-full rounded-full" style={{ width: `${pct}%`, background: color, transition: 'width .5s ease' }} />
    </div>
  );
}
