// Kelola pengguna: cari & saring, tambah, ubah, atur kredit, ban/unban, hapus. Detail di laci samping.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Ban, ChevronRight, Coins, MoreHorizontal, Pencil, Plus, RotateCcw, Search, Trash2 } from 'lucide-react';
import { Button, Chip, Switch, Tag } from '@/components/ui/Primitives';
import { ApiError } from '@/lib/session';
import { Link } from 'react-router-dom';
import { PageHeader } from './AdminApp';
import { JobDetailModal, JobRow } from './GenerationsPage';
import { Card, Drawer, Empty, Field, Input, Modal, Pager, Skeleton, useDebounced } from './ui';
import { adminApi, ago, dateTime, METHOD_LABEL, num, ORDER_STATUS_LABEL, rp, rpShort, type AdminJob, type AdminUserRow, type Paged, type UserDetail } from './api';

const FILTERS = [
  { value: 'all', label: 'Semua' },
  { value: 'active', label: 'Aktif' },
  { value: 'buyer', label: 'Pembeli' },
  { value: 'member', label: 'Member Area' },
  { value: 'admin', label: 'Admin' },
  { value: 'banned', label: 'Dibanned' },
] as const;

type Dialog =
  | { kind: 'create' }
  | { kind: 'edit'; user: AdminUserRow }
  | { kind: 'credits'; user: AdminUserRow }
  | { kind: 'ban'; user: AdminUserRow }
  | { kind: 'delete'; user: AdminUserRow }
  | null;

const errMsg = (e: unknown) => (e instanceof ApiError ? e.message : 'Gagal. Coba lagi.');

function Avatar({ user, size = 36 }: { user: Pick<AdminUserRow, 'name' | 'email'>; size?: number }) {
  return (
    <span className="grid shrink-0 place-items-center rounded-full bg-[var(--bg-muted)] text-[13px] font-medium text-[var(--text-primary)]" style={{ width: size, height: size }}>
      {(user.name || user.email).charAt(0).toUpperCase()}
    </span>
  );
}

function StatusTags({ u }: { u: AdminUserRow }) {
  return (
    <span className="flex flex-wrap gap-1">
      {u.bannedAt && <Tag tone="danger">Dibanned</Tag>}
      {u.isAdmin && <Tag tone="accent">Admin</Tag>}
      {u.paidOrders > 0 && <Tag tone="success">Pembeli</Tag>}
      {u.memberAreaBuyer && <Tag tone="neutral">Member Area</Tag>}
      {!u.bannedAt && !u.isAdmin && u.paidOrders === 0 && !u.memberAreaBuyer && <span className="text-[12.5px] text-[var(--text-tertiary)]">Belum beli</span>}
    </span>
  );
}

/** Menu aksi per baris. Dirender lewat portal (ke elemen .adm) dengan posisi fixed supaya tidak terpotong
 *  kartu tabel (overflow-hidden); kalau ruang di bawah tidak cukup, menu membuka ke atas. */
