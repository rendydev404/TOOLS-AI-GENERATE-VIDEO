// Pembaca halaman produk, SALINAN aturan Office AI (marketplace-scraper.ts). Server Rust yang mengunduh halamannya;
// di sini hanya mengubah HTML menjadi nama, deskripsi, harga, dan foto. Dijalankan di QuickJS (tanpa URL & Intl).
// Sengaja TIDAK mencoba menembus anti-bot/captcha marketplace: bila ditahan, pengguna mengisi sendiri.
import { detectMarketplace, hostOf } from './product-url';

export interface PageProduct {
  title: string | null;
  description: string | null;
  price: string | null;
  imageUrls: string[];
}

export interface PageResult extends PageProduct {
  /** ok = lengkap · sebagian = ada nama/deskripsi tanpa foto · ditahan = halaman verifikasi · kosong = tidak ada data. */
  status: 'ok' | 'sebagian' | 'ditahan' | 'kosong';
}

/** Intl tidak ada di QuickJS, jadi pemisah ribuan ditulis sendiri. */
const ribuan = (n: number) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');

function decodeEntities(text: string): string {
  return text
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Math.min(Number(n), 0x10ffff)))
    .replace(/&amp;/g, '&')
    .trim();
}

function metaContents(html: string, key: string): string[] {
  const out: string[] = [];
  const tagRe = /<meta\b[^>]*>/gi;
  for (const tag of html.match(tagRe) ?? []) {
    const nameMatch = tag.match(/\b(?:property|name)\s*=\s*["']([^"']+)["']/i);
    if (nameMatch?.[1].toLowerCase() !== key) continue;
    const content = tag.match(/\bcontent\s*=\s*["']([^"']*)["']/i)?.[1];
    if (content) out.push(decodeEntities(content));
  }
  return out;
}

interface JsonLdProduct {
  name?: string;
  description?: string;
  image?: string | string[] | { url?: string }[];
  offers?: { price?: string | number; lowPrice?: string | number; priceCurrency?: string } | unknown[];
}

function findJsonLdProduct(html: string): JsonLdProduct | null {
  const re = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  for (const m of html.matchAll(re)) {
    try {
      const parsed: unknown = JSON.parse(m[1]);
      const nodes = Array.isArray(parsed) ? parsed : [parsed, ...((parsed as { "@graph"?: unknown[] })["@graph"] ?? [])];
      const product = nodes.find((n) => (n as { "@type"?: unknown })?.["@type"] === "Product");
      if (product) return product as JsonLdProduct;
    } catch {
      // JSON-LD rusak: abaikan.
    }
  }
  return null;
}

