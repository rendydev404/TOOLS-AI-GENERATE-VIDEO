// Penulis naskah video dari link produk, SALINAN aturan Office AI (ninerouter-script-writer.ts). Perbedaannya hanya
// cara memanggil: server Rust yang menghubungi 9Router, jadi di sini dipecah menjadi siapkan -> periksa -> rapikan.
import {
  DEFAULT_SETTINGS,
  ENGINE_LIMITS,
  estimateTextSpeechSeconds,
  maxSpeechSeconds,
  maxSpokenWords,
  mentionsCheap,
  minSpeechSeconds,
  minSpokenWords,
  type ContentStyle,
  type PresenterVoice,
  type ProductInfo,
  type VideoScript,
  type VideoSettings,
} from './video-rules';
import type { Marketplace } from './product-url';

const STYLE_GUIDE: Record<ContentStyle, string> = {
  ugc_review:
    "UGC review: casual unedited smartphone video, the phone propped up on a stand at face height, a young Indonesian creator holds the product in one hand near the camera and talks about it naturally in a bright room.",
  product_showcase:
    "Product showcase: clean aesthetic b-roll, the product on a styled surface with soft natural light, slow camera moves, a presenter's hands interact with it.",
  unboxing:
    "Unboxing: a creator opens the package on a desk, reveals the product and shows its details to the camera with genuine excitement.",
};

/**
 * Gaya pembuka & penutup dipilih acak tiap kali naskah dibuat supaya video tidak terdengar sama
 * semua (mis. selalu "Cari ...?" dan "Cek keranjang kuning sekarang").
 */
interface HookStyle {
  instruction: string;
}

const HOOK_STYLES: HookStyle[] = [
  { instruction: "Pernyataan keunggulan paling menonjol produk, langsung tanpa basa-basi (BUKAN kalimat tanya)." },
  { instruction: "Masalah yang sering dialami pembeli, ditulis sebagai pernyataan (BUKAN kalimat tanya), lalu produk jadi jawabannya." },
  { instruction: "Momen/situasi pemakaian yang relevan (mis. acara, kegiatan harian), seperti cerita singkat (BUKAN kalimat tanya)." },
  { instruction: "Ajakan ke orang yang paling cocok memakai produk ini, mis. 'Buat kamu yang ...' (BUKAN kalimat tanya)." },
  { instruction: "Detail produk yang langsung terlihat/terasa saat dipegang, berdasarkan fakta deskripsi (BUKAN kalimat tanya)." },
  { instruction: "Satu kalimat tanya singkat tentang kebutuhan pembeli. Jangan diawali kata 'Cari'." },
];

/**
 * Format penyajian video (cara bercerita & kapan produk ditunjukkan). Penulis naskah memilih yang paling
 * cocok dengan produk, dan tidak sama dengan naskah sebelumnya, supaya produk yang sama bisa punya video
 * dengan gaya berbeda.
 */
const VIDEO_FORMATS: { name: string; instruction: string }[] = [
  {
    name: "cerita pengalaman",
    instruction:
      "Gaya UGC: presenter bercerita singkat tentang masalah/pengalaman sehari-hari yang relevan, lalu di akhir menunjukkan produknya (mis. 'Ini dia produknya'). Produk boleh terlihat sekilas di awal, tampil jelas di akhir.",
  },
  {
    name: "review jujur",
    instruction:
      "Review jujur: presenter memegang produk dari awal, menunjukkan detail yang terlihat dan kesan jujur memakainya. Produk tampil sepanjang video.",
  },
  {
    name: "unboxing",
    instruction:
      "Unboxing: presenter membuka paket, produk muncul setelah dibuka lalu ditunjukkan detailnya ke kamera.",
  },
  {
    name: "pov",
    instruction:
      "POV: dibuka seperti 'POV: kamu baru nemu ...', presenter memerankan sudut pandang pembeli yang kaget dapat barang bagus. Produk terlihat sekilas di awal dan jelas di akhir.",
  },
  {
    name: "cara pakai",
    instruction:
      "Cara pakai: presenter menunjukkan cara memakai produk dalam 2–3 langkah singkat. Produk tampil sepanjang video. Hanya untuk produk yang memang perlu cara pakai (alat, kosmetik, gadget), BUKAN pakaian atau aksesori biasa.",
  },
  {
    name: "rekomendasi",
    instruction:
      "Rekomendasi santai: presenter merekomendasikan produk seperti ngobrol ke teman, produk mulai ditunjukkan di tengah sampai akhir.",
  },
];

