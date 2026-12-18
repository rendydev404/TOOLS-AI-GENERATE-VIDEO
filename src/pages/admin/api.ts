// Tipe & pemanggil API dashboard admin. Semua angka sudah dihitung server (agregat di database).
import { API_BASE, apiFetch, type Package } from '@/lib/session';

export interface SeriesPoint {
  date: string;
  orders: number;
  revenue: number;
  fees: number;
  signups: number;
  videos: number;
  images: number;
  failed: number;
  aiCostIdr: number;
  affiliateIdr: number;
}

export interface Overview {
  days: number;
  generatedAt: string;
  kpi: {
    revenue: number;
    revenuePrev: number;
    orders: number;
    ordersPrev: number;
    signups: number;
    signupsPrev: number;
    videos: number;
    videosPrev: number;
    images: number;
    failedJobs: number;
    feesIdr: number;
    aiCostIdr: number;
    affiliateIdr: number;
    profitIdr: number;
    marginPct: number;
    activeUsers: number;
    newBuyers: number;
  };
  totals: {
    users: number;
    banned: number;
    buyers: number;
    memberAreaBuyers: number;
    conversionPct: number;
    outstandingCredits: number;
    outstandingCostIdr: number;
    pendingOrders: number;
    stuckJobs: number;
  };
  series: SeriesPoint[];
  packages: { packageId: string; orders: number; revenue: number }[];
  methods: { method: string | null; orders: number; revenue: number }[];
  engines: { engine: string; done: number; failed: number }[];
  nexabot: { credits: number; idr: number; videosLeft: number } | null;
}

export interface UserLookup {
  id: number;
  email: string;
  name: string;
  avatarUrl: string | null;
  /** Jumlah generate pengguna ini. */
  jobs: number;
}

export interface AdminUserRow {
  id: number;
  email: string;
  name: string;
  isAdmin: boolean;
  memberAreaBuyer: boolean;
  bannedAt: string | null;
  bannedReason: string | null;
  createdAt: string;
  hasPassword: boolean;
  credits: number;
  paidOrders: number;
  revenue: number;
  lastSeen: string | null;
}

export interface UserDetail {
  user: AdminUserRow;
  orders: { id: string; packageId: string; credits: number; amountIdr: number; status: string; method: string | null; createdAt: string }[];
  ledger: { delta: number; reason: string; note: string; at: string }[];
  usage: { videos: number; images: number; failed: number };
}

export interface AdminOrder {
  id: string;
  userId: number;
  email: string;
  packageId: string;
  credits: number;
  amountIdr: number;
  status: 'pending' | 'paid' | 'expired' | 'failed' | 'cancelled';
  method: string | null;
  paymentType: string | null;
  paidAt: string | null;
  createdAt: string;
}

export interface PricingSettings {
  nexabotIdrPerCredit: number;
  costOmni: number;
  costVeo: number;
  costImage: number;
  costImageFast: number;
  qrisFeePct: number;
  vaFeeIdr: number;
  veoSharePct: number;
  assetImagesPerVideo: number;
  scenesPerVideo: number;
}

export interface MetaPixel {
  id: string;
  name: string;
  active: boolean;
}

export interface AiEngineSettings {
  mode: 'nexabot' | 'josji' | 'hybrid';
  primary: 'nexabot' | 'josji';
  josjiModel: 'weavy_kling_26_std' | 'weavy_kling_26_pro' | 'weavy_kling_30_std' | 'weavy_kling_30_pro';
  defaultMotionVideoUrl: string;
  characterOrientation: 'video' | 'image';
  keepOriginalSound: boolean;
  /** Motion Control boleh memakai SnapGen Omni sebagai cadangan (±Rp4.500 per video). */
  motionSnapgenBackup: boolean;
}

export interface AiEngineStatusResponse {
  settings: AiEngineSettings;
  defaults: AiEngineSettings;
  providers: {
    nexabotConfigured: boolean;
    snapgenConfigured: boolean;
    josji: {
      configured: boolean;
      online: boolean;
      accountsCount?: number;
      activeAccounts?: number;
      totalCredits?: number;
    };
  };
}

