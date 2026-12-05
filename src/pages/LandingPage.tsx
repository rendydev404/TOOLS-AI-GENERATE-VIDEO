import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  Check,
  CheckCheck,
  Film,
  Layers,
  Megaphone,
  MessageCircle,
  MousePointerClick,
  Package,
  Play,
  Quote,
  ShieldCheck,
  Table2,
  Target,
  Timer,
  UserRoundCheck,
  X,
  Zap,
} from 'lucide-react';
import { StudioFlowLogo } from '@/components/ui/StudioFlowLogos';
import {
  HERO_VIDEO_IDS,
  SHOWCASE_STYLES,
  SHOWCASE_VIDEOS,
  showcaseFiles,
  type ShowcaseStyle,
  type ShowcaseVideo,
} from '@/content/showcase';
import { MEMBER_TOOL_URL, resolveAssetUrl, TOOL_ENABLED } from '@/lib/paths';

const APP_PATH = '/buat';

/** Public build: the tool opens only from the Member Area (login + purchase check there). */
function AppLink({ className, children }: { className: string; children: ReactNode }) {
  if (TOOL_ENABLED) {
    return (
      <Link to={APP_PATH} className={className}>
        {children}
      </Link>
    );
  }
  return (
    <a href={MEMBER_TOOL_URL} className={className}>
      {children}
    </a>
  );
}

const NAV_LINKS = [
  { href: '#hasil', label: 'Contoh Iklan' },
  { href: '#kenapa-ugc', label: 'Kenapa UGC' },
  { href: '#format', label: 'Format Jualan' },
  { href: '#cara-kerja', label: 'Cara Kerja' },
  { href: '#testimoni', label: 'Testimoni' },
  { href: '#faq', label: 'FAQ' },
];

const HERO_FACTS = [
  { value: 'Rp0', label: 'biaya kreator per video' },
  { value: '10', label: 'format iklan jualan' },
  { value: '6', label: 'jurus hook 3 detik' },
  { value: '15–60', label: 'detik, siap TikTok & Reels' },
];

// Anchoring: the usual cost of a hired UGC creator, set against the UGC Marketing way.
const OLD_WAY = [
  'Rate kreator ratusan ribu sampai jutaan rupiah per video',
  'Kirim produk, tunggu syuting, lalu revisi berhari-hari',
  'Mau ganti hook atau angle? Bayar take ulang',
  'Hak pakai videonya sering dibatasi waktu',
];

const NEW_WAY = [
  'Biaya kreator Rp0, kuota generate dari akun Google Flow kamu',
  'Naskah dan prompt per adegan siap dalam hitungan menit',
  'Ganti hook atau angle, tinggal susun ulang',
  'Kreator AI‑mu tetap sama, bisa dipakai di semua iklan',
];

const WHY_UGC = [
  {
    icon: MessageCircle,
    title: 'Terasa seperti saran teman',
    desc: 'Penonton otomatis melewati video yang kelihatan seperti iklan. Kreator yang ngobrol santai ke kamera lolos dari filter itu karena terasa seperti rekomendasi orang biasa.',
  },
  {
    icon: Timer,
    title: '3 detik pertama menentukan',
    desc: 'Lanjut nonton atau scroll diputuskan dalam sekejap. Setiap naskah dibuka dengan hook yang dirancang untuk menahan jempol penonton.',
  },
  {
    icon: Target,
    title: 'Masalah dulu, produk belakangan',
    desc: 'Orang tidak membeli fitur, mereka membeli lega dari masalahnya. Alur naskah menyentuh masalah penonton dulu, baru produkmu muncul sebagai jalan keluar.',
  },
  {
    icon: Megaphone,
    title: 'Satu ajakan yang jelas',
    desc: 'Ajakan spesifik seperti "cek keranjang kuning" ditaruh di akhir, saat penonton sudah yakin. Satu langkah, tanpa membuat penonton bingung.',
  },
];

// Paradox of choice: 10 formats split into three groups, with one recommended starting point.
const FORMAT_GROUPS = [
  {
    title: 'Halus & anti-skip',
    tag: 'Soft selling',
    desc: 'Terasa seperti konten biasa, produk masuk secara alami. Cocok untuk affiliate dan audiens yang belum kenal produkmu.',
    items: [
      { name: 'Review jujur ala affiliate', desc: 'Kreator berbagi pengalaman pakai produk, akrab dan dipercaya.', recommended: true },
      { name: 'Edukasi ke solusi produk', desc: 'Beri tips berguna dulu, lalu sambungkan ke produkmu.' },
      { name: 'Cerita pengalaman harian', desc: 'Story selling santai, produk terselip tanpa kesan memaksa.' },
      { name: 'POV relatable + penyelamat', desc: 'Sketsa masalah sehari-hari yang diselamatkan produkmu.' },
    ],
  },
  {
    title: 'Langsung & promo',
    tag: 'Hard selling',
    desc: 'Produk tampil sejak awal dengan ajakan beli yang tegas. Cocok untuk promo, retargeting, dan audiens yang sudah tertarik.',
    items: [
      { name: 'Iklan konversi langsung', desc: 'Hook, tampilan produk, bukti keunggulan, ajakan beli.' },
      { name: 'Bukti before vs after', desc: 'Kontras sebelum dan sesudah agar calon pembeli langsung yakin.' },
      { name: 'Unboxing & detail kualitas', desc: 'Buka produk, tunjukkan kelengkapan dan detail dari dekat.' },
      { name: 'Promo kilat', desc: 'Tempo cepat untuk diskon, launching, atau penawaran terbatas.' },
    ],
  },
  {
    title: 'Sinematik produk',
    tag: 'Dari foto produk',
    desc: 'Foto produkmu jadi iklan ala TV. Tanpa presenter, suara narator, kemasan dan label dikunci sama persis dengan fotonya.',
    items: [
      { name: 'Iklan produk sinematik', desc: 'Reveal produk, close-up bahan, tekstur, momen pemakaian, packshot penutup.' },
      { name: 'Hero packshot premium', desc: 'Siluet, sapuan cahaya, produk melayang, orbit 360°. Cocok untuk launching.' },
    ],
  },
];