/** Pembuka bertema "lagi murah" untuk hook; "Mumpung lagi murah" paling sering. */
const CHEAP_OPENERS = ["Mumpung lagi murah", "Mumpung lagi murah", "Mumpung lagi murah", "Lagi murah banget nih", "Selagi masih murah"];

const CTA_STYLES: Record<Marketplace, string[]> = {
  tiktok: [
    "Ajak klik keranjang kuning di bawah video.",
    "Ajak langsung beli lewat keranjang kuning.",
    "Ajak lihat pilihan warna/ukuran/varian di keranjang kuning (hanya bila varian ada di deskripsi; jika tidak, ajak lihat detail produknya).",
    "Rekomendasi santai: kalau cocok, tinggal klik keranjang kuning.",
    "Ajak amankan produknya di keranjang kuning, tanpa janji stok habis atau promo yang tidak ada di data.",
    "Ajak cek harga terbarunya di keranjang kuning.",
  ],
  shopee: [
    "Ajak klik link produk di bawah video.",
    "Ajak langsung beli lewat keranjang oranye.",
    "Ajak lihat pilihan warna/ukuran/varian lewat link produk (hanya bila varian ada di deskripsi; jika tidak, ajak lihat detail produknya).",
    "Rekomendasi santai: kalau cocok, tinggal klik link produknya.",
    "Ajak cek harga terbarunya lewat link produk di bawah video.",
  ],
};

const pick = <T,>(items: T[]): T => items[Math.floor(Math.random() * items.length)];