export interface JosjiAccount {
  id: string;
  label: string;
  credits: number;
  reserved_credits: number;
  available_credits: number;
  enabled: number;
  status: string;
  allowed_models: string;
  last_error: string | null;
  last_checked_at: string | null;
  token_masked: string;
}

export interface TrackingSettings {
  metaPixels: MetaPixel[];
}

/** Terima ID polos atau kode pixel yang ditempel utuh (fbq('init', '123…') / ?id=123…). */
export function extractPixelId(text: string): string {
  const m = text.match(/fbq\(\s*['"]init['"]\s*,\s*['"]?(\d{5,20})/) || text.match(/[?&]id=(\d{5,20})/);
  if (m) return m[1];
  return text.replace(/\D/g, '').slice(0, 20);
}

export interface AdminPackage extends Package {
  active: boolean;
  sort: number;
}

export interface AuditItem {
  id: number;
  admin: string | null;
  action: string;
  target: string;
  detail: Record<string, unknown>;
  at: string;
}

export interface AdminJob {
  id: number;
  userId: number;
  email: string;
  name: string;
  kind: 'video' | 'image';
  /** video: 'scene'; gambar: 'asset' (bahan video) atau 'photo' (foto produk). */
  purpose: string;
  engine: string;
  credits: number;
  state: 'queued' | 'processing' | 'done' | 'failed';
  error: string | null;
  refunded: boolean;
  /** null = dibuat sebelum prompt mulai dicatat. */
  prompt: string | null;
  params: { mode?: string; aspect?: string; durationS?: number; resolution?: number; refs?: number } | null;
  resultUrl: string | null;
  createdAt: string;
  finishedAt: string | null;
  expiresAt: string | null;
  /** Video selesai dan file bisa diputar (salinan di server atau masih ada di layanan AI). */
  playable: boolean;
  /** Ada salinan file di server (disimpan 72 jam). */
  stored: boolean;
  storedUntil: string | null;
}

export interface JobsFilter {
  user?: number;
  kind?: string;
  state?: string;
  q?: string;
  page?: number;
  limit?: number;
}

export interface AffiliateSettings {
  enabled: boolean;
  ratePct: number;
  firstOrderOnly: boolean;
  cookieDays: number;
  holdDays: number;
  minPayoutIdr: number;
}

export interface AffiliateSummary {
  settings: AffiliateSettings;
  totals: {
    affiliates: number;
    signups: number;
    orders: number;
    salesIdr: number;
    commissionIdr: number;
    unpaidIdr: number;
    requestedCount: number;
    requestedIdr: number;
  };
}

export interface AdminAffiliate {
  id: number;
  email: string;
  name: string;
  code: string;
  link: string;
  /** null = ikut komisi umum. */
  ratePct: number | null;
  active: boolean;
  banned: boolean;
  clicks: number;
  createdAt: string;
  signups: number;
  buyers: number;
  salesIdr: number;
  commissionIdr: number;
  unpaidIdr: number;
}

export interface AdminCommission {
  id: number;
  orderId: string;
  amountIdr: number;
  ratePct: number;
  orderAmountIdr: number;
  affiliate: string;
  buyer: string;
  status: 'hold' | 'available' | 'requested' | 'paid' | 'void';
  voidReason: string;
  createdAt: string;
}

export interface AdminPayout {
  id: number;
  email: string;
  name: string;
  amountIdr: number;
  status: 'requested' | 'paid' | 'rejected';
  bankName: string;
  bankAccount: string;
  bankHolder: string;
  note: string;
  createdAt: string;
  processedAt: string | null;
}

export interface Paged<T> {
  total: number;
  page: number;
  pageSize: number;
  items: T[];
}

const qs = (o: Record<string, string | number | undefined>) =>
  new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined && v !== '') as [string, string][]).toString();

