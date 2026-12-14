// Log aktivitas admin: siapa mengubah apa dan kapan.
import { useEffect, useState } from 'react';
import { ApiError } from '@/lib/session';
import { PageHeader } from './AdminApp';
import { Card, Empty, Pager, Skeleton } from './ui';
import { adminApi, dateTime, num, rp, type AuditItem, type Paged } from './api';

const ACTION_LABEL: Record<string, string> = {
  'user.create': 'Menambah pengguna',
  'user.update': 'Mengubah data pengguna',
  'user.delete': 'Menghapus pengguna',
  'user.ban': 'Mem-ban pengguna',
  'user.unban': 'Mengaktifkan pengguna',
  'user.credits': 'Mengatur kredit',
  'packages.update': 'Mengubah paket & harga',
  'pricing.update': 'Mengubah asumsi biaya',
  'tracking.update': 'Mengubah pixel iklan Meta',
  'affiliate.settings': 'Mengubah aturan affiliate',
  'affiliate.update': 'Mengubah affiliate',
  'affiliate.void': 'Membatalkan komisi affiliate',
  'affiliate.payout.paid': 'Menandai pencairan affiliate dibayar',
  'affiliate.payout.rejected': 'Menolak pencairan affiliate',
  'order.test': 'Membuat pesanan uji (tanpa bayar)',
};

function summary(it: AuditItem): string {
  const d = it.detail as Record<string, unknown>;
  if (it.action === 'user.credits') return `${Number(d.amount) > 0 ? '+' : ''}${d.amount} kredit · ${d.note ?? ''}`;
  if (it.action === 'user.ban') return d.reason ? `Alasan: ${d.reason}` : '';
  if (it.action === 'affiliate.update') return `${d.ratePct == null ? 'Komisi umum' : `Komisi khusus ${d.ratePct}%`} · ${d.active ? 'aktif' : 'nonaktif'}`;
  if (it.action === 'affiliate.void') return d.reason ? `Alasan: ${d.reason}` : '';
  if (it.action.startsWith('affiliate.payout')) return `${rp(Number(d.amountIdr))}${d.note ? ` · ${d.note}` : ''}`;
  if (it.action === 'user.create' || it.action === 'user.delete') return String(d.email ?? '');
  return '';
}

export function AuditPage() {
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Paged<AuditItem> | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    adminApi
      .audit(page)
      .then((d) => (setData(d), setError(null)))
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Data tidak bisa dimuat.'));
  }, [page]);
  return (
    <>
      <PageHeader title="Log aktivitas" sub={data ? `${num(data.total)} catatan` : 'Memuat…'} />
      <div className="space-y-4 px-5 pt-3 md:px-8">
        {error && <p className="text-[13.5px] text-[var(--danger-fg)]">{error}</p>}
        <Card pad={false}>
          {!data ? (
            <div className="space-y-2 p-4">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-12" />
              ))}
            </div>
          ) : data.items.length === 0 ? (
            <Empty title="Belum ada aktivitas" sub="Setiap perubahan oleh admin akan tercatat di sini." />
          ) : (
            <ol className="divide-y divide-[var(--border-soft)]">
              {data.items.map((it) => (
                <li key={it.id} className="flex items-start gap-3 px-5 py-3.5">
                  <span className="mt-1.5 size-2 shrink-0 rounded-full bg-[var(--accent)]" />
                  <div className="min-w-0 flex-1">
                    <div className="text-[13.5px] text-[var(--text-primary)]">
                      {ACTION_LABEL[it.action] ?? it.action}
                      {it.target && !it.action.startsWith('p') && <span className="text-[var(--text-tertiary)]"> · #{it.target}</span>}
                    </div>
                    {summary(it) && <div className="truncate text-[12.5px] text-[var(--text-secondary)]">{summary(it)}</div>}
                    <div className="text-[12px] text-[var(--text-tertiary)]">
                      {it.admin ?? 'admin terhapus'} · {dateTime(it.at)}
                    </div>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </Card>
        {data && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
      </div>
    </>
  );
}