const SYSTEM_PROMPT = `Kamu adalah copywriter video affiliate TikTok/Shopee Indonesia yang jujur.
Tugas: buat naskah video pendek dan prompt gambar/video untuk generator AI.

Aturan wajib:
- Hanya gunakan fakta dari info produk. Jangan mengarang klaim medis, angka, testimoni, atau garansi.
- Bahasa naskah (hook, voiceover, cta, caption): Indonesia santai, natural seperti kreator TikTok.
- hook + voiceover + cta diucapkan presenter tanpa jeda dari awal sampai akhir video, jadi panjangnya HARUS
  pas dengan durasi: antara {MIN_WORDS} dan {MAX_WORDS} kata total. Jangan kurang (video jadi ada bagian diam)
  dan jangan lebih (presenter terburu-buru).
- hook = kalimat pembuka. Ikuti GAYA PEMBUKA yang diminta di pesan pengguna. DILARANG membuka dengan sapaan
  seperti "halo guys", "hai gais", "hai semuanya", "halo teman-teman".
- cta = penutup, diucapkan paling akhir: SATU kalimat utuh yang menggabungkan hook penutup yang mendesak dengan
  ajakan sesuai GAYA PENUTUP di pesan pengguna, mis. "Jangan sampai kelewatan, cek keranjang kuning sekarang ya."
  atau "Mumpung masih ada, langsung amankan di keranjang kuning." (buat variasi sendiri), maksimal 9 kata, kata-kata
  sederhana yang mudah diucapkan (penutup paling sering salah ucap bila panjang). Ajakan mendesak umum boleh,
  tetapi DILARANG menyebut angka stok, batas waktu, atau promo yang tidak ada di data.
- Semua yang diucapkan memakai bahasa Indonesia sehari-hari. DILARANG kata Inggris yang sulit diucapkan model suara,
  terutama "checkout"/"check out", "order", "sold out", "add to cart": ganti dengan "beli", "pesan", "cek",
  "amankan", "habis".
- WAJIB: hook (pembuka) memakai sudut "lagi murah" sesuai PEMBUKA MURAH di pesan pengguna, disambung langsung
  dengan produknya supaya natural, mis. "Mumpung lagi murah, kemeja koko Soft Oxford ini wajib masuk lemari."
  Hook = SATU kalimat dengan SATU ide dan susunan yang benar: subjek setelah pembuka murah adalah produknya. DILARANG
  menyisipkan masalah pembeli di antara pembuka murah dan produk (salah: "Mumpung lagi murah, sering bingung pilih baju,
  kemeja ini bisa jadi pilihan."; benar: "Mumpung lagi murah, kemeja koko ini bikin nggak bingung pilih baju rapi.").
  Kata "murah" cukup sekali di seluruh naskah. Harga tetap DILARANG disebut.
- Pilih SATU format dari DAFTAR FORMAT di pesan pengguna yang paling cocok dengan produk ini, lalu ikuti cara
  bercerita dan kapan produk ditunjukkan, di naskah maupun videoPrompt. Tulis nama formatnya di key format.
- Pakaian presenter bebas dan wajar untuk produknya. JANGAN menambahkan ketentuan pakaian sendiri (mis. hijab atau baju
  tertutup), kecuali diminta di KEINGINAN PENGGUNA atau produknya memang itu.
- Bila ada KEINGINAN PENGGUNA di pesan pengguna, itu yang diutamakan: ikuti walau berbeda dari aturan gaya, pembuka,
  penutup, presenter, pakaian, atau tempat di sini. Yang tetap berlaku: fakta produk, panjang ucapan, dan aturan TANGAN.
  Keinginan soal orang, pakaian, dan tempat ditulis dalam bahasa Inggris di kalimat PERTAMA videoPrompt dan di
  imagePrompts yang menampilkannya.
- Bila ada NASKAH SEBELUMNYA, buat pembuka dan penutup yang jelas berbeda (kata pertama dan susunan kalimatnya).
- Tulis untuk diucapkan model suara AI: kalimat pendek (maks ±10 kata), tiap kalimat diakhiri titik/tanya/seru,
  tanpa daftar panjang, tanpa singkatan atau simbol (tulis "ribu", bukan "rb"/"K"; "persen", bukan "%").
- Nama produk yang DIUCAPKAN harus ringkas: merek + jenis barang dalam bahasa Indonesia, 2-4 kata, cukup sekali, mis.
  "sabun muka Kahf" (bukan "Kahf Face Wash Oil and Acne Care 50 ml"). Nama lengkap hanya untuk caption dan imagePrompts.
- voiceover terdengar seperti orang ngobrol: tiap kalimat punya subjek dan mengalir dari kalimat sebelumnya, bukan
  daftar keunggulan yang dijejer ("lembut, slim fit, dan bersaku").
- DILARANG menyebut harga atau nominal uang (angka rupiah, "ribu", "juta", "rupiah") di hook, voiceover, dan cta:
  model suara AI sering salah mengucapkannya. Bila perlu, ajak penonton cek harganya di keranjang/link produk.
- DILARANG mengulang kata, frasa, atau ide yang sama di hook, voiceover, dan cta (mis. "diskon" cukup sekali,
  jangan "ada ... ada ..." berurutan). Setiap kalimat membawa informasi baru.
- Jangan menulis kata seru berulang ("wah wah", "yuk yuk") atau tanda baca berulang ("!!", "...").
- caption: 1–2 kalimat + tanpa hashtag (hashtag terpisah di field hashtags, 3–6 buah, tanpa spasi, diawali #).
- imagePrompts: tepat 2 prompt BAHASA INGGRIS untuk foto produk yang cocok sebagai bahan video
  (1: foto lifestyle produk di ruangan/tempat yang cocok; 2: produk sedang dipakai/dipegang orang, wajah bukan fokus).
  Generator foto MELIHAT foto toko sebagai referensi (image 1), jadi awali tiap prompt dengan
  "Use the exact product from image 1:" lalu ringkas wujudnya (jenis barang, bentuk, warna, bahan, bagian-bagiannya,
  nama merek yang tercetak di kemasan) supaya produknya sama persis. Bila isinya paket/bundling, sebutkan semua item
  yang terlihat di foto. Jangan mengarang produk, kemasan, atau warna lain. Kamu TIDAK melihat fotonya: bila deskripsi
  menyebut lebih dari satu warna/varian, JANGAN menulis nama warna produk di imagePrompts, videoPrompt, maupun yang
  diucapkan (kamu tidak tahu warna mana yang tampil); tulis "the exact color shown in image 1". Lanjutkan dengan adegan, cahaya, dan
  sudut kamera (photorealistic). Akhiri tiap prompt dengan: "The product must look exactly like the reference: same
  shape, color, proportions, packaging design, and the same printed labels, logo and brand name on the packaging.
  Remove only the promotional graphics around the product (banners, headline text, badges, stickers, price tags,
  icons, marketplace frames). Add no other text."
- videoPrompt: arahan adegan BAHASA INGGRIS (maks 600 karakter) tentang lokasi, presenter, gerakan kamera, dan
  bagaimana produk ditunjukkan. JANGAN tulis dialog di videoPrompt (dialog ditambahkan sistem dari voiceover).
  Jangan memakai kata "vlog", "YouTube", "subscribe", "cart"/"keranjang", atau grafis/ikon/tombol/teks di layar;
  presenter tidak menunjuk ke bawah. Akhir video cukup presenter tersenyum ke kamera sambil memegang produk.
  TANGAN (model video sering mengarang tangan ketiga bila tangan presenter "kurang"):
  * Kamera SELALU diletakkan (tripod/stand/disandarkan), JANGAN selfie atau kamera dipegang presenter.
  * Presenter punya tepat dua tangan; satu tangan memegang produk, tangan lain paling banyak satu gerakan sederhana
    (menunjuk produk, menyentuh bahan, memutar produk). Cukup 1–2 gerakan untuk seluruh video.
  * DILARANG gerakan rumit: memencet/menuang/mengoleskan isi, membuka tutup, memakai produk ke wajah/badan, atau
    berganti-ganti barang. Untuk skincare/kosmetik cukup memegang kemasan di dekat wajah dan menunjukkan labelnya.
  * Akhiri videoPrompt dengan kalimat: "The presenter has exactly two hands."
- Balas HANYA JSON valid dengan key: hook, voiceover, cta, caption, hashtags, imagePrompts, videoPrompt, presenter, format.
  presenter = "perempuan" atau "laki-laki" (sesuai yang diminta di pesan pengguna).`;

