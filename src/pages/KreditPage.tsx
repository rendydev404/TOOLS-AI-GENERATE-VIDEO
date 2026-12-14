// Halaman Kredit: saldo (plus arti 1 kredit), beli paket, status pembayaran, dan riwayat. (Nama gerbang pembayaran tidak ditampilkan ke pengguna.) Tidak memuat kode alat,
// jadi bisa dibuka pengguna yang belum punya akses (dari sinilah mereka membeli paket).
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowRight,
  CalendarClock,
  ChevronDown,
  Clapperboard,
  Coins,
  ImageIcon,
  Link2,
  LogOut,
  PenLine,
  Plus,
  ReceiptText,
  RefreshCw,
  RotateCcw,
  Store,
  Wand2,
} from 'lucide-react';
import { Button, Notice } from '@/components/ui/Primitives';
import { StudioFlowLogo } from '@/components/ui/StudioFlowLogos';
import { AffiliateBanner } from '@/components/AffiliateBanner';
import { NotificationBell } from '@/components/NotificationBell';
import { PricingCards } from '@/components/PricingCards';
import { MethodLogo, MethodPicker, PaymentInstructions, type OrderPayment } from '@/components/PaymentPanel';
import {
  apiFetch,
  ApiError,
  DEFAULT_PACKAGES,
  DEFAULT_PAYMENT_METHODS,
  formatDate,
  formatRupiah,
  useSession,
  type Package,
  type PaymentMethod,
  type SessionUser,
} from '@/lib/session';
import { readPendingVideo } from '@/lib/pendingVideo';
import { useLinkVideoVisible } from '@/lib/linkVideo';
import { trackMeta, trackPurchaseOnce } from '@/lib/metaPixel';

interface Order {
  id: string;
  packageId: string;
  credits: number;
  amountIdr: number;
  status: 'pending' | 'paid' | 'expired' | 'failed' | 'cancelled';
  redirectUrl: string | null;
  paymentMethod: string | null;
  /** Instruksi bayar (QRIS / VA), hanya selama menunggu. */
  payment: OrderPayment | null;
  paidAt: string | null;
  createdAt: string;
  methodName?: string | null;
  /** Halaman invoice (hanya pesanan lunas). */
  invoiceUrl?: string | null;
}

interface HistoryItem {
  id: number;
  delta: number;
  reason: 'grant' | 'spend' | 'refund';
  note: string;
  at: string;
}

const ORDER_STATUS: Record<Order['status'], string> = {
  pending: 'Menunggu pembayaran',
  paid: 'Lunas',
  expired: 'Kedaluwarsa',
  failed: 'Gagal',
  cancelled: 'Dibatalkan',
};