const STEPS = [
  {
    title: 'Tulis produk & kelebihannya',
    desc: 'Nama produk dan 2–3 keunggulan. Punya foto produk? Pakai sebagai referensi supaya tampilannya mirip aslinya.',
  },
  { title: 'Pilih format jualan', desc: 'Halus untuk affiliate, langsung untuk promo, atau sinematik dari foto produk. Ada 10 format siap pakai.' },
  { title: 'Pilih kreator & hook', desc: 'Kunci wajah kreator AI‑mu dan jurus pembuka 3 detik pertama.' },
  { title: 'Salin ke Google Flow', desc: 'Prompt per adegan siap tempel, lengkap dengan panduan kliknya.' },
];

const FEATURES = [
  {
    icon: UserRoundCheck,
    title: 'Kreator AI yang konsisten',
    desc: 'Satu wajah "brand ambassador" yang sama di semua iklanmu. Ciri wajah dan pakaiannya dikunci di setiap adegan, jadi orangnya tidak berganti di tengah video.',
  },
  {
    icon: Zap,
    title: 'Hook 3 detik',
    desc: 'Enam jurus pembuka, dari curiosity gap sampai pattern interrupt, disusun otomatis di adegan pertama supaya penonton berhenti scroll.',
  },
  {
    icon: MessageCircle,
    title: 'Naskah bahasa kreator',
    desc: 'Dialog ditulis seperti kreator ngobrol, bukan bahasa brosur. Pilih gaya halus untuk affiliate atau tegas untuk promo.',
  },
  {
    icon: Package,
    title: 'Foto produk jadi iklan ala TV',
    desc: 'Unggah foto produkmu ke Google Flow. Setiap prompt mengunci bentuk kemasan, logo, dan tulisan label supaya sama persis dengan aslinya.',
  },
  {
    icon: Table2,
    title: 'Banyak variasi iklan sekaligus',
    desc: 'Susun banyak iklan dari satu tabel CSV. Cocok untuk menguji beberapa angle sampai ketemu yang paling laku.',
  },
  {
    icon: MousePointerClick,
    title: 'Panduan klik Google Flow',
    desc: 'Urutan langkah di Google Flow ditulis jelas, jadi pemula tidak bingung mau klik apa.',
  },
];

const STYLES = [
  { file: 'real-ugc', name: 'Rekaman HP Kreator' },
  { file: 'iklan-studio', name: 'Iklan TV Sinematik' },
  { file: 'real-live', name: 'Orang & Objek Realistis' },
  { file: 'kartun-3d', name: '3D Video Kartun' },
  { file: 'animasi-2d', name: '2D Video / Anime' },
  { file: 'clay-stopmotion', name: 'Stop-Motion Clay' },
  { file: 'miniatur-diorama', name: 'Dunia Miniatur' },
  { file: 'minecraft-voxel', name: 'Style Minecraft' },
];

// Testimoni: bahasa ngobrol apa adanya, termasuk catatan kecil supaya tidak terasa seperti iklan.
// [[...]] = kalimat yang disorot. Ganti dengan testimoni asli pengguna sebelum dipakai untuk promosi.
type Testimonial =
  | { kind: 'quote'; name: string; role: string; channel: string; color: string; text: string }
  | { kind: 'chat'; name: string; role: string; channel: string; color: string; time: string; messages: string[] };

const TESTIMONIALS_TOP: Testimonial[] = [
  {
    kind: 'quote',
    name: 'Rani Puspita',
    role: 'Seller skincare, Bandung',
    channel: 'TikTok Shop',
    color: '#a8c7fa',
    text: 'Awalnya skeptis, kirain hasilnya bakal kaku kayak robot. Pas aku upload, ada yang komen nanya "kak ini endorse siapa?" wkwk. [[Padahal itu kreator AI semua.]]',
  },
  {
    kind: 'quote',
    name: 'Dimas Prasetyo',
    role: 'Affiliate gadget',
    channel: 'TikTok Affiliate',
    color: '#6dd58c',
    text: 'Yang paling kerasa itu hook-nya. Dulu video aku langsung jelasin spek, sepi banget. Sekarang dibuka pakai pertanyaan dulu, [[orang lebih betah nonton sampai habis.]]',
  },
  {
    kind: 'chat',
    name: 'Bu Wulan',
    role: 'Katering rumahan',
    channel: 'WhatsApp',
    color: '#fdd663',
    time: '21.14',
    messages: [
      'mas makasih ya tutorialnya',
      'kemarin coba bikin buat promo nasi box, anak saya sampe kaget kok bisa kayak iklan beneran',
      'padahal saya gaptek lho hehe',
    ],
  },
  {
    kind: 'quote',
    name: 'Fajar Nugraha',
    role: 'Owner brand kaos lokal',
    channel: 'Meta Ads',
    color: '#f28b82',
    text: 'Biasanya tiap ganti angle iklan harus booking talent lagi. Sekarang tinggal ganti hook, susun ulang, generate. [[Satu sore bisa dapat 6 variasi buat dites.]]',
  },
  {
    kind: 'quote',
    name: 'Nadia Azzahra',
    role: 'Reseller fashion muslim',
    channel: 'Instagram Reels',
    color: '#d7aefb',
    text: 'Suka karena wajah modelnya konsisten. Aku pakai "kreator" yang sama di semua video, followers jadi mulai kenal. [[Berasa punya brand ambassador sendiri.]]',
  },
];