/** Nama produk dari slug URL, mis. shopee.co.id/Sabun-Wajah-Pria-i.123.456 → "Sabun Wajah Pria". */
export function titleFromSlug(url: string): string | null {
  const path = url.replace(/^https?:\/\/[^/]+/i, '').split(/[?#]/)[0];
  const last = path.split('/').filter(Boolean).pop() ?? '';
  let decoded = last;
  try {
    decoded = decodeURIComponent(last);
  } catch {
    // Persen yang tidak lengkap: pakai apa adanya.
  }
  // Wajib berakhiran pola produk Shopee: tautan pendek seperti s.shopee.co.id/7AbCdEf bukan nama produk.
  if (!/-i\.\d+\.\d+$/.test(decoded)) return null;
  const cleaned = decoded.replace(/-i\.\d+\.\d+$/, '').replace(/[-_]+/g, ' ').trim();
  return cleaned.length < 6 || !/[a-z]/i.test(cleaned) ? null : cleaned.slice(0, 300);
}

function formatPrice(offers: JsonLdProduct["offers"]): string | null {
  const offer = Array.isArray(offers) ? (offers[0] as JsonLdProduct["offers"]) : offers;
  if (!offer || Array.isArray(offer)) return null;
  const value = offer.price ?? offer.lowPrice;
  if (value === undefined || value === "") return null;
  const n = Number(value);
  if (Number.isFinite(n) && (offer.priceCurrency ?? "IDR") === "IDR") return `Rp${ribuan(n)}`;
  return `${offer.priceCurrency ?? ""} ${value}`.trim();
}

interface TikTokImage {
  url_list?: string[];
}

interface TikTokProductInfo {
  title?: string;
  images?: TikTokImage[];
  desc_blocks?: { type?: string; text?: string }[];
  specifications?: { name?: string; value?: string }[];
  price?: { real_price?: string; original_price?: string; discount?: string };
  sale_props?: { prop_name?: string; sale_prop_values?: { prop_value?: string }[] }[];
  sold_count?: number;
}

/** Cari objek `product_info` di dalam JSON `__MODERN_ROUTER_DATA__` halaman TikTok Shop. */
function findTikTokProductInfo(html: string): TikTokProductInfo | null {
  const match = html.match(/<script[^>]*id="__MODERN_ROUTER_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!match) return null;
  let data: unknown;
  try {
    data = JSON.parse(match[1]);
  } catch {
    return null;
  }
  let found: TikTokProductInfo | null = null;
  const walk = (node: unknown, depth: number) => {
    if (found || !node || typeof node !== "object" || depth > 12) return;
    const info = (node as { product_info?: TikTokProductInfo }).product_info;
    if (info && typeof info.title === "string") {
      found = info;
      return;
    }
    for (const value of Object.values(node)) walk(value, depth + 1);
  };
  walk(data, 0);
  return found;
}

function parseTikTokShopProduct(html: string): PageProduct | null {
  const info = findTikTokProductInfo(html);
  if (!info?.title) return null;

  const descText = (info.desc_blocks ?? [])
    .filter((b) => b.type === "text" && b.text?.trim())
    .map((b) => b.text!.trim())
    .join("\n");
  const specs = (info.specifications ?? [])
    .filter((s) => s.name && s.value)
    .map((s) => `- ${s.name}: ${s.value}`)
    .join("\n");
  const variants = (info.sale_props ?? [])
    .map((p) => {
      const values = (p.sale_prop_values ?? []).map((v) => v.prop_value).filter(Boolean);
      return p.prop_name && values.length ? `- ${p.prop_name}: ${values.join(", ")}` : "";
    })
    .filter(Boolean)
    .join("\n");

  const description = [
    descText,
    specs && `Spesifikasi:\n${specs}`,
    variants && `Varian:\n${variants}`,
    info.sold_count ? `Terjual: ${ribuan(info.sold_count)}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  const p = info.price;
  const price = p?.real_price
    ? p.original_price && p.original_price !== p.real_price
      ? `${p.real_price} (normal ${p.original_price}${p.discount ? `, ${p.discount}` : ""})`
      : p.real_price
    : null;

  return {
    title: info.title.trim().slice(0, 300),
    description: description.slice(0, 5000) || null,
    price,
    imageUrls: (info.images ?? []).map((img) => img.url_list?.[0] ?? "").filter((u) => u.startsWith("http")),
  };
}

/** Ubah HTML halaman produk menjadi data produk. `url` = alamat akhir setelah pengalihan. */
export function readProductPage(html: string, url: string): PageResult {
  const tiktok = parseTikTokShopProduct(html);
  if (tiktok?.title) return { status: tiktok.imageUrls.length ? 'ok' : 'sebagian', ...tiktok };

  const fallbackTitle = titleFromSlug(url);
  const kosong = { title: fallbackTitle, description: null, price: null, imageUrls: [] };
  if (/<title>\s*Security Check\s*<\/title>/i.test(html)) return { status: 'ditahan', ...kosong };

  const ld = findJsonLdProduct(html);
  const title = ld?.name ?? metaContents(html, 'og:title')[0] ?? metaContents(html, 'twitter:title')[0] ?? null;
  // Judul generik halaman (mis. "Shopee Indonesia") bukan nama produk; keterangan dan gambarnya juga milik tokonya.
  const generic = !title || (/^(shopee|tiktok|tokopedia)(\s|$|\|)/i.test(title) && title.length < 60);
  if (generic && !ld) return { status: fallbackTitle ? 'sebagian' : 'kosong', ...kosong };

  const description = ld?.description ?? metaContents(html, 'og:description')[0] ?? metaContents(html, 'description')[0] ?? null;
  const ldImages = !ld?.image ? [] : (Array.isArray(ld.image) ? ld.image : [ld.image]).map((i) => (typeof i === 'string' ? i : (i?.url ?? '')));
  const imageUrls = [...ldImages, ...metaContents(html, 'og:image'), ...metaContents(html, 'twitter:image')]
    .map((u) => (u.startsWith('//') ? `https:${u}` : u))
    .filter((u) => u.startsWith('http'));
  const unik = [...new Set(imageUrls)];
  return {
    status: unik.length ? 'ok' : 'sebagian',
    title: generic ? fallbackTitle : decodeEntities(title).slice(0, 300),
    description: description ? decodeEntities(description).slice(0, 5000) : null,
    price: ld ? formatPrice(ld.offers) : (metaContents(html, 'product:price:amount')[0] ?? null),
    imageUrls: unik,
  };
}

/** Pesan untuk pengguna saat data tidak lengkap. null = semua terbaca. */
export function pageNote(result: PageResult, url: string): string | null {
  if (result.status === 'ok') return null;
  const shopee = detectMarketplace(hostOf(url) ?? '') === 'shopee';
  if (shopee) {
    return result.title
      ? 'Nama produknya terbaca, tapi Shopee tidak memberi fotonya. Unggah foto produknya di bawah.'
      : 'Shopee tidak memberi data produknya. Isi nama produk dan unggah fotonya di bawah.';
  }
  if (result.status === 'ditahan') {
    return 'TikTok menahan link ini. Buka produknya di aplikasi, ketuk Bagikan, lalu salin link dari sana. Atau isi sendiri di bawah.';
  }
  return result.title
    ? 'Nama produknya terbaca, tapi fotonya tidak. Unggah foto produknya di bawah.'
    : 'Data produknya tidak terbaca. Isi nama produk dan unggah fotonya di bawah.';
}
