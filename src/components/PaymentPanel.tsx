// Tampilan bayar sendiri (Midtrans Core API + iPaymu Direct Payment untuk BCA), sama dengan Member Area akbaralatas.com:
// pembeli memilih metode di sini, lalu QRIS / nomor VA tampil di halaman Kredit tanpa pindah ke halaman gerbang.
import { useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, Check, Copy, ExternalLink, X } from 'lucide-react';
import { Button } from '@/components/ui/Primitives';
import { API_BASE, formatRupiah, type Package, type PaymentMethod } from '@/lib/session';

export interface OrderPayment {
  method: string;
  name: string;
  kind: 'qris' | 'ewallet' | 'va' | 'bill';
  vaNumber: string | null;
  billerCode: string | null;
  billKey: string | null;
  /** Path gambar QRIS di server kita (relatif terhadap API_BASE). */
  qrPath: string | null;
  /** GoPay: tautan yang membuka aplikasi Gojek/GoPay di HP. */
  deeplink?: string | null;
  expiry: string | null;
}

const EWALLET = new Set(['gopay']);
/** HP/tablet: tombol buka aplikasi didahulukan, QR tetap ada untuk dipindai dari HP lain. */
const isTouch = () => typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;

const QRIS_NOTE = 'GoPay, DANA, OVO, ShopeePay, LinkAja, dan semua m-banking';
const PHONE_KEY = 'ugc-wa';

/** Sama dengan server (ipaymu::normalize_phone): 08xx, 10–14 angka. Boleh diawali +62 / 62 / 8. */
export function normalizePhone(raw: string): string | null {
  const d = raw.replace(/\D/g, '');
  const local = d.startsWith('62') ? `0${d.slice(2)}` : d.startsWith('8') ? `0${d}` : d;
  return local.startsWith('08') && local.length >= 10 && local.length <= 14 ? local : null;
}

/** Logo resmi kanal bayar (sama dengan Member Area akbaralatas.com), di kotak putih supaya terbaca di tema gelap. */
export function MethodLogo({ id, name, size = 'md' }: { id: string; name: string; size?: 'sm' | 'md' }) {
  const box = size === 'sm' ? 'h-7 w-[60px] px-1.5' : 'h-10 w-[84px] px-2';
  return (
    <span className={`flex shrink-0 items-center justify-center rounded-lg bg-white ${box}`}>
      <img src={`${import.meta.env.BASE_URL}bayar/${id}.webp`} alt={name} loading="lazy" decoding="async" className="max-h-[70%] max-w-full object-contain" />
    </span>
  );
}

