// Akun & sesi di browser. Sengaja TIDAK mengimpor kode alat (director, template), supaya halaman masuk,
// daftar, dan kredit tetap ringan dan bisa dibuka pengguna yang belum membeli paket.
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { trackMeta } from '@/lib/metaPixel';

export const API_BASE = (import.meta.env.VITE_API_BASE || '/api').replace(/\/+$/, '');

export interface Package {
  id: string;
  name: string;
  credits: number;
  priceIdr: number;
  days: number;
  highlight: boolean;
  tagline: string;
}

export interface PublicConfig {
  packages: Package[];
  /** Bonus sekali untuk pembeli Member Area: jumlah klip video dan gambar (dihitung terpisah). */
  memberBonusVideos: number;
  memberBonusImages: number;
  sceneCredits: number;
  photoCredits: number;
  freeAssetImagesPerDay: number;
  googleEnabled: boolean;
  paymentsEnabled: boolean;
  devPayments: boolean;
  generateEnabled: boolean;
  /** Metode bayar Midtrans yang didukung (sama dengan Member Area), urut sesuai tampilan. */
  paymentMethods: PaymentMethod[];
  /** ID Meta Pixel aktif (diatur admin di /admin/iklan). */
  metaPixelIds?: string[];
  /** Video dari link produk sudah dibuka untuk umum. false = baru admin yang bisa mencoba. */
  linkVideoOpen?: boolean;
  /** Harga satu video dari link produk (kredit). */
  linkVideoCredits?: number;
  /** Komisi affiliate umum (%). null = program ditutup admin. */
  affiliateRatePct?: number | null;
}

export interface PaymentMethod {
  id: string;
  name: string;
  /** Metode lewat iPaymu (BCA): pembeli mengisi nomor WhatsApp sebelum kode bayar dibuat. */
  needsPhone?: boolean;
}

/** Cadangan bila server belum terjangkau: sama dengan bawaan server (BCA disembunyikan). */
export const DEFAULT_PAYMENT_METHODS: PaymentMethod[] = [
  { id: 'qris', name: 'QRIS' },
  { id: 'gopay', name: 'GoPay' },
  { id: 'bni', name: 'BNI Virtual Account' },
  { id: 'bri', name: 'BRI Virtual Account' },
  { id: 'mandiri', name: 'Mandiri Bill Payment' },
  { id: 'permata', name: 'Permata Virtual Account' },
  { id: 'cimb', name: 'CIMB Niaga Virtual Account' },
];

/** Cadangan bila server belum terjangkau (mis. saat landing page dibuka dari cache). */
export const DEFAULT_PACKAGES: Package[] = [
  { id: 'coba', name: 'Coba', credits: 60, priceIdr: 79000, days: 30, highlight: false, tagline: 'Cocok untuk mencoba' },
  { id: 'laris', name: 'Laris', credits: 150, priceIdr: 149000, days: 30, highlight: true, tagline: 'Paling banyak dipilih' },
  { id: 'juragan', name: 'Juragan', credits: 350, priceIdr: 299000, days: 30, highlight: false, tagline: 'Untuk jualan rutin tiap hari' },
];

/** Saldo kredit dari server. Semua kredit (paket maupun bonus Member Area) bisa dipakai untuk apa saja. */
export interface CreditInfo {
  /** Semua jatah yang masih bisa dipakai. */
  balance: number;
  /** Yang bisa dipakai untuk video (kredit paket + sisa klip video Member Area). */
  video: number;
  /** Yang bisa dipakai untuk gambar (kredit paket + sisa gambar Member Area). */
  image: number;
  memberVideo: number;
  memberImage: number;
  nextExpiry: string | null;
  expiringAmount: number;
}

export interface SessionUser {
  id: number;
  email: string;
  name: string;
  avatarUrl: string | null;
  memberAreaBuyer: boolean;
  hasPassword: boolean;
  hasAccess: boolean;
  isAdmin: boolean;
  credits: CreditInfo;
  unreadNotifications: number;
}

/** Halaman awal setelah login: admin ke dasbor admin, user dengan akses ke alat, sisanya ke halaman kredit. */
export function homePath(user: Pick<SessionUser, 'isAdmin' | 'hasAccess'>): string {
  if (user.isAdmin) return '/admin';
  return user.hasAccess ? '/mulai' : '/kredit';
}

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: string,
    public retryable = false
  ) {
    super(message);
  }
}

/** Panggil API kita. Error dari server selalu berisi pesan Bahasa Indonesia yang aman ditampilkan. */
export async function apiFetch<T = Record<string, unknown>>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      credentials: 'same-origin',
      ...init,
      headers: { 'content-type': 'application/json', ...(init.headers || {}) },
    });
  } catch {
    throw new ApiError('Koneksi terputus. Cek internet lalu coba lagi.', 0, undefined, true);
  }
  const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; code?: string; retryable?: boolean } & T;
  if (!res.ok || data.ok === false) {
    throw new ApiError(data.error || 'Terjadi kesalahan. Coba lagi.', res.status, data.code, Boolean(data.retryable));
  }
  return data;
}