function OrderStatus({
  orderId,
  dev,
  onPaid,
  onChangeMethod,
}: {
  orderId: string;
  dev: boolean;
  onPaid: () => void;
  onChangeMethod: (packageId: string) => void;
}) {
  const [order, setOrder] = useState<Order | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [paying, setPaying] = useState(false);

  const load = useCallback(async () => {
    try {
      const d = await apiFetch<{ order: Order }>(`/orders/${encodeURIComponent(orderId)}`);
      setOrder(d.order);
      setError(null);
      if (d.order.status === 'paid') {
        trackPurchaseOnce(d.order);
        onPaid();
      }
      return d.order;
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Status pesanan tidak bisa dicek.');
      return null;
    }
  }, [orderId, onPaid]);

  // Selama menunggu pembayaran: cek tiap 5 detik (server bertanya ke Midtrans paling sering tiap 8 detik),
  // berhenti sementara saat tab disembunyikan, maksimal 1 jam.
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const started = Date.now();
    const tick = async () => {
      if (!alive) return;
      if (document.hidden) {
        timer = setTimeout(tick, 5000);
        return;
      }
      const o = await load();
      if (alive && !dev && (!o || o.status === 'pending') && Date.now() - started < 3600_000) timer = setTimeout(tick, 5000);
    };
    void tick();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [load, dev]);

  if (error && !order) return <Notice kind="danger">{error}</Notice>;
  if (!order) return null;
  if (order.status === 'paid') {
    return (
      <Notice
        kind="success"
        title="Pembayaran berhasil"
        action={
          order.invoiceUrl ? (
            <a
              href={order.invoiceUrl}
              target="_blank"
              rel="noopener"
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[var(--border-strong)] px-3 text-[13px] font-medium text-[var(--text-primary)] hover:bg-[var(--state-hover)]"
            >
              <ReceiptText size={14} /> Lihat invoice
            </a>
          ) : undefined
        }
      >
        {order.credits} kredit sudah masuk ke akunmu. Invoice juga sudah dikirim ke email. Selamat bikin video!
      </Notice>
    );
  }
  if (order.status === 'pending') {
    if (dev) {
      return (
        <Notice
          kind="info"
          title={`Pesanan ${order.id}: ${ORDER_STATUS.pending}`}
          action={
            <Button
              size="sm"
              loading={paying}
              onClick={async () => {
                setPaying(true);
                await apiFetch(`/orders/${encodeURIComponent(order.id)}/dev-pay`, { method: 'POST' }).catch(() => undefined);
                setPaying(false);
                void load();
              }}
            >
              Bayar (uji)
            </Button>
          }
        >
          Mode uji lokal: pembayaran disimulasikan, tidak ada uang yang ditarik.
        </Notice>
      );
    }
    return (
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-[14px] text-[var(--text-secondary)]">
            Pesanan <span className="font-mono text-[var(--text-primary)]">{order.id}</span> · {order.credits} kredit · menunggu pembayaran
          </div>
          <button type="button" onClick={() => onChangeMethod(order.packageId)} className="text-[13px] font-medium text-[var(--accent-fg)] hover:underline">
            Ganti metode bayar
          </button>
        </div>
        {order.payment ? (
          <PaymentInstructions payment={order.payment} amountIdr={order.amountIdr} />
        ) : (
          <Notice kind="info">Menyiapkan instruksi pembayaran…</Notice>
        )}
        <p className="text-[12.5px] text-[var(--text-tertiary)]">Halaman ini otomatis diperbarui begitu pembayaran diterima. Kredit langsung masuk.</p>
      </section>
    );
  }
  return <Notice kind="warning">Pesanan {order.id}: {ORDER_STATUS[order.status]}. Silakan pilih paket lagi.</Notice>;
}

/** Metode bayar yang didukung, dengan logo resmi masing-masing. QRIS bisa dipindai semua e-wallet & m-banking. */
function PaymentMethods({ methods }: { methods: PaymentMethod[] }) {
  if (methods.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
      <span className="text-[var(--text-secondary)]">Bayar pakai:</span>
      {methods.map((m) => (
        <span key={m.id} title={m.id === 'qris' ? `QRIS: GoPay, DANA, OVO, ShopeePay, LinkAja, dan semua m-banking` : m.name}>
          <MethodLogo id={m.id} name={m.name} size="sm" />
        </span>
      ))}
      {methods.some((m) => m.id === 'qris') && <span className="text-[var(--text-tertiary)]">QRIS bisa dari semua e-wallet & m-banking</span>}
    </div>
  );
}

/** Arti 1 kredit, supaya pengguna langsung paham kredit dipakai untuk apa dan apa yang gratis. */
function CreditGuide({ sceneCredits, photoCredits, layout }: { sceneCredits: number; photoCredits: number; layout: 'list' | 'grid' }) {
  const { config } = useSession();
  const linkVisible = useLinkVideoVisible();
  const items: { icon: typeof Coins; label: string; sub: string; value: string; free?: boolean }[] = [
    { icon: Clapperboard, label: 'Video AI', sub: '5–8 detik per video', value: `${sceneCredits} kredit` },
    ...(linkVisible
      ? [{ icon: Link2, label: 'Video dari link produk', sub: 'foto, video, dan subtitle', value: `${config?.linkVideoCredits ?? 5} kredit` }]
      : []),
    { icon: ImageIcon, label: 'Foto produk ala studio', sub: 'dari foto produkmu', value: `${photoCredits} kredit` },
    { icon: PenLine, label: 'Naskah & prompt jualan', sub: 'tanpa batas', value: 'Gratis', free: true },
    { icon: RotateCcw, label: 'Generate gagal', sub: 'kredit dikembalikan otomatis', value: 'Balik', free: true },
  ];
  if (layout === 'grid') {
    return (
      <div className={`grid grid-cols-2 gap-3 ${items.length > 4 ? 'md:grid-cols-5' : 'md:grid-cols-4'}`}>
        {items.map((it) => (
          <div key={it.label} className="rounded-2xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-4">
            <span className="grid size-9 place-items-center rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)]">
              <it.icon size={17} />
            </span>
            <div className="mt-3 text-[13.5px] font-medium text-[var(--text-primary)]">{it.label}</div>
            <div className="text-[12.5px] text-[var(--text-tertiary)]">{it.sub}</div>
            <div className={`mt-2 text-[14px] font-medium ${it.free ? 'text-[var(--success-fg)]' : 'text-[var(--text-primary)]'}`}>{it.value}</div>
          </div>
        ))}
      </div>
    );
  }
  return (
    <ul className="space-y-1">
      {items.map((it) => (
        <li key={it.label} className="flex items-center gap-3 rounded-xl px-1 py-2">
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)]">
            <it.icon size={17} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-[14px] text-[var(--text-primary)]">{it.label}</div>
            <div className="text-[12.5px] text-[var(--text-tertiary)]">{it.sub}</div>
          </div>
          <span className={`shrink-0 text-[14px] font-medium ${it.free ? 'text-[var(--success-fg)]' : 'text-[var(--text-primary)]'}`}>{it.value}</span>
        </li>
      ))}
    </ul>
  );
}

