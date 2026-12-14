// Kelola program affiliate: atur komisi & aturan, daftar affiliate (komisi khusus per orang), komisi per pesanan, dan pencairan.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ImageIcon, ImagePlus, Search } from 'lucide-react';
import { ProofDialog } from '@/components/ProofDialog';
import { Button, Chip, CopyButton, Switch, Tag } from '@/components/ui/Primitives';
import { compressImage } from '@/lib/image';
import { ApiError, DEFAULT_PACKAGES, useSession, type Package } from '@/lib/session';
import { PageHeader } from './AdminApp';
import { Card, Empty, Field, Input, Modal, Pager, Skeleton, StatCard, useDebounced } from './ui';
import {
  adminApi,
  dateTime,
  economics,
  num,
  rp,
  rpShort,
  type AdminAffiliate,
  type AdminCommission,
  type AdminPayout,
  type AffiliateSettings,
  type AffiliateSummary,
  type Paged,
  type PricingSettings,
} from './api';

const TABS = [
  { value: 'atur', label: 'Pengaturan' },
  { value: 'anggota', label: 'Affiliate' },
  { value: 'komisi', label: 'Komisi' },
  { value: 'pencairan', label: 'Pencairan' },
] as const;

const message = (e: unknown, fallback = 'Data tidak bisa dimuat.') => (e instanceof ApiError ? e.message : fallback);
const pct = (n: number) => `${n.toLocaleString('id-ID', { maximumFractionDigits: 2 })}%`;
const ErrorText = ({ children }: { children: ReactNode }) => <p className="rounded-xl bg-[var(--danger-soft)] px-3 py-2 text-[13px] text-[var(--danger-fg)]">{children}</p>;

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** Satu halaman data + muat ulang; dipakai ketiga daftar. */
function usePaged<T>(fetcher: (page: number) => Promise<Paged<T>>, key: string) {
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Paged<T> | null>(null);
  const [error, setError] = useState<string | null>(null);
  // `key` = filter; fungsi fetcher dibuat ulang tiap render, jadi tidak dijadikan dependensi.
  const load = useCallback(async () => {
    try {
      setData(await fetcher(page));
      setError(null);
    } catch (e) {
      setError(message(e));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, key]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => setPage(1), [key]);
  return { data, error, load, setPage };
}

function ListCard<T>({ list, empty, children }: { list: ReturnType<typeof usePaged<T>>; empty: string; children: (items: T[]) => ReactNode }) {
  const { data, error, setPage } = list;
  return (
    <>
      {error && <ErrorText>{error}</ErrorText>}
      <Card pad={false} className="overflow-hidden">
        {!data ? (
          <div className="space-y-2 p-4">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-14" />
            ))}
          </div>
        ) : data.items.length === 0 ? (
          <Empty title={empty} />
        ) : (
          <ul className="divide-y divide-[var(--border-soft)]">{children(data.items)}</ul>
        )}
      </Card>
      {data && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
    </>
  );
}

function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <span className="flex h-10 items-center gap-2 rounded-full border border-[var(--border-default)] bg-[var(--bg-subtle)] px-3.5 lg:w-96">
      <Search size={16} className="text-[var(--text-tertiary)]" />
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="h-full min-w-0 flex-1 bg-transparent text-[14px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-tertiary)]"
      />
    </span>
  );
}

// ---------------------------------------------------------------- Untung per paket

type Scenario = 'wajar' | 'terburuk';

interface Breakdown {
  price: number;
  fee: number;
  feeLabel: string;
  ai: number;
  commission: number;
  profit: number;
  margin: number;
}

/** Rincian satu paket dalam rupiah bulat. Untung = harga − potongan bayar − biaya AI − komisi, jadi barisnya selalu pas dijumlah. */
function breakdown(pkg: Package, pricing: PricingSettings, ratePct: number, scenario: Scenario): Breakdown {
  const e = economics(pkg, pricing);
  const price = pkg.priceIdr;
  const qris = Math.round(e.feeQris);
  const va = Math.round(e.feeVa);
  const useVa = scenario === 'terburuk' && va > qris;
  const fee = useVa ? va : qris;
  const ai = Math.round(scenario === 'wajar' ? e.costBlended : Math.max(e.costOmni, e.costPhoto));
  // Sama persis dengan server: FLOOR(harga × persen / 100), persen 2 desimal.
  const commission = Math.floor((price * Math.round((ratePct || 0) * 100)) / 10_000);
  const profit = price - fee - ai - commission;
  return {
    price,
    fee,
    feeLabel: useVa ? `VA ${rp(va)}` : `QRIS ${pct(pricing.qrisFeePct)}`,
    ai,
    commission,
    profit,
    margin: price > 0 ? (profit / price) * 100 : 0,
  };
}

