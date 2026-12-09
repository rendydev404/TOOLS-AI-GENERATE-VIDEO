// Halaman Kredit: saldo, beli paket, status pembayaran, dan riwayat. (Nama gerbang pembayaran tidak ditampilkan ke pengguna.) Tidak memuat kode alat,
// jadi bisa dibuka pengguna yang belum punya akses (dari sinilah mereka membeli paket).
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowRight, Coins, LogOut, RefreshCw, Store } from 'lucide-react';
import { Button, Notice } from '@/components/ui/Primitives';
import { StudioFlowLogo } from '@/components/ui/StudioFlowLogos';
import { PricingCards } from '@/components/PricingCards';
import { MethodLogo, MethodPicker, PaymentInstructions, type OrderPayment } from '@/components/PaymentPanel';
import {
  apiFetch,
  ApiError,
  DEFAULT_PACKAGES,
  DEFAULT_PAYMENT_METHODS,
  formatDate,
  useSession,
  type Package,
  type PaymentMethod,
  type SessionUser,
} from '@/lib/session';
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
      <Notice kind="success" title="Pembayaran berhasil">
        {order.credits} kredit sudah masuk ke akunmu. Selamat bikin video!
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
    <div className="mt-4 flex flex-wrap items-center gap-2 text-[12.5px]">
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

function BalanceCard({ user }: { user: SessionUser }) {
  const c = user.credits;
  return (
    <div className="rounded-3xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-6">
      <div className="flex items-center gap-2 text-[13px] text-[var(--text-secondary)]">
        <Coins size={16} /> Saldo kredit
      </div>
      <div className="mt-2 font-display text-[40px] font-medium leading-none text-[var(--text-primary)]">{c.balance}</div>
      <div className="mt-2 text-[13.5px] text-[var(--text-secondary)]">
        Cukup untuk {c.balance} video AI atau {c.balance} foto produk
      </div>
      {(c.memberVideo > 0 || c.memberImage > 0) && (
        <div className="mt-1 text-[13px] text-[var(--text-secondary)]">
          Termasuk jatah Member Area: {c.memberVideo} video · {c.memberImage} gambar
        </div>
      )}
      {c.nextExpiry && c.expiringAmount > 0 && (
        <div className="mt-1 text-[13px] text-[var(--warning-fg)]">
          {c.expiringAmount} kredit berlaku sampai {formatDate(c.nextExpiry)}
        </div>
      )}
      {user.memberAreaBuyer && (
        <div className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-[var(--success-soft)] px-3 py-1 text-[12.5px] text-[var(--success-fg)]">
          <Store size={13} /> Pembeli Member Area
        </div>
      )}
    </div>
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

  const onPaid = useCallback(() => {
    void refresh();
    loadHistory();
  }, [refresh, loadHistory]);

  if (!user) return null;

  const methods = config?.paymentMethods ?? DEFAULT_PAYMENT_METHODS;

  const buy = (pkg: Package) => {
    setError(null);
    setPickError(null);
    setPicking(pkg);
    trackMeta('InitiateCheckout', { value: pkg.priceIdr, currency: 'IDR', content_ids: [pkg.id], content_type: 'product', num_items: 1 });
  };

  const pay = async (method: string) => {
    if (!picking) return;
    setBusyId(method);
    setPickError(null);
    try {
      const d = await apiFetch<{ orderId: string; dev?: boolean }>('/orders', {
        method: 'POST',
        body: JSON.stringify({ packageId: picking.id, method }),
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
          ? 'Pembelian di Member Area ditemukan. Jatah 5 video + 5 gambar gratis sudah masuk!'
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
            <StudioFlowLogo size={28} /> UGC Marketing
          </Link>
          <div className="flex items-center gap-2">
            {user.hasAccess && (
              <Link to="/buat" className="hidden h-9 items-center gap-1.5 rounded-full px-4 text-[14px] text-[var(--text-secondary)] hover:bg-[var(--state-hover)] sm:inline-flex">
                Buka alat <ArrowRight size={15} />
              </Link>
            )}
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
              ? 'Kredit dipakai untuk generate video langsung di aplikasi. Prompt & naskah tetap tanpa batas.'
              : 'Paket apa pun membuka semua fitur: prompt & naskah per adegan tanpa batas, plus kredit untuk generate video & foto.'}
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
        {params.get('locked') === '1' && !user.hasAccess && (
          <Notice kind="info" title="Fitur ini butuh paket">
            Pilih salah satu paket di bawah untuk membuka pembuat prompt dan generate video.
          </Notice>
        )}
        {error && <Notice kind="danger">{error}</Notice>}

        <div className="grid gap-4 md:grid-cols-[1fr_1.4fr]">
          <BalanceCard user={user} />
          {!user.memberAreaBuyer && (
            <div className="rounded-3xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-6">
              <div className="flex items-center gap-2 text-[15px] font-medium text-[var(--text-primary)]">
                <Store size={17} /> Sudah beli di Member Area?
              </div>
              <p className="mt-1.5 text-[14px] leading-relaxed text-[var(--text-secondary)]">
                Pembeli UGC Marketing di Member Area akbaralatas.com dapat <b className="font-medium text-[var(--text-primary)]">5 video + 5 gambar gratis</b>. Pastikan
                email akun ini sama dengan email saat membeli, lalu cek di sini.
              </p>
              <div className="mt-4 flex flex-wrap items-center gap-3">
                <Button variant="secondary" size="sm" loading={checking} icon={<RefreshCw size={14} />} onClick={memberCheck}>
                  Cek pembelian saya
                </Button>
                {checkMsg && <span className="text-[13px] text-[var(--text-secondary)]">{checkMsg}</span>}
              </div>
            </div>
          )}
        </div>

        <section>
          <h2 className="mb-4 text-[18px] font-medium text-[var(--text-primary)]">{user.hasAccess ? 'Tambah kredit' : 'Pilih paket'}</h2>
          {config && !config.paymentsEnabled ? (
            <Notice kind="warning">Pembayaran sedang disiapkan. Coba lagi nanti atau hubungi admin.</Notice>
          ) : (
            <PricingCards packages={packages} onSelect={buy} busyId={null} ctaLabel="Beli paket" />
          )}
          <PaymentMethods methods={methods} />
          <p className="mt-2 text-[12.5px] text-[var(--text-tertiary)]">
            Kredit masuk otomatis setelah lunas. Bukan langganan otomatis: beli lagi kapan saja.
          </p>
        </section>

        {history && history.length > 0 && (
          <section>
            <h2 className="mb-3 text-[18px] font-medium text-[var(--text-primary)]">Riwayat kredit</h2>
            <div className="divide-y divide-[var(--border-soft)] rounded-2xl border border-[var(--border-default)] bg-[var(--bg-surface)]">
              {history.map((h) => (
                <div key={h.id} className="flex items-center justify-between gap-3 px-4 py-3 text-[14px]">
                  <div className="min-w-0">
                    <div className="truncate text-[var(--text-primary)]">{h.note || (h.reason === 'spend' ? 'Generate' : 'Kredit')}</div>
                    <div className="text-[12.5px] text-[var(--text-tertiary)]">
                      {new Date(h.at).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })}
                    </div>
                  </div>
                  <div className={`shrink-0 font-medium ${h.delta > 0 ? 'text-[var(--success-fg)]' : 'text-[var(--text-secondary)]'}`}>
                    {h.delta > 0 ? `+${h.delta}` : h.delta}
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