function BalanceCard({ user, sceneCredits, photoCredits }: { user: SessionUser; sceneCredits: number; photoCredits: number }) {
  const c = user.credits;
  const videos = Math.floor(c.video / Math.max(1, sceneCredits));
  const photos = Math.floor(c.image / Math.max(1, photoCredits));
  const { config } = useSession();
  const linkVideos = useLinkVideoVisible() ? Math.floor(c.video / (config?.linkVideoCredits ?? 5)) : 0;
  const toPackages = () => document.getElementById('paket')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  return (
    <section className="grid overflow-hidden rounded-3xl border border-[var(--border-default)] bg-[var(--bg-surface)] md:grid-cols-[1.1fr_1fr]">
      <div className="flex flex-col p-6 md:p-7">
        <div className="flex items-center gap-2 text-[13px] text-[var(--text-secondary)]">
          <Coins size={16} /> Saldo kamu
        </div>
        <div className="mt-3 flex items-baseline gap-2">
          <span className="font-display text-[52px] font-medium leading-none tracking-tight text-[var(--text-primary)]">{c.balance}</span>
          <span className="text-[16px] text-[var(--text-secondary)]">kredit</span>
        </div>
        <div className="mt-2.5 text-[14px] text-[var(--text-secondary)]">
          {c.balance > 0 ? (
            <>
              Cukup untuk <b className="font-medium text-[var(--text-primary)]">{videos} video AI</b>
              {linkVideos > 0 && `, ${linkVideos} video dari link,`} atau {photos} foto produk
            </>
          ) : (
            'Kreditmu habis. Tambah kredit untuk lanjut bikin video.'
          )}
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          {c.nextExpiry && c.expiringAmount > 0 && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--warning-soft)] px-3 py-1 text-[12.5px] text-[var(--warning-fg)]">
              <CalendarClock size={13} />
              {c.expiringAmount >= c.balance ? 'Berlaku' : `${c.expiringAmount} kredit berlaku`} sampai {formatDate(c.nextExpiry)}
            </span>
          )}
          {(c.memberVideo > 0 || c.memberImage > 0) && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--bg-subtle)] px-3 py-1 text-[12.5px] text-[var(--text-secondary)]">
              Termasuk bonus Member Area: {c.memberVideo + c.memberImage} kredit
            </span>
          )}
          {user.memberAreaBuyer && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--success-soft)] px-3 py-1 text-[12.5px] text-[var(--success-fg)]">
              <Store size={13} /> Pembeli Member Area
            </span>
          )}
        </div>
        <div className="mt-6 flex flex-wrap gap-2 md:mt-auto md:pt-6">
          {user.hasAccess && c.balance > 0 && (
            <Link
              to="/mulai"
              className="inline-flex h-10 items-center gap-2 rounded-full bg-[var(--brand-primary)] px-5 text-[14px] font-medium text-[var(--text-on-brand)] transition-colors hover:bg-[var(--brand-hover)]"
            >
              <Wand2 size={16} /> Bikin video
            </Link>
          )}
          <Button variant={c.balance > 0 ? 'secondary' : 'primary'} icon={<Plus size={16} />} onClick={toPackages}>
            Tambah kredit
          </Button>
        </div>
      </div>
      <div className="border-t border-[var(--border-soft)] p-5 md:border-l md:border-t-0 md:p-6">
        <div className="mb-1 px-1 text-[13px] text-[var(--text-secondary)]">Kredit dipakai untuk</div>
        <CreditGuide sceneCredits={sceneCredits} photoCredits={photoCredits} layout="list" />
      </div>
    </section>
  );
}

