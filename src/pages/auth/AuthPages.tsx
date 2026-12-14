// Halaman masuk, daftar, lupa password, dan buat password baru. Ringan: tidak memuat kode alat.
import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Eye, EyeOff, Mail } from 'lucide-react';
import { Button, Notice } from '@/components/ui/Primitives';
import { StudioFlowLogo } from '@/components/ui/StudioFlowLogos';
import { isVideoStart } from '@/lib/pendingVideo';
import { API_BASE, apiFetch, ApiError, homePath, loginErrorMessage, useSession } from '@/lib/session';

/** Hanya izinkan tujuan di dalam aplikasi ini (cegah open redirect). */
export function safeNext(raw: string | null, fallback = '/mulai'): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//')) return fallback;
  return raw;
}

/** Halaman izin aplikasi AI (ChatGPT/Claude) disajikan server, bukan SPA: harus dibuka dengan muat ulang penuh. */
function isOAuthNext(raw: string | null): raw is string {
  return Boolean(raw && raw.startsWith('/oauth/authorize'));
}

/** Tujuan yang boleh dibuka tanpa paket setelah masuk / daftar. */
function isOpenNext(raw: string | null): raw is string {
  return isOAuthNext(raw) || raw === '/affiliate';
}

function goTo(navigate: (to: string, opts: { replace: boolean }) => void, to: string) {
  if (isOAuthNext(to)) window.location.assign(to);
  else navigate(to, { replace: true });
}

export function AuthLayout({ title, subtitle, children, footer }: { title: string; subtitle?: string; children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col items-center bg-[var(--bg-canvas)] px-4 py-10 sm:py-16">
      <Link to="/" className="mb-8 flex items-center gap-2.5 text-[15px] font-medium text-[var(--text-primary)]">
        <StudioFlowLogo size={30} />
        Video Jualan
      </Link>
      <div className="w-full max-w-[400px] rounded-3xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-6 sm:p-8">
        <h1 className="font-display text-[24px] font-medium leading-tight text-[var(--text-primary)]">{title}</h1>
        {subtitle && <p className="mt-1.5 text-[14px] leading-relaxed text-[var(--text-secondary)]">{subtitle}</p>}
        <div className="mt-6">{children}</div>
      </div>
      {footer && <div className="mt-6 text-center text-[14px] text-[var(--text-secondary)]">{footer}</div>}
    </div>
  );
}

function Field({
  label,
  type = 'text',
  value,
  onChange,
  autoComplete,
  placeholder,
  autoFocus,
}: {
  label: string;
  type?: string;
  value: string;
  onChange: (v: string) => void;
  autoComplete?: string;
  placeholder?: string;
  autoFocus?: boolean;
}) {
  const [show, setShow] = useState(false);
  const isPassword = type === 'password';
  return (
    <label className="block">
      <span className="mb-1.5 block text-[13px] font-medium text-[var(--text-secondary)]">{label}</span>
      <span className="relative block">
        <input
          type={isPassword && show ? 'text' : type}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoComplete={autoComplete}
          placeholder={placeholder}
          autoFocus={autoFocus}
          required
          className="h-11 w-full rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)] px-3.5 text-[15px] text-[var(--text-primary)] outline-none transition-colors placeholder:text-[var(--text-tertiary)] focus:border-[var(--accent-fg)]"
        />
        {isPassword && (
          <button
            type="button"
            onClick={() => setShow((s) => !s)}
            aria-label={show ? 'Sembunyikan password' : 'Tampilkan password'}
            className="absolute right-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
          >
            {show ? <EyeOff size={17} /> : <Eye size={17} />}
          </button>
        )}
      </span>
    </label>
  );
}

function GoogleButton({ label }: { label: string }) {
  const { config } = useSession();
  const [params] = useSearchParams();
  if (!config?.googleEnabled) return null;
  const next = params.get('next');
  return (
    <>
      <a
        href={`${API_BASE}/auth/google${isOpenNext(next) ? `?next=${encodeURIComponent(next)}` : ''}`}
        className="flex h-11 w-full items-center justify-center gap-2.5 rounded-full border border-[var(--border-strong)] text-[14px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--state-hover)]"
      >
        <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
          <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
          <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
          <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
          <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
        </svg>
        {label}
      </a>
      <div className="my-5 flex items-center gap-3 text-[12px] text-[var(--text-tertiary)]">
        <span className="h-px flex-1 bg-[var(--border-default)]" />
        atau pakai email
        <span className="h-px flex-1 bg-[var(--border-default)]" />
      </div>
    </>
  );
}