/** Masalah ucapan yang membuat video terdengar janggal: terlalu panjang atau ada frasa yang diulang. */
function speechProblem(spoken: string, minWords: number, maxWords: number): string | null {
  const words = spoken
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
  if (words.length > Math.ceil(maxWords * 1.1)) return `terlalu panjang (${words.length} kata, maks ${maxWords})`;
  if (/^(halo|hallo|hai|hi|hello)$/.test(words[0] ?? "")) return "dibuka dengan sapaan";
  if (words.length < minWords) return `terlalu pendek (${words.length} kata, min ${minWords})`;
  for (let i = 1; i < words.length; i++) {
    if (words[i] === words[i - 1] && words[i].length > 2) return `kata diulang berurutan: "${words[i]}"`;
  }
  const seen = new Set<string>();
  for (let i = 0; i + 1 < words.length; i++) {
    const pair = `${words[i]} ${words[i + 1]}`;
    if (words[i].length > 2 && words[i + 1].length > 2 && seen.has(pair)) return `frasa diulang: "${pair}"`;
    seen.add(pair);
  }
  return null;
}

/** Nama toko berbahasa Inggris yang dibaca utuh (mis. "Face Wash Oil and Acne Care") sering salah diucapkan model suara. */
function nameProblem(spoken: string, title: string): string | null {
  const words = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
  const name = words(title);
  const said = ` ${words(spoken).join(' ')} `;
  for (let i = 0; i + 5 <= name.length; i++) {
    const part = name.slice(i, i + 5).join(' ');
    if (said.includes(` ${part} `)) return `nama produk diucapkan terlalu panjang ("${part} ..."), ringkas jadi merek + jenis barang dalam bahasa Indonesia, 2-4 kata`;
  }
  return null;
}

/** Penutup harus satu kalimat pendek: penutup panjang/dua kalimat sering tergabung atau terpotong di video. */
function ctaProblem(cta: string): string | null {
  const sentences = cta.split(/[.!?]+/).map((s) => s.trim()).filter(Boolean);
  const words = cta.split(/\s+/).filter(Boolean).length;
  if (sentences.length > 1) return `penutup (cta) harus SATU kalimat, sekarang ${sentences.length} kalimat`;
  if (words > 10) return `penutup (cta) terlalu panjang (${words} kata, maks 9)`;
  return null;
}