/** Ajakan cek bonus Member Area: dibuat ringkas karena hanya relevan untuk sebagian pengguna. */
function MemberBanner({
  bonusVideos,
  bonusImages,
  checking,
  message,
  onCheck,
}: {
  bonusVideos: number;
  bonusImages: number;
  checking: boolean;
  message: string | null;
  onCheck: () => void;
}) {
  return (
    <section className="rounded-2xl border border-[var(--border-default)] px-5 py-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <span className="hidden size-10 shrink-0 place-items-center rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)] sm:grid">
          <Store size={18} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-[14px] font-medium text-[var(--text-primary)]">Sudah beli UGC Marketing di Member Area akbaralatas.com?</div>
          <div className="mt-0.5 text-[13px] leading-relaxed text-[var(--text-secondary)]">
            Klaim bonus <b className="font-medium text-[var(--text-primary)]">{bonusVideos} video + {bonusImages} gambar gratis</b>. Pakai email yang sama dengan saat membeli.
          </div>
        </div>
        <Button variant="secondary" size="sm" loading={checking} icon={<RefreshCw size={14} />} onClick={onCheck}>
          Cek pembelian saya
        </Button>
      </div>
      {message && <div className="mt-3 text-[13px] text-[var(--text-secondary)] sm:pl-[52px]">{message}</div>}
    </section>
  );
}

/** Pembelian yang sudah lunas, masing-masing dengan tautan invoice (bukti pembelian). */
function Purchases({ orders, packages }: { orders: Order[]; packages: Package[] }) {
  const paid = orders.filter((o) => o.status === 'paid' && o.invoiceUrl);
  if (paid.length === 0) return null;
  const name = (id: string) => packages.find((p) => p.id === id)?.name ?? id;
  return (
    <section>
      <h2 className="mb-3 text-[18px] font-medium text-[var(--text-primary)]">Riwayat pembelian</h2>
      <div className="divide-y divide-[var(--border-soft)] overflow-hidden rounded-2xl border border-[var(--border-default)] bg-[var(--bg-surface)]">
        {paid.map((o) => (
          <div key={o.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-[14px] sm:flex-nowrap">
            <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)]">
              <ReceiptText size={16} />
            </span>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[var(--text-primary)]">
                Paket {name(o.packageId)} · {o.credits} kredit
              </div>
              <div className="truncate text-[12.5px] text-[var(--text-tertiary)]">
                {new Date(o.paidAt ?? o.createdAt).toLocaleDateString('id-ID', { dateStyle: 'medium' })}
                {o.methodName ? ` · ${o.methodName}` : ''} · <span className="font-mono">{o.id}</span>
              </div>
            </div>
            <div className="shrink-0 font-medium tabular-nums text-[var(--text-primary)]">{formatRupiah(o.amountIdr)}</div>
            <a
              href={o.invoiceUrl ?? '#'}
              target="_blank"
              rel="noopener"
              className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-[var(--border-strong)] px-3.5 text-[13px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--state-hover)]"
            >
              Invoice
            </a>
          </div>
        ))}
      </div>
    </section>
  );
}

const HISTORY_ICON = { grant: Plus, spend: Clapperboard, refund: RotateCcw } as const;
const HISTORY_PREVIEW = 8;

function History({ items }: { items: HistoryItem[] }) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, HISTORY_PREVIEW);
  return (
    <section>
      <h2 className="mb-3 text-[18px] font-medium text-[var(--text-primary)]">Riwayat kredit</h2>
      <div className="divide-y divide-[var(--border-soft)] overflow-hidden rounded-2xl border border-[var(--border-default)] bg-[var(--bg-surface)]">
        {shown.map((h) => {
          const Icon = HISTORY_ICON[h.reason] ?? Coins;
          const plus = h.delta > 0;
          return (
            <div key={h.id} className="flex items-center gap-3 px-4 py-3 text-[14px]">
              <span
                className={`grid size-9 shrink-0 place-items-center rounded-full ${
                  plus ? 'bg-[var(--success-soft)] text-[var(--success-fg)]' : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)]'
                }`}
              >
                <Icon size={16} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[var(--text-primary)]">
                  {h.note || (h.reason === 'spend' ? 'Generate' : h.reason === 'refund' ? 'Kredit dikembalikan' : 'Kredit masuk')}
                </div>
                <div className="text-[12.5px] text-[var(--text-tertiary)]">{new Date(h.at).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })}</div>
              </div>
              <div className={`shrink-0 font-medium tabular-nums ${plus ? 'text-[var(--success-fg)]' : 'text-[var(--text-secondary)]'}`}>{plus ? `+${h.delta}` : h.delta}</div>
            </div>
          );
        })}
      </div>
      {items.length > HISTORY_PREVIEW && (
        <button
          type="button"
          onClick={() => setAll((v) => !v)}
          className="mt-3 inline-flex items-center gap-1 text-[13px] font-medium text-[var(--accent-fg)] hover:underline"
        >
          {all ? 'Tampilkan lebih sedikit' : `Tampilkan semua (${items.length})`}
          <ChevronDown size={15} className={all ? 'rotate-180' : ''} />
        </button>
      )}
    </section>
  );
}

