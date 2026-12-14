// Pemeriksa link produk, aturannya sama dengan Office AI (product-url.ts). Dipakai browser dan QuickJS, jadi tanpa
// kelas URL. Server Rust memeriksa ulang tiap pengalihan dengan daftar domain yang sama (backend/src/link_video.rs).

export type Marketplace = 'tiktok' | 'shopee';

export const MARKET_HOSTS: Record<Marketplace, string[]> = {
  tiktok: ['tiktok.com', 'tokopedia.com', 'tokopedia.link'],
  shopee: ['shopee.co.id', 'shope.ee', 'shp.ee', 'shopee.com'],
};

/** Cari marketplace dari hostname (termasuk subdomain seperti vt.tiktok.com, s.shopee.co.id). */
export function detectMarketplace(hostname: string): Marketplace | null {
  const host = hostname.toLowerCase();
  for (const [market, domains] of Object.entries(MARKET_HOSTS) as [Marketplace, string[]][]) {
    if (domains.some((d) => host === d || host.endsWith(`.${d}`))) return market;
  }
  return null;
}

/** Hostname dari alamat http(s). null = bukan alamat yang wajar (termasuk yang menyisipkan user@ atau port). */
export function hostOf(url: string): string | null {
  const m = url.match(/^https?:\/\/([^/?#\\]+)/i);
  return m && /^[a-z0-9.-]+$/i.test(m[1]) ? m[1].toLowerCase() : null;
}

export interface ProductLink {
  url: string;
  marketplace: Marketplace;
}

/** Link affiliate sering ditempel bersama teks, jadi diambil alamat pertamanya. */
export function parseProductLink(raw: string): ProductLink {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) throw new Error('Tempel link produknya dulu.');
  const found = trimmed.match(/https?:\/\/[^\s"'<>]+/i)?.[0];
  const bare = !found && /^[a-z0-9-]+(\.[a-z0-9-]+)+\//i.test(trimmed) ? `https://${trimmed.split(/\s/)[0]}` : null;
  const url = (found ?? bare ?? '').replace(/[),.;!?]+$/, '');
  const host = url && url.length <= 4000 ? hostOf(url) : null;
  if (!host) throw new Error('Itu belum berupa link. Salin link produknya dari tombol Bagikan.');
  const marketplace = detectMarketplace(host);
  if (!marketplace) throw new Error('Baru bisa link produk TikTok Shop, Tokopedia, atau Shopee.');
  return { url, marketplace };
}
