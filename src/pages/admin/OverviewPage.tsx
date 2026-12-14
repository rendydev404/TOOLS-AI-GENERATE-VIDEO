// Ringkasan KPI: uang, biaya AI, pengguna, pemakaian, dan hal yang perlu perhatian. Diperbarui otomatis tiap 20 detik.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Download } from 'lucide-react';
import { Button } from '@/components/ui/Primitives';
import { ApiError } from '@/lib/session';
import { PageHeader } from './AdminApp';
import { AreaChart, Meter, Ring } from './charts';
import { Card, Skeleton, StatCard, useInterval } from './ui';
import { adminApi, delta, ENGINE_LABEL, METHOD_LABEL, num, rp, rpShort, shortDate, type Overview } from './api';

const RANGES = [7, 30, 90] as const;
const METRICS = [
  { key: 'revenue', label: 'Omzet', money: true },
  { key: 'profit', label: 'Untung', money: true },
  { key: 'orders', label: 'Pesanan', money: false },
  { key: 'videos', label: 'Video', money: false },
  { key: 'signups', label: 'Pendaftar', money: false },
] as const;
type MetricKey = (typeof METRICS)[number]['key'];

const profitOf = (p: Overview['series'][number]) => p.revenue - p.fees - p.aiCostIdr - p.affiliateIdr;

function seriesValue(p: Overview['series'][number], key: MetricKey): number {
  if (key === 'profit') return profitOf(p);
  return p[key];
}