export function KreditPage() {
  const { user, config, refresh, logout } = useSession();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [picking, setPicking] = useState<Package | null>(null);
  const [pickError, setPickError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<HistoryItem[] | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [checking, setChecking] = useState(false);
  const [checkMsg, setCheckMsg] = useState<string | null>(null);
  const orderId = params.get('order');
  const packages: Package[] = config?.packages ?? DEFAULT_PACKAGES;

  const loadHistory = useCallback(() => {
    apiFetch<{ history: HistoryItem[] }>('/credits')
      .then((d) => setHistory(d.history))
      .catch(() => setHistory([]));
  }, []);
  useEffect(loadHistory, [loadHistory]);
  const loadOrders = useCallback(() => {
    apiFetch<{ orders: Order[] }>('/orders')
      .then((d) => setOrders(d.orders))
      .catch(() => setOrders([]));
  }, []);
  useEffect(loadOrders, [loadOrders]);

  const onPaid = useCallback(() => {
    void refresh();
    loadHistory();
    loadOrders();
  }, [refresh, loadHistory, loadOrders]);

  if (!user) return null;

  const pending = readPendingVideo();
  const methods = config?.paymentMethods ?? DEFAULT_PAYMENT_METHODS;
  const sceneCredits = config?.sceneCredits ?? 1;
  const photoCredits = config?.photoCredits ?? 1;
  // Pengguna baru tanpa paket & tanpa saldo lebih butuh penjelasan cara kerja daripada angka 0.
  const showBalance = user.hasAccess || user.credits.balance > 0;

  const buy = (pkg: Package) => {
    setError(null);
    setPickError(null);
    setPicking(pkg);
    trackMeta('InitiateCheckout', { value: pkg.priceIdr, currency: 'IDR', content_ids: [pkg.id], content_type: 'product', num_items: 1 });
  };

  const pay = async (method: string, phone?: string) => {
    if (!picking) return;
    setBusyId(method);
    setPickError(null);
    try {
      const d = await apiFetch<{ orderId: string; dev?: boolean }>('/orders', {
        method: 'POST',
        body: JSON.stringify({ packageId: picking.id, method, phone }),
      });
      trackMeta(
        'AddPaymentInfo',
        { value: picking.priceIdr, currency: 'IDR', content_ids: [picking.id], content_type: 'product', payment_method: method },
        `pay-${d.orderId}`
      );
      setPicking(null);
      setParams(d.dev ? { order: d.orderId, dev: '1' } : { order: d.orderId });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setPickError(err instanceof ApiError ? err.message : 'Gagal membuat pembayaran. Coba lagi atau pilih metode lain.');
    } finally {
      setBusyId(null);
    }
  };

  const memberCheck = async () => {
    setChecking(true);
    setCheckMsg(null);
    try {
      const d = await apiFetch<{ user: SessionUser }>('/me/member-check', { method: 'POST' });
      await refresh();
      setCheckMsg(
        d.user.memberAreaBuyer
          ? `Pembelian di Member Area ditemukan. Jatah ${config?.memberBonusVideos ?? 5} video + ${config?.memberBonusImages ?? 5} gambar gratis sudah masuk!`
          : `Belum ada pembelian UGC Marketing di Member Area dengan email ${user.email}.`
      );
    } catch (err) {
      setCheckMsg(err instanceof ApiError ? err.message : 'Gagal mengecek. Coba lagi.');
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="min-h-dvh bg-[var(--bg-canvas)]">
      <header className="sticky top-0 z-10 border-b border-[var(--border-soft)] bg-[var(--bg-canvas)]/90 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between gap-3 px-4">
          <Link to={user.hasAccess ? '/mulai' : '/'} className="flex items-center gap-2.5 text-[15px] font-medium">
            <StudioFlowLogo size={28} /> Video Jualan
          </Link>
          <div className="flex items-center gap-2">
            {user.hasAccess && (
              <Link to="/mulai" className="hidden h-9 items-center gap-1.5 rounded-full px-4 text-[14px] text-[var(--text-secondary)] hover:bg-[var(--state-hover)] sm:inline-flex">
                Buka alat <ArrowRight size={15} />
              </Link>
            )}
            <NotificationBell />
            <button
              type="button"
              onClick={async () => {
                await logout();
                navigate('/');
              }}
              className="inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-[13.5px] text-[var(--text-secondary)] hover:bg-[var(--state-hover)]"
            >
              <LogOut size={15} /> Keluar
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-8 px-4 py-8">
        <div>
          <h1 className="font-display text-[28px] font-medium text-[var(--text-primary)]">
            {user.hasAccess ? 'Kredit' : `Halo${user.name ? `, ${user.name.split(' ')[0]}` : ''}! Pilih paket untuk mulai`}
          </h1>
          <p className="mt-1 text-[14.5px] text-[var(--text-secondary)]">
            {user.hasAccess
              ? 'Cek saldo, tambah kredit, dan lihat pemakaianmu di sini.'
              : 'Paket apa pun membuka semua fitur. Kredit dipakai untuk generate video & foto, sedangkan naskah & prompt gratis tanpa batas.'}
          </p>
        </div>

        {orderId && (
          <OrderStatus
            key={orderId}
            orderId={orderId}
            dev={params.get('dev') === '1'}
            onPaid={onPaid}
            onChangeMethod={(packageId) => {
              const pkg = packages.find((p) => p.id === packageId);
              if (pkg) buy(pkg);
            }}
          />
        )}
        {picking && (
          <MethodPicker pkg={picking} methods={methods} busy={busyId} error={pickError} onPick={pay} onClose={() => setPicking(null)} />
        )}
        {pending && (
          <Notice
            kind="info"
            title={pending.includes('link=') ? 'Link produkmu sudah disimpan' : 'Satu langkah lagi sebelum unggah foto'}
            action={
              user.hasAccess && (
                <Button size="sm" onClick={() => navigate(pending)}>
                  Lanjut bikin video
                </Button>
              )
            }
          >
            {user.hasAccess ? 'Paketmu sudah aktif, videonya bisa dilanjutkan sekarang.' : 'Pilih paket di bawah. Setelah pembayaran masuk, videonya bisa langsung dilanjutkan.'}
          </Notice>
        )}
        {params.get('locked') === '1' && !user.hasAccess && !pending && (
          <Notice kind="info" title="Fitur ini butuh paket">
            Pilih salah satu paket di bawah untuk membuka pembuat prompt dan generate video.
          </Notice>
        )}
        {error && <Notice kind="danger">{error}</Notice>}

        {showBalance ? (
          <BalanceCard user={user} sceneCredits={sceneCredits} photoCredits={photoCredits} />
        ) : (
          <section>
            <h2 className="mb-3 text-[15px] font-medium text-[var(--text-primary)]">Cara kerja kredit</h2>
            <CreditGuide sceneCredits={sceneCredits} photoCredits={photoCredits} layout="grid" />
          </section>
        )}

        {!user.memberAreaBuyer && (
          <MemberBanner
            bonusVideos={config?.memberBonusVideos ?? 5}
            bonusImages={config?.memberBonusImages ?? 5}
            checking={checking}
            message={checkMsg}
            onCheck={memberCheck}
          />
        )}

        <section id="paket" className="scroll-mt-24">
          <div className="mb-4">
            <h2 className="text-[20px] font-medium text-[var(--text-primary)]">{user.hasAccess ? 'Tambah kredit' : 'Pilih paket'}</h2>
            <p className="mt-1 text-[13.5px] text-[var(--text-secondary)]">
              Sekali bayar, bukan langganan otomatis. Kredit masuk otomatis setelah lunas dan bisa beli lagi kapan saja.
            </p>
          </div>
          {config && !config.paymentsEnabled ? (
            <Notice kind="warning">Pembayaran sedang disiapkan. Coba lagi nanti atau hubungi admin.</Notice>
          ) : (
            <PricingCards packages={packages} onSelect={buy} busyId={null} sceneCredits={sceneCredits} photoCredits={photoCredits} />
          )}
          <div className="mt-4">
            <PaymentMethods methods={methods} />
          </div>
        </section>

        <AffiliateBanner />

        <Purchases orders={orders} packages={packages} />

        {history && history.length > 0 && <History items={history} />}
      </main>
    </div>
  );
}
