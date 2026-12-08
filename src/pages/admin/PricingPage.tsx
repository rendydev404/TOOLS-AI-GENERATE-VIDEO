// Kelola paket & harga dengan hitungan untung yang langsung berubah saat angka diketik, plus asumsi biaya.
import { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, RotateCcw, Sparkles, Trash2, TriangleAlert } from 'lucide-react';
import { Button, Switch, Tag } from '@/components/ui/Primitives';
import { ApiError } from '@/lib/session';
import { PageHeader } from './AdminApp';
import { Meter } from './charts';
import { Card, Field, Input, Skeleton } from './ui';
import { adminApi, economics, num, rp, type AdminPackage, type PricingSettings } from './api';

const TARGET_MARGIN = 60; // % margin untuk saran harga

const toInt = (v: string) => Number(v.replace(/\D/g, '')) || 0;
const toNum = (v: string) => {
  const n = Number(v.replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
};

function marginTone(m: number): 'success' | 'warning' | 'danger' {
  if (m >= 55) return 'success';
  if (m >= 35) return 'warning';
  return 'danger';
}

/** Harga (dibulatkan ke atas ribuan) supaya margin campuran mencapai target. */
function suggestedPrice(pkg: AdminPackage, p: PricingSettings, target: number): number {
  const e = economics({ credits: pkg.credits, priceIdr: 100_000 }, p);
  const costShare = 1 - target / 100 - p.qrisFeePct / 100;
  if (costShare <= 0) return 0;
  const raw = e.costBlended / costShare;
  return Math.ceil(raw / 1000) * 1000;
}

export function PricingPage() {
  const [saved, setSaved] = useState<{ packages: AdminPackage[]; pricing: PricingSettings } | null>(null);
  const [pkgs, setPkgs] = useState<AdminPackage[]>([]);
  const [pricing, setPricing] = useState<PricingSettings | null>(null);
  const [sold, setSold] = useState<Record<string, { orders: number; revenue: number }>>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    adminApi
      .packages()
      .then((d) => {
        setSaved({ packages: d.packages, pricing: d.pricing });
        setPkgs(d.packages);
        setPricing(d.pricing);
        setSold(Object.fromEntries(d.sold.map((s) => [s.packageId, s])));
      })
      .catch((e) => setMsg({ ok: false, text: e instanceof ApiError ? e.message : 'Data tidak bisa dimuat.' }));
  }, []);

  const dirtyPkgs = saved != null && JSON.stringify(saved.packages) !== JSON.stringify(pkgs);
  const dirtyPricing = saved != null && JSON.stringify(saved.pricing) !== JSON.stringify(pricing);
  const dirty = dirtyPkgs || dirtyPricing;

  const setPkg = (i: number, patch: Partial<AdminPackage>) => setPkgs((list) => list.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  const move = (i: number, dir: -1 | 1) =>
    setPkgs((list) => {
      const next = [...list];
      const j = i + dir;
      if (j < 0 || j >= next.length) return list;
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  const addPkg = () =>
    setPkgs((list) => [
      ...list,
      { id: `paket-${list.length + 1}`, name: 'Paket baru', credits: 100, priceIdr: 99_000, days: 30, highlight: false, tagline: '', active: false, sort: list.length + 1 },
    ]);

  const save = async () => {
    if (!pricing) return;
    setBusy(true);
    setMsg(null);
    try {
      let packages = pkgs;
      let pr = pricing;
      if (dirtyPricing) pr = (await adminApi.savePricing(pricing)).pricing;
      if (dirtyPkgs) packages = (await adminApi.savePackages(pkgs.map((p, i) => ({ ...p, sort: i + 1 })))).packages;
      setSaved({ packages, pricing: pr });
      setPkgs(packages);
      setPricing(pr);
      setMsg({ ok: true, text: 'Tersimpan. Harga baru langsung berlaku di halaman beli.' });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof ApiError ? e.message : 'Gagal menyimpan.' });
    } finally {
      setBusy(false);
    }
  };
  const reset = () => {
    if (!saved) return;
    setPkgs(saved.packages);
    setPricing(saved.pricing);
    setMsg(null);
  };

  // Paket aktif urut kredit: harga per kredit seharusnya makin murah untuk paket yang lebih besar.
  const ladderIssue = useMemo(() => {
    const act = pkgs.filter((p) => p.active && p.credits > 0).sort((a, b) => a.credits - b.credits);
    for (let i = 1; i < act.length; i++) {
      if (act[i].priceIdr / act[i].credits >= act[i - 1].priceIdr / act[i - 1].credits) return `${act[i].name} lebih mahal per video daripada ${act[i - 1].name}.`;
    }
    return null;
  }, [pkgs]);

  return (
    <>
      <PageHeader
        title="Harga & paket"
        sub="Hitungan untung berubah langsung saat angka diubah"
        actions={
          <div className="hidden gap-2 sm:flex">
            <Button variant="ghost" icon={<RotateCcw size={15} />} onClick={reset} disabled={!dirty || busy}>
              Batal
            </Button>
            <Button variant="primary" loading={busy} disabled={!dirty} onClick={save}>
              Simpan
            </Button>
          </div>
        }
      />
      <div className="space-y-5 px-5 pt-3 md:px-8">
        {msg && <p className={`rounded-xl px-3 py-2 text-[13px] ${msg.ok ? 'bg-[var(--success-soft)] text-[var(--success-fg)]' : 'bg-[var(--danger-soft)] text-[var(--danger-fg)]'}`}>{msg.text}</p>}
        {ladderIssue && (
          <p className="flex items-start gap-2 rounded-xl bg-[var(--warning-soft)] px-3 py-2 text-[13px] text-[var(--warning-fg)]">
            <TriangleAlert size={15} className="mt-px shrink-0" /> {ladderIssue} Pembeli akan memilih paket yang lebih kecil.
          </p>
        )}

        {!pricing ? (
          <div className="grid gap-4 lg:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-[520px]" />
            ))}
          </div>
        ) : (
          <>
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {pkgs.map((p, i) => (
                <PackageCard
                  key={i}
                  pkg={p}
                  isNew={!saved?.packages.some((s) => s.id === p.id)}
                  pricing={pricing}
                  sold={sold[p.id]}
                  onChange={(patch) => setPkg(i, patch)}
                  onMove={(d) => move(i, d)}
                  onDelete={() => setPkgs((list) => list.filter((_, j) => j !== i))}
                  first={i === 0}
                  last={i === pkgs.length - 1}
                />
              ))}
              <button
                type="button"
                onClick={addPkg}
                className="flex min-h-[200px] flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-[var(--border-strong)] text-[13.5px] text-[var(--text-secondary)] hover:bg-[var(--state-hover)]"
              >
                <Plus size={20} /> Tambah paket
              </button>
            </div>
            <AssumptionsCard pricing={pricing} onChange={setPricing} />
          </>
        )}
      </div>

      {dirty && (
        <div className="fixed inset-x-3 bottom-24 z-30 flex items-center justify-between gap-3 rounded-2xl bg-[var(--bg-inverse)] px-4 py-3 text-[13.5px] text-[var(--panel)] shadow-lg sm:hidden">
          <span>Ada perubahan</span>
          <span className="flex gap-2">
            <button type="button" onClick={reset} className="px-2 opacity-75">
              Batal
            </button>
            <button type="button" onClick={save} disabled={busy} className="rounded-full bg-[var(--panel)] px-4 py-1.5 font-medium text-[var(--text-primary)]">
              {busy ? 'Menyimpan…' : 'Simpan'}
            </button>
          </span>
        </div>
      )}
    </>
  );
}

