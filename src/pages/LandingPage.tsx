// Landing page /video-ai (halaman utama / ada di public/affiliasi): penawaran "tinggal klik, video jadi" (teks hero dari draf videjualan.html),
// tema putih-merah-hitam. Harga diambil dari paket di server (sama dengan halaman Kredit).
// Gaya ada di ./landing/ugc-landing.css, semuanya di bawah kelas .ul supaya tidak bocor ke aplikasi.
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { DEFAULT_PACKAGES, DEFAULT_PAYMENT_METHODS, formatRupiah, homePath, useSession } from '@/lib/session';
import { VideoJualanMark } from '@/components/ui/StudioFlowLogos';
import { ChatGPTLogo, ClaudeLogo, GeminiLogo } from '@/components/ui/AiLogos';
import './landing/ugc-landing.css';

const BASE = import.meta.env.BASE_URL;
const lp = (file: string) => `${BASE}lp/${file}`;
const WA = 'https://wa.me/628212638792?text=' + encodeURIComponent('Halo, saya mau tanya soal Video Jualan');
const FONT_URL = 'https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap';
/** 1 video iklan 20 detik = 4 adegan = 4 kredit. */
const SCENES_PER_AD = 4;

interface Example {
  file: string;
  title: string;
  /** Video lengkap bersuara untuk pop-up. Tanpa ini pop-up memutar preview (tanpa suara). */
  full?: string;
  poster?: string;
}

const EXAMPLES: Example[] = [
  { file: 'ugc-barmen', title: 'Iklan sabun cuci muka pria, 20 detik', full: 'hasil-iklan-barmen-20dtk.mp4', poster: 'hasil-iklan-barmen-poster.webp' },
  { file: 'ugc-hijab-ngobrol-kamera', title: 'Ngobrol santai ke kamera, avatar berhijab', full: 'ugc-hijab-ngobrol-kamera-suara.mp4' },
  { file: 'ugc-hijab-demo-aplikasi', title: 'Jelasin aplikasi sambil pegang HP', full: 'ugc-hijab-demo-aplikasi-suara.mp4' },
  { file: 'ugc-hijab-kerja-laptop', title: 'Bagi tips kerja di depan laptop', full: 'ugc-hijab-kerja-laptop-suara.mp4' },
  { file: 'ugc-hijab-mencatat', title: 'Jelasin langkah sambil mencatat', full: 'ugc-hijab-mencatat-suara.mp4' },
  { file: 'ugc-ngobrol-kamera', title: 'Review produk langsung ke kamera' },
  { file: 'ugc-demo-aplikasi', title: 'Demo aplikasi di HP' },
  { file: 'ugc-ngobrol-kamar', title: 'Rekomendasi santai dari kamar' },
  { file: 'ugc-kerja-meja', title: 'Pakai produk sambil kerja di meja' },
  { file: 'ugc-mencatat', title: 'Menjelaskan sambil mencatat' },
  { file: 'ugc-latar-polos', title: 'Ngomong ke kamera, latar polos' },
  { file: 'ugc-perpustakaan', title: 'Cerita pengalaman dari perpustakaan' },
];

const HERO_STEPS = ['Upload foto + nama produk', 'Naskah, avatar, suara dibuat', 'Video jadi · tinggal unduh'];

function useFont() {
  useEffect(() => {
    if (document.querySelector(`link[href="${FONT_URL}"]`)) return;
    const l = document.createElement('link');
    l.rel = 'stylesheet';
    l.href = FONT_URL;
    document.head.appendChild(l);
  }, []);
}