const money = (n: number) => (n < 0 ? `−${rp(-n)}` : rp(n));
const marginText = (m: number) => `${m.toLocaleString('id-ID', { maximumFractionDigits: 1 })}%`;
const marginColor = (m: number) => (m >= 55 ? 'var(--success-fg)' : m >= 35 ? 'var(--warning-fg)' : 'var(--danger-fg)');

const SEGMENTS = [
  { key: 'profit', label: 'Untung kita', color: 'var(--success-fg)' },
  { key: 'commission', label: 'Komisi', color: 'var(--warning-fg)' },
  { key: 'ai', label: 'Biaya AI', color: 'var(--accent)' },
  { key: 'fee', label: 'Potongan bayar', color: 'var(--text-tertiary)' },
] as const;

function Row({ label, value, minus, strong }: { label: ReactNode; value: number; minus?: boolean; strong?: boolean }) {
  return (
    <div className={`flex items-baseline justify-between gap-3 ${strong ? 'border-t border-[var(--border-soft)] pt-1.5 text-[13.5px] font-medium text-[var(--text-primary)]' : 'text-[12.5px] text-[var(--text-secondary)]'}`}>
      <span>{label}</span>
      <span className={`num shrink-0 ${value < 0 ? 'text-[var(--danger-fg)]' : ''}`}>{minus ? `− ${rp(value)}` : money(value)}</span>
    </div>
  );
}

function PackageProfit({ pkg, b, ratePct, scenario }: { pkg: Package; b: Breakdown; ratePct: number; scenario: Scenario }) {
  const without = b.profit + b.commission;
  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <span className="text-[14px] font-medium text-[var(--text-primary)]">
          {pkg.name} <span className="num font-normal text-[var(--text-tertiary)]">· {num(pkg.credits)} kredit</span>
        </span>
        <span className="num text-[12.5px] font-medium" style={{ color: marginColor(b.margin) }}>
          margin {marginText(b.margin)}
        </span>
      </div>
      <div className="mb-2.5 flex h-2 w-full overflow-hidden rounded-full bg-[var(--bg-muted)]" aria-hidden>
        {b.price > 0 &&
          SEGMENTS.map((s) => {
            const v = Math.max(0, b[s.key]);
            return v > 0 ? <div key={s.key} style={{ width: `${(v / b.price) * 100}%`, background: s.color }} /> : null;
          })}
      </div>
      <div className="space-y-1">
        <Row label="Harga paket" value={b.price} />
        <Row label={`Potongan bayar (${b.feeLabel})`} value={b.fee} minus />
        <Row label={`Biaya AI (${scenario === 'wajar' ? 'kredit habis, campuran Omni/Veo' : 'kredit habis, semua Omni'})`} value={b.ai} minus />
        <Row label={`Komisi affiliate ${pct(ratePct || 0)}`} value={b.commission} minus />
        <Row label="Untung kita" value={b.profit} strong />
      </div>
      <p className="num mt-1 text-right text-[12px] text-[var(--text-tertiary)]">
        tanpa affiliate {money(without)} · {marginText(b.price > 0 ? (without / b.price) * 100 : 0)}
      </p>
    </div>
  );
}

