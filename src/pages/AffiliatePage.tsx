// Program affiliate untuk pengguna: gabung, bagikan link, lihat komisi, isi rekening, dan minta pencairan.
// Tidak memuat kode alat, jadi bisa dibuka pengguna yang belum membeli paket. Aturan komisi diatur admin di /admin/affiliate.
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ImageIcon, Landmark, MessageCircle, Pencil } from 'lucide-react';
import { pct } from '@/components/AffiliateBanner';
import { NotificationBell } from '@/components/NotificationBell';
import { ProofDialog } from '@/components/ProofDialog';
import { Button, CopyButton, Notice, Tag } from '@/components/ui/Primitives';
import { StudioFlowLogo } from '@/components/ui/StudioFlowLogos';
import { apiFetch, ApiError, DEFAULT_PACKAGES, formatDate, formatRupiah, useSession } from '@/lib/session';

type CommissionStatus = 'hold' | 'available' | 'requested' | 'paid' | 'void';

interface Commission {
  id: number;
  amountIdr: number;
  ratePct: number;
  orderAmountIdr: number;
  packageId: string;
  buyer: string;
  status: CommissionStatus;
  availableAt: string;
  createdAt: string;
}

interface Dashboard {
  program: { enabled: boolean; ratePct: number; firstOrderOnly: boolean; cookieDays: number; holdDays: number; minPayoutIdr: number };
  affiliate: { code: string; link: string; active: boolean; clicks: number; bankName: string; bankAccount: string; bankHolder: string } | null;
  stats: { signups: number; buyers: number; holdIdr: number; availableIdr: number; requestedIdr: number; paidIdr: number; totalIdr: number };
  commissions: Commission[];
  pageSize: number;
  payouts: { id: number; amountIdr: number; status: 'requested' | 'paid' | 'rejected'; bank: string; note: string; createdAt: string; processedAt: string | null }[];
}

const BANKS = ['BCA', 'BRI', 'BNI', 'Mandiri', 'BSI', 'CIMB Niaga', 'Permata', 'SeaBank', 'Bank Jago', 'DANA', 'GoPay', 'OVO', 'ShopeePay'];

const commissionOf = (price: number, rate: number) => Math.floor((price * Math.round(rate * 100)) / 10_000);
const errorText = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

function Panel({ title, action, children }: { title?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-2xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-5">
      {title && (
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-[16px] font-medium text-[var(--text-primary)]">{title}</h2>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

function StatusTag({ c }: { c: Commission }) {
  switch (c.status) {
    case 'hold':
      return <Tag tone="warning">Cair {new Date(c.availableAt).toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })}</Tag>;
    case 'available':
      return <Tag tone="accent">Bisa dicairkan</Tag>;
    case 'requested':
      return <Tag tone="warning">Diproses</Tag>;
    case 'paid':
      return <Tag tone="success">Sudah dibayar</Tag>;
    default:
      return <Tag tone="neutral">Dibatalkan</Tag>;
  }
}

/** Belum bergabung: berapa komisinya dan cara kerjanya. */
function Intro({ program, onJoin, busy }: { program: Dashboard['program']; onJoin: () => void; busy: boolean }) {
  const { config } = useSession();
  const packages = config?.packages ?? DEFAULT_PACKAGES;
  const steps = [
    ['Bagikan linkmu', 'Kirim ke WhatsApp, taruh di bio, atau sebut di konten kamu.'],
    ['Orang daftar lewat link itu', `Link diingat ${program.cookieDays} hari, jadi boleh daftar belakangan.`],
    [
      'Dia beli paket, kamu dapat komisi',
      `${program.firstOrderOnly ? 'Dihitung dari pembelian pertamanya.' : 'Dihitung dari setiap pembeliannya, bukan cuma yang pertama.'}${
        program.holdDays > 0 ? ` Bisa dicairkan ${program.holdDays} hari setelah lunas.` : ''
      }`,
    ],
  ];
  return (
    <div className="grid gap-5 md:grid-cols-2">
      <Panel title={`Komisimu ${pct(program.ratePct)} per pembelian`}>
        <ul className="divide-y divide-[var(--border-soft)]">
          {packages.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-3 py-3 first:pt-0">
              <span className="text-[14px] text-[var(--text-secondary)]">
                Paket {p.name} <span className="tnum text-[var(--text-tertiary)]">{formatRupiah(p.priceIdr)}</span>
              </span>
              <span className="tnum text-[16px] font-medium text-[var(--success-fg)]">+{formatRupiah(commissionOf(p.priceIdr, program.ratePct))}</span>
            </li>
          ))}
        </ul>
        <Button size="lg" fullWidth loading={busy} onClick={onJoin} className="mt-3">
          Gabung gratis
        </Button>
      </Panel>
      <Panel title="Cara kerjanya">
        <ol className="space-y-4">
          {steps.map(([title, sub], i) => (
            <li key={title} className="flex gap-3">
              <span className="grid size-7 shrink-0 place-items-center rounded-full bg-[var(--brand-soft)] text-[13px] font-medium">{i + 1}</span>
              <div>
                <div className="text-[14.5px] text-[var(--text-primary)]">{title}</div>
                <div className="mt-0.5 text-[13.5px] leading-relaxed text-[var(--text-secondary)]">{sub}</div>
              </div>
            </li>
          ))}
        </ol>
      </Panel>
    </div>
  );
}