const TESTIMONIALS_BOTTOM: Testimonial[] = [
  {
    kind: 'quote',
    name: 'Yoga Saputra',
    role: 'Affiliate alat rumah tangga',
    channel: 'Shopee Video',
    color: '#78d9ec',
    text: 'Jujur awalnya bingung sama Google Flow. Tapi panduan kliknya jelas, tinggal ikutin satu-satu. [[Video pertama jadi sekitar 40 menit,]] itu udah termasuk bingung-bingungnya.',
  },
  {
    kind: 'chat',
    name: 'Sari Lestari',
    role: 'Seller frozen food',
    channel: 'DM Instagram',
    color: '#fcad70',
    time: '10.02',
    messages: [
      'kak aku mau share dikit',
      'format before-after nya cocok bgt buat produk aku',
      'minggu ini udah 3 video, ga perlu nunggu jadwal syuting lagi',
    ],
  },
  {
    kind: 'quote',
    name: 'Andre Wijaya',
    role: 'Digital marketer agensi',
    channel: 'Klien UMKM',
    color: '#a8c7fa',
    text: 'Buat klien UMKM yang budgetnya tipis, ini ngebantu banget. [[Kami bisa testing banyak hook dulu]] sebelum klien keluar uang buat produksi yang lebih besar.',
  },
  {
    kind: 'quote',
    name: 'Mega Anggraini',
    role: 'Owner parfum lokal',
    channel: 'TikTok Shop',
    color: '#6dd58c',
    text: 'Format sinematiknya bikin produk aku keliatan mahal. Labelnya kadang masih meleset sih, tapi tinggal generate ulang adegan itu aja. [[Hasil akhirnya aman.]]',
  },
  {
    kind: 'quote',
    name: 'Rizky Maulana',
    role: 'Mahasiswa, affiliate sampingan',
    channel: 'TikTok Affiliate',
    color: '#f28b82',
    text: 'Modal HP sama akun Google doang. Gak perlu tampil depan kamera, [[cocok buat yang pemalu kayak aku.]]',
  },
];

const FAQS = [
  {
    q: 'Apakah UGC Marketing langsung membuat videonya?',
    a: 'Tidak. UGC Marketing menyusun naskah dan prompt per adegan beserta panduan langkahnya. Videonya kamu generate sendiri di Google Flow, cukup salin dan tempel prompt yang sudah jadi.',
  },
  {
    q: 'Cocok untuk produk apa saja?',
    a: 'Skincare, fashion, makanan dan minuman, gadget, perlengkapan rumah, aplikasi, jasa, sampai produk digital. Selama produknya bisa ditunjukkan atau diceritakan, bisa dibuatkan iklan UGC-nya.',
  },
  {
    q: 'Apakah produk saya terlihat seperti aslinya?',
    a: 'Unggah foto produkmu sebagai referensi di Google Flow. Di format Sinematik, setiap prompt mengunci bentuk kemasan, logo, dan tulisan label agar sama dengan foto. Hasil akhir tetap bergantung pada Google Flow, jadi periksa setiap adegan dan generate ulang kalau labelnya berubah.',
  },
  {
    q: 'Boleh dipakai untuk iklan berbayar dan TikTok Affiliate?',
    a: 'Boleh, untuk konten organik maupun iklan berbayar. Ikuti aturan platform soal penandaan konten AI (misalnya label konten AI di TikTok dan Meta), dan jangan menjanjikan hasil produk yang tidak benar.',
  },
  {
    q: 'Harus jago menulis prompt atau copywriting?',
    a: 'Tidak perlu. Kamu cukup menulis nama produk dan kelebihannya. Hook, alur jualan, dialog, kamera, dan pencahayaan disusun otomatis.',
  },
  {
    q: 'Saya perlu akun apa saja?',
    a: 'Akun Google yang bisa membuka Google Flow. Kuota generate video mengikuti akun Google Flow kamu, UGC Marketing tidak menjual kredit atau token.',
  },
  {
    q: 'Durasi dan ukuran video apa saja yang didukung?',
    a: 'Durasi 15, 20, 30, atau 60 detik, dengan ukuran 9:16 untuk TikTok, Reels, dan Shorts, atau 16:9 untuk YouTube. Semua langkah juga nyaman dipakai dari HP.',
  },
];

/**
 * Silent preview: plays muted only while on screen, not clickable, and nothing
 * downloads before it scrolls into view.
 */