/** Video hero baru dimuat setelah halaman siap, supaya yang tampil pertama cukup poster 17 KB. */
function HeroPhone() {
  const ref = useRef<HTMLVideoElement>(null);
  const [step, setStep] = useState(0);
  useEffect(() => {
    const t = window.setTimeout(() => {
      const v = ref.current;
      if (!v) return;
      v.preload = 'auto';
      v.src = lp('hasil-iklan-barmen-20dtk.mp4');
      void v.play().catch(() => undefined);
    }, 900);
    const s = window.setInterval(() => setStep((x) => (x + 1) % HERO_STEPS.length), 2600);
    return () => {
      window.clearTimeout(t);
      window.clearInterval(s);
    };
  }, []);
  return (
    <div className="ul-phone-wrap">
      <div className="ul-float a">
        <span className="dot">✍️</span>
        <span>
          Naskah + hook 3 detik
          <small>dibuat otomatis</small>
        </span>
      </div>
      <div className="ul-float b">
        <span className="dot">🗣️</span>
        <span>
          Avatar ngomong
          <small>suara & bibir sinkron</small>
        </span>
      </div>
      <div className="ul-phone" aria-label="Contoh video iklan jadi">
        <video
          ref={ref}
          poster={lp('hasil-iklan-barmen-poster.webp')}
          muted
          loop
          playsInline
          preload="none"
          aria-label="Contoh video iklan sabun cuci muka pria, 20 detik"
        />
        <div className="ul-steps" aria-hidden>
          {HERO_STEPS.map((t, i) => (
            <div key={t} className={`ul-step-chip ${i === step ? 'on' : ''}`}>
              <b>{i + 1}</b>
              {t}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Kartu contoh: poster dulu, preview video diputar saat kartu terlihat (satu per kartu, tanpa suara). */
function ExampleCard({ file, title, badge, hasSound, onOpen }: { file: string; title: string; badge?: string; hasSound: boolean; onOpen: () => void }) {
  const ref = useRef<HTMLElement>(null);
  const vid = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || !('IntersectionObserver' in window)) return;
    const io = new IntersectionObserver(
      ([e]) => {
        const v = vid.current;
        if (!v) return;
        if (e.isIntersecting && e.intersectionRatio > 0.6) {
          if (!v.src) v.src = lp(`${file}-preview.mp4`);
          void v.play().then(() => setPlaying(true)).catch(() => undefined);
        } else if (!v.paused) {
          v.pause();
          setPlaying(false);
        }
      },
      { threshold: [0, 0.6, 1] }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [file]);
  return (
    <figure
      ref={ref}
      className={`ul-card ${playing ? 'playing' : ''}`}
      style={{ margin: 0 }}
      role="button"
      tabIndex={0}
      aria-label={`Putar video: ${title}`}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpen();
        }
      }}
    >
      <img src={lp(`${file}.webp`)} alt={title} loading="lazy" decoding="async" width={360} height={560} />
      <video ref={vid} muted loop playsInline preload="none" aria-hidden style={{ opacity: playing ? 1 : 0 }} />
      {badge && <span className="ul-badge">{badge}</span>}
      <span className="ul-play" aria-hidden>
        ▶
      </span>
      <span className="ul-sound" aria-hidden>
        {hasSound ? '🔊 Klik untuk dengar' : 'Klik untuk putar'}
      </span>
      <figcaption>{title}</figcaption>
    </figure>
  );
}

interface UseCase {
  icon: 'photo' | 'shirt' | 'drama' | 'text';
  label: string;
  tag?: string;
  hot?: boolean;
  title: string;
  body: string;
  give: string;
  get: string;
  fit: string;
}

// Testimoni pengguna (teks apa adanya). [[...]] = kalimat yang disorot.
const TESTIMONIALS = [
  {
    name: 'Bagas Pratama',
    color: '#a8c7fa',
    text: 'bagus bgt sih, [[gaperlu pindah2 web lagi]], langsung jadi videonya disini',
  },
  {
    name: 'Siti Rahmawati',
    color: '#6dd58c',
    text: 'alhamdulillah kebantu banget buat jualan harian. [[lumayan bgt ngirit biaya endorse]] hehe',
  },
  {
    name: 'Dimas Saputra',
    color: '#fdd663',
    text: 'cocok bgt buat yg mager syuting tp tetep butuh video tiap hari wkwk. [[simple, cepet, hasilnya jg oke buat iklan]]',
  },
  {
    name: 'Dewi Anggraini',
    color: '#f28b82',
    text: 'alhamdulillah nemu ini, soalnya jualan sendiri gaada tim jd biasanya keteteran banget bikin konten. [[sekarang tiap malem tinggal generate beberapa video buat stok besok]], cepet bgt gak makan waktu',
  },
  {
    name: 'Fitri Handayani',
    color: '#d7aefb',
    text: 'bismillah moga makin laris jualannya. selama ini paling males kalo udah disuruh bikin video iklan soalnya gak pede depan kamera, [[pake ini bisa tetep rutin posting tanpa harus syuting sendiri]]',
  },
  {
    name: 'Yusuf Hakim',
    color: '#78d9ec',
    text: 'jujur paling enak pake ini sih soalnya gak usah ribet pindah-pindah aplikasi lagi, [[dari ide sampe jadi videonya langsung beres di satu tempat]]. buat orang awam kayak saya juga gampang ngertinya',
  },
];

function highlight(text: string): ReactNode {
  return text.split(/(\[\[.*?\]\])/).map((part, i) =>
    part.startsWith('[[') ? <mark key={i}>{part.slice(2, -2)}</mark> : <Fragment key={i}>{part}</Fragment>
  );
}

const USE_CASES: UseCase[] = [
  {
    icon: 'photo',
    label: 'Iklan UGC',
    title: 'Iklan UGC dari foto produk',
    body: 'Upload foto produk, pilih avatar atau pakai wajahmu. Avatar ngomong santai sambil menunjukkan produk, persis gaya review di TikTok dan Reels.',
    give: 'foto produk + nama',
    get: 'iklan UGC 9:16 siap posting',
    fit: 'seller online, UMKM, brand',
  },
  {
    icon: 'shirt',
    label: 'Affiliate',
    tag: 'BARU',
    title: 'Affiliate & Try-On',
    body: 'Buat affiliator TikTok & Shopee: review jujur, outfit check (mirror selfie, putar badan, detail bahan), sampai try-on haul 2–4 produk dengan transisi ganti baju.',
    give: 'foto produk affiliate',
    get: 'konten affiliate siap upload',
    fit: 'affiliator, reseller fashion',
  },
  {
    icon: 'drama',
    label: 'Drama AI',
    tag: 'BARU',
    hot: true,
    title: 'Drama pendek yang bikin nonton sampai habis',
    body: 'Drama iklan (masalah, konflik, lalu produkmu jadi solusinya) atau drama cerita bersambung dengan cliffhanger. Tokohnya sama di setiap adegan, bisa lanjut Part 2, 3, dan seterusnya.',
    give: 'produk atau ide cerita',
    get: 'drama 15–60 detik',
    fit: 'kreator konten, brand storytelling',
  },
  {
    icon: 'text',
    label: 'Text to Video',
    tag: 'BARU',
    title: 'Ketik ide, langsung jadi video',
    body: 'Cukup tulis idemu: pemandangan, B-roll produk, adegan drama, atau kreator ngomong ke kamera. 5–15 detik, tegak atau mendatar, tanpa perlu foto.',
    give: 'kalimat ide video',
    get: 'video siap pakai',
    fit: 'B-roll, konten cepat, ide iklan',
  },
];

const fmtTime = (t: number) => {
  if (!Number.isFinite(t)) return '0:00';
  const s = Math.floor(t);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/** Pop-up video contoh: suara baru menyala setelah pengunjung mengeklik (bukan autoplay bersuara). */
function VideoLightbox({ items, index, onIndex, onClose }: { items: Example[]; index: number; onIndex: (i: number) => void; onClose: () => void }) {
  const item = items[index];
  const vid = useRef<HTMLVideoElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [time, setTime] = useState(0);
  const [dur, setDur] = useState(0);
  const hasSound = Boolean(item.full);
  const go = (d: number) => onIndex((index + d + items.length) % items.length);

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeRef.current?.focus();
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight') go(1);
      else if (e.key === 'ArrowLeft') go(-1);
      else if (e.key === ' ') {
        e.preventDefault();
        toggle();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // Video baru: putar dari awal dengan suara (dipicu klik pengunjung, jadi browser mengizinkan).
  useEffect(() => {
    const v = vid.current;
    if (!v) return;
    setTime(0);
    setDur(0);
    v.muted = muted;
    void v.play().catch(() => setPlaying(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index]);

  const toggle = () => {
    const v = vid.current;
    if (!v) return;
    if (v.paused) void v.play();
    else v.pause();
  };
  const seek = (e: React.MouseEvent<HTMLDivElement>) => {
    const v = vid.current;
    if (!v || !dur) return;
    const r = e.currentTarget.getBoundingClientRect();
    v.currentTime = Math.min(Math.max((e.clientX - r.left) / r.width, 0), 1) * dur;
  };

  return (
    <div className="ul-lb" role="dialog" aria-modal="true" aria-label={item.title} onClick={onClose}>
      <div className="ul-lb-inner" onClick={(e) => e.stopPropagation()}>
        <button ref={closeRef} type="button" className="ul-lb-close" aria-label="Tutup" onClick={onClose}>
          ✕
        </button>
        <button type="button" className="ul-lb-nav prev" aria-label="Video sebelumnya" onClick={() => go(-1)}>
          ‹
        </button>
        <div className="ul-lb-player">
          <video
            key={item.file}
            ref={vid}
            src={lp(item.full ?? `${item.file}-preview.mp4`)}
            poster={lp(item.poster ?? `${item.file}.webp`)}
            playsInline
            loop
            preload="auto"
            onClick={toggle}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
            onLoadedMetadata={(e) => setDur(e.currentTarget.duration)}
          />
          {!playing && (
            <button type="button" className="ul-lb-big" aria-label="Putar" onClick={toggle}>
              ▶
            </button>
          )}
          <div className="ul-lb-bar">
            <button type="button" className="ul-lb-btn" aria-label={playing ? 'Jeda' : 'Putar'} onClick={toggle}>
              {playing ? '❚❚' : '▶'}
            </button>
            <div className="ul-lb-track" onClick={seek} role="slider" aria-label="Posisi video" aria-valuemin={0} aria-valuemax={Math.round(dur)} aria-valuenow={Math.round(time)} tabIndex={-1}>
              <i style={{ width: dur ? `${(time / dur) * 100}%` : '0%' }} />
            </div>
            <span className="ul-lb-time">
              {fmtTime(time)} / {fmtTime(dur)}
            </span>
            {hasSound && (
              <button
                type="button"
                className="ul-lb-btn"
                aria-label={muted ? 'Nyalakan suara' : 'Matikan suara'}
                onClick={() => {
                  const v = vid.current;
                  if (!v) return;
                  v.muted = !v.muted;
                  setMuted(v.muted);
                }}
              >
                {muted ? '🔇' : '🔊'}
              </button>
            )}
          </div>
        </div>
        <button type="button" className="ul-lb-nav next" aria-label="Video berikutnya" onClick={() => go(1)}>
          ›
        </button>
        <div className="ul-lb-cap">
          <b>{item.title}</b>
          <span>
            {index + 1} / {items.length} · {hasSound ? 'Dengan suara' : 'Cuplikan tanpa suara'} · Dibuat dengan AI, tanpa syuting
          </span>
        </div>
      </div>
    </div>
  );
}

const Icon = {
  photo: (
    <svg viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <circle cx="9" cy="11" r="2" />
      <path d="m21 16-5-5-8 8" />
    </svg>
  ),
  face: (
    <svg viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round">
      <circle cx="12" cy="9" r="4" />
      <path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" />
    </svg>
  ),
  drama: (
    <svg viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 5h16v11H8l-4 4z" />
      <path d="M8 9h8M8 12h5" />
    </svg>
  ),
  text: (
    <svg viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 7V5h16v2M9 19h6M12 5v14" />
    </svg>
  ),
  shirt: (
    <svg viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2" strokeLinejoin="round">
      <path d="M8 3 4 6l2 4 2-1v12h8V9l2 1 2-4-4-3c-.5 1.5-2 2.5-4 2.5S8.5 4.5 8 3Z" />
    </svg>
  ),
};

const AI_EDITS = [
  ['🎬', 'Gabung & potong klip', '20 transisi halus, atur kecepatan'],
  ['💬', 'Subtitle karaoke', 'Kata menyala pas diucapkan, ala TikTok'],
  ['🎵', 'Musik auto-ducking', 'Otomatis mengecil saat ada yang ngomong'],
  ['🪟', 'Video di atas video', 'PiP, split screen, reaction'],
  ['🟩', 'Green screen', 'Latar hijau hilang dalam sekali perintah'],
  ['🔍', 'Zoom punch-in', 'Kamera ngedeketin produk pas hook'],
  ['🏷️', 'Logo, harga, CTA', 'End card jualan siap closing'],
  ['📐', 'Semua ukuran', '9:16 · 1:1 · 4:5 · 16:9'],
] as const;

/** Section editor video: setelah video jadi, langsung diedit di aplikasi (mockup ringan dari HTML, bukan screenshot). */
function EditorSection({ ctaTo }: { ctaTo: string }) {
  const clips = ['ugc-hijab-ngobrol-kamera', 'ugc-hijab-demo-aplikasi', 'ugc-hijab-mencatat'];
  return (
    <section className="ul-band ul-tint" id="editor">
      <div className="ul-wrap">
        <div className="ul-ed-head">
          <span className="ul-ed-new">
            <i /> BARU · Editor video gratis
          </span>
          <h2>
            Video jadi? <em>Langsung edit di sini.</em>
          </h2>
          <p className="ul-lead">
            Nggak perlu unduh dulu lalu buka aplikasi edit lain. Klik <b>Edit</b> di video yang baru jadi, editor ala CapCut langsung
            terbuka: gabung adegan, kasih teks harga, musik, stiker, transisi, lalu ekspor. <b>Bisa dari HP maupun laptop.</b>
          </p>
        </div>

        <div className="ul-ed-mock" aria-hidden="true">
          <div className="ul-ed-top">
            <span className="back">←</span>
            <span className="name">Iklan hijab · draf</span>
            <span className="ratio">9:16</span>
            <span className="exp">Ekspor</span>
          </div>
          <div className="ul-ed-body">
            <div className="ul-ed-rail">
              {['Media', 'Audio', 'Teks', 'Stiker', 'Efek', 'Filter'].map((t, i) => (
                <span key={t} className={i === 2 ? 'on' : ''}>
                  <i />
                  {t}
                </span>
              ))}
            </div>
            <div className="ul-ed-stage">
              <div className="ul-ed-frame">
                <img src={lp(`${clips[0]}.webp`)} alt="" loading="lazy" decoding="async" width={360} height={560} />
                <img className="stk" src={`${BASE}stickers/sale.png`} alt="" loading="lazy" decoding="async" width={120} height={120} />
                <span className="txt">Cuma Rp49.000</span>
              </div>
            </div>
            <div className="ul-ed-insp">
              <b>Edit teks</b>
              <span className="field">Cuma Rp49.000</span>
              <small>Gaya</small>
              <div className="sw">
                <span />
                <span className="on" />
                <span />
              </div>
              <small>Animasi</small>
              <div className="chips">
                <span className="on">Pop</span>
                <span>Naik</span>
                <span>Pudar</span>
              </div>
            </div>
          </div>
          <div className="ul-ed-tl">
            <span className="ph">
              <i />
            </span>
            <div className="row clips">
              {clips.map((c) => (
                <span key={c} style={{ backgroundImage: `url(${lp(`${c}.webp`)})` }} />
              ))}
            </div>
            <div className="row">
              <span className="bar text">T Cuma Rp49.000</span>
              <span className="bar stk">SALE</span>
            </div>
            <div className="row">
              <span className="bar music">♪ musik-latar.mp3</span>
            </div>
          </div>
        </div>

        <div className="ul-ed-foot">
          <div className="ul-ed-flow">
            <span>
              <b>1</b> Video jadi
            </span>
            <span>
              <b>2</b> Klik Edit
            </span>
            <span>
              <b>3</b> Ekspor &amp; unduh
            </span>
          </div>
          <p>
            <b>Edit dan ekspor gratis</b>, nggak motong kredit. Draf tersimpan otomatis, jadi bisa dilanjut kapan saja.
          </p>
          <Link to={ctaTo} className="ul-btn">
            Coba editornya
          </Link>
        </div>
      </div>
    </section>
  );
}

/** Section "AI Agent / MCP": Video Jualan bisa dipakai & diedit langsung dari Claude, ChatGPT, Gemini. */
function AiAgentSection({ ctaTo }: { ctaTo: string }) {
  return (
    <section className="ul-band ul-ai" id="ai-agent">
      <div className="ul-wrap">
        <div className="ul-ai-head">
          <span className="ul-ai-new">
            <i /> BARU · Terhubung lewat MCP
          </span>
          <h2>
            Nggak perlu buka aplikasi lagi.
            <br />
            <em>Tinggal chat, video jadi.</em>
          </h2>
          <p className="ul-lead">
            Hubungkan Video Jualan ke AI yang tiap hari kamu pakai. Ketik permintaanmu kayak nyuruh asisten pribadi: AI-nya yang
            bikin video, <b>ngedit sendiri</b>, pasang subtitle, musik, dan logo, lalu kirim link videonya ke kamu. Kamu tinggal
            posting.
          </p>
        </div>

        <div className="ul-ai-logos" aria-label="Bisa dipakai di">
          <div className="ul-ai-logo">
            <span className="tile">
              <ClaudeLogo size={34} />
            </span>
            <b>Claude</b>
          </div>
          <div className="ul-ai-logo">
            <span className="tile">
              <ChatGPTLogo size={34} className="ul-ai-gpt" />
            </span>
            <b>ChatGPT</b>
          </div>
          <div className="ul-ai-logo">
            <span className="tile">
              <GeminiLogo size={34} />
            </span>
            <b>Gemini</b>
          </div>
          <div className="ul-ai-logo more">
            <span className="tile">
              <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
                <path d="M12 5v14M5 12h14" />
              </svg>
            </span>
            <b>AI agent lainnya</b>
          </div>
        </div>

        <div className="ul-ai-grid">
          <div className="ul-chat" aria-label="Contoh percakapan">
            <div className="ul-chat-top">
              <span className="av">
                <ClaudeLogo size={18} />
              </span>
              <b>Claude</b>
              <span className="conn">
                <i /> Video Jualan terhubung
              </span>
            </div>
            <div className="ul-msg me">
              Bikinin iklan 20 detik buat keripik pedas <b>"Kriuk Mantap"</b>, 9:16. Kasih subtitle karaoke, musik yang ngecil pas ada
              yang ngomong, sama logo tokoku di pojok ya.
            </div>
            <div className="ul-msg ai">
              <span className="ul-tool">⚙ buat_video × 3 adegan</span>
              <span className="ul-tool">✂ edit_video: gabung · transisi · subtitle · musik · logo</span>
              <span className="ul-tool">👀 lihat_frame: cek hasil</span>
              <p>Beres! Iklannya udah jadi dan aku cek, teks & logonya pas. Tinggal unduh:</p>
              <span className="ul-file">
                <span className="play">▶</span>
                <span>
                  iklan-kriuk-mantap.mp4
                  <small>20 detik · 9:16 · siap posting</small>
                </span>
              </span>
            </div>
          </div>

          <div className="ul-ai-side">
            <h3>Editor sekelas CapCut, yang ngedit AI-mu.</h3>
            <ul className="ul-ai-edits">
              {AI_EDITS.map(([ic, t, d]) => (
                <li key={t}>
                  <span className="ic" aria-hidden="true">
                    {ic}
                  </span>
                  <span>
                    <b>{t}</b>
                    <small>{d}</small>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </div>

        <div className="ul-ai-steps">
          <div>
            <span className="n">1</span>
            <b>Salin 1 link MCP</b>
            <small>Ada di menu MCP aplikasi</small>
          </div>
          <div>
            <span className="n">2</span>
            <b>Tempel di Claude, ChatGPT, atau Gemini</b>
            <small>Menu konektor / apps</small>
          </div>
          <div>
            <span className="n">3</span>
            <b>Klik "Izinkan". Selesai.</b>
            <small>Tanpa API key, tanpa coding</small>
          </div>
        </div>

        <div className="ul-ai-cta">
          <Link to={ctaTo} className="ul-btn">
            Hubungkan ke AI-mu sekarang
          </Link>
          <p>
            Pakai kredit yang sama: 1 kredit per video, edit video gratis. Gagal? Kredit balik otomatis.
          </p>
        </div>
      </div>
    </section>
  );
}

export function LandingPage() {
  useFont();
  const { user, config } = useSession();
  const navigate = useNavigate();
  const packages = config?.packages ?? DEFAULT_PACKAGES;
  const methods = config?.paymentMethods ?? DEFAULT_PAYMENT_METHODS;
  const bonusVideos = config?.memberBonusVideos ?? 5;
  const bonusImages = config?.memberBonusImages ?? 5;
  const ads = (credits: number) => Math.floor(credits / SCENES_PER_AD);
  const cheapest = packages.reduce((a, b) => (b.priceIdr < a.priceIdr ? b : a), packages[0]);
  const bestPerAd = Math.min(...packages.map((p) => p.priceIdr / Math.max(1, ads(p.credits))));
  const short = (rp: number) => `Rp${Math.round(rp / 1000)}rb`;
  // Harga per video iklan termurah (paket terbesar), dibulatkan ke ratusan: dipakai di hero ("Mulai Rp3.400/video").
  const perAdRounded = Math.round(bestPerAd / 100) * 100;
  const perAdRp = formatRupiah(perAdRounded);
  const appHome = user ? homePath(user) : '/masuk';
  const buy = () => navigate(user ? '/kredit' : '/daftar');

  const [openIdx, setOpenIdx] = useState<number | null>(null);

  // Bar harga melayang muncul setelah hero lewat, dan sembunyi saat bagian harga terlihat.
  const heroRef = useRef<HTMLElement>(null);
  const priceRef = useRef<HTMLElement>(null);
  const [sticky, setSticky] = useState(false);
  useEffect(() => {
    if (!('IntersectionObserver' in window)) return;
    let heroOut = false;
    let priceIn = false;
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (e.target === heroRef.current) heroOut = !e.isIntersecting;
        if (e.target === priceRef.current) priceIn = e.isIntersecting;
      }
      setSticky(heroOut && !priceIn);
    });
    if (heroRef.current) io.observe(heroRef.current);
    if (priceRef.current) io.observe(priceRef.current);
    return () => io.disconnect();
  }, []);

  const faq: [string, string][] = [
    ['Saya gaptek, bisa?', 'Bisa. Tinggal upload foto, isi nama produk, klik buat. Tidak ada prompt yang harus diketik. Kalau mentok, dibantu lewat WhatsApp sampai bisa.'],
    ['Masih perlu buka Google Flow atau aplikasi AI lain?', 'Tidak perlu. Videonya dibuat langsung di aplikasi ini. Kalau kredit habis dan tetap mau bikin manual di Google Flow, ada panduan dan prompt-nya tinggal disalin.'],
    ['Bisa pakai foto produk dan wajah saya sendiri?', 'Bisa. Upload foto produk supaya produknya tampil persis. Upload foto wajah kamu supaya kamu yang jadi modelnya, atau pilih dari 10 avatar siap pakai. Wajah orang lain hanya boleh kalau orangnya sudah kasih izin.'],
    ['Cocok buat affiliate fashion?', 'Cocok. Ada format Outfit Check (mirror selfie, putar badan, detail bahan) dan Try-On Haul (2–4 produk dicoba bergantian). Produknya dipakai di badan, bukan cuma dipegang.'],
    ['Drama AI itu seperti apa?', 'Video cerita pendek beberapa adegan. Drama iklan: ada masalah, konflik, lalu produkmu jadi solusinya. Drama cerita: konflik, twist, dan cliffhanger yang bisa dilanjut ke Part 2, 3, dan seterusnya dengan tokoh yang sama.'],
    ['Text to video itu apa?', 'Kamu cukup mengetik ide video (misalnya pemandangan, B-roll produk, atau adegan drama), lalu videonya langsung dibuat tanpa perlu foto. Durasi 5–15 detik, tegak atau mendatar, 1 kredit per video.'],
    [
      'Bisa edit videonya sendiri?',
      'Bisa, langsung di aplikasi ini. Klik Edit di video yang sudah jadi, editor ala CapCut terbuka: potong & gabung adegan, teks, musik, efek suara, stiker jualan, transisi, filter, kecepatan, sampai green screen. Kamu juga bisa unggah video atau foto sendiri. Edit dan ekspornya gratis, tidak memotong kredit, dan draf tersimpan otomatis.',
    ],
    ['Bisa dari HP?', 'Bisa. Semua jalan di browser HP maupun laptop, termasuk bikin dan ngedit videonya.'],
    [
      '1 paket dapat berapa video?',
      `Dihitung dari video iklan 20 detik (${SCENES_PER_AD} adegan, ${SCENES_PER_AD} kredit). ${packages
        .map((p) => `Paket ${p.name} ${ads(p.credits)} video`)
        .join(', ')}. Video lebih pendek = dapat lebih banyak.`,
    ],
    ['Langganan bulanan?', 'Bukan. Sekali bayar, kredit berlaku 30 hari. Habis? Tinggal beli paket lagi kapan saja.'],
    ['Sudah beli UGC Marketing di Member Area?', `Login pakai email yang sama, kamu langsung dapat ${bonusVideos} video + ${bonusImages} gambar gratis buat mencoba.`],
    ['Kalau videonya gagal dibuat?', 'Kreditnya dikembalikan otomatis. Kamu hanya membayar video yang berhasil jadi.'],
    [
      'Bisa dipakai dari ChatGPT, Claude, atau Gemini?',
      'Bisa. Lewat fitur MCP, Video Jualan terhubung ke Claude, ChatGPT, Gemini, dan AI agent lain yang mendukung MCP (misalnya Claude Code atau Cursor). Salin 1 link dari menu MCP, tempel di menu konektor AI-mu, klik Izinkan. Setelah itu cukup chat: AI-nya yang bikin video, ngedit, pasang subtitle & musik, lalu kirim link-nya.',
    ],
    [
      'Apa itu MCP? Perlu bayar AI-nya?',
      'MCP (Model Context Protocol) itu "colokan" resmi yang bikin AI bisa memakai aplikasi lain. Konektor kustom di Claude bisa dipakai di paket gratis; di ChatGPT butuh paket berbayar; di Gemini sedang diluncurkan bertahap. Biaya video tetap dari kredit Video Jualan: 1 kredit per video, edit video gratis.',
    ],
    ['Aman buat akun saya?', 'Platform seperti TikTok meminta konten AI ditandai. Nyalakan label konten AI saat upload dan hindari klaim berlebihan, supaya akun dan komisi kamu aman.'],
  ];

  return (
    <div className="ul">
      <header className="ul-head">
        <div className="ul-wrap">
          <Link to="/" className="ul-logo">
            <VideoJualanMark size={36} />
            <span>
              Video Jualan
              <small>Bikin video tinggal klik</small>
            </span>
          </Link>
          <nav className="ul-nav" aria-label="Menu">
            <a href="#fitur" className="hide-sm">Fitur</a>
            <a href="#editor" className="hide-sm">Editor</a>
            <a href="#ai-agent" className="hide-sm">AI Agent</a>
            <a href="#harga" className="hide-sm">Harga</a>
            <a href={WA} target="_blank" rel="noreferrer" className="hide-sm">Tanya dulu</a>
            <Link to={appHome} className="solid">
              {user ? 'Buka aplikasi' : 'Masuk'}
            </Link>
          </nav>
        </div>
      </header>

      <section className="ul-hero ul-band" ref={heroRef}>
        <div className="ul-wrap">
          <div>
            <span className="ul-pill">
              <span /> Video jualan &amp; drama AI. Mulai {perAdRp}/video
            </span>
            <h1>
              Tinggal klik,
              <br />
              <em>video jadi.</em>
              <br />
              Mulai Rp{Math.floor(perAdRounded / 1000)} ribuan/video.
            </h1>
            <p className="ul-lead">
              Video iklan, video fashion, video affiliate TikTok, konten sosmed, drama apa aja, sampai kartun 3D. Kamu
              cukup kasih input: <b>foto produk, foto wajah, atau ide ceritanya</b>. Keluar{' '}
              <b>1 video jadi sesuai yang kamu pesan</b>. Panduannya udah ditanam di dalam tool, jadi ga perlu belajar, ga
              perlu tampil, ga perlu buka Google Flow atau aplikasi AI lain. Sewa kreator bisa ratusan ribu per video, di
              sini mulai {perAdRp}.
            </p>
            <div className="ul-ctas">
              <button type="button" className="ul-btn" onClick={buy}>
                Ambil {ads(cheapest.credits)} video cuma {short(cheapest.priceIdr)}
              </button>
              <a className="ul-btn ghost" href="#fitur">
                Mau bikin drama?
              </a>
            </div>
            <ul className="ul-trust">
              <li className="ai">
                <a href="#ai-agent">Bisa lewat ChatGPT, Claude &amp; Gemini</a>
              </li>
              <li className="ai ed">
                <a href="#editor">Edit video gratis di sini</a>
              </li>
              <li>Video iklan &amp; review</li>
              <li>Video fashion</li>
              <li>Affiliate TikTok</li>
              <li>Drama apa aja</li>
              <li>Pakai wajah sendiri</li>
              <li>Kartun 3D</li>
              <li>Sekali bayar, bukan langganan</li>
              <li>Bisa dari HP</li>
              <li>Gagal dibuat, kredit balik</li>
            </ul>
          </div>
          <HeroPhone />
        </div>
      </section>

      <section className="ul-band ul-tint" id="contoh">
        <div className="ul-wrap">
          <div className="ul-what">
            <div>
              <span className="ul-kicker">Contoh hasil</span>
              <h2>Apa itu Video Jualan?</h2>
            </div>
            <div>
              <p>
                <b>Video Jualan</b> itu alat buat bikin video iklan produk kamu, <b>tanpa rekam dan tanpa edit</b>. Kamu cukup
                unggah foto produk, pilih gayanya, dan dalam beberapa menit videonya jadi: ada orang yang megang produk kamu,
                ngomong santai kayak lagi review, lengkap dengan suara dan teksnya.
              </p>
              <p>
                Kenapa modelnya begini? Karena video yang paling bikin orang beli di TikTok, Reels, dan Shopee Video itu bukan
                iklan yang mewah, tapi <b>video yang kelihatan kayak orang biasa lagi cerita</b> soal produk yang dia pakai.
              </p>
              <p>
                Biasanya bikin video kayak gitu ribet: harus tampil sendiri, rekam berulang-ulang, edit, atau bayar kreator
                ratusan ribu per video. Di sini tinggal klik.
              </p>
              <p>
                <b>Semua video di bawah ini dibuat di Video Jualan. Nggak ada satu pun yang direkam.</b>
              </p>
            </div>
          </div>
          <div className="ul-grid">
            {EXAMPLES.map((ex, i) => (
              <ExampleCard
                key={ex.file}
                file={ex.file}
                title={ex.title}
                badge={i === 0 ? 'Dibuat di tool ini' : undefined}
                hasSound={Boolean(ex.full)}
                onOpen={() => setOpenIdx(i)}
              />
            ))}
          </div>
        </div>
      </section>

      <section className="ul-band">
        <div className="ul-wrap">
          <span className="ul-kicker">Kenapa sepi?</span>
          <h2>Kenapa jualan atau link affiliate kamu sepi?</h2>
          <div className="ul-pain">
            <div>
              <b>"Malu kalau harus tampil."</b>
              <p>Padahal video yang laku hampir semuanya ada orang yang ngomong dan menunjukkan produknya.</p>
            </div>
            <div>
              <b>"Nggak sempat rekam tiap hari."</b>
              <p>Satu video bisa berjam-jam: rekam ulang, edit, kasih teks. Besoknya harus bikin lagi.</p>
            </div>
            <div>
              <b>"Bayar kreator mahal."</b>
              <p>Sekali video bisa ratusan ribu, belum tentu laku, dan harus bayar lagi untuk video berikutnya.</p>
            </div>
          </div>
          <p className="ul-punch">
            Masalahnya bukan produk kamu. <em>Masalahnya kamu kurang video.</em>
          </p>
        </div>
      </section>

      <section className="ul-band ul-tint">
        <div className="ul-wrap">
          <span className="ul-kicker">Semua jadi satu</span>
          <h2>Tool dan panduan, sekarang jadi satu</h2>
          <p className="ul-lead">
            Semua ilmu bikin video UGC yang laku sudah dimasukkan ke dalam tool. Kamu tidak perlu belajar dulu, tidak perlu
            praktik sendiri. Cukup kasih input, video jadi.
          </p>
          <div className="ul-eq">
            <div className="box">
              <span className="ul-lab">Panduan</span>
              <h3>Ilmunya sudah di dalam</h3>
              <p>Naskah jualan, hook 3 detik, cara pegang produk, gaya kamera HP, alur cerita. Semua diatur otomatis.</p>
            </div>
            <div className="op">+</div>
            <div className="box">
              <span className="ul-lab">Tool</span>
              <h3>Mesinnya langsung jalan</h3>
              <p>Bikin avatar, suara, dan videonya di aplikasi yang sama. Tidak pindah-pindah aplikasi.</p>
            </div>
            <div className="op">=</div>
            <div className="box out">
              <span className="ul-lab">Hasil</span>
              <h3>Video jadi, sesuai pesananmu</h3>
              <p>Kamu kasih: foto produk + nama + pilih gaya. Kamu terima: video iklan 9:16 siap posting.</p>
            </div>
          </div>
          <p className="ul-old">
            <s>Beli panduan, baca, buka Google Flow, salin prompt satu-satu, gabungkan video sendiri.</s> Sekarang: kasih input,
            terima video.
          </p>
        </div>
      </section>

      <section className="ul-band" id="fitur">
        <div className="ul-wrap">
          <span className="ul-kicker">Bisa buat apa aja?</span>
          <h2>Bukan cuma video UGC</h2>
          <p className="ul-lead">
            Satu tool buat jualan, affiliate, konten drama, sampai video dari ketikan. Pilih yang kamu butuh, sisanya tool yang kerja.
          </p>
          <div className="ul-feat ul-feat4">
            {USE_CASES.map((u) => (
              <div key={u.title} className={`ul-f ${u.hot ? 'hot' : ''}`}>
                {u.tag && <span className="new">{u.tag}</span>}
                <div className="ic">{Icon[u.icon]}</div>
                <span className="ul-lab" style={{ alignSelf: 'flex-start', marginBottom: 0 }}>
                  {u.label}
                </span>
                <h3>{u.title}</h3>
                <p>{u.body}</p>
                <div className="in">
                  Kamu kasih: <span>{u.give}</span>
                  <br />
                  Kamu terima: {u.get}
                </div>
                <p className="fit">Cocok buat: {u.fit}</p>
              </div>
            ))}
          </div>
          <ul className="ul-also">
            {['Review ke kamera', 'Demo pemakaian', 'Unboxing', 'Sebelum vs sesudah', 'Iklan ala TV', '3D kartun', 'Foto produk ala studio', '10 avatar siap pakai', 'Banyak produk sekaligus (CSV)'].map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
          <p className="ul-consent">
            Upload wajah hanya boleh wajah kamu sendiri atau orang yang sudah kasih izin. Nyalakan label konten AI saat posting.
          </p>
        </div>
      </section>

      <EditorSection ctaTo={user ? '/edit' : '/daftar'} />

      <AiAgentSection ctaTo={user ? '/fitur-mcp' : '/daftar'} />

      <section className="ul-band ul-tint">
        <div className="ul-wrap">
          <span className="ul-kicker">Cara kerja</span>
          <h2>Kamu kasih input 1 menit. Sisanya tool yang kerja.</h2>
          <div className="ul-steps3">
            <div className="ul-st">
              <span className="who">Kamu · ±1 menit</span>
              <b>Upload foto + nama produk</b>
              <p>Pilih avatar, kelebihan produk tinggal pilih. Dikosongkan juga boleh, diisi otomatis.</p>
            </div>
            <div className="ul-st">
              <span className="who">Tool · otomatis</span>
              <b>Naskah, avatar, suara, video</b>
              <p>Kalimat pembuka 3 detik yang bikin orang berhenti scroll, avatar yang sama dari awal sampai akhir, produkmu tampil persis.</p>
            </div>
            <div className="ul-st">
              <span className="who">Kamu · tinggal klik</span>
              <b>Unduh dan posting</b>
              <p>Video tegak 9:16 siap upload ke TikTok, Reels, Shopee Video, atau dipakai iklan.</p>
            </div>
          </div>
          <div className="ul-tut">
            <div>
              <h3>Tonton prosesnya, 2 menit</h3>
              <p className="ul-lead">Dari isi data produk, generate, edit gratis di editor, sampai bikin video langsung dari ChatGPT atau Claude.</p>
            </div>
            <video src={lp('tutorial-lengkap.mp4')} poster={lp('tutorial-lengkap-poster.webp')} controls playsInline preload="none" />
          </div>
        </div>
      </section>

      <section className="ul-band">
        <div className="ul-wrap">
          <span className="ul-kicker">Bandingkan</span>
          <h2>Beda sama cara lama</h2>
          <table className="ul-cmp">
            <thead>
              <tr>
                <th />
                <th>Cara lama</th>
                <th>Pakai Video Jualan</th>
              </tr>
            </thead>
            <tbody>
              {[
                ['Bikin 1 video', 'Berjam-jam rekam ulang dan edit', 'Beberapa menit, kamu tinggal menunggu'],
                ['Talent', 'Tampil sendiri atau bayar kreator', 'Avatar AI, atau wajahmu sendiri tanpa syuting'],
                ['Konten fashion', 'Ganti baju, rekam, edit transisi', 'Outfit check & try-on haul otomatis'],
                ['Konten drama / cerita', 'Butuh pemain, lokasi, sutradara', 'Drama AI beberapa adegan, tokoh tetap sama'],
                ['Ide jadi video', 'Cari footage stok atau syuting B-roll', 'Text to video: ketik, langsung jadi'],
                ['Edit video', 'Unduh, buka aplikasi edit, upload lagi', 'Editor bawaan gratis: teks, musik, stiker, transisi'],
                ['Aplikasi', 'Pindah-pindah 3–4 aplikasi AI, salin prompt', 'Semua di satu tempat, tanpa Google Flow'],
                ['Biaya per video', 'Bisa ratusan ribu per video kreator', `Mulai ±${formatRupiah(Math.round(bestPerAd / 100) * 100)} per video iklan`],
              ].map(([a, b, c]) => (
                <tr key={a}>
                  <td>{a}</td>
                  <td>{b}</td>
                  <td>{c}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="ul-band ul-testi">
        <div className="ul-wrap">
          <span className="ul-kicker">Testimoni</span>
          <h2>Kata yang sudah pakai</h2>
          <div className="ul-tsm">
            {TESTIMONIALS.map((t) => (
              <figure key={t.name}>
                <blockquote>{highlight(t.text)}</blockquote>
                <figcaption>
                  <i style={{ background: t.color }}>{t.name.charAt(0)}</i>
                  <span>
                    <b>{t.name}</b>
                  </span>
                </figcaption>
              </figure>
            ))}
          </div>
        </div>
      </section>

      <section className="ul-band ul-tint" id="harga" ref={priceRef}>
        <div className="ul-wrap">
          <span className="ul-kicker">Harga</span>
          <h2>Bayar sesuai jumlah video</h2>
          <p className="ul-lead">
            Harga dihitung dari video iklan jadi (20 detik, siap posting). Sekali bayar, bukan langganan, berlaku 30 hari.
          </p>
          <div className="ul-price">
            {packages.map((p) => {
              const v = Math.max(1, ads(p.credits));
              return (
                <div key={p.id} className={`ul-plan ${p.highlight ? 'hot' : ''}`}>
                  {p.highlight && <span className="tag">Paling laris</span>}
                  <h3>Paket {p.name}</h3>
                  <div className="big">
                    {v} video
                    <small>iklan 20 detik siap posting</small>
                  </div>
                  <div>
                    <div className="rp">{formatRupiah(p.priceIdr)}</div>
                    <div className="per">±{formatRupiah(Math.round(p.priceIdr / v / 100) * 100)} per video</div>
                  </div>
                  <ul>
                    <li>{p.credits} kredit (bisa jadi lebih banyak video pendek)</li>
                    <li>Bisa buat iklan, affiliate, drama & text to video</li>
                    <li>Naskah & hook 3 detik tanpa batas</li>
                    <li>10 avatar siap pakai atau wajahmu sendiri</li>
                    <li>Bebas tukar jadi foto produk ala studio</li>
                    <li>Editor video bawaan, gratis</li>
                    <li>Gagal dibuat? Kredit balik otomatis</li>
                  </ul>
                  <button type="button" className={`ul-btn ${p.highlight ? '' : 'ghost'}`} onClick={buy}>
                    Beli Paket {p.name}
                  </button>
                </div>
              );
            })}
          </div>
          <p className="ul-calc">
            <b>Cara hitungnya:</b> 1 video iklan 20 detik = {SCENES_PER_AD} adegan = {SCENES_PER_AD} kredit. Mau video lebih
            pendek (8–15 detik)? Jumlah videonya jadi lebih banyak. Text to video 1 kredit per video. Naskah dan prompt bisa dibuat
            tanpa batas, yang dihitung hanya video yang dibuat.
          </p>
          <div className="ul-pay">
            <span>Bayar pakai:</span>
            {methods.map((m) => (
              <img key={m.id} src={`${BASE}bayar/${m.id}.webp`} alt={m.name} loading="lazy" decoding="async" />
            ))}
          </div>
        </div>
      </section>

      <section className="ul-band">
        <div className="ul-wrap ul-faq">
          <span className="ul-kicker">Tanya jawab</span>
          <h2>Yang sering ditanya</h2>
          <div style={{ marginTop: 22 }}>
            {faq.map(([q, a]) => (
              <details key={q}>
                <summary>{q}</summary>
                <p>{a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      <section className="ul-band ul-final">
        <div className="ul-wrap">
          <h2>Mulai bikin video hari ini</h2>
          <p className="ul-lead">Iklan, affiliate, drama, atau text to video. Biarkan tool yang kerja, lalu rapikan sendiri di editornya. Video pertama bisa jadi dalam beberapa menit.</p>
          <button type="button" className="ul-btn" onClick={buy}>
            Pilih paket video
          </button>
          <span className="wa">
            Masih ragu?{' '}
            <a href={WA} target="_blank" rel="noreferrer">
              Tanya lewat WhatsApp 0821-2638-792
            </a>
          </span>
        </div>
      </section>

      <footer className="ul-foot">
        <div className="ul-wrap">
          <div>
            <b style={{ color: '#111' }}>akbaralatas</b>
            <br />
            Semua cara cuan pakai AI, ada di sini
            <br />
            Bogor, Indonesia · email@akbaralatas.com
          </div>
          <div>
            <a href="https://akbaralatas.com/#produk">Semua produk</a>
            <a href="https://akbaralatas.com/member">Member Area</a>
            {config?.affiliateRatePct != null && <a href="/affiliate">Program affiliate</a>}
            <a href="https://akbaralatas.com/kebijakan-refund">Refund</a>
            <a href="https://akbaralatas.com/syarat-ketentuan">Syarat &amp; Ketentuan</a>
          </div>
          <div style={{ width: '100%' }}>© 2026 Akbar Alatas. Konten dibuat dengan AI, nyalakan label konten AI saat upload.</div>
        </div>
      </footer>

      {openIdx !== null && (
        <VideoLightbox
          items={EXAMPLES}
          index={openIdx}
          onIndex={setOpenIdx}
          onClose={() => setOpenIdx(null)}
        />
      )}

      <div className={`ul-sticky ${sticky && openIdx === null ? 'show' : ''}`} aria-hidden={!sticky}>
        <span>
          {ads(cheapest.credits)} video iklan · mulai {short(cheapest.priceIdr)}
        </span>
        <a className="ul-btn" href="#harga" tabIndex={sticky ? 0 : -1}>
          Lihat harga
        </a>
      </div>
    </div>
  );
}