/** Untung bersih kita per paket kalau pembelinya datang lewat affiliate. Ikut berubah saat persen komisi diketik. */
function ProfitCard({ packages, ratePct }: { packages: Package[]; ratePct: number }) {
  const [pricing, setPricing] = useState<PricingSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [scenario, setScenario] = useState<Scenario>('wajar');
  useEffect(() => {
    let live = true;
    adminApi.pricing().then(
      (d) => live && setPricing(d.pricing),
      (e) => live && setError(message(e, 'Asumsi biaya tidak bisa dimuat.')),
    );
    return () => {
      live = false;
    };
  }, []);
  const rows = pricing ? packages.map((p) => ({ p, b: breakdown(p, pricing, ratePct, scenario) })) : [];
  const loss = rows.some((r) => r.b.profit < 0);
  return (
    <Card title="Untung per paket">
      <div className="mb-4 flex flex-wrap gap-2">
        <Chip label="Wajar (QRIS)" selected={scenario === 'wajar'} onClick={() => setScenario('wajar')} />
        <Chip label="Terburuk (VA)" selected={scenario === 'terburuk'} onClick={() => setScenario('terburuk')} />
      </div>
      {error ? (
        <ErrorText>{error}</ErrorText>
      ) : !pricing ? (
        <div className="space-y-4">
          <Skeleton className="h-36" />
          <Skeleton className="h-36" />
        </div>
      ) : (
        <div className="space-y-5">
          {loss && <ErrorText>Ada paket yang rugi dengan komisi ini. Turunkan komisi atau naikkan harga paket.</ErrorText>}
          {rows.map(({ p, b }) => (
            <PackageProfit key={p.id} pkg={p} b={b} ratePct={ratePct} scenario={scenario} />
          ))}
        </div>
      )}
      <div className="mt-4 flex flex-wrap gap-x-3 gap-y-1 text-[11.5px] text-[var(--text-tertiary)]">
        {SEGMENTS.map((s) => (
          <span key={s.key} className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full" style={{ background: s.color }} />
            {s.label}
          </span>
        ))}
      </div>
      <p className="mt-2 text-[12px] text-[var(--text-tertiary)]">
        Biaya AI dari asumsi di halaman Harga, dengan anggapan semua kredit dipakai. Komisi dibulatkan ke bawah, sama seperti saat dicatat. Mengubah komisi tidak mengubah komisi yang sudah
        tercatat.
      </p>
    </Card>
  );
}

// ---------------------------------------------------------------- Pengaturan

function SettingsTab({ summary, onSaved }: { summary: AffiliateSummary; onSaved: (s: AffiliateSettings) => void }) {
  const { config } = useSession();
  const saved = summary.settings;
  const [f, setF] = useState(saved);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const dirty = JSON.stringify(f) !== JSON.stringify(saved);
  const packages = config?.packages ?? DEFAULT_PACKAGES;
  const setNum = (k: 'ratePct' | 'cookieDays' | 'holdDays' | 'minPayoutIdr') => (e: { target: { value: string } }) => setF({ ...f, [k]: Number(e.target.value) });

  const save = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const d = await adminApi.saveAffiliateSettings(f);
      setF(d.settings);
      onSaved(d.settings);
      setMsg({ ok: true, text: d.settings.enabled ? 'Tersimpan. Berlaku untuk pembelian setelah ini.' : 'Tersimpan. Program affiliate sedang ditutup.' });
    } catch (e) {
      setMsg({ ok: false, text: message(e, 'Gagal menyimpan.') });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-5 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
      <Card title="Aturan komisi" action={<Tag tone={saved.enabled ? 'success' : 'neutral'}>{saved.enabled ? 'Dibuka' : 'Ditutup'}</Tag>}>
        <div className="space-y-5">
          <label className="flex items-center justify-between gap-4">
            <span>
              <span className="block text-[14px] text-[var(--text-primary)]">Buka program affiliate</span>
              <span className="mt-0.5 block text-[12.5px] text-[var(--text-tertiary)]">Kalau ditutup, menu disembunyikan dan komisi baru tidak dihitung. Saldo lama tetap bisa dicairkan.</span>
            </span>
            <Switch checked={f.enabled} onChange={(enabled) => setF({ ...f, enabled })} label="Buka program affiliate" />
          </label>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Komisi" hint="Dari harga paket yang dibayar. Bisa dibedakan per orang di tab Affiliate.">
              <Input type="number" min={0.01} max={90} step="any" suffix="%" value={f.ratePct} onChange={setNum('ratePct')} />
            </Field>
            <Field label="Minimal pencairan">
              <Input type="number" min={1000} step={1000} prefix="Rp" value={f.minPayoutIdr} onChange={setNum('minPayoutIdr')} />
            </Field>
            <Field label="Masa tunggu" hint="Jeda sejak lunas sampai komisi bisa dicairkan, untuk jaga-jaga refund.">
              <Input type="number" min={0} max={90} suffix="hari" value={f.holdDays} onChange={setNum('holdDays')} />
            </Field>
            <Field label="Link diingat" hint="Pengunjung yang daftar dalam rentang ini tetap tercatat.">
              <Input type="number" min={1} max={365} suffix="hari" value={f.cookieDays} onChange={setNum('cookieDays')} />
            </Field>
          </div>
          <div>
            <div className="mb-2 text-[12.5px] text-[var(--text-secondary)]">Komisi dihitung dari</div>
            <div className="flex flex-wrap gap-2">
              <Chip label="Setiap pembelian" selected={!f.firstOrderOnly} onClick={() => setF({ ...f, firstOrderOnly: false })} />
              <Chip label="Pembelian pertama saja" selected={f.firstOrderOnly} onClick={() => setF({ ...f, firstOrderOnly: true })} />
            </div>
          </div>
          {msg && (
            <p className={`rounded-xl px-3 py-2 text-[13px] ${msg.ok ? 'bg-[var(--success-soft)] text-[var(--success-fg)]' : 'bg-[var(--danger-soft)] text-[var(--danger-fg)]'}`}>{msg.text}</p>
          )}
          <div className="flex gap-2">
            <Button loading={busy} disabled={!dirty} onClick={save}>
              Simpan
            </Button>
            <Button variant="ghost" disabled={!dirty || busy} onClick={() => (setF(saved), setMsg(null))}>
              Batal
            </Button>
          </div>
        </div>
      </Card>
      <ProfitCard packages={packages} ratePct={f.ratePct} />
    </div>
  );
}