function PackageCard({
  pkg,
  isNew,
  pricing,
  sold,
  onChange,
  onMove,
  onDelete,
  first,
  last,
}: {
  pkg: AdminPackage;
  isNew: boolean;
  pricing: PricingSettings;
  sold?: { orders: number; revenue: number };
  onChange: (patch: Partial<AdminPackage>) => void;
  onMove: (dir: -1 | 1) => void;
  onDelete: () => void;
  first: boolean;
  last: boolean;
}) {
  const e = economics(pkg, pricing);
  const below = e.perCredit < e.costPerCreditWorst;
  const suggestion = suggestedPrice(pkg, pricing, TARGET_MARGIN);
  return (
    <section className={`flex flex-col rounded-2xl border bg-[var(--bg-surface)] ${pkg.highlight ? 'border-[var(--accent)]' : 'border-[var(--border-default)]'} ${pkg.active ? '' : 'opacity-75'}`}>
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border-soft)] px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <input
            value={pkg.name}
            onChange={(ev) => onChange({ name: ev.target.value })}
            aria-label="Nama paket"
            className="min-w-0 flex-1 bg-transparent text-[16px] font-medium text-[var(--text-primary)] outline-none"
          />
          {pkg.highlight && <Tag tone="accent">Unggulan</Tag>}
          {!pkg.active && <Tag tone="neutral">Nonaktif</Tag>}
        </div>
        <div className="flex shrink-0 items-center">
          <IconBtn label="Geser ke kiri" onClick={() => onMove(-1)} disabled={first}>
            <ArrowUp size={15} className="-rotate-90 md:rotate-0" />
          </IconBtn>
          <IconBtn label="Geser ke kanan" onClick={() => onMove(1)} disabled={last}>
            <ArrowDown size={15} className="-rotate-90 md:rotate-0" />
          </IconBtn>
          <IconBtn label="Hapus paket" onClick={onDelete}>
            <Trash2 size={15} />
          </IconBtn>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 p-4">
        <Field label="Harga">
          <Input inputMode="numeric" prefix="Rp" value={num(pkg.priceIdr)} onChange={(ev) => onChange({ priceIdr: toInt(ev.target.value) })} />
        </Field>
        <Field label="Kredit (video AI)">
          <Input inputMode="numeric" value={num(pkg.credits)} onChange={(ev) => onChange({ credits: toInt(ev.target.value) })} />
        </Field>
        <Field label="Berlaku">
          <Input inputMode="numeric" value={String(pkg.days)} onChange={(ev) => onChange({ days: toInt(ev.target.value) })} suffix="hari" />
        </Field>
        <Field label="ID">
          <Input value={pkg.id} disabled={!isNew} onChange={(ev) => onChange({ id: ev.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '') })} />
        </Field>
        <div className="col-span-2">
          <Field label="Tagline">
            <Input value={pkg.tagline} onChange={(ev) => onChange({ tagline: ev.target.value })} placeholder="mis. Paling banyak dipilih" />
          </Field>
        </div>
        <label className="flex items-center justify-between rounded-xl bg-[var(--bg-subtle)] px-3 py-2 text-[13px] text-[var(--text-primary)]">
          Aktif
          <Switch checked={pkg.active} onChange={(v) => onChange({ active: v })} label="Aktif" />
        </label>
        <label className="flex items-center justify-between rounded-xl bg-[var(--bg-subtle)] px-3 py-2 text-[13px] text-[var(--text-primary)]">
          Unggulan
          <Switch checked={pkg.highlight} onChange={(v) => onChange({ highlight: v })} label="Unggulan" />
        </label>
      </div>

      <div className="mt-auto space-y-3 border-t border-[var(--border-soft)] p-4">
        <div className="grid grid-cols-2 gap-2 text-[12.5px]">
          <Metric label="Per video AI" value={rp(e.perCredit)} />
          <Metric label="Per iklan 30 detik" value={rp(e.perVideo30s)} />
          <Metric label="Biaya AI (wajar)" value={rp(e.costBlended)} />
          <Metric label="Biaya AI (terburuk)" value={rp(Math.max(e.costOmni, e.costPhoto))} />
        </div>
        <div>
          <div className="mb-1 flex items-baseline justify-between">
            <span className="text-[12.5px] text-[var(--text-secondary)]">Untung wajar (QRIS)</span>
            <span className="num text-[15px] font-medium text-[var(--text-primary)]">
              {rp(e.profitBlended)} <span className="text-[12.5px] font-normal text-[var(--text-secondary)]">· {Math.round(e.marginBlended)}%</span>
            </span>
          </div>
          <Meter value={Math.max(0, e.marginBlended)} max={100} tone={marginTone(e.marginBlended)} />
        </div>
        <div>
          <div className="mb-1 flex items-baseline justify-between">
            <span className="text-[12.5px] text-[var(--text-secondary)]">Untung terburuk (VA, semua dipakai)</span>
            <span className="num text-[13.5px] text-[var(--text-primary)]">
              {rp(e.profitWorst)} <span className="text-[12px] text-[var(--text-secondary)]">· {Math.round(e.marginWorst)}%</span>
            </span>
          </div>
          <Meter value={Math.max(0, e.marginWorst)} max={100} tone={marginTone(e.marginWorst)} />
        </div>
        {below && (
          <p className="flex items-start gap-1.5 text-[12.5px] text-[var(--danger-fg)]">
            <TriangleAlert size={14} className="mt-px shrink-0" /> Harga per video di bawah biaya terburuk ({rp(e.costPerCreditWorst)}).
          </p>
        )}
        {suggestion > 0 && suggestion - pkg.priceIdr >= 1000 && (
          <button
            type="button"
            onClick={() => onChange({ priceIdr: suggestion })}
            className="flex w-full items-center justify-between gap-2 rounded-xl bg-[var(--accent-soft)] px-3 py-2 text-left text-[12.5px] text-[var(--accent-fg)] hover:brightness-105"
          >
            <span className="flex items-center gap-1.5">
              <Sparkles size={14} /> Saran harga margin {TARGET_MARGIN}%: <b className="num font-medium">{rp(suggestion)}</b>
            </span>
            <span className="font-medium">Pakai</span>
          </button>
        )}
        <div className="text-[12px] text-[var(--text-tertiary)]">{sold ? `Terjual ${num(sold.orders)} · omzet ${rp(sold.revenue)}` : 'Belum ada penjualan'}</div>
      </div>
    </section>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-[var(--bg-subtle)] px-3 py-2">
      <div className="text-[var(--text-tertiary)]">{label}</div>
      <div className="num mt-0.5 text-[14px] font-medium text-[var(--text-primary)]">{value}</div>
    </div>
  );
}