export const adminApi = {
  overview: (days: number) => apiFetch<Overview>(`/admin/overview?days=${days}`),
  users: async (p: { q?: string; status?: string; page?: number }): Promise<Paged<AdminUserRow>> => {
    const d = await apiFetch<{ users: AdminUserRow[]; total: number; page: number; pageSize: number }>(`/admin/users?${qs(p)}`);
    return { items: d.users, total: d.total, page: d.page, pageSize: d.pageSize };
  },
  user: (id: number) => apiFetch<UserDetail>(`/admin/users/${id}`),
  /** Pemilih pengguna: ringan, maksimal `limit` hasil. Tanpa q = pengguna yang baru generate. */
  lookupUsers: (p: { q?: string; id?: number; limit?: number }, signal?: AbortSignal) =>
    apiFetch<{ users: UserLookup[] }>(`/admin/users/lookup?${qs(p)}`, { signal }).then((d) => d.users),
  createUser: (body: { email: string; name: string; password?: string; isAdmin: boolean; credits: number; days?: number | null }) =>
    apiFetch<{ user: AdminUserRow }>('/admin/users', { method: 'POST', body: JSON.stringify(body) }),
  updateUser: (id: number, body: Partial<{ name: string; email: string; isAdmin: boolean; memberAreaBuyer: boolean; password: string }>) =>
    apiFetch<{ user: AdminUserRow }>(`/admin/users/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteUser: (id: number) => apiFetch(`/admin/users/${id}`, { method: 'DELETE' }),
  ban: (id: number, reason: string) => apiFetch<{ user: AdminUserRow }>(`/admin/users/${id}/ban`, { method: 'POST', body: JSON.stringify({ reason }) }),
  unban: (id: number) => apiFetch<{ user: AdminUserRow }>(`/admin/users/${id}/unban`, { method: 'POST', body: '{}' }),
  credits: (id: number, amount: number, note: string, days: number | null) =>
    apiFetch<{ user: AdminUserRow }>(`/admin/users/${id}/credits`, { method: 'POST', body: JSON.stringify({ amount, note, days }) }),
  orders: async (p: { q?: string; status?: string; page?: number }): Promise<Paged<AdminOrder>> => {
    const d = await apiFetch<{ orders: AdminOrder[]; total: number; page: number; pageSize: number }>(`/admin/orders?${qs(p)}`);
    return { items: d.orders, total: d.total, page: d.page, pageSize: d.pageSize };
  },
  packages: () =>
    apiFetch<{ packages: AdminPackage[]; sold: { packageId: string; orders: number; revenue: number }[]; pricing: PricingSettings }>('/admin/packages'),
  savePackages: (packages: AdminPackage[]) => apiFetch<{ packages: AdminPackage[] }>('/admin/packages', { method: 'PUT', body: JSON.stringify({ packages }) }),
  pricing: () => apiFetch<{ pricing: PricingSettings; defaults: PricingSettings }>('/admin/pricing'),
  savePricing: (p: PricingSettings) => apiFetch<{ pricing: PricingSettings }>('/admin/pricing', { method: 'PUT', body: JSON.stringify(p) }),
  aiEngine: () => apiFetch<AiEngineStatusResponse>('/admin/ai-engine'),
  saveAiEngine: (s: AiEngineSettings) => apiFetch<{ settings: AiEngineSettings }>('/admin/ai-engine', { method: 'PUT', body: JSON.stringify(s) }),
  josjiAccounts: () => apiFetch<{ accounts: JosjiAccount[] }>('/admin/josji/accounts'),
  josjiBulkAdd: (tokens: string, allowedModels = 'ALL') =>
    apiFetch<{ added_count: number; updated_count?: number; ready_count: number; failed_count: number; accounts: JosjiAccount[] }>(
      '/admin/josji/accounts/bulk-add',
      { method: 'POST', body: JSON.stringify({ tokens, allowedModels }) }
    ),
  josjiCheckAccounts: (accountId?: string) =>
    apiFetch<{ accounts: JosjiAccount[] }>('/admin/josji/accounts/check', {
      method: 'POST',
      body: JSON.stringify(accountId ? { accountId } : {}),
    }),
  josjiDeleteAccount: (accountId: string) =>
    apiFetch<{ accounts: JosjiAccount[] }>('/admin/josji/accounts/delete', {
      method: 'POST',
      body: JSON.stringify({ accountId }),
    }),
  josjiCleanupAccounts: () =>
    apiFetch<{ removed: number; accounts: JosjiAccount[] }>('/admin/josji/accounts/cleanup', {
      method: 'POST',
    }),
  tracking: () => apiFetch<{ tracking: TrackingSettings }>('/admin/tracking'),
  saveTracking: (t: TrackingSettings) => apiFetch<{ tracking: TrackingSettings }>('/admin/tracking', { method: 'PUT', body: JSON.stringify(t) }),
  jobs: async (p: JobsFilter): Promise<Paged<AdminJob>> => {
    const d = await apiFetch<{ jobs: AdminJob[]; total: number; page: number; pageSize: number }>(`/admin/jobs?${qs({ ...p })}`);
    return { items: d.jobs, total: d.total, page: d.page, pageSize: d.pageSize };
  },
  jobFileUrl: (id: number) => `${API_BASE}/admin/jobs/${id}/file`,
  affiliate: () => apiFetch<AffiliateSummary>('/admin/affiliate'),
  saveAffiliateSettings: (s: AffiliateSettings) => apiFetch<{ settings: AffiliateSettings }>('/admin/affiliate', { method: 'PUT', body: JSON.stringify(s) }),
  affiliates: (p: { q?: string; page?: number }) => apiFetch<Paged<AdminAffiliate>>(`/admin/affiliate/members?${qs(p)}`),
  updateAffiliate: (id: number, body: { ratePct: number | null; active: boolean }) =>
    apiFetch(`/admin/affiliate/members/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  commissions: (p: { q?: string; page?: number }) => apiFetch<Paged<AdminCommission>>(`/admin/affiliate/commissions?${qs(p)}`),
  voidCommission: (id: number, note: string) => apiFetch(`/admin/affiliate/commissions/${id}/void`, { method: 'POST', body: JSON.stringify({ note }) }),
  payouts: (p: { status?: string; page?: number }) => apiFetch<Paged<AdminPayout>>(`/admin/affiliate/payouts?${qs(p)}`),
  /** Tandai sudah ditransfer; isi permintaan = foto bukti transfer (sudah dikecilkan browser). */
  payPayout: (id: number, proof: Blob, note: string) =>
    apiFetch(`/admin/affiliate/payouts/${id}/pay?${qs({ note })}`, { method: 'POST', body: proof, headers: { 'content-type': proof.type } }),
  rejectPayout: (id: number, note: string) => apiFetch(`/admin/affiliate/payouts/${id}/reject`, { method: 'POST', body: JSON.stringify({ note }) }),
  audit: async (page: number): Promise<Paged<AuditItem>> => {
    const d = await apiFetch<{ items: AuditItem[]; total: number; page: number; pageSize: number }>(`/admin/audit?page=${page}`);
    return d;
  },
};

// ---------------------------------------------------------------- format

export const rp = (n: number) => `Rp${Math.round(n).toLocaleString('id-ID')}`;

/** Rp12,4 jt / Rp850 rb — untuk kartu KPI. */
export function rpShort(n: number): string {
  const a = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  if (a >= 1_000_000_000) return `${sign}Rp${(a / 1_000_000_000).toLocaleString('id-ID', { maximumFractionDigits: 1 })} M`;
  if (a >= 1_000_000) return `${sign}Rp${(a / 1_000_000).toLocaleString('id-ID', { maximumFractionDigits: 1 })} jt`;
  if (a >= 10_000) return `${sign}Rp${(a / 1000).toLocaleString('id-ID', { maximumFractionDigits: 0 })} rb`;
  return `${sign}Rp${Math.round(a).toLocaleString('id-ID')}`;
}

export const num = (n: number) => n.toLocaleString('id-ID');

/** Perubahan dibanding periode sebelumnya, dalam persen. null = tidak bisa dibandingkan. */
export function delta(now: number, prev: number): number | null {
  if (prev === 0) return now === 0 ? 0 : null;
  return Math.round(((now - prev) / prev) * 1000) / 10;
}

export function ago(iso: string | null): string {
  if (!iso) return '—';
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'baru saja';
  if (s < 3600) return `${Math.floor(s / 60)} mnt lalu`;
  if (s < 86400) return `${Math.floor(s / 3600)} jam lalu`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)} hari lalu`;
  return new Date(iso).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: '2-digit' });
}

export const shortDate = (iso: string) => new Date(iso).toLocaleDateString('id-ID', { day: 'numeric', month: 'short' });

export const dateTime = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }) : '—';

export const METHOD_LABEL: Record<string, string> = {
  qris: 'QRIS',
  gopay: 'GoPay',
  bank_transfer: 'Transfer VA',
  echannel: 'Mandiri Bill',
  dev: 'Uji (dev)',
  bni: 'BNI VA',
  bri: 'BRI VA',
  bca: 'BCA VA',
  mandiri: 'Mandiri Bill',
  permata: 'Permata VA',
  cimb: 'CIMB VA',
};

export const ENGINE_LABEL: Record<string, string> = {
  omni: 'Video Omni',
  veo: 'Video Veo',
  'img-pro': 'Gambar Pro',
  'img-fast': 'Gambar cepat',
  'img-snapgen': 'Gambar SnapGen',
};

export const ORDER_STATUS_LABEL: Record<AdminOrder['status'], string> = {
  pending: 'Menunggu',
  paid: 'Lunas',
  expired: 'Kedaluwarsa',
  failed: 'Gagal',
  cancelled: 'Batal',
};

// ---------------------------------------------------------------- hitungan harga

export interface PackageEconomics {
  perCredit: number;
  perVideo30s: number;
  feeQris: number;
  feeVa: number;
  /** Biaya AI bila semua kredit dipakai untuk video, campuran Omni/Veo sesuai asumsi, + gambar bahan gratis. */
  costBlended: number;
  /** Terburuk untuk video: semua Omni + gambar bahan. */
  costOmni: number;
  /** Semua kredit untuk foto produk. */
  costPhoto: number;
  profitBlended: number;
  profitWorst: number;
  marginBlended: number;
  marginWorst: number;
  /** Biaya AI per 1 kredit (terburuk) — harga per kredit tidak boleh di bawah ini. */
  costPerCreditWorst: number;
}

/** Hitungan untung satu paket. Dipakai halaman Harga (langsung berubah saat angka diketik). */
export function economics(pkg: Pick<Package, 'credits' | 'priceIdr'>, p: PricingSettings): PackageEconomics {
  const idr = p.nexabotIdrPerCredit;
  const credits = Math.max(1, pkg.credits);
  const price = Math.max(0, pkg.priceIdr);
  const assetPerCredit = (p.assetImagesPerVideo / Math.max(1, p.scenesPerVideo)) * p.costImage * idr;
  const veo = p.veoSharePct / 100;
  const scene = (veo * p.costVeo + (1 - veo) * p.costOmni) * idr;
  const costBlended = credits * (scene + assetPerCredit);
  const costOmni = credits * (p.costOmni * idr + assetPerCredit);
  const costPhoto = credits * p.costImage * idr;
  const feeQris = (price * p.qrisFeePct) / 100;
  const feeVa = p.vaFeeIdr;
  const worstCost = Math.max(costOmni, costPhoto);
  const profitBlended = price - feeQris - costBlended;
  const profitWorst = price - Math.max(feeQris, feeVa) - worstCost;
  return {
    perCredit: price / credits,
    perVideo30s: (price / credits) * Math.max(1, p.scenesPerVideo),
    feeQris,
    feeVa,
    costBlended,
    costOmni,
    costPhoto,
    profitBlended,
    profitWorst,
    marginBlended: price > 0 ? (profitBlended / price) * 100 : 0,
    marginWorst: price > 0 ? (profitWorst / price) * 100 : 0,
    costPerCreditWorst: worstCost / credits,
  };
}