// ---------------------------------------------------------------- Affiliate

function EditAffiliate({ a, general, onClose, onSaved }: { a: AdminAffiliate; general: number; onClose: () => void; onSaved: () => void }) {
  const [custom, setCustom] = useState(a.ratePct != null);
  const [rate, setRate] = useState(a.ratePct ?? general);
  const [active, setActive] = useState(a.active);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await adminApi.updateAffiliate(a.id, { ratePct: custom ? rate : null, active });
      onSaved();
    } catch (e) {
      setError(message(e, 'Gagal menyimpan.'));
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      title={a.name || a.email}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Batal
          </Button>
          <Button loading={busy} onClick={save}>
            Simpan
          </Button>
        </>
      }
    >
      <div className="flex flex-wrap gap-2">
        <Chip label={`Komisi umum (${pct(general)})`} selected={!custom} onClick={() => setCustom(false)} />
        <Chip label="Komisi khusus" selected={custom} onClick={() => setCustom(true)} />
      </div>
      {custom && (
        <Field label="Komisi khusus" hint="Berlaku untuk pembelian setelah disimpan.">
          <Input type="number" min={0.01} max={90} step="any" suffix="%" value={rate} onChange={(e) => setRate(Number(e.target.value))} />
        </Field>
      )}
      <label className="flex items-center justify-between gap-4">
        <span>
          <span className="block text-[14px]">Affiliate aktif</span>
          <span className="mt-0.5 block text-[12.5px] text-[var(--text-tertiary)]">Kalau dimatikan, linknya berhenti mencatat dan saldonya tidak bisa dicairkan.</span>
        </span>
        <Switch checked={active} onChange={setActive} label="Affiliate aktif" />
      </label>
      {error && <ErrorText>{error}</ErrorText>}
    </Modal>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-[11.5px] text-[var(--text-tertiary)]">{label}</dt>
      <dd className="num text-[13.5px] text-[var(--text-primary)]">{value}</dd>
    </div>
  );
}

