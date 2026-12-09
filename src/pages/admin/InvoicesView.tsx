// Tab "Invoice" di halaman Pesanan: invoice semua pesanan lunas, cari no. invoice / nama / email, buka invoice siap cetak.
import { useCallback, useEffect, useState } from 'react';
import { ExternalLink, Search } from 'lucide-react';
import { Tag } from '@/components/ui/Primitives';
import { apiFetch, ApiError } from '@/lib/session';
import { Card, Empty, Pager, Skeleton, useDebounced } from './ui';
import { dateTime, num, rp } from './api';

interface AdminInvoice {
  id: string;
  paidAt: string;
  packageName: string;
  credits: number;
  amountIdr: number;
  method: string;
  test: boolean;
  buyerName: string;
  email: string;
  url: string | null;
}

interface InvoicePage {
  items: AdminInvoice[];
  total: number;
  revenue: number;
  page: number;
  pageSize: number;
}

function OpenButton({ url }: { url: string | null }) {
  if (!url) return <span className="text-[12.5px] text-[var(--text-tertiary)]">—</span>;
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener"
      className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full border border-[var(--border-strong)] px-3 text-[12.5px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--state-hover)]"
    >
      Lihat invoice <ExternalLink size={13} />
    </a>
  );
}

export function InvoicesView({ onSummary }: { onSummary: (text: string) => void }) {
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<InvoicePage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const query = useDebounced(q, 300);

  const load = useCallback(async () => {
    try {
      const params = new URLSearchParams({ page: String(page) });
      if (query.trim()) params.set('q', query.trim());
      const d = await apiFetch<InvoicePage>(`/admin/invoices?${params}`);
      setData(d);
      setError(null);
      onSummary(`${num(d.total)} invoice · ${rp(d.revenue)}`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Data tidak bisa dimuat.');
    }
  }, [query, page, onSummary]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => setPage(1), [query]);

  const name = (i: AdminInvoice) => i.buyerName.trim() || i.email.split('@')[0];

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
        <span className="flex h-10 items-center gap-2 rounded-full border border-[var(--border-default)] bg-[var(--bg-subtle)] px-3.5 lg:w-96">
          <Search size={16} className="text-[var(--text-tertiary)]" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Cari no. invoice, nama, atau email"
            aria-label="Cari invoice"
            className="h-full min-w-0 flex-1 bg-transparent text-[14px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-tertiary)]"
          />
        </span>
        {data && (
          <p className="text-[12.5px] text-[var(--text-tertiary)]">
            {q.trim() ? 'Hasil pencarian: ' : ''}
            <span className="num text-[var(--text-secondary)]">{num(data.total)}</span> invoice, total <span className="num text-[var(--text-secondary)]">{rp(data.revenue)}</span>{' '}
            (tanpa pesanan uji)
          </p>
        )}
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
          <Empty title={q.trim() ? 'Invoice tidak ditemukan' : 'Belum ada invoice'} sub={q.trim() ? 'Coba no. invoice, nama, atau email lain.' : 'Invoice muncul otomatis setiap ada pesanan lunas.'} />
        ) : (
          <>
            <table className="hidden w-full text-left text-[13.5px] md:table">
              <thead>
                <tr className="border-b border-[var(--border-soft)] text-[12px] text-[var(--text-tertiary)]">
                  <th className="px-5 py-3 font-normal">No. invoice</th>
                  <th className="px-3 py-3 font-normal">Pembeli</th>
                  <th className="px-3 py-3 font-normal">Metode</th>
                  <th className="px-3 py-3 text-right font-normal">Total</th>
                  <th className="px-3 py-3 font-normal">Lunas</th>
                  <th className="px-5 py-3 text-right font-normal">
                    <span className="sr-only">Aksi</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((i) => (
                  <tr key={i.id} className="border-b border-[var(--border-soft)] last:border-0">
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-[12.5px] text-[var(--text-primary)]">{i.id}</span>
                        {i.test && <Tag tone="warning">Uji</Tag>}
                      </div>
                      <div className="text-[12px] text-[var(--text-tertiary)]">
                        Paket {i.packageName} · {num(i.credits)} kredit
                      </div>
                    </td>
                    <td className="max-w-[240px] px-3 py-3">
                      <div className="truncate text-[var(--text-primary)]">{name(i)}</div>
                      <div className="truncate text-[12px] text-[var(--text-tertiary)]">{i.email}</div>
                    </td>
                    <td className="px-3 py-3 text-[var(--text-secondary)]">{i.method}</td>
                    <td className="num px-3 py-3 text-right text-[var(--text-primary)]">{rp(i.amountIdr)}</td>
                    <td className="px-3 py-3 text-[var(--text-secondary)]">{dateTime(i.paidAt)}</td>
                    <td className="px-5 py-3 text-right">
                      <OpenButton url={i.url} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <ul className="divide-y divide-[var(--border-soft)] md:hidden">
              {data.items.map((i) => (
                <li key={i.id} className="px-4 py-3.5">
                  <div className="flex items-center justify-between gap-3">
                    <span className="num font-medium text-[var(--text-primary)]">{rp(i.amountIdr)}</span>
                    <OpenButton url={i.url} />
                  </div>
                  <div className="mt-1 truncate text-[13px] text-[var(--text-primary)]">
                    {name(i)} <span className="text-[var(--text-tertiary)]">· {i.email}</span>
                  </div>
                  <div className="mt-1 flex items-center gap-1.5 text-[12px] text-[var(--text-tertiary)]">
                    <span className="font-mono">{i.id}</span>
                    {i.test && <Tag tone="warning">Uji</Tag>}
                  </div>
                  <div className="mt-0.5 text-[12px] text-[var(--text-tertiary)]">
                    Paket {i.packageName} · {i.method} · {dateTime(i.paidAt)}
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </Card>
      {data && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
    </div>
  );
}