function downloadCsv(data: Overview) {
  const head = ['tanggal', 'pesanan_lunas', 'omzet', 'potongan_bayar', 'biaya_ai', 'komisi_affiliate', 'untung', 'pendaftar', 'video', 'gambar', 'gagal'];
  const rows = data.series.map((p) => [p.date, p.orders, p.revenue, p.fees, p.aiCostIdr, p.affiliateIdr, profitOf(p), p.signups, p.videos, p.images, p.failed]);
  const csv = [head, ...rows].map((r) => r.join(',')).join('\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `ugc-kpi-${data.days}hari.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export function OverviewPage() {
  const [days, setDays] = useState<number>(30);
  const [metric, setMetric] = useState<MetricKey>('revenue');
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);

  const load = useCallback(async () => {
    try {
      const d = await adminApi.overview(days);
      setData(d);
      setError(null);
      setUpdatedAt(new Date());
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Data tidak bisa dimuat.');
    }
  }, [days]);
  useEffect(() => {
    void load();
  }, [load]);
  useInterval(load, 20_000);

  const chartPoints = useMemo(
    () => (data ? data.series.map((p) => ({ label: shortDate(p.date), value: seriesValue(p, metric) })) : []),
    [data, metric]
  );
  const m = METRICS.find((x) => x.key === metric)!;

  const header = (
    <PageHeader
      title="Ringkasan"
      sub={
        <span className="inline-flex items-center gap-1.5">
          <span className="adm-live inline-block size-1.5 rounded-full bg-[var(--success-fg)]" />
          {updatedAt ? `Langsung · diperbarui ${updatedAt.toLocaleTimeString('id-ID', { hour12: false })}` : 'Memuat…'}
        </span>
      }
      actions={
        <div className="hidden items-center gap-1 rounded-full border border-[var(--border-default)] p-1 sm:flex" role="group" aria-label="Rentang waktu">
          {RANGES.map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setDays(r)}
              aria-pressed={days === r}
              className={`h-8 rounded-full px-3 text-[12.5px] transition-colors ${days === r ? 'bg-[var(--brand-primary)] text-[var(--text-on-brand)]' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'}`}
            >
              {r} hari
            </button>
          ))}
        </div>
      }
    />
  );

  if (!data) {
    return (
      <>
        {header}
        <div className="space-y-4 px-5 pt-3 md:px-8">
          {error ? (
            <p className="text-[14px] text-[var(--danger-fg)]">{error}</p>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
                {[0, 1, 2, 3].map((i) => (
                  <Skeleton key={i} className="h-[132px]" />
                ))}
              </div>
              <Skeleton className="h-[320px]" />
            </>
          )}
        </div>
      </>
    );
  }

  const k = data.kpi;
  const t = data.totals;
  const profitTrend = data.series.map(profitOf);
  const maxMethod = Math.max(...data.methods.map((p) => p.revenue), 1);
  const totalJobs = data.engines.reduce((s, e) => s + e.done + e.failed, 0);
  const failPct = totalJobs > 0 ? (data.engines.reduce((s, e) => s + e.failed, 0) / totalJobs) * 100 : 0;
  const lowBalance = data.nexabot != null && data.nexabot.videosLeft < 200;

  return (
    <>
      {header}
      <div className="px-5 pt-3 sm:hidden">
        <div className="flex gap-1 rounded-full border border-[var(--border-default)] p-1" role="group" aria-label="Rentang waktu">
          {RANGES.map((r) => (
            <button key={r} type="button" onClick={() => setDays(r)} aria-pressed={days === r} className={`h-8 flex-1 rounded-full text-[12.5px] ${days === r ? 'bg-[var(--brand-primary)] text-[var(--text-on-brand)]' : 'text-[var(--text-secondary)]'}`}>
              {r} hari
            </button>
          ))}
        </div>
      </div>

      <div className="grid gap-5 px-5 pt-4 md:px-8 lg:grid-cols-[minmax(0,1fr)_300px] xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 space-y-5">
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            <StatCard strong label="Omzet" value={rpShort(k.revenue)} change={delta(k.revenue, k.revenuePrev)} trend={data.series.map((p) => p.revenue)} hint={k.revenuePrev > 0 ? `vs ${days} hari sebelumnya` : 'belum ada periode pembanding'} />
            <StatCard label="Untung bersih" value={rpShort(k.profitIdr)} trend={profitTrend} hint={`margin ${k.marginPct.toLocaleString('id-ID')}%`} />
            <StatCard label="Pesanan lunas" value={num(k.orders)} change={delta(k.orders, k.ordersPrev)} trend={data.series.map((p) => p.orders)} />
            <StatCard label="Pendaftar baru" value={num(k.signups)} change={delta(k.signups, k.signupsPrev)} trend={data.series.map((p) => p.signups)} />
          </div>

          <Card
            title="Grafik harian"
            action={
              <Button variant="primary" size="sm" icon={<Download size={14} />} onClick={() => downloadCsv(data)}>
                CSV
              </Button>
            }
          >
            <div className="-mt-1 mb-3 flex gap-1 overflow-x-auto pb-1" role="tablist" aria-label="Pilih angka">
              {METRICS.map((x) => (
                <button
                  key={x.key}
                  type="button"
                  role="tab"
                  aria-selected={metric === x.key}
                  onClick={() => setMetric(x.key)}
                  className={`h-8 shrink-0 rounded-full px-3 text-[12.5px] transition-colors ${metric === x.key ? 'bg-[var(--accent-soft)] text-[var(--accent-fg)]' : 'text-[var(--text-secondary)] hover:bg-[var(--state-hover)]'}`}
                >
                  {x.label}
                </button>
              ))}
            </div>
            <AreaChart points={chartPoints} format={m.money ? rpShort : (n) => num(Math.round(n))} />
          </Card>

          <Card title="Paket terlaris" action={<span className="text-[12.5px] text-[var(--text-tertiary)]">{days} hari terakhir</span>}>
            {data.packages.length === 0 ? (
              <p className="text-[13.5px] text-[var(--text-tertiary)]">Belum ada pesanan lunas di periode ini.</p>
            ) : (
              <div className="grid gap-3 sm:grid-cols-3">
                {data.packages.slice(0, 3).map((p, i) => (
                  <div key={p.packageId} className={`rounded-2xl p-4 ${i === 0 ? 'bg-[var(--card-strong)] text-[var(--card-strong-ink)]' : 'bg-[var(--bg-subtle)]'}`}>
                    <div className={`text-[12px] uppercase tracking-wide ${i === 0 ? 'opacity-60' : 'text-[var(--text-tertiary)]'}`}>Paket</div>
                    <div className="mt-0.5 text-[16px] font-medium capitalize">{p.packageId}</div>
                    <div className="num mt-4 text-[22px] font-medium">{rpShort(p.revenue)}</div>
                    <div className={`text-[12.5px] ${i === 0 ? 'opacity-60' : 'text-[var(--text-secondary)]'}`}>{num(p.orders)} pesanan</div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>

        <div className="space-y-5">
          <Card title="Saldo Nexabot">
            {data.nexabot ? (
              <>
                <div className="num text-[30px] font-medium leading-none text-[var(--text-primary)]">{data.nexabot.credits.toLocaleString('id-ID', { maximumFractionDigits: 2 })}</div>
                <div className="mt-1 text-[13px] text-[var(--text-secondary)]">
                  kredit · senilai {rp(data.nexabot.idr)} · cukup ±{num(data.nexabot.videosLeft)} video
                </div>
                {lowBalance && (
                  <div className="mt-3 flex items-start gap-2 rounded-xl bg-[var(--warning-soft)] px-3 py-2 text-[12.5px] text-[var(--warning-fg)]">
                    <AlertTriangle size={15} className="mt-px shrink-0" /> Saldo menipis, isi ulang di nexabot.id supaya generate tidak berhenti.
                  </div>
                )}
              </>
            ) : (
              <p className="text-[13px] text-[var(--text-tertiary)]">Saldo tidak bisa dicek (kunci API belum diisi atau Nexabot sedang gangguan).</p>
            )}
          </Card>

          <Card title="Statistik">
            <div className="space-y-3">
              <StatRow label="Konversi daftar → beli" sub={`${num(t.buyers)} dari ${num(t.users)} pengguna`} ring={t.conversionPct} />
              <StatRow label="Generate berhasil" sub={`${num(k.videos)} video · ${num(k.images)} gambar`} ring={100 - failPct} />
              <div className="flex items-center justify-between rounded-2xl border border-[var(--border-default)] p-3.5">
                <div>
                  <div className="text-[13.5px] text-[var(--text-primary)]">Pengguna aktif</div>
                  <div className="text-[12px] text-[var(--text-tertiary)]">generate di {days} hari terakhir</div>
                </div>
                <div className="num text-[24px] font-medium text-[var(--text-primary)]">{num(k.activeUsers)}</div>
              </div>
              <div className="flex items-center justify-between rounded-2xl border border-[var(--border-default)] p-3.5">
                <div>
                  <div className="text-[13.5px] text-[var(--text-primary)]">Biaya AI</div>
                  <div className="text-[12px] text-[var(--text-tertiary)]">potongan bayar {rpShort(k.feesIdr)}{k.affiliateIdr > 0 && ` · komisi affiliate ${rpShort(k.affiliateIdr)}`}</div>
                </div>
                <div className="num text-[20px] font-medium text-[var(--text-primary)]">{rpShort(k.aiCostIdr)}</div>
              </div>
            </div>
          </Card>

          <Card title="Perlu perhatian">
            <ul className="space-y-2.5 text-[13.5px]">
              <AttentionRow label="Pesanan menunggu bayar" value={num(t.pendingOrders)} to="/admin/pesanan" warn={t.pendingOrders > 20} />
              <AttentionRow label="Video macet > 30 menit" value={num(t.stuckJobs)} warn={t.stuckJobs > 0} />
              <AttentionRow label="Akun dibanned" value={num(t.banned)} to="/admin/pengguna" />
              <AttentionRow label="Kredit beredar" value={num(t.outstandingCredits)} sub={`biaya terburuk ${rpShort(t.outstandingCostIdr)}`} />
            </ul>
          </Card>

          <Card title="Metode bayar">
            {data.methods.length === 0 ? (
              <p className="text-[13px] text-[var(--text-tertiary)]">Belum ada data.</p>
            ) : (
              <ul className="space-y-3">
                {data.methods.map((x) => (
                  <li key={x.method ?? '-'}>
                    <div className="mb-1 flex justify-between text-[13px]">
                      <span className="text-[var(--text-primary)]">{METHOD_LABEL[x.method ?? ''] ?? x.method ?? 'Lainnya'}</span>
                      <span className="num text-[var(--text-secondary)]">
                        {rpShort(x.revenue)} · {num(x.orders)}
                      </span>
                    </div>
                    <Meter value={x.revenue} max={maxMethod} />
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title="Mesin AI">
            {data.engines.length === 0 ? (
              <p className="text-[13px] text-[var(--text-tertiary)]">Belum ada generate di periode ini.</p>
            ) : (
              <ul className="space-y-3">
                {data.engines.map((e) => {
                  const total = e.done + e.failed;
                  const ok = total > 0 ? (e.done / total) * 100 : 0;
                  return (
                    <li key={e.engine}>
                      <div className="mb-1 flex justify-between text-[13px]">
                        <span className="text-[var(--text-primary)]">{ENGINE_LABEL[e.engine] ?? e.engine}</span>
                        <span className="num text-[var(--text-secondary)]">
                          {num(e.done)} berhasil · {num(e.failed)} gagal
                        </span>
                      </div>
                      <Meter value={ok} max={100} tone={ok < 85 ? 'warning' : 'success'} />
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}

function StatRow({ label, sub, ring }: { label: string; sub: string; ring: number }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-2xl border border-[var(--border-default)] p-3.5">
      <div className="min-w-0">
        <div className="text-[13.5px] text-[var(--text-primary)]">{label}</div>
        <div className="truncate text-[12px] text-[var(--text-tertiary)]">{sub}</div>
      </div>
      <Ring pct={ring} size={52} />
    </div>
  );
}

function AttentionRow({ label, value, sub, to, warn }: { label: string; value: string; sub?: string; to?: string; warn?: boolean }) {
  const body = (
    <span className="flex items-center justify-between gap-3">
      <span>
        <span className="text-[var(--text-primary)]">{label}</span>
        {sub && <span className="block text-[12px] text-[var(--text-tertiary)]">{sub}</span>}
      </span>
      <span className={`num rounded-full px-2.5 py-0.5 text-[12.5px] ${warn ? 'bg-[var(--warning-soft)] text-[var(--warning-fg)]' : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)]'}`}>{value}</span>
    </span>
  );
  return <li>{to ? <Link to={to} className="block rounded-lg hover:opacity-80">{body}</Link> : body}</li>;
}