const inputClass =
  'h-11 w-full rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)] px-3.5 text-[15px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-tertiary)] focus:border-[var(--accent-fg)]';

function BankForm({ initial, onSaved, onCancel }: { initial: NonNullable<Dashboard['affiliate']>; onSaved: () => void; onCancel?: () => void }) {
  const [f, setF] = useState({ bankName: initial.bankName, bankAccount: initial.bankAccount, bankHolder: initial.bankHolder });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await apiFetch('/affiliate/bank', { method: 'PUT', body: JSON.stringify(f) });
      onSaved();
    } catch (err) {
      setError(errorText(err, 'Rekening gagal disimpan. Coba lagi.'));
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="block text-[13px] text-[var(--text-secondary)]">
          <span className="mb-1.5 block">Bank / e-wallet</span>
          <input list="daftar-bank" required maxLength={30} placeholder="BCA" value={f.bankName} onChange={set('bankName')} className={inputClass} />
          <datalist id="daftar-bank">
            {BANKS.map((b) => (
              <option key={b} value={b} />
            ))}
          </datalist>
        </label>
        <label className="block text-[13px] text-[var(--text-secondary)]">
          <span className="mb-1.5 block">Nomor rekening / HP</span>
          <input required inputMode="numeric" maxLength={30} placeholder="1234567890" value={f.bankAccount} onChange={set('bankAccount')} className={inputClass} />
        </label>
        <label className="block text-[13px] text-[var(--text-secondary)]">
          <span className="mb-1.5 block">Atas nama</span>
          <input required maxLength={80} placeholder="Nama sesuai rekening" value={f.bankHolder} onChange={set('bankHolder')} className={inputClass} />
        </label>
      </div>
      {error && <p className="text-[13.5px] text-[var(--danger-fg)]">{error}</p>}
      <div className="flex gap-2">
        <Button type="submit" variant="secondary" loading={busy}>
          Simpan rekening
        </Button>
        {onCancel && (
          <Button variant="ghost" onClick={onCancel}>
            Batal
          </Button>
        )}
      </div>
    </form>
  );
}