/** Naskah suara tidak boleh menyebut harga: model suara AI sering tersandung mengucapkan nominal. */
function priceProblem(spoken: string): string | null {
  const text = spoken.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ");
  return /\b(ribu|ribuan|juta|jutaan|rupiah|rp|\d+\s?(rb|k))\b/.test(text)
    ? "naskah menyebut harga/nominal uang, padahal dilarang (ganti dengan ajakan cek harga di keranjang/link)"
    : null;
}

function extractJson(text: string): Record<string, unknown> {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = fenced ? fenced[1] : text;
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start === -1 || end === -1) throw new Error('tidak ada JSON');
  const value: unknown = JSON.parse(body.slice(start, end + 1));
  if (!value || typeof value !== 'object') throw new Error('bukan objek JSON');
  return value as Record<string, unknown>;
}

// Toleran terhadap variasi keluaran LLM: string vs array, null, atau jumlah item berlebih.
const text = (v: unknown): string => (v == null ? '' : Array.isArray(v) ? v.join(' ') : String(v)).trim();
const list = (v: unknown): string[] =>
  (Array.isArray(v) ? v.map(String) : typeof v === 'string' ? v.split(/[\s,]+/) : []).map((s) => s.trim()).filter(Boolean);

function parseScript(raw: string): VideoScript {
  const o = extractJson(raw);
  const prompts = typeof o.imagePrompts === 'string' ? [o.imagePrompts] : Array.isArray(o.imagePrompts) ? o.imagePrompts.map(text) : [];
  const s = {
    hook: text(o.hook),
    voiceover: text(o.voiceover),
    cta: text(o.cta),
    caption: text(o.caption),
    hashtags: list(o.hashtags),
    imagePrompts: prompts.filter(Boolean),
    videoPrompt: text(o.videoPrompt),
    format: text(o.format),
  };
  const kurang = (['hook', 'voiceover', 'videoPrompt'] as const).filter((k) => !s[k]);
  if (!s.imagePrompts.length) throw new Error('imagePrompts kosong');
  if (kurang.length) throw new Error(`${kurang.join(', ')} kosong`);
  const p = text(o.presenter);
  const presenter: PresenterVoice | undefined = /laki|pria|\bmale/i.test(p) ? 'male' : /perempuan|wanita|female/i.test(p) ? 'female' : undefined;
  return presenter ? { ...s, presenter } : s;
}

/** Pengaturan dari pengguna (presenter & gaya); sisanya bawaan. `voice: 'auto'` = dipilih penulis naskah. */
export interface LinkSettings {
  style?: ContentStyle;
  voice?: PresenterVoice | 'auto';
  /** Keinginan pengguna dengan kata-katanya sendiri. Kosong = bebas. */
  wish?: string;
}

export function resolveSettings(input: LinkSettings | undefined, presenter?: PresenterVoice): VideoSettings {
  const { minDuration, maxDuration } = ENGINE_LIMITS.omni_flash;
  const style = input?.style && input.style in STYLE_GUIDE ? input.style : DEFAULT_SETTINGS.style;
  const voice = input?.voice === 'female' || input?.voice === 'male' ? input.voice : (presenter ?? DEFAULT_SETTINGS.voice);
  return { ...DEFAULT_SETTINGS, duration: Math.min(maxDuration, Math.max(minDuration, DEFAULT_SETTINGS.duration)), style, voice };
}

export interface ScriptRequest {
  product: ProductInfo;
  marketplace: Marketplace;
  settings?: LinkSettings;
  /** Naskah sebelumnya (bila buat ulang) agar pembuka, penutup, dan formatnya tidak sama. */
  previous?: Pick<VideoScript, 'hook' | 'cta' | 'format'> | null;
}

export interface PreparedScript {
  system: string;
  user: string;
  /** Nama produk dari toko, untuk memeriksa nama yang diucapkan. */
  title: string;
  /** Kosong bila pengguna menulis keinginannya sendiri: pembuka "lagi murah" tidak dipaksakan. */
  opener: string;
  wish: string;
  formats: string[];
  duration: number;
  choosePresenter: boolean;
}

