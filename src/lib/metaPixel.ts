// Meta Pixel (iklan Facebook & Instagram). ID pixel diatur admin di /admin/iklan dan datang lewat /api/config.
// Skrip fbevents.js (±90 KB) hanya diunduh bila ada pixel aktif, dan tidak pernah di halaman /admin.
// Semua fungsi aman dipanggil kapan saja: tanpa pixel = tidak melakukan apa-apa.

type Fbq = ((...args: unknown[]) => void) & {
  callMethod?: (...args: unknown[]) => void;
  queue: unknown[];
  push: Fbq;
  loaded: boolean;
  version: string;
  disablePushState?: boolean;
  allowDuplicatePageViews?: boolean;
};

declare global {
  interface Window {
    fbq?: Fbq;
    _fbq?: Fbq;
  }
}

let ready = false;

/** Pendaftaran lewat Google: server mengarahkan ke /mulai?daftar=google. Dibaca sekali saat aplikasi dimuat
 *  (sebelum router bisa mengalihkan ke halaman lain) lalu dihapus dari alamat. */
let pendingSignup = false;
if (typeof window !== 'undefined') {
  const url = new URL(window.location.href);
  if (url.searchParams.get('daftar') === 'google') {
    pendingSignup = true;
    url.searchParams.delete('daftar');
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
  }
}

/** Pasang pixel sekali. `user` dipakai untuk pencocokan lanjutan (di-hash otomatis oleh Meta sebelum dikirim). */
export function initMetaPixel(ids: string[], user?: { id: number; email: string } | null): boolean {
  if (ready || ids.length === 0 || typeof window === 'undefined') return ready;
  if (!window.fbq) {
    // Sama dengan kode dasar resmi Meta: antre perintah sampai fbevents.js selesai dimuat.
    // `arguments` (bukan array) persis seperti kode resmi, karena fbevents.js membaca antrean apa adanya.
    const n = function (this: unknown) {
      // eslint-disable-next-line prefer-rest-params
      if (n.callMethod) n.callMethod.apply(n, arguments as unknown as unknown[]);
      // eslint-disable-next-line prefer-rest-params
      else n.queue.push(arguments);
    } as unknown as Fbq;
    n.push = n;
    n.loaded = true;
    n.version = '2.0';
    n.queue = [];
    window.fbq = n;
    window._fbq = n;
    const s = document.createElement('script');
    s.async = true;
    s.src = 'https://connect.facebook.net/en_US/fbevents.js';
    document.head.appendChild(s);
  }
  // fbevents.js sendiri mengirim PageView tiap alamat berubah (pushState). Dimatikan: PageView dikirim dari
  // router kita supaya tidak dobel dan halaman /admin tidak ikut terlacak saat pindah dari aplikasi.
  // allowDuplicatePageViews: tanpa ini, PageView kedua dalam satu kali muat halaman ditahan oleh fbevents.js.
  window.fbq.disablePushState = true;
  window.fbq.allowDuplicatePageViews = true;
  const matching = user ? { em: user.email.trim().toLowerCase(), external_id: String(user.id) } : undefined;
  for (const id of ids) window.fbq('init', id, matching);
  ready = true;
  if (pendingSignup) {
    pendingSignup = false;
    trackMeta('CompleteRegistration', { content_name: 'google' });
  }
  return true;
}

/** Kirim event standar Meta. `eventId` dipakai Meta untuk membuang event dobel. */
export function trackMeta(event: string, params?: Record<string, unknown>, eventId?: string) {
  if (!ready || !window.fbq) return;
  if (eventId) window.fbq('track', event, params ?? {}, { eventID: eventId });
  else if (params) window.fbq('track', event, params);
  else window.fbq('track', event);
}

/** Purchase sekali per pesanan, juga bila halaman status dibuka ulang (dicatat di localStorage). */
export function trackPurchaseOnce(order: { id: string; amountIdr: number; packageId: string; paidAt: string | null }) {
  if (!ready) return;
  // Pesanan lama yang dibuka lagi dari riwayat tidak dihitung sebagai pembelian baru.
  if (order.paidAt && Date.now() - new Date(order.paidAt).getTime() > 24 * 3600_000) return;
  const key = `px-purchase-${order.id}`;
  try {
    if (localStorage.getItem(key)) return;
    localStorage.setItem(key, '1');
  } catch {
    // localStorage diblokir: tetap kirim; eventID mencegah dobel di sisi Meta.
  }
  trackMeta(
    'Purchase',
    { value: order.amountIdr, currency: 'IDR', content_ids: [order.packageId], content_type: 'product', num_items: 1 },
    order.id
  );
}