function Balance({ data, reload }: { data: Dashboard; reload: () => Promise<void> }) {
  const aff = data.affiliate!;
  const { stats, program } = data;
  const hasBank = aff.bankAccount !== '';
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const enough = stats.availableIdr >= program.minPayoutIdr;
  const waiting = stats.requestedIdr > 0;

  const withdraw = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const d = await apiFetch<{ amountIdr: number }>('/affiliate/payouts', { method: 'POST' });
      await reload();
      setMsg({ ok: true, text: `Pencairan ${formatRupiah(d.amountIdr)} sudah kami terima dan akan ditransfer ke rekeningmu.` });
    } catch (err) {
      setMsg({ ok: false, text: errorText(err, 'Pencairan gagal dikirim. Coba lagi.') });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-[13.5px] text-[var(--text-secondary)]">Bisa dicairkan</div>
          <div className="tnum mt-1 font-display text-[34px] font-medium leading-none">{formatRupiah(stats.availableIdr)}</div>
        </div>
        <Button size="lg" loading={busy} disabled={!hasBank || !enough || waiting || !aff.active} onClick={withdraw}>
          Cairkan
        </Button>
      </div>
      <p className="mt-3 text-[13px] text-[var(--text-tertiary)]">
        {waiting
          ? 'Pencairan sebelumnya masih diproses. Setelah selesai, kamu bisa mencairkan lagi.'
          : !enough
            ? `Minimal pencairan ${formatRupiah(program.minPayoutIdr)}.`
            : hasBank
              ? 'Semua saldo ini dicairkan sekaligus.'
              : 'Isi rekening tujuan dulu di bawah.'}
      </p>
      {msg && (
        <div className="mt-4">
          <Notice kind={msg.ok ? 'success' : 'danger'}>{msg.text}</Notice>
        </div>
      )}
      <dl className="mt-5 grid grid-cols-3 gap-3 border-t border-[var(--border-soft)] pt-4">
        {(
          [
            ['Masa tunggu', stats.holdIdr],
            ['Diproses', stats.requestedIdr],
            ['Sudah dibayar', stats.paidIdr],
          ] as const
        ).map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-[12.5px] text-[var(--text-tertiary)]">{label}</dt>
            <dd className="tnum mt-0.5 text-[15px] text-[var(--text-primary)]">{formatRupiah(value)}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-5 border-t border-[var(--border-soft)] pt-4">
        {hasBank && !editing ? (
          <div className="flex items-center gap-3">
            <Landmark size={18} className="shrink-0 text-[var(--text-tertiary)]" />
            <div className="min-w-0 flex-1 text-[14px]">
              <div className="truncate text-[var(--text-primary)]">
                {aff.bankName} <span className="tnum">{aff.bankAccount}</span>
              </div>
              <div className="truncate text-[13px] text-[var(--text-tertiary)]">a.n. {aff.bankHolder}</div>
            </div>
            <Button variant="ghost" size="sm" icon={<Pencil size={14} />} onClick={() => setEditing(true)}>
              Ubah
            </Button>
          </div>
        ) : (
          <BankForm
            initial={aff}
            onSaved={async () => {
              await reload();
              setEditing(false);
            }}
            onCancel={hasBank ? () => setEditing(false) : undefined}
          />
        )}
      </div>
    </Panel>
  );
}

const PAYOUT_STATUS = {
  requested: { tone: 'warning', label: 'Diproses' },
  paid: { tone: 'success', label: 'Sudah ditransfer' },
  rejected: { tone: 'danger', label: 'Ditolak' },
} as const;

/** Riwayat pencairan. Yang sudah ditransfer punya foto bukti; notifikasinya membuka bukti itu langsung (?bukti=id). */
function Payouts({ payouts }: { payouts: Dashboard['payouts'] }) {
  const [params, setParams] = useSearchParams();
  const open = payouts.find((p) => p.status === 'paid' && String(p.id) === params.get('bukti'));
  return (
    <Panel title="Riwayat pencairan">
      <ul className="divide-y divide-[var(--border-soft)]">
        {payouts.map((p) => (
          <li key={p.id} className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
            <div className="min-w-0">
              <div className="tnum text-[14.5px] font-medium text-[var(--text-primary)]">{formatRupiah(p.amountIdr)}</div>
              <div className="text-[12.5px] text-[var(--text-tertiary)]">
                {formatDate(p.processedAt ?? p.createdAt)} · {p.bank}
              </div>
              {p.note && <div className="mt-0.5 break-words text-[13px] text-[var(--text-secondary)]">{p.note}</div>}
            </div>
            <div className="flex shrink-0 flex-col items-end gap-2 sm:flex-row sm:items-center">
              <Tag tone={PAYOUT_STATUS[p.status].tone}>{PAYOUT_STATUS[p.status].label}</Tag>
              {p.status === 'paid' && (
                <Button variant="secondary" size="sm" icon={<ImageIcon size={14} />} onClick={() => setParams({ bukti: String(p.id) }, { replace: true })}>
                  Lihat bukti
                </Button>
              )}
            </div>
          </li>
        ))}
      </ul>
      {open && (
        <ProofDialog
          key={open.id}
          payoutId={open.id}
          title={`${formatRupiah(open.amountIdr)} sudah ditransfer`}
          lines={[`${formatDate(open.processedAt)} ke ${open.bank}`, open.note]}
          onClose={() => setParams({}, { replace: true })}
        />
      )}
    </Panel>
  );
}