function VideoTile({ video, className = '' }: { video: ShowcaseVideo; className?: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [near, setNear] = useState(false);
  const isWide = video.aspect === '16:9';
  const ready = video.ready !== false;
  const files = showcaseFiles(video.id);

  // Load the poster only once the tile is close to the viewport.
  useEffect(() => {
    const el = ref.current;
    if (!el || !ready) return;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setNear(true);
          io.disconnect();
        }
      },
      { rootMargin: '400px 0px' }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [ready]);

  useEffect(() => {
    const el = ref.current;
    if (!el || !ready) return;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduceMotion) return;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) el.play().catch(() => undefined);
        else el.pause();
      },
      { threshold: 0.35 }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [ready]);

  const frame = `relative overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-subtle)] ${
    isWide ? 'aspect-video' : 'aspect-[9/16]'
  } ${className}`;

  if (!ready) {
    return (
      <div className={`${frame} !bg-[var(--bg-subtle)]`}>
        <div className="absolute inset-2.5 flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-[var(--border-soft)] p-3 text-center">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)]">
            <Film size={18} strokeWidth={2} />
          </span>
          <span className="text-[12px] font-bold text-[var(--text-secondary)]">Video menyusul</span>
        </div>
        <span className="absolute left-2.5 top-2.5 rounded-full fx-glass px-2.5 py-0.5 text-[11px] font-medium text-white">
          {video.style}
        </span>
      </div>
    );
  }

  return (
    <div className={frame}>
      <video
        ref={ref}
        src={resolveAssetUrl(files.preview)}
        poster={near ? resolveAssetUrl(files.poster) : undefined}
        muted
        loop
        playsInline
        preload="none"
        disablePictureInPicture
        aria-label={video.title}
        className="pointer-events-none absolute inset-0 h-full w-full object-cover"
      />
      <span className="absolute left-2.5 top-2.5 rounded-full fx-glass px-2.5 py-0.5 text-[11px] font-medium text-white">
        {video.style}
      </span>
    </div>
  );
}

function initials(name: string) {
  return name
    .replace(/^Bu\s+/i, '')
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();
}

function Highlighted({ text }: { text: string }) {
  return (
    <>
      {text.split(/(\[\[.*?\]\])/g).map((part, i) =>
        part.startsWith('[[') ? (
          <span
            key={i}
            className="text-[var(--text-primary)] underline decoration-[var(--accent)] decoration-2 underline-offset-[5px]"
          >
            {part.slice(2, -2)}
          </span>
        ) : (
          <span key={i}>{part}</span>
        )
      )}
    </>
  );
}

function Avatar({ name, color, size = 40 }: { name: string; color: string; size?: number }) {
  return (
    <span
      aria-hidden="true"
      style={{ backgroundColor: color, width: size, height: size }}
      className="flex shrink-0 items-center justify-center rounded-full text-[13px] font-medium text-[#111111]"
    >
      {initials(name)}
    </span>
  );
}

function TestimonialCard({ t }: { t: Testimonial }) {
  if (t.kind === 'chat') {
    return (
      <figure className="fx-card flex h-full w-[300px] flex-col rounded-2xl p-5 sm:w-[340px]">
        <div className="flex items-center gap-3 border-b border-[var(--border-soft)] pb-3.5">
          <Avatar name={t.name} color={t.color} size={34} />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[14px] font-medium">{t.name}</div>
            <div className="truncate text-[12px] text-[var(--text-tertiary)]">{t.role}</div>
          </div>
          <span className="rounded-full border border-[var(--border-soft)] px-2.5 py-0.5 text-[11px] text-[var(--text-secondary)]">
            via {t.channel}
          </span>
        </div>
        <blockquote className="mt-4 flex flex-1 flex-col items-start gap-1.5">
          {t.messages.map((m, i) => (
            <p
              key={m}
              className={`max-w-[92%] bg-[var(--bg-subtle)] px-3.5 py-2 text-[14px] leading-snug text-[var(--text-primary)] ${
                i === 0 ? 'rounded-2xl rounded-tl-md' : 'rounded-2xl rounded-l-md'
              }`}
            >
              {m}
            </p>
          ))}
        </blockquote>
        <figcaption className="mt-3 flex items-center justify-end gap-1 text-[11.5px] text-[var(--text-tertiary)] tnum">
          {t.time}
          <CheckCheck size={14} strokeWidth={2} className="text-[var(--accent-fg)]" />
        </figcaption>
      </figure>
    );
  }

  return (
    <figure className="fx-card flex h-full w-[300px] flex-col rounded-2xl p-5 sm:w-[360px]">
      <Quote size={22} strokeWidth={2} className="text-[var(--accent-fg)]" aria-hidden="true" />
      <blockquote className="mt-3 flex-1 text-[15px] leading-relaxed text-[var(--text-secondary)]">
        <Highlighted text={t.text} />
      </blockquote>
      <figcaption className="mt-5 flex items-center gap-3">
        <Avatar name={t.name} color={t.color} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[14.5px] font-medium">{t.name}</div>
          <div className="truncate text-[12.5px] text-[var(--text-tertiary)]">{t.role}</div>
        </div>
        <span className="shrink-0 rounded-full border border-[var(--border-soft)] bg-[var(--bg-subtle)] px-2.5 py-0.5 text-[11px] text-[var(--text-secondary)]">
          {t.channel}
        </span>
      </figcaption>
    </figure>
  );
}