export function MasukPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { login } = useSession();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(loginErrorMessage(params.get('error')));
  const rawNext = params.get('next');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const u = await login(email, password);
      // Tujuan dari ?next= tetap dihormati; tanpa itu, admin langsung ke dasbor admin.
      // Menghubungkan aplikasi AI: selalu kembali ke halaman izin, walau belum punya paket.
      goTo(navigate, rawNext && (u.hasAccess || isOpenNext(rawNext)) ? safeNext(rawNext) : homePath(u));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Gagal masuk. Coba lagi.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout
      title="Masuk"
      subtitle={isVideoStart(rawNext) ? 'Masuk dulu, lalu videonya dilanjutkan dari produk tadi.' : 'Lanjutkan bikin video iklan UGC kamu.'}
      footer={
        <>
          Belum punya akun?{' '}
          <Link to={`/daftar${params.get('next') ? `?next=${encodeURIComponent(safeNext(rawNext))}` : ''}`} className="font-medium text-[var(--accent-fg)] hover:underline">
            Daftar gratis
          </Link>
        </>
      }
    >
      {error && (
        <div className="mb-4">
          <Notice kind="danger">{error}</Notice>
        </div>
      )}
      <GoogleButton label="Masuk dengan Google" />
      <form onSubmit={submit} className="space-y-4">
        <Field label="Email" type="email" value={email} onChange={setEmail} autoComplete="email" placeholder="nama@email.com" autoFocus />
        <Field label="Password" type="password" value={password} onChange={setPassword} autoComplete="current-password" />
        <div className="flex justify-end">
          <Link to="/lupa-password" className="text-[13px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]">
            Lupa password?
          </Link>
        </div>
        <Button type="submit" size="lg" fullWidth loading={busy}>
          Masuk
        </Button>
      </form>
      <p className="mt-5 text-[12.5px] leading-relaxed text-[var(--text-tertiary)]">
        Beli lewat Member Area akbaralatas.com? Buka Video Jualan dari Member Area, otomatis masuk dan dapat 10 kredit gratis (bebas untuk video, foto, atau edit).
      </p>
    </AuthLayout>
  );
}

export function DaftarPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { register } = useSession();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const u = await register(name, email, password);
      const next = params.get('next');
      goTo(navigate, isOpenNext(next) ? next : u.hasAccess ? safeNext(next) : '/kredit?baru=1');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Gagal mendaftar. Coba lagi.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout
      title="Buat akun"
      subtitle={
        isVideoStart(params.get('next'))
          ? 'Daftar gratis dan pilih paket kredit, lalu videonya dilanjutkan dari produk tadi.'
          : 'Daftar gratis, lalu pilih paket kredit untuk mulai bikin prompt & video.'
      }
      footer={
        <>
          Sudah punya akun?{' '}
          <Link to={`/masuk${params.get('next') ? `?next=${encodeURIComponent(safeNext(params.get('next')))}` : ''}`} className="font-medium text-[var(--accent-fg)] hover:underline">
            Masuk
          </Link>
        </>
      }
    >
      {error && (
        <div className="mb-4">
          <Notice kind="danger">{error}</Notice>
        </div>
      )}
      <GoogleButton label="Daftar dengan Google" />
      <form onSubmit={submit} className="space-y-4">
        <Field label="Nama" value={name} onChange={setName} autoComplete="name" placeholder="Nama kamu" autoFocus />
        <Field label="Email" type="email" value={email} onChange={setEmail} autoComplete="email" placeholder="nama@email.com" />
        <Field label="Password (minimal 8 karakter)" type="password" value={password} onChange={setPassword} autoComplete="new-password" />
        <Button type="submit" size="lg" fullWidth loading={busy}>
          Daftar
        </Button>
      </form>
      <p className="mt-5 text-[12.5px] leading-relaxed text-[var(--text-tertiary)]">
        Sudah beli di Member Area akbaralatas.com? Pakai email yang sama, 10 kredit gratis langsung masuk ke akunmu (bebas untuk video, foto, atau edit).
      </p>
    </AuthLayout>
  );
}