function Member({ data, reload }: { data: Dashboard; reload: () => Promise<void> }) {
  const aff = data.affiliate!;
  const { stats, program } = data;
  const { config } = useSession();
  const [older, setOlder] = useState<Commission[]>([]);
  const [more, setMore] = useState(data.commissions.length === data.pageSize);
  const [loadingMore, setLoadingMore] = useState(false);
  // Data dimuat ulang (mis. setelah pencairan): status baris lama ikut berubah, jadi mulai lagi dari halaman pertama.
  useEffect(() => {
    setOlder([]);
    setMore(data.commissions.length === data.pageSize);
  }, [data]);
  const items = [...data.commissions, ...older];
  const share = `Bikin video jualan pakai AI, tinggal upload foto produk: ${aff.link}`;
  const packageName = (id: string) => config?.packages.find((p) => p.id === id)?.name ?? id;

  const loadMore = async () => {
    setLoadingMore(true);
    try {
      const d = await apiFetch<{ commissions: Commission[] }>(`/affiliate/commissions?before=${items[items.length - 1].id}`);
      setOlder((o) => [...o, ...d.commissions]);
      setMore(d.commissions.length === data.pageSize);
    } catch {
      // Tombolnya tetap ada, pengguna tinggal menekan lagi.
    } finally {
      setLoadingMore(false);
    }
  };

  return (
    <div className="space-y-5">
      {!program.enabled && <Notice kind="warning">Program affiliate sedang ditutup. Linkmu belum mencatat pendaftar baru, tapi komisi yang sudah ada tetap bisa dicairkan.</Notice>}
      {!aff.active && <Notice kind="danger">Akun affiliate kamu dinonaktifkan. Hubungi admin kalau ini keliru.</Notice>}

      <Panel title="Link kamu">
        <div className="tnum break-all rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)] px-4 py-3 text-[15px] text-[var(--text-primary)]">{aff.link}</div>
        <div className="mt-3 flex flex-wrap gap-2.5">
          <CopyButton text={aff.link} onCopy={copyText} label="Salin link" size="md" />
          <a
            href={`https://wa.me/?text=${encodeURIComponent(share)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-10 items-center gap-2 rounded-full border border-[var(--border-strong)] px-4.5 text-[14px] font-medium hover:bg-[var(--state-hover)]"
          >
            <MessageCircle size={16} /> Bagikan ke WhatsApp
          </a>
        </div>
        <p className="mt-3 text-[13px] leading-relaxed text-[var(--text-tertiary)]">
          Komisi {pct(program.ratePct)} dari {program.firstOrderOnly ? 'pembelian pertama' : 'setiap pembelian'} akun baru yang daftar lewat link ini. Link diingat{' '}
          {program.cookieDays} hari sejak diklik.
        </p>
        <dl className="mt-5 grid grid-cols-2 gap-x-3 gap-y-4 border-t border-[var(--border-soft)] pt-4 sm:grid-cols-4">
          {(
            [
              ['Klik', aff.clicks.toLocaleString('id-ID')],
              ['Pendaftar', stats.signups.toLocaleString('id-ID')],
              ['Pembeli', stats.buyers.toLocaleString('id-ID')],
              ['Total komisi', formatRupiah(stats.totalIdr)],
            ] as const
          ).map(([label, value]) => (
            <div key={label}>
              <dt className="text-[12.5px] text-[var(--text-tertiary)]">{label}</dt>
              <dd className="tnum mt-0.5 text-[20px] font-medium text-[var(--text-primary)]">{value}</dd>
            </div>
          ))}
        </dl>
      </Panel>

      <Balance data={data} reload={reload} />

      {data.payouts.length > 0 && <Payouts payouts={data.payouts} />}

      <Panel title="Riwayat komisi">
        {items.length === 0 ? (
          <p className="text-[14px] text-[var(--text-secondary)]">Belum ada komisi. Begitu ada yang membeli paket lewat linkmu, komisinya muncul di sini.</p>
        ) : (
          <ul className="divide-y divide-[var(--border-soft)]">
            {items.map((c) => (
              <li key={c.id} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[14px] text-[var(--text-primary)]">
                    Paket {packageName(c.packageId)} · {c.buyer}
                  </div>
                  <div className="text-[12.5px] text-[var(--text-tertiary)]">
                    {formatDate(c.createdAt)} · {pct(c.ratePct)} dari {formatRupiah(c.orderAmountIdr)}
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <div className={`tnum text-[14.5px] font-medium ${c.status === 'void' ? 'text-[var(--text-tertiary)] line-through' : 'text-[var(--text-primary)]'}`}>
                    +{formatRupiah(c.amountIdr)}
                  </div>
                  <div className="mt-1">
                    <StatusTag c={c} />
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
        {more && (
          <Button variant="secondary" size="sm" loading={loadingMore} onClick={loadMore} className="mt-4">
            Muat lebih banyak
          </Button>
        )}
      </Panel>
    </div>
  );
}

export function AffiliatePage() {
  const { user } = useSession();
  const [data, setData] = useState<Dashboard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);

  // Dibuka dari notifikasi saat halaman ini sudah terbuka: muat ulang supaya pencairan terbaru ada di daftar.
  const proof = useSearchParams()[0].get('bukti');

  const load = useCallback(async () => {
    try {
      setData(await apiFetch<Dashboard>('/affiliate'));
      setError(null);
    } catch (err) {
      setError(errorText(err, 'Data affiliate tidak bisa dimuat.'));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load, proof]);

  const join = async () => {
    setJoining(true);
    try {
      await apiFetch('/affiliate/join', { method: 'POST' });
      await load();
    } catch (err) {
      setError(errorText(err, 'Gagal bergabung. Coba lagi.'));
    } finally {
      setJoining(false);
    }
  };

  return (
    <div className="min-h-dvh bg-[var(--bg-canvas)]">
      <header className="sticky top-0 z-10 border-b border-[var(--border-soft)] bg-[var(--bg-canvas)]/90 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-4xl items-center justify-between gap-3 px-4">
          <Link to="/" className="flex items-center gap-2.5 text-[15px] font-medium">
            <StudioFlowLogo size={28} /> Video Jualan
          </Link>
          <div className="flex items-center gap-1">
            <NotificationBell />
            <Link
              to={user?.hasAccess ? '/mulai' : '/kredit'}
              className="inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-[13.5px] text-[var(--text-secondary)] hover:bg-[var(--state-hover)]"
            >
              <ArrowLeft size={15} /> Kembali
            </Link>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-4xl space-y-6 px-4 py-8">
        <div>
          <h1 className="font-display text-[28px] font-medium text-[var(--text-primary)]">Program affiliate</h1>
          <p className="mt-1 text-[14.5px] text-[var(--text-secondary)]">Ajak orang pakai Video Jualan, dapat komisi dari paket yang mereka beli.</p>
        </div>
        {error && <Notice kind="danger">{error}</Notice>}
        {!data ? (
          !error && <div className="h-64 animate-pulse rounded-2xl bg-[var(--bg-surface)]" />
        ) : data.affiliate ? (
          <Member data={data} reload={load} />
        ) : data.program.enabled ? (
          <Intro program={data.program} onJoin={join} busy={joining} />
        ) : (
          <Notice kind="info">Program affiliate belum dibuka. Cek lagi nanti, ya.</Notice>
        )}
      </main>
    </div>
  );
}