function IconBtn({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: React.ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick} disabled={disabled} className="grid size-8 place-items-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--state-hover)] disabled:opacity-30">
      {children}
    </button>
  );
}

function AssumptionsCard({ pricing, onChange }: { pricing: PricingSettings; onChange: (p: PricingSettings) => void }) {
  // Teks ketikan disimpan apa adanya (supaya "0," atau "0." bisa diketik), angkanya diteruskan ke hitungan.
  const [drafts, setDrafts] = useState<Partial<Record<keyof PricingSettings, string>>>({});
  useEffect(() => {
    setDrafts((d) => {
      const next: typeof d = {};
      for (const [k, v] of Object.entries(d) as [keyof PricingSettings, string][]) if (toNum(v) === pricing[k]) next[k] = v;
      return next;
    });
  }, [pricing]);
  const set = (k: keyof PricingSettings) => (ev: React.ChangeEvent<HTMLInputElement>) => {
    const text = ev.target.value.replace(/[^\d.,]/g, '');
    setDrafts((d) => ({ ...d, [k]: text }));
    onChange({ ...pricing, [k]: toNum(text) });
  };
  const f = (k: keyof PricingSettings) => drafts[k] ?? String(pricing[k]).replace('.', ',');
  return (
    <Card title="Asumsi biaya" action={<span className="text-[12px] text-[var(--text-tertiary)]">dipakai semua hitungan di atas & di Ringkasan</span>}>
      <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-5">
        <Field label="Harga 1 kredit Nexabot">
          <Input inputMode="decimal" prefix="Rp" value={f('nexabotIdrPerCredit')} onChange={set('nexabotIdrPerCredit')} />
        </Field>
        <Field label="Video Omni">
          <Input inputMode="decimal" value={f('costOmni')} onChange={set('costOmni')} suffix="kredit" />
        </Field>
        <Field label="Video Veo">
          <Input inputMode="decimal" value={f('costVeo')} onChange={set('costVeo')} suffix="kredit" />
        </Field>
        <Field label="Gambar (dengan acuan)">
          <Input inputMode="decimal" value={f('costImage')} onChange={set('costImage')} suffix="kredit" />
        </Field>
        <Field label="Gambar cepat">
          <Input inputMode="decimal" value={f('costImageFast')} onChange={set('costImageFast')} suffix="kredit" />
        </Field>
        <Field label="Potongan QRIS">
          <Input inputMode="decimal" value={f('qrisFeePct')} onChange={set('qrisFeePct')} suffix="%" />
        </Field>
        <Field label="Potongan VA">
          <Input inputMode="decimal" prefix="Rp" value={f('vaFeeIdr')} onChange={set('vaFeeIdr')} />
        </Field>
        <Field label="Porsi adegan Veo" hint="Sisanya Omni.">
          <Input inputMode="decimal" value={f('veoSharePct')} onChange={set('veoSharePct')} suffix="%" />
        </Field>
        <Field label="Gambar gratis / iklan">
          <Input inputMode="decimal" value={f('assetImagesPerVideo')} onChange={set('assetImagesPerVideo')} suffix="gambar" />
        </Field>
        <Field label="Video AI / iklan 30 dtk">
          <Input inputMode="decimal" value={f('scenesPerVideo')} onChange={set('scenesPerVideo')} suffix="video" />
        </Field>
      </div>
    </Card>
  );
}