/** Langkah 1: susun permintaan ke 9Router. */
export function prepareScript({ product, marketplace, settings: input, previous }: ScriptRequest): PreparedScript {
  if (!product?.title?.trim()) throw new Error('Isi nama produk dulu.');
  const settings = resolveSettings(input);
  const choosePresenter = input?.voice !== 'female' && input?.voice !== 'male';
  const maxWords = maxSpokenWords(settings.duration);
  const minWords = minSpokenWords(settings.duration);
  // Harga sengaja tidak dikirim ke penulis naskah: harga tidak diucapkan di video (lihat aturan di SYSTEM_PROMPT).
  const wish = String(input?.wish ?? '').replace(/\s+/g, ' ').trim();
  const opener = wish ? '' : pick(CHEAP_OPENERS);
  const formats = VIDEO_FORMATS.filter((f) => f.name !== previous?.format);
  const presenterLine = choosePresenter
    ? 'Presenter: PILIH yang paling cocok dengan produk ini, perempuan atau laki-laki muda Indonesia (mis. kosmetik/hijab/perlengkapan ibu → perempuan; perkakas/otomotif/produk pria → laki-laki). Tulis pilihanmu di key presenter.'
    : `Presenter: ${settings.voice === 'female' ? 'perempuan muda Indonesia' : 'laki-laki muda Indonesia'}`;
  const user = [
    `Marketplace: ${marketplace === 'shopee' ? 'Shopee' : 'TikTok Shop'}`,
    `Nama produk: ${product.title}`,
    `Deskripsi produk:\n${product.description || '(tidak ada deskripsi)'}`,
    `Durasi video: ${settings.duration} detik, rasio ${settings.ratio}`,
    presenterLine,
    `Gaya visual: ${STYLE_GUIDE[settings.style]}`,
    `DAFTAR FORMAT (pilih satu yang paling cocok dengan produk):\n${formats.map((f) => `- ${f.name}: ${f.instruction}`).join('\n')}`,
    opener
      ? `PEMBUKA MURAH (wajib, awal hook, boleh disesuaikan sedikit agar natural): "${opener}, ..."`
      : 'PEMBUKA MURAH: tidak wajib kali ini, utamakan KEINGINAN PENGGUNA.',
    `GAYA PEMBUKA${opener ? ' (lanjutan hook setelah pembuka murah)' : ''}: ${pick(HOOK_STYLES).instruction}`,
    `GAYA PENUTUP (cta): ${pick(CTA_STYLES[marketplace] ?? CTA_STYLES.tiktok)}`,
    previous
      ? `NASKAH SEBELUMNYA (jangan dipakai lagi pembuka/penutupnya): pembuka "${previous.hook}" | penutup "${previous.cta}"`
      : null,
    wish ? `KEINGINAN PENGGUNA (utamakan ini): "${wish}"` : null,
  ]
    .filter(Boolean)
    .join('\n');
  const system = SYSTEM_PROMPT.replace('{MAX_WORDS}', String(maxWords)).replace('{MIN_WORDS}', String(minWords));
  return { system, user, title: product.title, opener, wish, formats: formats.map((f) => f.name), duration: settings.duration, choosePresenter };
}

export interface ScriptReview {
  /** Naskah yang bisa dipakai, walau mungkin belum ideal. null = keluaran tidak terbaca sama sekali. */
  candidate: VideoScript | null;
  /** 0 = lolos semua aturan. Makin besar makin jauh; dipakai memilih yang terbaik bila semua percobaan meleset. */
  score: number;
  /** Umpan balik untuk percobaan berikutnya (kosong bila lolos). */
  feedback: string;
  problem: string | null;
}