function MembersTab({ general }: { general: number }) {
  const [q, setQ] = useState('');
  const query = useDebounced(q);
  const list = usePaged((page) => adminApi.affiliates({ q: query, page }), query);
  const [edit, setEdit] = useState<AdminAffiliate | null>(null);
  return (
    <div className="space-y-4">
      <SearchBox value={q} onChange={setQ} placeholder="Cari nama, email, atau kode" />
      <ListCard list={list} empty={query ? 'Tidak ada yang cocok' : 'Belum ada yang bergabung'}>
        {(items) =>
          items.map((a) => (
            <li key={a.id} className="flex flex-col gap-3 px-5 py-4 lg:flex-row lg:items-center">
              <div className="min-w-0 lg:w-64">
                <div className="flex items-center gap-2">
                  <span className="truncate text-[14px] text-[var(--text-primary)]">{a.name || a.email}</span>
                  {a.banned ? <Tag tone="danger">Di-ban</Tag> : !a.active && <Tag tone="neutral">Nonaktif</Tag>}
                </div>
                <div className="truncate text-[12.5px] text-[var(--text-tertiary)]">{a.email}</div>
              </div>
              <dl className="grid flex-1 grid-cols-3 gap-x-4 gap-y-2 sm:grid-cols-6">
                <Metric label="Komisi" value={pct(a.ratePct ?? general) + (a.ratePct != null ? ' khusus' : '')} />
                <Metric label="Klik" value={num(a.clicks)} />
                <Metric label="Daftar" value={num(a.signups)} />
                <Metric label="Beli" value={num(a.buyers)} />
                <Metric label="Penjualan" value={rpShort(a.salesIdr)} />
                <Metric label="Belum dibayar" value={rpShort(a.unpaidIdr)} />
              </dl>
              <div className="flex shrink-0 gap-2">
                <CopyButton text={a.link} onCopy={copyText} label="Link" variant="secondary" />
                <Button variant="secondary" size="sm" onClick={() => setEdit(a)}>
                  Atur
                </Button>
              </div>
            </li>
          ))
        }
      </ListCard>
      {edit && (
        <EditAffiliate
          a={edit}
          general={general}
          onClose={() => setEdit(null)}
          onSaved={() => {
            setEdit(null);
            void list.load();
          }}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------- Komisi

const COMMISSION_STATUS = {
  hold: { tone: 'warning', label: 'Masa tunggu' },
  available: { tone: 'accent', label: 'Bisa dicairkan' },
  requested: { tone: 'warning', label: 'Diminta cair' },
  paid: { tone: 'success', label: 'Dibayar' },
  void: { tone: 'neutral', label: 'Dibatalkan' },
} as const;

/** Dialog dengan catatan opsional untuk aksi yang tidak bisa diulang (batalkan komisi, tolak pencairan). */
function NoteDialog({
  title,
  description,
  label,
  confirm,
  danger,
  onClose,
  onConfirm,
}: {
  title: string;
  description: ReactNode;
  label: string;
  confirm: string;
  danger?: boolean;
  onClose: () => void;
  onConfirm: (note: string) => Promise<unknown>;
}) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      await onConfirm(note);
      onClose();
    } catch (e) {
      setError(message(e, 'Gagal. Coba lagi.'));
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Kembali
          </Button>
          <Button variant={danger ? 'danger' : 'primary'} loading={busy} onClick={run}>
            {confirm}
          </Button>
        </>
      }
    >
      <div className="text-[14px] leading-relaxed text-[var(--text-secondary)]">{description}</div>
      <Field label={label}>
        <Input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
      </Field>
      {error && <ErrorText>{error}</ErrorText>}
    </Modal>
  );
}

function CommissionsTab({ onChanged }: { onChanged: () => void }) {
  const [q, setQ] = useState('');
  const query = useDebounced(q);
  const list = usePaged((page) => adminApi.commissions({ q: query, page }), query);
  const [target, setTarget] = useState<AdminCommission | null>(null);
  return (
    <div className="space-y-4">
      <SearchBox value={q} onChange={setQ} placeholder="Cari email affiliate, pembeli, atau ID pesanan" />
      <ListCard list={list} empty={query ? 'Tidak ada yang cocok' : 'Belum ada komisi'}>
        {(items) =>
          items.map((c) => (
            <li key={c.id} className="flex items-center gap-4 px-5 py-3.5">
              <div className="min-w-0 flex-1">
                <div className="truncate text-[14px] text-[var(--text-primary)]">{c.affiliate}</div>
                <div className="truncate text-[12.5px] text-[var(--text-secondary)]">Pembeli {c.buyer}</div>
                <div className="truncate text-[12px] text-[var(--text-tertiary)]">
                  {c.orderId} · {dateTime(c.createdAt)}
                  {c.voidReason && ` · ${c.voidReason}`}
                </div>
              </div>
              <div className="shrink-0 text-right">
                <div className={`num text-[14px] font-medium ${c.status === 'void' ? 'text-[var(--text-tertiary)] line-through' : 'text-[var(--text-primary)]'}`}>{rp(c.amountIdr)}</div>
                <div className="num mb-1 text-[12px] text-[var(--text-tertiary)]">
                  {pct(c.ratePct)} dari {rp(c.orderAmountIdr)}
                </div>
                <Tag tone={COMMISSION_STATUS[c.status].tone}>{COMMISSION_STATUS[c.status].label}</Tag>
                {(c.status === 'hold' || c.status === 'available') && (
                  <button type="button" onClick={() => setTarget(c)} className="mt-1.5 block w-full text-right text-[12.5px] text-[var(--danger-fg)] hover:underline">
                    Batalkan
                  </button>
                )}
              </div>
            </li>
          ))
        }
      </ListCard>
      {target && (
        <NoteDialog
          title="Batalkan komisi?"
          description={`Komisi ${rp(target.amountIdr)} untuk ${target.affiliate} dihapus dari saldonya. Ini tidak bisa dikembalikan.`}
          label="Alasan (mis. pesanan direfund)"
          confirm="Batalkan komisi"
          danger
          onClose={() => setTarget(null)}
          onConfirm={async (note) => {
            await adminApi.voidCommission(target.id, note);
            await list.load();
            onChanged();
          }}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------- Pencairan

const PAYOUT_STATUS = {
  requested: { tone: 'warning', label: 'Menunggu transfer' },
  paid: { tone: 'success', label: 'Sudah dibayar' },
  rejected: { tone: 'danger', label: 'Ditolak' },
} as const;

const PAYOUT_FILTERS = [
  { value: 'requested', label: 'Menunggu' },
  { value: 'paid', label: 'Dibayar' },
  { value: 'rejected', label: 'Ditolak' },
  { value: 'all', label: 'Semua' },
];

/** Tandai dibayar: foto bukti transfer wajib, karena ditampilkan ke affiliate sebagai tanda uangnya sudah dikirim. */
function PayDialog({ p, onClose, onPaid }: { p: AdminPayout; onClose: () => void; onPaid: () => Promise<unknown> }) {
  const input = useRef<HTMLInputElement>(null);
  const [proof, setProof] = useState<{ blob: Blob; url: string } | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pick = useCallback(async (file: File | null | undefined) => {
    if (!file) return;
    setError(null);
    try {
      const blob = await compressImage(file);
      setProof({ blob, url: URL.createObjectURL(blob) });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Foto tidak bisa dibuka.');
    }
  }, []);
  useEffect(() => () => void (proof && URL.revokeObjectURL(proof.url)), [proof]);
  // Tangkapan layar m-banking di komputer bisa langsung ditempel (Ctrl+V).
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const file = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith('image/'));
      if (file) {
        e.preventDefault();
        void pick(file);
      }
    };
    addEventListener('paste', onPaste);
    return () => removeEventListener('paste', onPaste);
  }, [pick]);

  const pay = async () => {
    if (!proof) return;
    setBusy(true);
    setError(null);
    try {
      await adminApi.payPayout(p.id, proof.blob, note);
      await onPaid();
      onClose();
    } catch (e) {
      setError(message(e, 'Gagal. Coba lagi.'));
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      title={`Transfer ${rp(p.amountIdr)}`}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Kembali
          </Button>
          <Button loading={busy} disabled={!proof} onClick={pay}>
            Tandai dibayar
          </Button>
        </>
      }
    >
      <div className="rounded-2xl bg-[var(--bg-subtle)] px-4 py-3">
        <div className="num text-[15px] text-[var(--text-primary)]">
          {p.bankName} {p.bankAccount}
        </div>
        <div className="text-[13px] text-[var(--text-secondary)]">a.n. {p.bankHolder}</div>
      </div>
      <div>
        <div className="mb-1.5 text-[12.5px] text-[var(--text-secondary)]">Foto bukti transfer (wajib)</div>
        <button
          type="button"
          onClick={() => input.current?.click()}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            void pick(e.dataTransfer.files[0]);
          }}
          aria-label={proof ? 'Ganti foto bukti transfer' : 'Pilih foto bukti transfer'}
          className={`block w-full overflow-hidden rounded-2xl border border-[var(--border-strong)] hover:bg-[var(--state-hover)] ${proof ? '' : 'border-dashed px-4 py-8'}`}
        >
          {proof ? (
            <>
              <img src={proof.url} alt="Pratinjau bukti transfer" className="max-h-[38dvh] w-full bg-[var(--bg-muted)] object-contain" />
              <span className="block py-2 text-[13px] text-[var(--text-secondary)]">Ganti foto</span>
            </>
          ) : (
            <span className="flex flex-col items-center gap-1.5 text-[13.5px] text-[var(--text-primary)]">
              <ImagePlus size={22} className="text-[var(--text-tertiary)]" />
              Pilih foto
              <span className="hidden text-[12px] text-[var(--text-tertiary)] sm:block">Bisa juga ditarik ke sini atau ditempel (Ctrl+V)</span>
            </span>
          )}
        </button>
        <input
          ref={input}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            void pick(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
      </div>
      <Field label="Catatan (boleh kosong)" hint="Foto dan catatan ini terlihat oleh affiliate.">
        <Input value={note} maxLength={200} placeholder="mis. No. referensi 8812" onChange={(e) => setNote(e.target.value)} />
      </Field>
      {error && <ErrorText>{error}</ErrorText>}
    </Modal>
  );
}