export const formatRupiah = (n: number) => `Rp${n.toLocaleString('id-ID')}`;

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '';
  return new Date(iso).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });
}

interface SessionValue {
  user: SessionUser | null;
  /** true selama status login pertama kali dicek. */
  loading: boolean;
  config: PublicConfig | null;
  refresh: () => Promise<SessionUser | null>;
  setUser: (u: SessionUser | null) => void;
  setUnread: (n: number) => void;
  login: (email: string, password: string) => Promise<SessionUser>;
  register: (name: string, email: string, password: string) => Promise<SessionUser>;
  logout: () => Promise<void>;
}

const SessionContext = createContext<SessionValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [config, setConfig] = useState<PublicConfig | null>(null);

  const refresh = useCallback(async () => {
    try {
      const d = await apiFetch<{ user: SessionUser | null }>('/auth/me');
      setUser(d.user);
      return d.user;
    } catch {
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    apiFetch<PublicConfig>('/config').then(setConfig).catch(() => setConfig(null));
  }, [refresh]);

  // Saldo bisa berubah dari tab lain (generate/bayar): perbarui saat tab kembali aktif, paling sering tiap 30 detik.
  useEffect(() => {
    let last = Date.now();
    const onFocus = () => {
      if (document.visibilityState === 'visible' && Date.now() - last > 30_000) {
        last = Date.now();
        void refresh();
      }
    };
    document.addEventListener('visibilitychange', onFocus);
    return () => document.removeEventListener('visibilitychange', onFocus);
  }, [refresh]);

  const setUnread = useCallback((n: number) => setUser((u) => (u && u.unreadNotifications !== n ? { ...u, unreadNotifications: n } : u)), []);
  // Notifikasi baru: cek jumlahnya saja tiap menit selama tab terlihat (tab yang kembali aktif sudah memanggil /auth/me).
  const loggedIn = user !== null;
  useEffect(() => {
    if (!loggedIn) return;
    const id = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      apiFetch<{ unread: number }>('/notifications/unread')
        .then((d) => setUnread(d.unread))
        .catch(() => undefined);
    }, 60_000);
    return () => clearInterval(id);
  }, [loggedIn, setUnread]);

  const login = useCallback(async (email: string, password: string) => {
    const d = await apiFetch<{ user: SessionUser }>('/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) });
    setUser(d.user);
    return d.user;
  }, []);

  const register = useCallback(async (name: string, email: string, password: string) => {
    const d = await apiFetch<{ user: SessionUser }>('/auth/register', {
      method: 'POST',
      body: JSON.stringify({ name, email, password }),
    });
    trackMeta('CompleteRegistration', { content_name: 'email' });
    setUser(d.user);
    return d.user;
  }, []);

  const logout = useCallback(async () => {
    await apiFetch('/auth/logout', { method: 'POST' }).catch(() => undefined);
    setUser(null);
  }, []);

  const value = useMemo(
    () => ({ user, loading, config, refresh, setUser, setUnread, login, register, logout }),
    [user, loading, config, refresh, setUnread, login, register, logout]
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionValue {
  const v = useContext(SessionContext);
  if (!v) throw new Error('useSession harus dipakai di dalam SessionProvider');
  return v;
}

/** Perbarui saldo kredit di header tanpa memanggil /auth/me lagi. */
export function useCreditUpdater() {
  const { user, setUser } = useSession();
  return useCallback(
    (credits: CreditInfo | undefined) => {
      if (user && credits) setUser({ ...user, credits });
    },
    [user, setUser]
  );
}

/** Pesan untuk kode error di URL (?error=...) dari Google / Member Area. */
export function loginErrorMessage(code: string | null): string | null {
  switch (code) {
    case 'google_off':
      return 'Masuk dengan Google belum tersedia.';
    case 'google_cancel':
      return 'Masuk dengan Google dibatalkan.';
    case 'google_email':
      return 'Email Google kamu belum terverifikasi.';
    case 'google_state':
    case 'google_failed':
      return 'Masuk dengan Google gagal. Coba lagi.';
    case 'sso_invalid':
      return 'Tautan dari Member Area tidak valid atau sudah kedaluwarsa. Buka lagi dari Member Area.';
    case 'banned':
      return 'Akun kamu dinonaktifkan. Hubungi admin lewat WhatsApp kalau ini keliru.';
    case 'sso_used':
      return 'Tautan dari Member Area sudah dipakai. Buka lagi dari Member Area, atau masuk dengan email.';
    case 'sso_off':
      return 'Masuk dari Member Area belum tersedia.';
    default:
      return null;
  }
}