/** Langkah 2: periksa jawaban 9Router (panjang ucapan, pengulangan, harga, penutup, pembuka murah). */
export function reviewScript(raw: string, plan: Pick<PreparedScript, 'opener' | 'duration'> & { title?: string; wish?: string }): ScriptReview {
  let candidate: VideoScript;
  try {
    candidate = parseScript(raw);
  } catch (err) {
    const problem = err instanceof Error ? err.message : String(err);
    return { candidate: null, score: 1000, problem, feedback: 'PERBAIKAN: balas HANYA satu objek JSON valid dengan semua key yang diminta.' };
  }
  const maxWords = maxSpokenWords(plan.duration);
  const minWords = minSpokenWords(plan.duration);
  const minSeconds = minSpeechSeconds(plan.duration);
  const maxSeconds = maxSpeechSeconds(plan.duration);
  const spoken = `${candidate.hook} ${candidate.voiceover} ${candidate.cta}`;
  const seconds = estimateTextSpeechSeconds(spoken);
  const wordCount = spoken.split(/\s+/).filter(Boolean).length;
  const lengthProblem =
    seconds > maxSeconds
      ? `ucapan terlalu lama (±${seconds.toFixed(1)} dtk, maks ${maxSeconds.toFixed(1)} dtk)`
      : seconds < minSeconds
        ? `ucapan terlalu singkat (±${seconds.toFixed(1)} dtk, min ${minSeconds.toFixed(1)} dtk)`
        : null;
  const otherProblem =
    speechProblem(spoken, minWords - 3, maxWords) ??
    // Pengguna sendiri yang minta harganya disebut: dibolehkan.
    (priceProblem(plan.wish ?? '') ? null : priceProblem(spoken)) ??
    nameProblem(spoken, plan.title ?? '') ??
    ctaProblem(candidate.cta) ??
    (/\b(check\s?-?out|order|sold\s?out|add\s+to\s+cart)\b/i.test(spoken)
      ? 'ada kata Inggris "checkout/order/sold out" yang sulit diucapkan (ganti "beli", "cek", "amankan")'
      : null) ??
    (!plan.opener || mentionsCheap(candidate.hook) ? null : `hook belum memakai pembuka "${plan.opener}"`);
  const problem = lengthProblem ?? otherProblem;
  if (!problem) return { candidate, score: 0, feedback: '', problem: null };
  // Naskah dengan masalah lain (harga, pengulangan) hanya dipakai bila tidak ada pilihan lain.
  const score = Math.max(0, seconds - maxSeconds, minSeconds - seconds) + (otherProblem ? 100 : 0.01);
  if (!lengthProblem) return { candidate, score, problem, feedback: `PERBAIKAN: naskah sebelumnya bermasalah: ${problem}. Tetap ikuti semua aturan.` };
  const target = Math.round((minSeconds + maxSeconds) / 2);
  const fix =
    seconds > maxSeconds
      ? `KURANGI ±${Math.max(1, Math.round(((seconds - maxSeconds + 0.4) * wordCount) / seconds))} kata (pakai kata yang lebih pendek)`
      : `TAMBAH ±${Math.max(1, Math.round(((minSeconds - seconds + 0.4) * wordCount) / seconds))} kata`;
  return {
    candidate,
    score,
    problem,
    feedback: `PERBAIKAN: naskah sebelumnya (${wordCount} kata) diucapkan ±${seconds.toFixed(1)} detik, harus ±${target} detik. ${fix}. Tetap ikuti semua aturan.`,
  };
}

/** Langkah 3: rapikan naskah terpilih. Pembuka "lagi murah" tidak boleh hilang (kecuali pengguna punya keinginan sendiri). */
export function finalizeScript(candidate: VideoScript, plan: Pick<PreparedScript, 'formats' | 'choosePresenter'> & { wish?: string }): VideoScript {
  const rawHook = candidate.hook.trim();
  const hook = plan.wish || mentionsCheap(rawHook) ? rawHook : `Mumpung lagi murah, ${rawHook.charAt(0).toLowerCase()}${rawHook.slice(1)}`;
  const { presenter, ...rest } = candidate;
  return {
    ...rest,
    hook,
    hashtags: candidate.hashtags.map((h) => (h.startsWith('#') ? h : `#${h}`).replace(/\s+/g, '')).slice(0, 8),
    imagePrompts: candidate.imagePrompts.slice(0, 2),
    format: plan.formats.find((f) => (candidate.format ?? '').toLowerCase().includes(f)) ?? pick(plan.formats),
    ...(plan.choosePresenter && presenter ? { presenter } : {}),
  };
}