function PayoutsTab({ onChanged }: { onChanged: () => void }) {
  const [status, setStatus] = useState('requested');
  const list = usePaged((page) => adminApi.payouts({ status, page }), status);
  const [target, setTarget] = useState<{ p: AdminPayout; action: 'pay' | 'reject' | 'proof' } | null>(null);
  const refresh = async () => {
    await list.load();
    onChanged();
  };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {PAYOUT_FILTERS.map((f) => (
          <Chip key={f.value} label={f.label} selected={status === f.value} onClick={() => setStatus(f.value)} />
        ))}
      </div>
      <ListCard list={list} empty={status === 'requested' ? 'Tidak ada yang menunggu' : 'Belum ada pencairan'}>
        {(items) =>
          items.map((p) => (
            <li key={p.id} className="flex flex-col gap-3 px-5 py-4 md:flex-row md:items-center">
              <div className="md:w-44">
                <div className="num text-[17px] font-medium text-[var(--text-primary)]">{rp(p.amountIdr)}</div>
                <div className="text-[12px] text-[var(--text-tertiary)]">{dateTime(p.createdAt)}</div>
              </div>
              <div className="min-w-0 flex-1">
                <div className="num text-[14px] text-[var(--text-primary)]">
                  {p.bankName} {p.bankAccount}
                </div>
                <div className="truncate text-[12.5px] text-[var(--text-secondary)]">
                  a.n. {p.bankHolder} · {p.email}
                </div>
                {p.note && <div className="text-[12.5px] text-[var(--text-tertiary)]">{p.note}</div>}
              </div>
              {p.status === 'requested' ? (
                <div className="flex flex-wrap gap-2">
                  <CopyButton text={p.bankAccount} onCopy={copyText} label="Salin" variant="secondary" />
                  <Button variant="secondary" size="sm" onClick={() => setTarget({ p, action: 'reject' })}>
                    Tolak
                  </Button>
                  <Button size="sm" onClick={() => setTarget({ p, action: 'pay' })}>
                    Tandai dibayar
                  </Button>
                </div>
              ) : (
                <div className="flex items-center gap-3">
                  <div className="md:text-right">
                    <Tag tone={PAYOUT_STATUS[p.status].tone}>{PAYOUT_STATUS[p.status].label}</Tag>
                    <div className="mt-1 text-[12px] text-[var(--text-tertiary)]">{dateTime(p.processedAt)}</div>
                  </div>
                  {p.status === 'paid' && (
                    <Button variant="secondary" size="sm" icon={<ImageIcon size={14} />} onClick={() => setTarget({ p, action: 'proof' })}>
                      Bukti
                    </Button>
                  )}
                </div>
              )}
            </li>
          ))
        }
      </ListCard>
      {target?.action === 'pay' && <PayDialog p={target.p} onClose={() => setTarget(null)} onPaid={refresh} />}
      {target?.action === 'reject' && (
        <NoteDialog
          title="Tolak pencairan?"
          description={`${rp(target.p.amountIdr)} kembali ke saldo ${target.p.email} dan bisa diajukan lagi.`}
          label="Alasan, terlihat oleh affiliate"
          confirm="Tolak"
          danger
          onClose={() => setTarget(null)}
          onConfirm={async (note) => {
            await adminApi.rejectPayout(target.p.id, note);
            await refresh();
          }}
        />
      )}
      {target?.action === 'proof' && (
        <ProofDialog
          payoutId={target.p.id}
          title={rp(target.p.amountIdr)}
          lines={[`${target.p.bankName} ${target.p.bankAccount} a.n. ${target.p.bankHolder}`, `Dibayar ${dateTime(target.p.processedAt)}`, target.p.note]}
          onClose={() => setTarget(null)}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------- Halaman

export function AffiliatePage() {
  const [params, setParams] = useSearchParams();
  const tab = TABS.find((t) => t.value === params.get('tab'))?.value ?? 'atur';
  const [summary, setSummary] = useState<AffiliateSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    adminApi
      .affiliate()
      .then((d) => (setSummary(d), setError(null)))
      .catch((e) => setError(message(e)));
  }, []);
  useEffect(load, [load]);
  const t = summary?.totals;

  return (
    <>
      <PageHeader title="Affiliate" sub={summary ? (summary.settings.enabled ? `Komisi umum ${pct(summary.settings.ratePct)}` : 'Program sedang ditutup') : 'Memuat…'} />
      <div className="space-y-5 px-5 pt-3 md:px-8">
        {error && <ErrorText>{error}</ErrorText>}
        <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
          {t ? (
            <>
              <StatCard label="Penjualan dari affiliate" value={rpShort(t.salesIdr)} hint={`${num(t.orders)} pesanan`} strong />
              <StatCard label="Komisi belum dibayar" value={rpShort(t.unpaidIdr)} hint={`total komisi ${rpShort(t.commissionIdr)}`} />
              <StatCard label="Menunggu transfer" value={rpShort(t.requestedIdr)} hint={`${num(t.requestedCount)} permintaan`} />
              <StatCard label="Akun baru dibawa" value={num(t.signups)} hint={`oleh ${num(t.affiliates)} affiliate`} />
            </>
          ) : (
            [0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-[132px]" />)
          )}
        </div>
        <div role="tablist" aria-label="Bagian" className="flex max-w-full gap-1 overflow-x-auto rounded-full border border-[var(--border-default)] bg-[var(--bg-subtle)] p-1 sm:inline-flex">
          {TABS.map((x) => (
            <button
              key={x.value}
              type="button"
              role="tab"
              aria-selected={tab === x.value}
              onClick={() => setParams(x.value === 'atur' ? {} : { tab: x.value }, { replace: true })}
              className={`inline-flex h-8 flex-1 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-2 text-[13px] font-medium transition-colors sm:px-4 ${
                tab === x.value ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[0_1px_2px_rgba(0,0,0,0.08)]' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {x.label}
              {x.value === 'pencairan' && t != null && t.requestedCount > 0 && (
                <span className="num rounded-full bg-[var(--accent)] px-1.5 text-[11px] text-white">{num(t.requestedCount)}</span>
              )}
            </button>
          ))}
        </div>
        {tab === 'atur' && summary && <SettingsTab summary={summary} onSaved={(settings) => setSummary({ ...summary, settings })} />}
        {tab === 'anggota' && summary && <MembersTab general={summary.settings.ratePct} />}
        {tab === 'komisi' && <CommissionsTab onChanged={load} />}
        {tab === 'pencairan' && <PayoutsTab onChanged={load} />}
      </div>
    </>
  );
}