/** Infinite row of cards. Pauses on hover/focus; static and scrollable with reduced motion. */
function TestimonialRow({ items, reverse = false, duration }: { items: Testimonial[]; reverse?: boolean; duration: number }) {
  const renderSet = (dup: boolean) =>
    items.map((t) => (
      <li key={`${dup ? 'd' : 'o'}-${t.name}`} className={`shrink-0 pr-4 ${dup ? 'fx-marquee-dup' : ''}`} aria-hidden={dup || undefined}>
        <TestimonialCard t={t} />
      </li>
    ));
  return (
    <div className="fx-marquee overflow-hidden py-2">
      <ul
        className="fx-marquee-track items-stretch"
        data-reverse={reverse}
        style={{ ['--marquee-duration' as string]: `${duration}s` }}
      >
        {renderSet(false)}
        {renderSet(true)}
      </ul>
    </div>
  );
}

function SectionHeading({ eyebrow, title, desc }: { eyebrow: string; title: string; desc?: string }) {
  return (
    <div className="mx-auto max-w-[720px] text-center">
      <div className=" text-[12px] font-bold text-[var(--accent-fg)]">
        {eyebrow}
      </div>
      <h2 className="mt-3 text-[30px] font-bold leading-[1.1] sm:text-[40px]">{title}</h2>
      {desc && (
        <p className="mt-4 text-[16px] leading-relaxed text-[var(--text-secondary)] sm:text-[17px]">{desc}</p>
      )}
    </div>
  );
}

function PrimaryCta({ label = 'Bikin Iklan UGC Pertamaku', size = 'lg' }: { label?: string; size?: 'md' | 'lg' }) {
  return (
    <AppLink
      className={`inline-flex items-center justify-center gap-2 rounded-full bg-[var(--brand-primary)] font-medium text-[#111111] transition-colors hover:bg-[var(--brand-hover)] ${
        size === 'lg' ? 'h-13 px-7 text-[16px]' : 'h-10 px-4.5 text-[14px]'
      }`}
    >
      {label}
      <ArrowRight size={size === 'lg' ? 19 : 16} strokeWidth={2} />
    </AppLink>
  );
}

