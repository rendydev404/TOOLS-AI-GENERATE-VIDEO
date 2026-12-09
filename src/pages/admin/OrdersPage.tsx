// Daftar pesanan paket: saring status, cari ID/email. Diperbarui otomatis tiap 30 detik.
// Tab "Invoice" (?tab=invoice): invoice semua pesanan lunas, bisa dicari no. invoice / nama / email.
import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Search } from 'lucide-react';
import { Chip, Tag } from '@/components/ui/Primitives';
import { ApiError } from '@/lib/session';
import { PageHeader } from './AdminApp';
import { Card, Empty, Pager, Skeleton, useDebounced, useInterval } from './ui';
import { InvoicesView } from './InvoicesView';
import { adminApi, dateTime, METHOD_LABEL, num, ORDER_STATUS_LABEL, rp, type AdminOrder, type Paged } from './api';

const FILTERS = [
  { value: 'all', label: 'Semua' },
  { value: 'paid', label: 'Lunas' },
  { value: 'pending', label: 'Menunggu' },
  { value: 'expired', label: 'Kedaluwarsa' },
  { value: 'failed', label: 'Gagal' },
] as const;

function StatusTag({ s }: { s: AdminOrder['status'] }) {
  const tone = s === 'paid' ? 'success' : s === 'pending' ? 'warning' : s === 'failed' ? 'danger' : 'neutral';
  return <Tag tone={tone}>{ORDER_STATUS_LABEL[s]}</Tag>;
}

const methodOf = (o: AdminOrder) => METHOD_LABEL[o.method ?? ''] ?? METHOD_LABEL[o.paymentType ?? ''] ?? '—';

const TABS = [
  { value: 'orders', label: 'Semua pesanan' },
  { value: 'invoice', label: 'Invoice' },
] as const;

export function OrdersPage() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'invoice' ? 'invoice' : 'orders';
  const [invoiceSummary, setInvoiceSummary] = useState('Memuat…');
  const tabs = (
    <div role="tablist" aria-label="Tampilan" className="inline-flex rounded-full border border-[var(--border-default)] bg-[var(--bg-subtle)] p-1">
      {TABS.map((t) => (
        <button
          key={t.value}
          type="button"
          role="tab"
          aria-selected={tab === t.value}
          onClick={() => setParams(t.value === 'invoice' ? { tab: 'invoice' } : {}, { replace: true })}
          className={`h-8 rounded-full px-4 text-[13px] font-medium transition-colors ${
            tab === t.value ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[0_1px_2px_rgba(0,0,0,0.08)]' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
  if (tab === 'invoice') {
    return (
      <>
        <PageHeader title="Invoice" sub={invoiceSummary} />
        <div className="space-y-4 px-5 pt-3 md:px-8">
          {tabs}
          <InvoicesView onSummary={setInvoiceSummary} />
        </div>
      </>
    );
  }
  return <OrdersList tabs={tabs} />;
}

function OrdersList({ tabs }: { tabs: React.ReactNode }) {
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('all');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Paged<AdminOrder> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const query = useDebounced(q, 300);

  const load = useCallback(async () => {
    try {
      setData(await adminApi.orders({ q: query, status, page }));
      setError(null);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Data tidak bisa dimuat.');
    }
  }, [query, status, page]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => setPage(1), [query, status]);
  useInterval(load, 30_000);

  return (
    <>
      <PageHeader title="Pesanan" sub={data ? `${num(data.total)} pesanan` : 'Memuat…'} />
      <div className="space-y-4 px-5 pt-3 md:px-8">
        {tabs}
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
          <span className="flex h-10 items-center gap-2 rounded-full border border-[var(--border-default)] bg-[var(--bg-subtle)] px-3.5 lg:w-80">
            <Search size={16} className="text-[var(--text-tertiary)]" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cari ID pesanan atau email" className="h-full min-w-0 flex-1 bg-transparent text-[14px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-tertiary)]" />
          </span>
          <div className="-mx-5 flex gap-2 overflow-x-auto px-5 pb-1 lg:mx-0 lg:px-0 lg:pb-0">
            {FILTERS.map((f) => (
              <Chip key={f.value} label={f.label} selected={status === f.value} onClick={() => setStatus(f.value)} />
            ))}
          </div>
        </div>
        {error && <p className="text-[13.5px] text-[var(--danger-fg)]">{error}</p>}
        <Card pad={false} className="overflow-hidden">
          {!data ? (
            <div className="space-y-2 p-4">
              {[0, 1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-12" />
              ))}
            </div>
          ) : data.items.length === 0 ? (
            <Empty title="Belum ada pesanan" sub={q ? 'Coba kata kunci lain.' : undefined} />
          ) : (
            <>
              <table className="hidden w-full text-left text-[13.5px] md:table">
                <thead>
                  <tr className="border-b border-[var(--border-soft)] text-[12px] text-[var(--text-tertiary)]">
                    <th className="px-5 py-3 font-normal">Pesanan</th>
                    <th className="px-3 py-3 font-normal">Pembeli</th>
                    <th className="px-3 py-3 text-right font-normal">Nominal</th>
                    <th className="px-3 py-3 font-normal">Metode</th>
                    <th className="px-3 py-3 font-normal">Status</th>
                    <th className="px-3 py-3 font-normal">Dibuat</th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((o) => (
                    <tr key={o.id} className="border-b border-[var(--border-soft)] last:border-0">
                      <td className="px-5 py-3">
                        <div className="font-mono text-[12.5px] text-[var(--text-primary)]">{o.id}</div>
                        <div className="text-[12px] capitalize text-[var(--text-tertiary)]">
                          {o.packageId} · {num(o.credits)} kredit
                        </div>
                      </td>
                      <td className="max-w-[220px] truncate px-3 py-3 text-[var(--text-secondary)]">{o.email}</td>
                      <td className="num px-3 py-3 text-right text-[var(--text-primary)]">{rp(o.amountIdr)}</td>
                      <td className="px-3 py-3 text-[var(--text-secondary)]">{methodOf(o)}</td>
                      <td className="px-3 py-3">
                        <StatusTag s={o.status} />
                      </td>
                      <td className="px-3 py-3 text-[var(--text-secondary)]">
                        {dateTime(o.createdAt)}
                        {o.paidAt && <div className="text-[12px] text-[var(--text-tertiary)]">lunas {dateTime(o.paidAt)}</div>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <ul className="divide-y divide-[var(--border-soft)] md:hidden">
                {data.items.map((o) => (
                  <li key={o.id} className="px-4 py-3.5">
                    <div className="flex items-center justify-between gap-3">
                      <span className="num font-medium text-[var(--text-primary)]">{rp(o.amountIdr)}</span>
                      <StatusTag s={o.status} />
                    </div>
                    <div className="mt-0.5 truncate text-[13px] text-[var(--text-secondary)]">{o.email}</div>
                    <div className="mt-0.5 text-[12px] capitalize text-[var(--text-tertiary)]">
                      {o.packageId} · {methodOf(o)} · {dateTime(o.createdAt)}
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Card>
        {data && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
      </div>
    </>
  );
}