export function LupaPasswordPage() {
  const [params] = useSearchParams();
  const [email, setEmail] = useState(params.get('email') ?? '');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  const [error, setError] = useState<{ message: string; notRegistered: boolean } | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const d = await apiFetch<{ message: string }>('/auth/forgot', { method: 'POST', body: JSON.stringify({ email }) });
      setSent(d.message);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? { message: err.message, notRegistered: err.code === 'not_registered' }
          : { message: 'Gagal mengirim. Coba lagi.', notRegistered: false }
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout
      title="Atur / lupa password"
      subtitle="Masukkan email akunmu. Kami kirim link untuk bikin atau ganti password, termasuk akun yang daftar lewat Google atau Member Area."
      footer={
        <Link to="/masuk" className="inline-flex items-center gap-1.5 hover:text-[var(--text-primary)]">
          <ArrowLeft size={15} /> Kembali ke halaman masuk
        </Link>
      }
    >
      {sent ? (
        <div className="space-y-4">
          <Notice kind="success" title="Cek email kamu">
            {sent}
          </Notice>
          <button
            type="button"
            onClick={() => setSent(null)}
            className="text-[13.5px] font-medium text-[var(--accent-fg)] hover:underline"
          >
            Salah email atau belum masuk? Kirim lagi
          </button>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          {error && (
            <Notice kind="danger">
              {error.message}
              {error.notRegistered && (
                <>
                  {' '}
                  <Link to="/daftar" className="font-medium text-[var(--text-primary)] underline">
                    Daftar sekarang
                  </Link>
                </>
              )}
            </Notice>
          )}
          <Field label="Email" type="email" value={email} onChange={setEmail} autoComplete="email" placeholder="email@contoh.com" autoFocus />
          <Button type="submit" size="lg" fullWidth loading={busy} icon={<Mail size={17} />}>
            Kirim link atur password
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { refresh } = useSession();
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; expired: boolean } | null>(null);
  const token = params.get('token') || '';

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password.length < 8) return setError({ message: 'Password minimal 8 karakter.', expired: false });
    if (password !== repeat) return setError({ message: 'Ulangi password belum sama.', expired: false });
    setBusy(true);
    try {
      await apiFetch('/auth/reset', { method: 'POST', body: JSON.stringify({ token, password }) });
      const u = await refresh();
      navigate(u ? homePath(u) : '/kredit', { replace: true });
    } catch (err) {
      setError(
        err instanceof ApiError
          ? { message: err.message, expired: err.code === 'invalid_token' }
          : { message: 'Gagal menyimpan password. Coba lagi.', expired: false }
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout title="Atur password" subtitle="Bikin password baru untuk akun Video Jualan kamu. Setelah disimpan, kamu langsung masuk.">
      <form onSubmit={submit} className="space-y-4">
        {error && (
          <Notice kind="danger">
            {error.message}
            {error.expired && (
              <>
                {' '}
                <Link to="/lupa-password" className="font-medium text-[var(--text-primary)] underline">
                  Minta link baru
                </Link>
              </>
            )}
          </Notice>
        )}
        {!token && (
          <Notice kind="warning">
            Link tidak lengkap. Buka lagi link dari email kamu, atau{' '}
            <Link to="/lupa-password" className="font-medium underline">
              minta link baru
            </Link>
            .
          </Notice>
        )}
        <Field label="Password baru (minimal 8 karakter)" type="password" value={password} onChange={setPassword} autoComplete="new-password" autoFocus />
        <Field label="Ulangi password" type="password" value={repeat} onChange={setRepeat} autoComplete="new-password" />
        <Button type="submit" size="lg" fullWidth loading={busy} disabled={!token}>
          Simpan &amp; masuk
        </Button>
      </form>
    </AuthLayout>
  );
}