export function LandingPage() {
  // UGC first: the page leads with product ads, other styles stay one tap away.
  const [styleFilter, setStyleFilter] = useState<ShowcaseStyle | null>('UGC');
  const heroVideos = HERO_VIDEO_IDS.map((id) => SHOWCASE_VIDEOS.find((v) => v.id === id)!);
  const gridVideos = styleFilter ? SHOWCASE_VIDEOS.filter((v) => v.style === styleFilter) : SHOWCASE_VIDEOS;
  const filterOptions: Array<{ value: ShowcaseStyle | null; label: string; count: number }> = [
    ...SHOWCASE_STYLES.map((s) => ({
      value: s,
      label: s,
      count: SHOWCASE_VIDEOS.filter((v) => v.style === s).length,
    })),
    { value: null, label: 'Semua', count: SHOWCASE_VIDEOS.length },
  ];

  useEffect(() => {
    const prev = document.title;
    document.title = 'UGC Marketing — Bikin Video Iklan UGC Produkmu Sendiri Pakai AI';
    return () => {
      document.title = prev;
    };
  }, []);

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* ==================== HEADER ==================== */}
      <header className="sticky top-0 z-40 bg-[var(--bg-canvas)]/85 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-[1180px] items-center justify-between gap-4 px-4 sm:px-6">
          <a href="#top" className="flex items-center gap-2.5">
            <StudioFlowLogo size={28} />
            <span className="font-display text-[17px] font-medium">UGC Marketing</span>
          </a>
          <nav aria-label="Navigasi halaman" className="hidden items-center gap-1 lg:flex">
            {NAV_LINKS.map((l) => (
              <a
                key={l.href}
                href={l.href}
                className="rounded-full px-3.5 py-1.5 text-[14px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--state-hover)] hover:text-[var(--text-primary)]"
              >
                {l.label}
              </a>
            ))}
          </nav>
          <PrimaryCta label="Bikin Iklan" size="md" />
        </div>
      </header>

      <main id="top">
        {/* ==================== HERO ==================== */}
        <section className="mx-auto grid max-w-[1180px] items-center gap-12 px-4 pb-16 pt-10 sm:px-6 md:pt-16 lg:grid-cols-[1.05fr_0.95fr] lg:gap-10 lg:pb-24">
          <div>
            <span className="inline-flex items-center gap-2 rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1 text-[11.5px] font-bold">
              <span className="h-2 w-2 rounded-full bg-[var(--accent)]" />
              Video iklan UGC AI · untuk seller & affiliate
            </span>
            <h1 className="mt-6 text-[38px] font-bold leading-[1.16] sm:text-[52px] lg:text-[58px]">
              Bikin video iklan UGC produkmu sendiri,{' '}
              <span className="inline-block whitespace-nowrap rounded-lg border border-[var(--border-default)] bg-[var(--brand-primary)] px-2 pb-[0.06em] leading-[1] text-[#111111]">
                tanpa sewa
              </span>{' '}
              kreator
            </h1>
            <p className="mt-6 max-w-[560px] text-[17px] leading-relaxed text-[var(--text-secondary)] sm:text-[18px]">
              Orang lebih percaya rekomendasi “orang biasa” daripada iklan yang kelihatan iklan. UGC Marketing
              menyusun naskah, hook 3 detik, dan prompt per adegan supaya kreator AI‑mu membawakan produkmu
              dengan gaya review jujur ala TikTok. Salin ke Google Flow, iklannya jadi.
            </p>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center">
              <PrimaryCta />
              <a
                href="#hasil"
                className="inline-flex h-13 items-center justify-center gap-2 rounded-full border border-[var(--border-strong)] px-6 text-[16px] font-medium transition-colors hover:bg-[var(--state-hover)]"
              >
                <Play size={17} strokeWidth={2} /> Lihat contoh iklan
              </a>
            </div>
            <ul className="mt-5 flex flex-wrap gap-x-5 gap-y-2 text-[13.5px] font-semibold text-[var(--text-secondary)]">
              {['Tanpa syuting', 'Tanpa API key', 'Pakai akun Google Flow kamu sendiri'].map((t) => (
                <li key={t} className="inline-flex items-center gap-1.5">
                  <ShieldCheck size={15} strokeWidth={2} className="text-[var(--accent-fg)]" />
                  {t}
                </li>
              ))}
            </ul>
            <dl className="mt-9 grid max-w-[580px] grid-cols-2 gap-3 sm:grid-cols-4">
              {HERO_FACTS.map((f) => (
                <div
                  key={f.label}
                  className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2.5"
                >
                  <dt className="sr-only">{f.label}</dt>
                  <dd className="font-display text-[24px] font-bold leading-none tnum">{f.value}</dd>
                  <dd className="mt-1 text-[12.5px] font-semibold leading-snug text-[var(--text-tertiary)]">{f.label}</dd>
                </div>
              ))}
            </dl>
          </div>

          {/* Hero video stack */}
          <div className="relative mx-auto grid w-full max-w-[520px] grid-cols-3 items-center gap-3 sm:gap-4">
            <VideoTile video={heroVideos[0]} className="-rotate-3" />
            <VideoTile video={heroVideos[1]} className="z-10 scale-[1.12]" />
            <VideoTile video={heroVideos[2]} className="rotate-3" />
          </div>
        </section>

        {/* ==================== COST CONTRAST ==================== */}
        <section id="biaya" className="scroll-mt-20 border-y border-[var(--border-strong)] bg-[var(--bg-surface)] py-16 sm:py-24">
          <div className="mx-auto max-w-[1180px] px-4 sm:px-6">
            <SectionHeading
              eyebrow="Hitung-hitungan iklan"
              title="Satu video UGC bisa makan ratusan ribu. Padahal iklan butuh banyak variasi."
              desc="Iklan jarang menang di percobaan pertama. Seller yang serius menguji banyak hook dan angle sampai ketemu yang laku. Kalau setiap video harus sewa kreator, budget habis sebelum pemenangnya ketemu."
            />
            <div className="mx-auto mt-12 grid max-w-[980px] gap-5 md:grid-cols-2">
              <div className="rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-subtle)] p-6">
                <div className=" text-[12px] font-bold text-[var(--text-tertiary)]">
                  Cara lama
                </div>
                <h3 className="mt-2 text-[22px] font-bold">Sewa kreator UGC</h3>
                <ul className="mt-5 space-y-3">
                  {OLD_WAY.map((t) => (
                    <li key={t} className="flex items-start gap-3 text-[15px] leading-relaxed text-[var(--text-secondary)]">
                      <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)]">
                        <X size={14} strokeWidth={3} />
                      </span>
                      {t}
                    </li>
                  ))}
                </ul>
              </div>
              <div className="fx-card rounded-2xl !bg-[var(--brand-primary)] p-6 text-[#111111]">
                <div className=" text-[12px] font-bold opacity-70">
                  Cara UGC Marketing
                </div>
                <h3 className="mt-2 text-[22px] font-bold">Kreator AI milikmu sendiri</h3>
                <ul className="mt-5 space-y-3">
                  {NEW_WAY.map((t) => (
                    <li key={t} className="flex items-start gap-3 text-[15px] font-semibold leading-relaxed">
                      <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border border-[var(--border-default)] bg-[#111111] text-[var(--brand-primary)]">
                        <Check size={14} strokeWidth={3} />
                      </span>
                      {t}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </section>

        {/* ==================== SHOWCASE ==================== */}
        <section id="hasil" className="mx-auto max-w-[1180px] scroll-mt-20 px-4 py-16 sm:px-6 sm:py-24">
          <SectionHeading
            eyebrow="Contoh hasil"
            title="Terlihat seperti direkam pakai HP, padahal tanpa syuting"
            desc="Semua video di bawah digenerate di Google Flow dari prompt UGC Marketing. Gaya kreator yang natural, dan wajah karakternya tetap sama dari adegan ke adegan."
          />
          <div role="group" aria-label="Filter style video" className="mt-10 flex flex-wrap justify-center gap-2">
            {filterOptions.map((o) => {
              const active = styleFilter === o.value;
              return (
                <button
                  key={o.label}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setStyleFilter(o.value)}
                  className={`inline-flex h-10 items-center gap-2 rounded-xl border border-[var(--border-strong)] px-4 text-[14px] font-bold transition-transform ${
                    active
                      ? 'bg-[var(--state-active)] text-[var(--text-primary)]'
                      : 'bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
                  }`}
                >
                  {o.label}
                  <span className=" text-[12px] opacity-60 tnum">{o.count}</span>
                </button>
              );
            })}
          </div>
          <div className="mt-8 grid grid-cols-2 gap-4 sm:grid-cols-3 sm:gap-5 lg:grid-cols-4">
            {gridVideos.map((v) => (
              <VideoTile key={v.id} video={v} className={v.aspect === '16:9' ? 'col-span-2' : ''} />
            ))}
          </div>
        </section>

        {/* ==================== WHY UGC ==================== */}
        <section id="kenapa-ugc" className="scroll-mt-20 border-y border-[var(--border-soft)] bg-[var(--bg-surface)] py-16 text-[var(--text-primary)] sm:py-24">
          <div className="mx-auto max-w-[1180px] px-4 sm:px-6">
            <div className="mx-auto max-w-[720px] text-center">
              <div className=" text-[12px] font-bold text-[var(--brand-primary)]">
                Kenapa UGC
              </div>
              <h2 className="mt-3 text-[30px] font-bold leading-[1.1] sm:text-[40px]">
                Orang membeli dari orang, bukan dari brosur
              </h2>
              <p className="mt-4 text-[16px] leading-relaxed opacity-75 sm:text-[17px]">
                Iklan gaya UGC bekerja karena mengikuti cara otak penonton memutuskan. UGC Marketing menanamkan
                empat prinsip ini di setiap naskah, jadi kamu tidak perlu menghafalnya.
              </p>
            </div>
            <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {WHY_UGC.map((f, i) => {
                const Icon = f.icon;
                return (
                  <div key={f.title} className="rounded-2xl border border-[var(--border-soft)] bg-[var(--bg-subtle)] p-6">
                    <div className="flex items-center justify-between">
                      <span className="flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--border-default)] bg-[var(--brand-primary)] text-[#111111]">
                        <Icon size={20} strokeWidth={2} />
                      </span>
                      <span className=" text-[13px] font-bold opacity-50">0{i + 1}</span>
                    </div>
                    <h3 className="mt-4 text-[19px] font-bold">{f.title}</h3>
                    <p className="mt-2 text-[14.5px] leading-relaxed opacity-75">{f.desc}</p>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* ==================== SALES FORMATS ==================== */}
        <section id="format" className="mx-auto max-w-[1180px] scroll-mt-20 px-4 py-16 sm:px-6 sm:py-24">
          <SectionHeading
            eyebrow="10 format jualan"
            title="Pilih cara jualan yang cocok dengan produkmu"
            desc="Bingung mulai dari mana? Mulai dari Review Jujur ala Affiliate, format paling aman untuk hampir semua produk."
          />
          <div className="mt-12 grid gap-5 md:grid-cols-2 lg:grid-cols-3">
            {FORMAT_GROUPS.map((g) => (
              <div key={g.title} className="fx-card rounded-2xl p-6">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-[22px] font-bold">{g.title}</h3>
                  <span className="rounded-md border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] font-bold">
                    {g.tag}
                  </span>
                </div>
                <p className="mt-2 text-[14.5px] leading-relaxed text-[var(--text-secondary)]">{g.desc}</p>
                <ul className="mt-5 space-y-2.5">
                  {g.items.map((it) => (
                    <li
                      key={it.name}
                      className={`rounded-xl border px-4 py-3 ${
                        it.recommended
                          ? 'fx-selected'
                          : 'border-[var(--border-strong)] bg-[var(--bg-surface)]'
                      }`}
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[15.5px] font-bold">{it.name}</span>
                        {it.recommended && (
                          <span className="rounded-full bg-white px-2 py-0.5 text-[10.5px] font-medium text-[#111111]">
                            Mulai dari sini
                          </span>
                        )}
                      </div>
                      <p
                        className={`mt-0.5 text-[13.5px] leading-relaxed ${
                          it.recommended ? 'opacity-80' : 'text-[var(--text-secondary)]'
                        }`}
                      >
                        {it.desc}
                      </p>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>

        {/* ==================== HOW IT WORKS ==================== */}
        <section id="cara-kerja" className="scroll-mt-20 border-y border-[var(--border-strong)] bg-[var(--bg-surface)] py-16 sm:py-24">
          <div className="mx-auto max-w-[1180px] px-4 sm:px-6">
            <SectionHeading
              eyebrow="Cara kerja"
              title="Empat langkah, iklan siap digenerate"
              desc="Kamu cukup kenal produkmu. Naskah jualan, kamera, dan gerakan di setiap adegan disusun UGC Marketing."
            />
            <ol className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {STEPS.map((s, i) => (
                <li key={s.title} className="fx-card rounded-2xl p-5">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--border-default)] bg-[var(--brand-primary)] text-[16px] font-bold text-[#111111]">
                    {i + 1}
                  </div>
                  <h3 className="mt-4 text-[18px] font-bold">{s.title}</h3>
                  <p className="mt-2 text-[14px] leading-relaxed text-[var(--text-secondary)]">{s.desc}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* ==================== FEATURES ==================== */}
        <section id="fitur" className="mx-auto max-w-[1180px] scroll-mt-20 px-4 py-16 sm:px-6 sm:py-24">
          <SectionHeading
            eyebrow="Fitur"
            title="Semua yang dibutuhkan iklan UGC yang menjual"
          />
          <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map((f) => {
              const Icon = f.icon;
              return (
                <div key={f.title} className="fx-card rounded-2xl p-6">
                  <span className="flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--border-default)] bg-[var(--brand-primary)] text-[#111111]">
                    <Icon size={20} strokeWidth={2} />
                  </span>
                  <h3 className="mt-4 text-[19px] font-bold">{f.title}</h3>
                  <p className="mt-2 text-[14.5px] leading-relaxed text-[var(--text-secondary)]">{f.desc}</p>
                </div>
              );
            })}
          </div>
        </section>

        {/* ==================== STYLES ==================== */}
        <section className="border-t border-[var(--border-strong)] bg-[var(--bg-surface)] py-16 sm:py-24">
          <div className="mx-auto max-w-[1180px] px-4 sm:px-6">
            <SectionHeading
              eyebrow="Di luar UGC"
              title="Butuh gaya lain? Ada 8 style visual"
              desc="Dari rekaman HP kreator sampai iklan TV sinematik, kartun 3D, dan clay. Cocok untuk variasi kreatif atau konten edukasi brand. Gaya yang dipilih ikut terkunci di setiap adegan."
            />
            <div className="mt-12 grid grid-cols-2 gap-4 sm:gap-5 lg:grid-cols-4">
              {STYLES.map((s) => (
                <figure key={s.file} className="fx-card overflow-hidden rounded-2xl">
                  <img
                    src={resolveAssetUrl(`/style-previews/${s.file}.webp`)}
                    alt={`Contoh style ${s.name}`}
                    loading="lazy"
                    decoding="async"
                    width={400}
                    height={300}
                    className="aspect-[4/3] w-full border-b border-[var(--border-strong)] object-cover"
                  />
                  <figcaption className="flex items-start gap-2 px-3 py-2.5 text-[13.5px] font-bold leading-snug">
                    <Layers size={14} strokeWidth={2} className="mt-[3px] shrink-0 text-[var(--accent-fg)]" />
                    <span>{s.name}</span>
                  </figcaption>
                </figure>
              ))}
            </div>
          </div>
        </section>

        {/* ==================== TESTIMONIALS ==================== */}
        <section id="testimoni" className="scroll-mt-20 overflow-hidden border-t border-[var(--border-strong)] py-16 sm:py-24">
          <div className="mx-auto max-w-[1180px] px-4 sm:px-6">
            <SectionHeading
              eyebrow="Kata mereka"
              title="Dari seller, affiliate, sampai ibu katering rumahan"
              desc="Cerita pengguna setelah bikin iklan UGC pertamanya. Apa adanya, termasuk bagian yang masih perlu diakalin."
            />
          </div>
          <div className="mt-12 space-y-4">
            <TestimonialRow items={TESTIMONIALS_TOP} duration={70} />
            <TestimonialRow items={TESTIMONIALS_BOTTOM} duration={80} reverse />
          </div>
          <div className="mx-auto mt-10 flex max-w-[1180px] flex-col items-center gap-4 px-4 text-center sm:px-6">
            <p className="text-[15px] text-[var(--text-secondary)]">Giliran produkmu yang dibikinin iklannya.</p>
            <PrimaryCta label="Coba Bikin Sekarang" size="md" />
          </div>
        </section>

        {/* ==================== FAQ ==================== */}
        <section id="faq" className="scroll-mt-20 border-t border-[var(--border-strong)] py-16 sm:py-24">
          <div className="mx-auto max-w-[780px] px-4 sm:px-6">
            <SectionHeading eyebrow="FAQ" title="Yang sering ditanyakan" />
            <div className="mt-10 space-y-3">
              {FAQS.map((f) => (
                <details
                  key={f.q}
                  className="group rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)]"
                >
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-5 py-4 text-[16px] font-bold [&::-webkit-details-marker]:hidden">
                    {f.q}
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[var(--border-strong)] group-open:bg-[var(--brand-primary)] group-open:text-[#111111]">
                      <span className=" text-[16px] leading-none transition-transform group-open:rotate-45">+</span>
                    </span>
                  </summary>
                  <p className="px-5 pb-5 text-[15px] leading-relaxed text-[var(--text-secondary)]">{f.a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        {/* ==================== FINAL CTA ==================== */}
        <section className="border-y border-[var(--border-soft)] bg-[var(--bg-surface)] text-[var(--text-primary)]">
          <div className="mx-auto flex max-w-[1180px] flex-col items-start gap-6 px-4 py-14 sm:px-6 md:flex-row md:items-center md:justify-between">
            <div>
              <h2 className="text-[30px] font-bold leading-[1.1] sm:text-[38px]">
                Produkmu layak dapat iklan yang ditonton sampai habis.
              </h2>
              <p className="mt-2 text-[16px] text-[var(--text-secondary)]">
                Tulis nama produknya, pilih format jualan, salin prompt ke Google Flow. Iklan UGC pertamamu bisa jadi hari ini.
              </p>
            </div>
            <AppLink className="inline-flex h-13 shrink-0 items-center gap-2 rounded-full bg-[var(--brand-primary)] px-7 text-[16px] font-medium text-[#111111] transition-colors hover:bg-[var(--brand-hover)]">
              Bikin Iklan UGC Sekarang <ArrowRight size={19} strokeWidth={2} />
            </AppLink>
          </div>
        </section>
      </main>

      <footer className="mx-auto flex max-w-[1180px] flex-col items-center justify-between gap-3 px-4 py-8 text-[13px] font-semibold text-[var(--text-tertiary)] sm:flex-row sm:px-6">
        <div className="flex items-center gap-2">
          <StudioFlowLogo size={22} />
          <span>UGC Marketing · Video iklan AI untuk Google Flow</span>
        </div>
        <span>Google Flow adalah layanan milik Google.</span>
      </footer>
    </div>
  );
}