function RowMenu({ u, onAction }: { u: AdminUserRow; onAction: (d: Dialog) => void }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!open) return setPos(null);
    const b = btnRef.current?.getBoundingClientRect();
    const h = menuRef.current?.offsetHeight ?? 0;
    if (!b) return;
    const below = b.bottom + 4;
    const top = below + h > innerHeight - 8 && b.top - 4 - h >= 8 ? b.top - 4 - h : below;
    setPos({ top, right: innerWidth - b.right });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!btnRef.current?.contains(t) && !menuRef.current?.contains(t)) setOpen(false);
    };
    const shut = () => setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    addEventListener('mousedown', close);
    addEventListener('scroll', shut, true);
    addEventListener('resize', shut);
    addEventListener('keydown', esc);
    return () => {
      removeEventListener('mousedown', close);
      removeEventListener('scroll', shut, true);
      removeEventListener('resize', shut);
      removeEventListener('keydown', esc);
    };
  }, [open]);
  const item = (label: string, icon: React.ReactNode, d: Dialog, danger = false) => (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        setOpen(false);
        onAction(d);
      }}
      className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[13.5px] hover:bg-[var(--state-hover)] ${danger ? 'text-[var(--danger-fg)]' : 'text-[var(--text-primary)]'}`}
    >
      {icon}
      {label}
    </button>
  );
  return (
    <div onClick={(e) => e.stopPropagation()}>
      <button
        ref={btnRef}
        type="button"
        aria-label="Aksi"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={`grid size-8 place-items-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--state-hover)] ${open ? 'bg-[var(--state-hover)]' : ''}`}
      >
        <MoreHorizontal size={17} />
      </button>
      {open &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            onClick={(e) => e.stopPropagation()}
            style={pos ? { top: pos.top, right: pos.right } : { top: 0, right: 0, visibility: 'hidden' }}
            className="fixed z-50 w-48 rounded-xl border border-[var(--border-default)] bg-[var(--bg-elevated)] p-1 shadow-[0_12px_32px_rgba(0,0,0,.12)]"
          >
            {item('Ubah data', <Pencil size={15} />, { kind: 'edit', user: u })}
            {item('Atur kredit', <Coins size={15} />, { kind: 'credits', user: u })}
            {u.bannedAt ? item('Aktifkan lagi', <RotateCcw size={15} />, { kind: 'ban', user: u }) : item('Ban akun', <Ban size={15} />, { kind: 'ban', user: u }, true)}
            {item('Hapus', <Trash2 size={15} />, { kind: 'delete', user: u }, true)}
          </div>,
          // Tetap di dalam .adm supaya token tema admin (terang/gelap) ikut berlaku.
          btnRef.current?.closest('.adm') ?? document.body,
        )}
    </div>
  );
}

export function UsersPage() {
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('all');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Paged<AdminUserRow> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [detailId, setDetailId] = useState<number | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const query = useDebounced(q, 300);

  const load = useCallback(async () => {
    try {
      setData(await adminApi.users({ q: query, status, page }));
      setError(null);
    } catch (e) {
      setError(errMsg(e));
    }
  }, [query, status, page]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => setPage(1), [query, status]);
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 2800);
    return () => clearTimeout(id);
  }, [toast]);

  const done = (msg: string) => {
    setDialog(null);
    setToast(msg);
    void load();
  };

  return (
    <>
      <PageHeader
        title="Pengguna"
        sub={data ? `${num(data.total)} akun` : 'Memuat…'}
        actions={
          <Button variant="primary" size="md" icon={<Plus size={16} />} onClick={() => setDialog({ kind: 'create' })}>
            <span className="hidden sm:inline">Tambah pengguna</span>
            <span className="sm:hidden">Tambah</span>
          </Button>
        }
      />
      <div className="space-y-4 px-5 pt-3 md:px-8">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
          <span className="flex h-10 items-center gap-2 rounded-full border border-[var(--border-default)] bg-[var(--bg-subtle)] px-3.5 lg:w-80">
            <Search size={16} className="text-[var(--text-tertiary)]" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cari nama atau email" className="h-full min-w-0 flex-1 bg-transparent text-[14px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-tertiary)]" />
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
              {[0, 1, 2, 3, 4].map((i) => (
                <Skeleton key={i} className="h-14" />
              ))}
            </div>
          ) : data.items.length === 0 ? (
            <Empty title="Tidak ada pengguna" sub={q ? 'Coba kata kunci lain.' : 'Belum ada yang cocok dengan filter ini.'} />
          ) : (
            <>
              <table className="hidden w-full text-left text-[13.5px] md:table">
                <thead>
                  <tr className="border-b border-[var(--border-soft)] text-[12px] text-[var(--text-tertiary)]">
                    <th className="px-5 py-3 font-normal">Pengguna</th>
                    <th className="px-3 py-3 font-normal">Status</th>
                    <th className="px-3 py-3 text-right font-normal">Kredit</th>
                    <th className="px-3 py-3 text-right font-normal">Belanja</th>
                    <th className="px-3 py-3 font-normal">Terakhir masuk</th>
                    <th className="w-12 px-3 py-3" />
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((u) => (
                    <tr key={u.id} onClick={() => setDetailId(u.id)} className="cursor-pointer border-b border-[var(--border-soft)] last:border-0 hover:bg-[var(--state-hover)]">
                      <td className="px-5 py-3">
                        <div className="flex items-center gap-3">
                          <Avatar user={u} />
                          <div className="min-w-0">
                            <div className="truncate font-medium text-[var(--text-primary)]">{u.name || '—'}</div>
                            <div className="truncate text-[12.5px] text-[var(--text-tertiary)]">{u.email}</div>
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-3">
                        <StatusTags u={u} />
                      </td>
                      <td className="num px-3 py-3 text-right text-[var(--text-primary)]">{num(u.credits)}</td>
                      <td className="num px-3 py-3 text-right">
                        <div className="text-[var(--text-primary)]">{u.revenue ? rpShort(u.revenue) : '—'}</div>
                        <div className="text-[12px] text-[var(--text-tertiary)]">{u.paidOrders} pesanan</div>
                      </td>
                      <td className="px-3 py-3 text-[var(--text-secondary)]">{ago(u.lastSeen)}</td>
                      <td className="px-3 py-3">
                        <RowMenu u={u} onAction={setDialog} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <ul className="divide-y divide-[var(--border-soft)] md:hidden">
                {data.items.map((u) => (
                  <li key={u.id} onClick={() => setDetailId(u.id)} className="flex items-start gap-3 px-4 py-3.5 active:bg-[var(--state-hover)]">
                    <Avatar user={u} size={40} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-medium text-[var(--text-primary)]">{u.name || u.email}</span>
                        <span className="num shrink-0 text-[13px] text-[var(--text-secondary)]">{num(u.credits)} kr</span>
                      </div>
                      <div className="truncate text-[12.5px] text-[var(--text-tertiary)]">{u.email}</div>
                      <div className="mt-1.5">
                        <StatusTags u={u} />
                      </div>
                    </div>
                    <RowMenu u={u} onAction={setDialog} />
                  </li>
                ))}
              </ul>
            </>
          )}
        </Card>
        {data && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
      </div>

      <UserDetailDrawer id={detailId} onClose={() => setDetailId(null)} onAction={setDialog} refreshKey={toast} />

      {dialog?.kind === 'create' && <UserFormDialog onClose={() => setDialog(null)} onDone={done} />}
      {dialog?.kind === 'edit' && <UserFormDialog user={dialog.user} onClose={() => setDialog(null)} onDone={done} />}
      {dialog?.kind === 'credits' && <CreditsDialog user={dialog.user} onClose={() => setDialog(null)} onDone={done} />}
      {dialog?.kind === 'ban' && <BanDialog user={dialog.user} onClose={() => setDialog(null)} onDone={done} />}
      {dialog?.kind === 'delete' && (
        <DeleteDialog
          user={dialog.user}
          onClose={() => setDialog(null)}
          onDone={(m) => {
            setDetailId(null);
            done(m);
          }}
        />
      )}

      {toast && (
        <div role="status" className="fixed bottom-24 left-1/2 z-[60] -translate-x-1/2 rounded-full bg-[var(--bg-inverse)] px-4 py-2.5 text-[13.5px] text-[var(--panel)] shadow-lg md:bottom-8">
          {toast}
        </div>
      )}
    </>
  );
}

function UserDetailDrawer({ id, onClose, onAction, refreshKey }: { id: number | null; onClose: () => void; onAction: (d: Dialog) => void; refreshKey: string | null }) {
  const [d, setD] = useState<UserDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (id == null) return;
    let alive = true;
    adminApi
      .user(id)
      .then((r) => alive && (setD(r), setError(null)))
      .catch((e) => alive && setError(errMsg(e)));
    return () => {
      alive = false;
    };
  }, [id, refreshKey]);
  const u = d?.user;
  return (
    <Drawer open={id != null} onClose={onClose} title={u?.name || u?.email || 'Detail pengguna'}>
      {error ? (
        <p className="text-[13.5px] text-[var(--danger-fg)]">{error}</p>
      ) : !d || !u || u.id !== id ? (
        <div className="space-y-3">
          <Skeleton className="h-16" />
          <Skeleton className="h-24" />
          <Skeleton className="h-40" />
        </div>
      ) : (
        <div className="space-y-5">
          <div className="flex items-center gap-3">
            <Avatar user={u} size={48} />
            <div className="min-w-0">
              <div className="truncate text-[15px] font-medium text-[var(--text-primary)]">{u.name || '—'}</div>
              <div className="truncate text-[13px] text-[var(--text-secondary)]">{u.email}</div>
              <div className="mt-1.5">
                <StatusTags u={u} />
              </div>
            </div>
          </div>
          {u.bannedAt && (
            <div className="rounded-xl bg-[var(--danger-soft)] px-3 py-2 text-[13px] text-[var(--danger-fg)]">
              Dibanned {dateTime(u.bannedAt)}
              {u.bannedReason ? `: ${u.bannedReason}` : ''}
            </div>
          )}
          <div className="grid grid-cols-2 gap-2">
            {[
              ['Kredit', num(u.credits)],
              ['Belanja', u.revenue ? rp(u.revenue) : '—'],
              ['Video dibuat', num(d.usage.videos)],
              ['Gambar dibuat', num(d.usage.images)],
            ].map(([k, v]) => (
              <div key={k} className="rounded-xl bg-[var(--bg-subtle)] p-3">
                <div className="text-[12px] text-[var(--text-tertiary)]">{k}</div>
                <div className="num mt-0.5 text-[17px] font-medium text-[var(--text-primary)]">{v}</div>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" icon={<Pencil size={14} />} onClick={() => onAction({ kind: 'edit', user: u })}>
              Ubah
            </Button>
            <Button size="sm" variant="secondary" icon={<Coins size={14} />} onClick={() => onAction({ kind: 'credits', user: u })}>
              Atur kredit
            </Button>
            <Button size="sm" variant={u.bannedAt ? 'secondary' : 'danger'} icon={u.bannedAt ? <RotateCcw size={14} /> : <Ban size={14} />} onClick={() => onAction({ kind: 'ban', user: u })}>
              {u.bannedAt ? 'Aktifkan' : 'Ban'}
            </Button>
          </div>
          <div className="text-[12.5px] text-[var(--text-tertiary)]">
            Bergabung {dateTime(u.createdAt)} · terakhir masuk {ago(u.lastSeen)} · {u.hasPassword ? 'login email' : 'login Google / Member Area'}
          </div>

          <RecentJobs userId={u.id} refreshKey={refreshKey} />

          <section>
            <h3 className="mb-2 text-[13px] font-medium text-[var(--text-primary)]">Pesanan terakhir</h3>
            {d.orders.length === 0 ? (
              <p className="text-[13px] text-[var(--text-tertiary)]">Belum ada pesanan.</p>
            ) : (
              <ul className="divide-y divide-[var(--border-soft)] rounded-xl border border-[var(--border-default)]">
                {d.orders.map((o) => (
                  <li key={o.id} className="flex items-center justify-between gap-3 px-3 py-2.5 text-[13px]">
                    <div className="min-w-0">
                      <div className="truncate text-[var(--text-primary)]">
                        Paket <span className="capitalize">{o.packageId}</span> · {rp(o.amountIdr)}
                      </div>
                      <div className="text-[12px] text-[var(--text-tertiary)]">
                        {dateTime(o.createdAt)} · {METHOD_LABEL[o.method ?? ''] ?? '—'}
                      </div>
                    </div>
                    <Tag tone={o.status === 'paid' ? 'success' : o.status === 'pending' ? 'warning' : 'neutral'}>{ORDER_STATUS_LABEL[o.status as keyof typeof ORDER_STATUS_LABEL] ?? o.status}</Tag>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section>
            <h3 className="mb-2 text-[13px] font-medium text-[var(--text-primary)]">Riwayat kredit</h3>
            {d.ledger.length === 0 ? (
              <p className="text-[13px] text-[var(--text-tertiary)]">Belum ada riwayat.</p>
            ) : (
              <ul className="space-y-1.5">
                {d.ledger.map((l, i) => (
                  <li key={i} className="flex items-center justify-between gap-3 text-[13px]">
                    <span className="min-w-0 truncate text-[var(--text-secondary)]">{l.note || l.reason}</span>
                    <span className={`num shrink-0 ${l.delta > 0 ? 'text-[var(--success-fg)]' : 'text-[var(--text-primary)]'}`}>
                      {l.delta > 0 ? '+' : ''}
                      {l.delta}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <div className="pt-2">
            <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} onClick={() => onAction({ kind: 'delete', user: u })}>
              Hapus pengguna
            </Button>
          </div>
        </div>
      )}
    </Drawer>
  );
}

/** 5 generate terakhir pengguna + tautan ke halaman Generate yang sudah tersaring. */
function RecentJobs({ userId, refreshKey }: { userId: number; refreshKey: string | null }) {
  const [jobs, setJobs] = useState<Paged<AdminJob> | null>(null);
  const [open, setOpen] = useState<AdminJob | null>(null);
  useEffect(() => {
    let alive = true;
    adminApi
      .jobs({ user: userId, limit: 5 })
      .then((d) => alive && setJobs(d))
      .catch(() => alive && setJobs({ items: [], total: 0, page: 1, pageSize: 5 }));
    return () => {
      alive = false;
    };
  }, [userId, refreshKey]);
  return (
    <section>
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-[13px] font-medium text-[var(--text-primary)]">Generate terakhir</h3>
        {jobs && jobs.total > 0 && (
          <Link to={`/admin/generate?user=${userId}`} className="inline-flex items-center gap-0.5 text-[12.5px] text-[var(--accent-fg)] hover:underline">
            Lihat semua ({num(jobs.total)}) <ChevronRight size={14} />
          </Link>
        )}
      </div>
      {!jobs ? (
        <Skeleton className="h-24" />
      ) : jobs.items.length === 0 ? (
        <p className="text-[13px] text-[var(--text-tertiary)]">Belum pernah generate.</p>
      ) : (
        <ul className="-mx-1 divide-y divide-[var(--border-soft)] overflow-hidden rounded-xl border border-[var(--border-default)] [&_button]:px-3">
          {jobs.items.map((j) => (
            <JobRow key={j.id} job={j} showUser={false} onOpen={setOpen} />
          ))}
        </ul>
      )}
      <JobDetailModal job={open} onClose={() => setOpen(null)} />
    </section>
  );
}

function FormError({ msg }: { msg: string | null }) {
  return msg ? <p className="rounded-xl bg-[var(--danger-soft)] px-3 py-2 text-[13px] text-[var(--danger-fg)]">{msg}</p> : null;
}

function UserFormDialog({ user, onClose, onDone }: { user?: AdminUserRow; onClose: () => void; onDone: (msg: string) => void }) {
  const editing = Boolean(user);
  const [name, setName] = useState(user?.name ?? '');
  const [email, setEmail] = useState(user?.email ?? '');
  const [password, setPassword] = useState('');
  const [isAdmin, setIsAdmin] = useState(user?.isAdmin ?? false);
  const [member, setMember] = useState(user?.memberAreaBuyer ?? false);
  const [credits, setCredits] = useState('0');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      if (user) {
        await adminApi.updateUser(user.id, { name, email, isAdmin, memberAreaBuyer: member, ...(password ? { password } : {}) });
        onDone('Data pengguna disimpan');
      } else {
        await adminApi.createUser({ name, email, password: password || undefined, isAdmin, credits: Number(credits) || 0 });
        onDone('Pengguna ditambahkan');
      }
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      title={editing ? 'Ubah pengguna' : 'Tambah pengguna'}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Batal
          </Button>
          <Button variant="primary" loading={busy} onClick={save} disabled={!name.trim() || !email.trim()}>
            Simpan
          </Button>
        </>
      }
    >
      <FormError msg={error} />
      <Field label="Nama">
        <Input value={name} onChange={(e) => setName(e.target.value)} autoFocus />
      </Field>
      <Field label="Email">
        <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
      </Field>
      <Field label={editing ? 'Password baru' : 'Password'} hint={editing ? 'Kosongkan kalau tidak diganti. Mengganti password mengeluarkan semua sesi.' : 'Opsional. Kosong = masuk lewat Google atau "Lupa password".'}>
        <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
      </Field>
      {!editing && (
        <Field label="Kredit awal" hint="Tanpa masa berlaku.">
          <Input inputMode="numeric" value={credits} onChange={(e) => setCredits(e.target.value.replace(/\D/g, ''))} suffix="kredit" />
        </Field>
      )}
      <div className="flex items-center justify-between rounded-xl bg-[var(--bg-subtle)] px-3 py-2.5">
        <span className="text-[13.5px] text-[var(--text-primary)]">Admin</span>
        <Switch checked={isAdmin} onChange={setIsAdmin} label="Admin" />
      </div>
      {editing && (
        <div className="flex items-center justify-between rounded-xl bg-[var(--bg-subtle)] px-3 py-2.5">
          <span className="text-[13.5px] text-[var(--text-primary)]">Pembeli Member Area</span>
          <Switch checked={member} onChange={setMember} label="Pembeli Member Area" />
        </div>
      )}
    </Modal>
  );
}

function CreditsDialog({ user, onClose, onDone }: { user: AdminUserRow; onClose: () => void; onDone: (msg: string) => void }) {
  const [mode, setMode] = useState<'add' | 'remove'>('add');
  const [amount, setAmount] = useState('10');
  const [days, setDays] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const n = Number(amount) || 0;
  const after = mode === 'add' ? user.credits + n : user.credits - n;

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await adminApi.credits(user.id, mode === 'add' ? n : -n, note, mode === 'add' && days ? Number(days) : null);
      onDone(mode === 'add' ? `${n} kredit ditambahkan` : `${n} kredit dikurangi`);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      title="Atur kredit"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Batal
          </Button>
          <Button variant="primary" loading={busy} disabled={n <= 0 || after < 0} onClick={save}>
            {mode === 'add' ? 'Tambah kredit' : 'Kurangi kredit'}
          </Button>
        </>
      }
    >
      <FormError msg={error} />
      <div className="text-[13.5px] text-[var(--text-secondary)]">
        {user.email} · saldo sekarang <b className="num font-medium text-[var(--text-primary)]">{num(user.credits)}</b>
      </div>
      <div className="flex gap-2">
        <Chip label="Tambah" selected={mode === 'add'} onClick={() => setMode('add')} />
        <Chip label="Kurangi" selected={mode === 'remove'} onClick={() => setMode('remove')} />
      </div>
      <Field label="Jumlah">
        <Input inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(/\D/g, ''))} suffix="kredit" />
      </Field>
      {mode === 'add' && (
        <Field label="Berlaku (hari)" hint="Kosong = tidak kedaluwarsa.">
          <Input inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value.replace(/\D/g, ''))} placeholder="mis. 30" suffix="hari" />
        </Field>
      )}
      <Field label="Catatan" hint="Tampil di riwayat kredit pengguna.">
        <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder={mode === 'add' ? 'mis. Kompensasi gangguan' : 'mis. Koreksi saldo'} />
      </Field>
      <div className={`num text-[13px] ${after < 0 ? 'text-[var(--danger-fg)]' : 'text-[var(--text-secondary)]'}`}>Saldo setelah ini: {num(after)} kredit</div>
    </Modal>
  );
}

function BanDialog({ user, onClose, onDone }: { user: AdminUserRow; onClose: () => void; onDone: (msg: string) => void }) {
  const banned = Boolean(user.bannedAt);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      if (banned) {
        await adminApi.unban(user.id);
        onDone('Akun diaktifkan lagi');
      } else {
        await adminApi.ban(user.id, reason);
        onDone('Akun dibanned');
      }
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      title={banned ? 'Aktifkan akun lagi?' : 'Ban akun ini?'}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Batal
          </Button>
          <Button variant={banned ? 'primary' : 'danger'} loading={busy} onClick={save}>
            {banned ? 'Aktifkan' : 'Ban akun'}
          </Button>
        </>
      }
    >
      <FormError msg={error} />
      <p className="text-[13.5px] leading-relaxed text-[var(--text-secondary)]">
        {banned ? (
          <>
            <b className="font-medium text-[var(--text-primary)]">{user.email}</b> bisa masuk dan memakai aplikasi lagi.
          </>
        ) : (
          <>
            <b className="font-medium text-[var(--text-primary)]">{user.email}</b> langsung keluar dari semua perangkat dan tidak bisa masuk lagi (termasuk lewat Google & Member Area). Kreditnya tetap
            tersimpan.
          </>
        )}
      </p>
      {!banned && (
        <Field label="Alasan" hint="Hanya terlihat oleh admin.">
          <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="mis. Penyalahgunaan gambar gratis" />
        </Field>
      )}
    </Modal>
  );
}

function DeleteDialog({ user, onClose, onDone }: { user: AdminUserRow; onClose: () => void; onDone: (msg: string) => void }) {
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const del = async () => {
    setBusy(true);
    setError(null);
    try {
      await adminApi.deleteUser(user.id);
      onDone('Pengguna dihapus');
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      title="Hapus pengguna?"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Batal
          </Button>
          <Button variant="danger" loading={busy} disabled={confirm.trim().toLowerCase() !== user.email.toLowerCase()} onClick={del}>
            Hapus permanen
          </Button>
        </>
      }
    >
      <FormError msg={error} />
      <p className="text-[13.5px] leading-relaxed text-[var(--text-secondary)]">
        Akun, kredit, dan riwayat generate-nya dihapus permanen. Akun yang punya pesanan lunas tidak bisa dihapus, ban saja.
      </p>
      <Field label={`Ketik ${user.email} untuk konfirmasi`}>
        <Input value={confirm} onChange={(e) => setConfirm(e.target.value)} />
      </Field>
    </Modal>
  );
}