/** Popup pilih metode bayar setelah memilih paket. */
export function MethodPicker({
  pkg,
  methods,
  busy,
  error,
  onPick,
  onClose,
}: {
  pkg: Package;
  methods: PaymentMethod[];
  busy: string | null;
  error: string | null;
  onPick: (method: string, phone?: string) => void;
  onClose: () => void;
}) {
  // Metode yang butuh nomor WhatsApp (BCA lewat iPaymu): tampilkan isian nomor dulu sebelum kode bayar dibuat.
  const [phoneFor, setPhoneFor] = useState<PaymentMethod | null>(null);
  const [phone, setPhone] = useState(() => localStorage.getItem(PHONE_KEY) ?? '');
  const [phoneError, setPhoneError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || busy) return;
      if (phoneFor) setPhoneFor(null);
      else onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, onClose, phoneFor]);

  const choose = (m: PaymentMethod) => {
    if (m.needsPhone) {
      setPhoneError(null);
      setPhoneFor(m);
    } else onPick(m.id);
  };
  const submitPhone = (e: FormEvent) => {
    e.preventDefault();
    if (!phoneFor) return;
    const clean = normalizePhone(phone);
    if (!clean) {
      setPhoneError('Nomor belum benar. Contoh: 0812 3456 7890');
      return;
    }
    localStorage.setItem(PHONE_KEY, clean);
    onPick(phoneFor.id, clean);
  };

  const qris = methods.filter((m) => m.id === 'qris');
  const wallets = methods.filter((m) => EWALLET.has(m.id));
  const banks = methods.filter((m) => m.id !== 'qris' && !EWALLET.has(m.id));
  const row = (m: PaymentMethod) => (
    <button
      key={m.id}
      type="button"
      disabled={Boolean(busy)}
      onClick={() => choose(m)}
      className="flex w-full items-center gap-3 rounded-2xl border border-[var(--border-default)] bg-[var(--bg-surface)] px-4 py-3 text-left transition-colors hover:border-[var(--accent-fg)] hover:bg-[var(--state-hover)] disabled:cursor-not-allowed disabled:opacity-50"
    >
      <MethodLogo id={m.id} name={m.name} />
      <span className="min-w-0 flex-1">
        <span className="block text-[14.5px] font-medium text-[var(--text-primary)]">{m.name}</span>
        {m.id === 'qris' && <span className="block text-[12.5px] text-[var(--text-secondary)]">{QRIS_NOTE}</span>}
        {m.id === 'gopay' && <span className="block text-[12.5px] text-[var(--text-secondary)]">Langsung buka aplikasi Gojek / GoPay</span>}
      </span>
      {busy === m.id && <span className="text-[12.5px] text-[var(--text-secondary)]">Membuat…</span>}
    </button>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-0 sm:items-center sm:p-4" onClick={() => !busy && onClose()}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="pilih-metode"
        className="max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-t-3xl border border-[var(--border-default)] bg-[var(--bg-canvas)] p-5 sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="pilih-metode" className="text-[18px] font-medium text-[var(--text-primary)]">
              Pilih metode pembayaran
            </h2>
            <p className="mt-0.5 text-[13.5px] text-[var(--text-secondary)]">
              Paket {pkg.name} · {pkg.credits} kredit · <b className="font-medium text-[var(--text-primary)]">{formatRupiah(pkg.priceIdr)}</b>
            </p>
          </div>
          <button
            type="button"
            aria-label="Tutup"
            disabled={Boolean(busy)}
            onClick={onClose}
            className="rounded-full p-1.5 text-[var(--text-secondary)] hover:bg-[var(--state-hover)]"
          >
            <X size={18} />
          </button>
        </div>
        {error && <p className="mt-3 rounded-xl bg-[var(--danger-soft,rgba(242,139,130,0.12))] px-3 py-2 text-[13px] text-[var(--danger-fg)]">{error}</p>}
        {phoneFor ? (
          <form onSubmit={submitPhone} className="mt-4" noValidate>
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={() => setPhoneFor(null)}
              className="mb-3 inline-flex items-center gap-1.5 text-[13px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-50"
            >
              <ArrowLeft size={15} /> Metode lain
            </button>
            <div className="flex items-center gap-3 rounded-2xl border border-[var(--border-default)] bg-[var(--bg-surface)] px-4 py-3">
              <MethodLogo id={phoneFor.id} name={phoneFor.name} />
              <span className="text-[14.5px] font-medium text-[var(--text-primary)]">{phoneFor.name}</span>
            </div>
            <label className="mt-4 block">
              <span className="mb-1.5 block text-[13px] font-medium text-[var(--text-secondary)]">Nomor WhatsApp</span>
              <input
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                autoFocus
                value={phone}
                onChange={(e) => {
                  setPhone(e.target.value);
                  setPhoneError(null);
                }}
                placeholder="0812 3456 7890"
                aria-invalid={Boolean(phoneError)}
                className={`h-11 w-full rounded-xl border bg-[var(--bg-subtle)] px-3.5 text-[15px] text-[var(--text-primary)] outline-none transition-colors placeholder:text-[var(--text-tertiary)] focus:border-[var(--accent-fg)] ${
                  phoneError ? 'border-[var(--danger-fg)]' : 'border-[var(--border-default)]'
                }`}
              />
            </label>
            <p className={`mt-1.5 text-[12.5px] ${phoneError ? 'text-[var(--danger-fg)]' : 'text-[var(--text-tertiary)]'}`}>
              {phoneError ?? 'Wajib untuk pembayaran BCA (syarat penyedia pembayaran). Nomormu hanya dipakai untuk transaksi ini.'}
            </p>
            <Button type="submit" fullWidth loading={busy === phoneFor.id} className="mt-4 h-11">
              {busy === phoneFor.id ? 'Membuat nomor VA…' : 'Buat nomor Virtual Account'}
            </Button>
          </form>
        ) : (
          <>
            {qris.length > 0 && (
              <>
                <div className="mb-2 mt-4 text-[12.5px] font-medium uppercase tracking-wide text-[var(--text-tertiary)]">Scan QR</div>
                <div className="space-y-2">{qris.map(row)}</div>
              </>
            )}
            {wallets.length > 0 && (
              <>
                <div className="mb-2 mt-4 text-[12.5px] font-medium uppercase tracking-wide text-[var(--text-tertiary)]">E-Wallet</div>
                <div className="space-y-2">{wallets.map(row)}</div>
              </>
            )}
            {banks.length > 0 && (
              <>
                <div className="mb-2 mt-4 text-[12.5px] font-medium uppercase tracking-wide text-[var(--text-tertiary)]">Transfer bank / Virtual Account</div>
                <div className="space-y-2">{banks.map(row)}</div>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function CopyRow({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-center justify-between gap-3 rounded-2xl border border-[var(--border-default)] bg-[var(--bg-canvas)] px-4 py-3">
      <div className="min-w-0">
        <div className="text-[12.5px] text-[var(--text-secondary)]">{label}</div>
        {/* Nomor panjang dikelompokkan per 4 angka supaya mudah diketik; yang disalin tetap tanpa spasi. */}
        <div className="font-mono text-[18px] font-medium tracking-wide text-[var(--text-primary)] sm:text-[20px]">
          {value.length >= 10 ? value.replace(/(.{4})(?=.)/g, '$1 ') : value}
        </div>
      </div>
      <Button
        variant="secondary"
        size="sm"
        icon={copied ? <Check size={14} /> : <Copy size={14} />}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          } catch {
            /* clipboard ditolak: pengguna tetap bisa menyalin manual */
          }
        }}
      >
        {copied ? 'Tersalin' : 'Salin'}
      </Button>
    </div>
  );
}

function formatDeadline(iso: string): string {
  return new Date(iso).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
}

/** Instruksi bayar: QRIS (gambar QR), Virtual Account (nomor), atau Mandiri Bill Payment (2 kode). */
export function PaymentInstructions({ payment, amountIdr }: { payment: OrderPayment; amountIdr: number }) {
  const [qrFailed, setQrFailed] = useState(false);
  useEffect(() => setQrFailed(false), [payment.qrPath]);

  const touch = isTouch();
  const steps =
    payment.kind === 'ewallet'
      ? payment.deeplink && touch
        ? ['Ketuk "Bayar di aplikasi GoPay" di atas.', 'Aplikasi Gojek / GoPay terbuka, cek nominalnya.', 'Masukkan PIN untuk membayar, lalu kembali ke halaman ini.']
        : ['Buka aplikasi Gojek atau GoPay di HP.', 'Ketuk Bayar / Scan, lalu arahkan ke kode QR ini.', 'Cek nominal dan masukkan PIN.']
      : payment.kind === 'qris'
      ? ['Buka aplikasi e-wallet atau m-banking (GoPay, DANA, OVO, ShopeePay, BCA, dll).', 'Pilih Scan / Bayar, lalu arahkan ke kode QR.', 'Cek nominal dan konfirmasi pembayaran.']
      : payment.kind === 'bill'
        ? ["Buka Livin' by Mandiri atau ATM Mandiri, pilih Bayar > Multipayment.", 'Masukkan kode perusahaan, lalu kode pembayaran.', 'Cek nominal dan konfirmasi pembayaran.']
        : ['Buka m-banking atau ATM, pilih Transfer > Virtual Account.', 'Masukkan nomor Virtual Account di atas.', 'Cek nominal dan nama penerima, lalu konfirmasi.'];

  const amount = (
    <div>
      <div className="font-display text-[30px] font-medium leading-none text-[var(--text-primary)]">{formatRupiah(amountIdr)}</div>
      <div className="mt-1 text-[12.5px] text-[var(--text-secondary)]">Bayar tepat nominal ini</div>
    </div>
  );
  const deadline = payment.expiry && <div className="text-[13px] text-[var(--warning-fg)]">Bayar sebelum {formatDeadline(payment.expiry)} WIB</div>;
  const list = (
    <ol className="list-decimal space-y-1 pl-5 text-[13.5px] leading-relaxed text-[var(--text-secondary)]">
      {steps.map((s) => (
        <li key={s}>{s}</li>
      ))}
    </ol>
  );

  const appButton =
    payment.kind === 'ewallet' && payment.deeplink ? (
      <a
        href={payment.deeplink}
        className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-[var(--brand-primary)] px-5 text-[14.5px] font-medium text-[var(--text-on-brand)] transition-colors hover:bg-[var(--brand-hover)] sm:w-auto"
      >
        Bayar di aplikasi {payment.name} <ExternalLink size={15} />
      </a>
    ) : null;

  if ((payment.kind === 'qris' || payment.kind === 'ewallet') && payment.qrPath) {
    const wallet = payment.kind === 'ewallet';
    return (
      <div className="rounded-3xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-5">
        <div className="flex items-center gap-3">
          <MethodLogo id={wallet ? payment.method : 'qris'} name={wallet ? payment.name : 'QRIS'} size="sm" />
          <h3 className="text-[16px] font-medium text-[var(--text-primary)]">{wallet ? `Bayar pakai ${payment.name}` : 'Scan QRIS untuk membayar'}</h3>
        </div>
        {wallet && touch && appButton && <div className="mt-4">{appButton}</div>}
        <div className="mt-4 grid gap-5 sm:grid-cols-[auto_1fr] sm:items-center">
          <div className="mx-auto flex size-[232px] items-center justify-center rounded-2xl bg-white p-3">
            {qrFailed ? (
              <button type="button" className="text-center text-[13px] text-neutral-600 underline" onClick={() => setQrFailed(false)}>
                Kode QR belum siap. Ketuk untuk memuat ulang.
              </button>
            ) : (
              <img
                key={payment.qrPath}
                src={`${API_BASE}${payment.qrPath}`}
                alt={wallet ? `Kode QR ${payment.name}` : 'Kode QRIS'}
                width={208}
                height={208}
                className="size-[208px] object-contain"
                onError={() => setQrFailed(true)}
              />
            )}
          </div>
          <div className="space-y-3">
            {amount}
            {list}
            {deadline}
            {wallet && !touch && appButton && <p className="text-[12.5px] text-[var(--text-tertiary)]">Buka halaman ini di HP untuk langsung membuka aplikasi {payment.name}.</p>}
          </div>
        </div>
      </div>
    );
  }
  if (payment.kind === 'ewallet') {
    // Tanpa gambar QR (jarang): cukup tombol buka aplikasi.
    return (
      <div className="space-y-3 rounded-3xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-5">
        <div className="flex items-center gap-3">
          <MethodLogo id={payment.method} name={payment.name} size="sm" />
          <h3 className="text-[16px] font-medium text-[var(--text-primary)]">Bayar pakai {payment.name}</h3>
        </div>
        {amount}
        {appButton}
        {list}
        {deadline}
      </div>
    );
  }
  return (
    <div className="space-y-3 rounded-3xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-5">
      <div className="flex items-center gap-3">
        <MethodLogo id={payment.method} name={payment.name} size="sm" />
        <h3 className="text-[16px] font-medium text-[var(--text-primary)]">
          {payment.kind === 'bill' ? `Bayar lewat ${payment.name}` : `Transfer ke ${payment.name}`}
        </h3>
      </div>
      {amount}
      {payment.kind === 'bill' ? (
        <>
          {payment.billerCode && <CopyRow label="Kode perusahaan (Biller code)" value={payment.billerCode} />}
          {payment.billKey && <CopyRow label="Kode pembayaran (Bill key)" value={payment.billKey} />}
        </>
      ) : (
        payment.vaNumber && <CopyRow label="Nomor Virtual Account" value={payment.vaNumber} />
      )}
      {list}
      {deadline}
    </div>
  );
}
