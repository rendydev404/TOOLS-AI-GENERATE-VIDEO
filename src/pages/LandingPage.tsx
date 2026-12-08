// Landing page UGC Marketing — desain & susunan disalin dari akbaralatas.com/produk/ugc-marketing
// (repo Member Area: public/ugc-marketing.html). Isinya disesuaikan dengan aplikasi ini: video langsung jadi
// di aplikasi pakai kredit, tiga paket kredit, dan tombol menuju daftar / halaman Kredit.
// Gaya ada di ./landing/landing.css, semuanya dibatasi di bawah kelas .lp supaya tidak bocor ke aplikasi.
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { DEFAULT_PACKAGES, DEFAULT_PAYMENT_METHODS, formatRupiah, useSession, type Package } from '@/lib/session';
import './landing/landing.css';

const BASE = import.meta.env.BASE_URL;
const m = (file: string) => `${BASE}lp/${file}`;
const WA = 'https://wa.me/628212638792?text=' + encodeURIComponent('Halo, saya mau tanya soal UGC Marketing');
const FONT_URL = 'https://fonts.googleapis.com/css2?family=Archivo+Black&family=Figtree:wght@400;500;600;700;800&display=swap';

const WALL = [
  ['ugc-ngobrol-kamera', 'Review produk langsung ke kamera'],
  ['ugc-demo-aplikasi', 'Demo aplikasi di HP'],
  ['ugc-ngobrol-kamar', 'Rekomendasi santai dari kamar'],
  ['ugc-kerja-meja', 'Pakai produk sambil kerja di meja'],
  ['ugc-barmen', 'Iklan sabun cuci muka pria'],
  ['ugc-mencatat', 'Menjelaskan sambil mencatat'],
  ['ugc-latar-polos', 'Ngomong ke kamera, latar polos'],
  ['ugc-perpustakaan', 'Cerita pengalaman dari perpustakaan'],
] as const;

const SHOTS = [
  {
    tab: '1. Isi data',
    file: 'tool-1-isi-data',
    title: 'Isi nama produknya, sisanya boleh dilewati',
    text: 'Cukup ketik nama produk. Masalah yang diselesaikan dan kelebihannya tinggal pilih, kalau dikosongkan diisi otomatis.',
    alt: 'Langkah 1 tool UGC Marketing: isi nama produk dan kelebihannya',
  },
  {
    tab: '2. Gaya video',
    file: 'tool-2-gaya-video',
    title: 'Pilih cara jualan dan gaya videonya',
    text: 'Bercerita dulu, langsung promo, atau iklan ala TV. Gayanya ada contoh gambar, jadi tinggal pilih yang paling cocok.',
    alt: 'Langkah 2 tool UGC Marketing: memilih cara jualan dan gaya video',
  },
  {
    tab: '3. Ukuran & buat',
    file: 'tool-3-ukuran',
    title: 'Tentukan ukuran dan panjang video',
    text: 'Tegak untuk TikTok, Reels, dan Shorts, atau mendatar untuk YouTube. Ada ringkasan lengkap sebelum videonya dibuat.',
    alt: 'Langkah 3 tool UGC Marketing: ukuran, panjang video, dan ringkasan',
  },
  {
    tab: 'Panduan Google Flow',
    file: 'tool-4-panduan-flow',
    title: 'Mau bikin manual? Dipandu klik demi klik',
    text: 'Selain generate langsung di aplikasi, prompt-nya juga bisa kamu bawa ke Google Flow. Setiap langkah ditulis jelas lengkap dengan gambar tombolnya.',
    alt: 'Panduan Google Flow langkah demi langkah di dalam tool',
  },
  {
    tab: 'Prompt siap salin',
    file: 'tool-5-prompt',
    title: 'Prompt tiap adegan, tinggal klik',
    text: 'Karakter dan produk sudah dikunci di setiap prompt supaya tampilannya sama dari awal sampai akhir. Generate di aplikasi atau salin dengan satu tombol.',
    alt: 'Daftar prompt tiap adegan yang siap digenerate atau disalin',
  },
];

// Testimoni asli pengguna (teks apa adanya). [[...]] = kalimat yang disorot.
const TESTIMONIALS = [
  {
    name: 'Ihda Asna',
    role: 'Konten produk skincare',
    color: '#a8c7fa',
    text: 'Jujur awalnya ragu karena gaptek banget. Ternyata tinggal isi nama produk, pilih-pilih doang, prompt-nya langsung jadi. Tempel di Flow, videonya keluar. [[Seminggu ini udah 12 video buat produk skincare]] 😭',
  },
  {
    name: 'Dewi Aryani',
    role: 'Pengguna UGC Marketing',
    color: '#6dd58c',
    text: 'Dulu tiap mau bikin konten harus nyuruh adek ngomong depan kamera, mood-moodan dia. Sekarang ga perlu lagi, [[videonya kayak orang review beneran.]] Temen gue aja ngira gue sewa talent wkwk',
  },
  {
    name: 'Andrian Saputra',
    role: 'Konten produk kerudung',
    color: '#fdd663',
    text: "Yang paling ngebantu itu bisa pakai foto produk sendiri, jadi [[kerudungnya beneran dipakai sama modelnya.]] Ga asal tempel. Pembeli pada nanya 'ini endorse siapa kak?' padahal AI semua 🤭",
  },
  {
    name: 'Laela Rahmadapasha',
    role: 'Pengguna UGC Marketing',
    color: '#f28b82',
    text: 'Gue paling males mikirin kalimat pembuka. Di tool ini udah dikasih hook 3 detik pertama, tinggal pilih. [[Views lumayan naik dibanding video gue yang lama,]] yang cuma slide foto doang.',
  },
  {
    name: 'Ari Nugroho',
    role: 'Bikin konten dari HP',
    color: '#d7aefb',
    text: 'Aku ngerjainnya pakai HP aja sambil nunggu anak tidur. [[Panduan Flow-nya enak, ada gambarnya,]] jadi ga bingung harus klik mana. Sempet mentok sekali, tanya ke WA langsung dibantu.',
  },
  {
    name: 'Zainal Arifin',
    role: 'Pegang konten klien',
    color: '#78d9ec',
    text: 'Fitur CSV-nya kepake banget buat gue. Klien kirim 20 produk, gue masukin sekaligus, prompt-nya jadi semua. [[Kerjaan yang biasanya 3 hari sekarang sehari kelar.]]',
  },
];

function highlight(text: string): ReactNode {
  return text.split(/(\[\[.*?\]\])/).map((part, i) =>
    part.startsWith('[[') ? <mark key={i}>{part.slice(2, -2)}</mark> : <Fragment key={i}>{part}</Fragment>
  );
}

const perVideo = (p: Package) => Math.round(p.priceIdr / p.credits / 10) * 10;

/** Font halaman ini (sama dengan akbaralatas.com), dimuat hanya saat landing dibuka. */
function useLandingFonts() {
  useEffect(() => {
    if (document.querySelector(`link[href="${FONT_URL}"]`)) return;
    for (const href of ['https://fonts.googleapis.com', 'https://fonts.gstatic.com']) {
      const l = document.createElement('link');
      l.rel = 'preconnect';
      l.href = href;
      if (href.includes('gstatic')) l.crossOrigin = '';
      document.head.appendChild(l);
    }
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = FONT_URL;
    document.head.appendChild(css);
  }, []);
}

export function LandingPage() {
  const { user, config } = useSession();
  const navigate = useNavigate();
  const packages = config?.packages ?? DEFAULT_PACKAGES;
  const methods = config?.paymentMethods ?? DEFAULT_PAYMENT_METHODS;
  const cheapest = packages.reduce((a, b) => (b.priceIdr < a.priceIdr ? b : a), packages[0]);
  const bonusVideos = config?.memberBonusVideos ?? 5;
  const bonusImages = config?.memberBonusImages ?? 5;

  const [shot, setShot] = useState(0);
  const [barHidden, setBarHidden] = useState(false);
  const [lightbox, setLightbox] = useState<string | null>(null);
  const wallRef = useRef<HTMLDivElement>(null);
  const toolRef = useRef<HTMLElement>(null);
  const priceRef = useRef<HTMLDivElement>(null);
  const lbRef = useRef<HTMLDialogElement>(null);
  const [isPhone, setIsPhone] = useState(() => typeof window !== 'undefined' && matchMedia('(max-width:700px)').matches);

  useLandingFonts();

  useEffect(() => {
    document.title = 'UGC Marketing — Video Jualan ala Review Asli Pakai AI, Tanpa Kamera';
    document.documentElement.style.scrollBehavior = 'smooth';
    const mq = matchMedia('(max-width:700px)');
    const onMq = () => setIsPhone(mq.matches);
    mq.addEventListener('change', onMq);
    return () => {
      document.documentElement.style.scrollBehavior = '';
      mq.removeEventListener('change', onMq);
    };
  }, []);

  // Video contoh: diunduh & diputar hanya saat terlihat, dijeda saat keluar layar (hemat kuota & baterai).
  // Bar beli disembunyikan saat kotak harga terlihat. Foto tab tool lain diambil saat bagian itu mendekat.
  useEffect(() => {
    const vids = document.querySelectorAll<HTMLVideoElement>('.lp .wall video, .lp .unggul video');
    if (!('IntersectionObserver' in window)) {
      vids.forEach((v) => {
        v.src = v.dataset.src ?? '';
        v.autoplay = true;
      });
      return;
    }
    const io = new IntersectionObserver(
      (es) =>
        es.forEach((e) => {
          const v = e.target as HTMLVideoElement;
          if (e.isIntersecting) {
            if (!v.getAttribute('src') && v.dataset.src) v.src = v.dataset.src;
            v.play().catch(() => undefined);
          } else if (!v.paused) v.pause();
        }),
      { rootMargin: '0px 200px', threshold: 0.35 }
    );
    vids.forEach((v) => io.observe(v));
    const pre = new IntersectionObserver(
      (es, o) => {
        if (!es[0].isIntersecting) return;
        SHOTS.slice(1).forEach((s) => {
          const i = new Image();
          i.src = m(`${s.file}${matchMedia('(max-width:700px)').matches ? '-hp' : ''}.webp`);
        });
        o.disconnect();
      },
      { rootMargin: '400px' }
    );
    if (toolRef.current) pre.observe(toolRef.current);
    const bar = new IntersectionObserver((es) => es.forEach((e) => setBarHidden(e.isIntersecting)), { threshold: 0.15 });
    if (priceRef.current) bar.observe(priceRef.current);
    return () => {
      io.disconnect();
      pre.disconnect();
      bar.disconnect();
    };
  }, []);

  // Dinding video: kartu muncul berurutan saat terlihat, lalu kolomnya bergerak berlawanan arah mengikuti scroll.
  useEffect(() => {
    const wall = wallRef.current;
    if (!wall) return;
    const cards = Array.from(wall.children) as HTMLElement[];
    cards.forEach((k, i) => ((k.firstElementChild as HTMLElement).style.transitionDelay = `${i * 0.08}s`));
    const lessMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!('IntersectionObserver' in window) || lessMotion) {
      wall.classList.add('masuk');
      return;
    }
    let delayTimer: ReturnType<typeof setTimeout> | undefined;
    const enter = new IntersectionObserver(
      (es, o) => {
        if (!es[0].isIntersecting) return;
        wall.classList.add('masuk');
        o.disconnect();
        // jeda berurutan hanya untuk animasi masuk; sesudahnya hover langsung responsif
        delayTimer = setTimeout(() => cards.forEach((k) => ((k.firstElementChild as HTMLElement).style.transitionDelay = '')), 1600);
      },
      { threshold: 0.12 }
    );
    enter.observe(wall);

    const AMP = [-1, 1, -0.6, 1.2]; // arah & kekuatan gerak tiap kolom
    let cols: number[] = [];
    let dist = 0;
    let visible = false;
    let queued = false;
    const move = () => {
      queued = false;
      const r = wall.getBoundingClientRect();
      const p = Math.min(1, Math.max(0, (innerHeight - r.top) / (innerHeight + r.height))) - 0.5;
      cards.forEach((k, i) => {
        const c = cols[i] || 0;
        const base = c % 2 ? 56 : 0; // kolom genap turun sedikit: susunan ala masonry
        k.style.transform = `translate3d(0,${(base + p * dist * AMP[c % AMP.length]).toFixed(1)}px,0)`;
      });
    };
    const measure = () => {
      const xs: number[] = [];
      cards.forEach((k) => {
        if (!xs.includes(k.offsetLeft)) xs.push(k.offsetLeft);
      });
      xs.sort((a, b) => a - b);
      cols = cards.map((k) => xs.indexOf(k.offsetLeft));
      dist = xs.length > 2 ? 140 : 90;
      move();
    };
    const ask = () => {
      if (visible && !queued) {
        queued = true;
        requestAnimationFrame(move);
      }
    };
    const seen = new IntersectionObserver(
      (es) => {
        visible = es[0].isIntersecting;
        if (visible) ask();
      },
      { rootMargin: '200px 0px' }
    );
    seen.observe(wall);
    const onResize = () => requestAnimationFrame(measure);
    addEventListener('scroll', ask, { passive: true });
    addEventListener('resize', onResize);
    measure();
    return () => {
      clearTimeout(delayTimer);
      enter.disconnect();
      seen.disconnect();
      removeEventListener('scroll', ask);
      removeEventListener('resize', onResize);
    };
  }, []);

  // Pop-up foto tool: tetap di halaman ini.
  useEffect(() => {
    const lb = lbRef.current;
    if (!lb) return;
    if (lightbox && !lb.open) {
      lb.showModal();
      document.body.classList.add('lb-buka');
      document.body.style.overflow = 'hidden';
    }
    if (!lightbox && lb.open) lb.close();
  }, [lightbox]);

  const current = SHOTS[shot];
  const shotSrc = m(`${current.file}.webp`);
  const shotBig = m(`${current.file}${isPhone ? '-hp' : ''}.webp`);
  const buy = () => navigate(user ? '/kredit' : '/daftar');

  return (
    <div className="lp">
      <div className="wrap">
        <header className="top">
          <Link className="logo" to="/">
            <b>
              akbaralatas<span>.</span>
            </b>
            <small>UGC Marketing · Video iklan AI</small>
          </Link>
          <div className="aksi">
            <a className="tanya" href={WA} target="_blank" rel="noreferrer">
              Tanya dulu
            </a>
            {user ? (
              <Link className="masuk" to={user.hasAccess ? '/mulai' : '/kredit'}>
                {user.hasAccess ? 'Buka alat' : 'Pilih paket'}
              </Link>
            ) : (
              <Link className="masuk" to="/masuk">
                Masuk
              </Link>
            )}
          </div>
        </header>
      </div>

      <main>
        <div className="wrap">
          <section className="hero">
            <div>
              <h1>
                <span className="cap">Video jualan</span>
                <br />
                <span className="cap">kayak review asli.</span>
                <br />
                <span className="cap">Tanpa kamera.</span>
              </h1>
              <p className="lead">
                Ga perlu tampil, ga perlu sewa kreator, ga perlu jago edit. Kamu tinggal isi nama produknya, tool ini susun naskah dan
                perintah tiap adegan, lalu videonya langsung jadi di aplikasi.
              </p>
              <div className="acts">
                <a className="btn" href="#caranya">
                  Lihat caranya ↓
                </a>
                <a className="btn o" href="#harga">
                  Lihat harga
                </a>
              </div>
              <a className="bonus-pil" href="#harga">
                <em>MULAI</em>
                <b>
                  {cheapest.credits} video AI cuma {formatRupiah(cheapest.priceIdr)}
                </b>
              </a>
              <p className="note">Buat affiliate, penjual online, dan pemilik usaha</p>
            </div>
            <div className="hero-vis">
              <img className="hv-lap" src={m('mockup-laptop.webp')} alt="" width={1100} height={710} decoding="async" fetchPriority="high" />
            </div>
          </section>
        </div>

        <div className="dark">
          <div className="wrap">
            <section className="sec" id="contoh">
              <h2>
                Semua video ini <span className="cap">ga ada yang direkam</span>
              </h2>
              <p className="lead">Ga ada kamera, ga ada talent, ga ada studio. Semuanya dibuat AI dari naskah dan prompt yang disusun tool ini.</p>
              <div className="unggul">
                <div className="hp">
                  <video
                    data-src={m('hasil-iklan-barmen-20dtk.mp4')}
                    poster={m('hasil-iklan-barmen-poster.webp')}
                    muted
                    loop
                    playsInline
                    preload="none"
                    aria-label="Contoh hasil: iklan UGC 20 detik untuk sabun cuci muka pria"
                  />
                </div>
                <div className="txt">
                  <span className="lbl">Hasil asli dari tool ini</span>
                  <h3>Iklan 20 detik, ga ada satu pun yang direkam</h3>
                  <p>
                    Cowok yang ngomong, suaranya, gerakannya, dan cara dia nunjukin produk semuanya dibuat AI. Bahannya cuma nama produk dan satu
                    foto produk.
                  </p>
                  <div className="fakta">
                    <div>
                      <b>1 foto</b>
                      <span>foto produk</span>
                    </div>
                    <div>
                      <b>4 video AI</b>
                      <span>@ 5 detik, disambung</span>
                    </div>
                    <div>
                      <b>0 kamera</b>
                      <span>tanpa talent, tanpa studio</span>
                    </div>
                    <div>
                      <b>Siap posting</b>
                      <span>tegak 9:16</span>
                    </div>
                  </div>
                </div>
              </div>
              <p className="sub-h">Contoh gaya UGC lainnya</p>
              <div className="wall" ref={wallRef} aria-label="Contoh hasil video UGC">
                {WALL.map(([file, label]) => (
                  <div className="kartu" key={file}>
                    <div className="isi">
                      <video data-src={m(`${file}-preview.mp4`)} poster={m(`${file}.webp`)} muted loop playsInline preload="none" aria-label={label} />
                      <i>UGC</i>
                      <b>{label}</b>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          </div>
        </div>

        <div className="wrap">
          <section className="sec">
            <h2>
              Kenapa link affiliate kamu <span className="cap">sepi?</span>
            </h2>
            <div className="pain">
              <div>
                <b>"Malu kalau harus tampil."</b>
                <p>Padahal video yang laku hampir semuanya ada orang yang ngomong dan nunjukin produknya.</p>
              </div>
              <div>
                <b>"Ga sempat rekam tiap hari."</b>
                <p>Satu video bisa makan waktu berjam-jam: rekam ulang, edit, kasih teks. Besoknya harus bikin lagi.</p>
              </div>
              <div>
                <b>"Bayar kreator mahal."</b>
                <p>Sekali video bisa ratusan ribu. Belum tentu laku, dan harus bayar lagi buat video berikutnya.</p>
              </div>
            </div>
            <p className="lead">Masalahnya bukan produk kamu. Masalahnya kamu kurang video.</p>
          </section>
        </div>

        <div className="wrap">
          <section className="sec" id="caranya">
            <h2>
              Semudah <span className="cap">ini.</span>
            </h2>
            <div className="cara-grid">
              <div className="cara-hp">
                <img src={m('mockup-phone-tool.webp')} alt="Tampilan UGC Marketing di HP" width={380} height={793} loading="lazy" decoding="async" />
              </div>
              <div className="steps">
                <div className="step">
                  <b>Ceritakan produknya</b>
                  <p>Isi nama produk, pilih kelebihannya, dan pilih gaya video. Sekitar 2 menit, ga ada kolom prompt yang wajib diketik.</p>
                </div>
                <div className="step">
                  <b>Tool susun naskahnya</b>
                  <p>
                    Keluar naskah lengkap dengan kalimat pembuka yang bikin orang berhenti scroll, plus prompt tiap adegan dengan karakter yang sama
                    di semua adegan.
                  </p>
                </div>
                <div className="step">
                  <b>Klik generate, video jadi</b>
                  <p>
                    Videonya dibuat langsung di aplikasi, tinggal unduh dan posting. Lebih suka bikin sendiri di Google Flow? Prompt-nya tinggal
                    disalin, ada panduan klik demi klik.
                  </p>
                </div>
              </div>
            </div>
            <div className="tutor">
              <p className="sub-h">Tonton prosesnya dari awal sampai jadi, 1 menit</p>
              <div className="bingkai">
                <video
                  src={m('tutorial-1-menit.mp4')}
                  poster={m('tutorial-1-menit-poster.webp')}
                  controls
                  playsInline
                  preload="none"
                  aria-label="Tutorial 1 menit membuat iklan UGC"
                />
              </div>
              <p>Dari tulis nama produk di tool sampai iklan 20 detik di atas jadi dan siap diunduh.</p>
            </div>
          </section>
        </div>

        <div className="wrap">
          <section className="sec" id="isi-tool" ref={toolRef}>
            <h2>
              Begini <span className="cap">isi tool-nya</span>
            </h2>
            <p className="lead">Ini tampilan asli tool yang kamu pakai setelah beli. Bisa dibuka di browser HP maupun laptop.</p>
            <div className="tool">
              <div className="tabs" role="tablist" aria-label="Tampilan tool">
                {SHOTS.map((s, i) => (
                  <button key={s.file} className="tab" type="button" role="tab" aria-selected={i === shot} onClick={() => setShot(i)}>
                    {s.tab}
                  </button>
                ))}
              </div>
              <a
                className="layar"
                href={shotBig}
                aria-label="Perbesar foto tool"
                onClick={(e) => {
                  if (!lbRef.current?.showModal) return;
                  e.preventDefault();
                  setLightbox(shotBig);
                }}
              >
                <picture>
                  <source media="(max-width:700px)" srcSet={m(`${current.file}-hp.webp`)} width={390} height={760} />
                  <img src={shotSrc} width={1280} height={820} alt={current.alt} loading="lazy" decoding="async" />
                </picture>
              </a>
              <div className="ket" aria-live="polite">
                <b>{current.title}</b>
                <p>{current.text}</p>
              </div>
            </div>
          </section>
        </div>

        <div className="wrap">
          <section className="sec">
            <h2>
              Yang kamu <span className="cap">dapat</span>
            </h2>
            <div className="get">
              <div className="item big">
                <span className="tag">Tool</span>
                <h3>UGC Marketing, penyusun video iklan</h3>
                <ul>
                  <li>Naskah video 15 detik, 20 detik, 30 detik, atau 1 menit</li>
                  <li>Cara jualan: bercerita dulu, langsung promo, atau iklan ala TV</li>
                  <li>Pilihan gaya: rekaman HP kreator (UGC), realistis, 3D kartun, dan lainnya</li>
                  <li>Prompt tiap adegan, karakter dan produk tetap sama dari awal sampai akhir</li>
                </ul>
              </div>
              <div className="item big">
                <span className="tag">Generate</span>
                <h3>Video AI langsung jadi di aplikasi</h3>
                <ul>
                  <li>Klik generate, videonya dibuat tanpa pindah aplikasi</li>
                  <li>Pakai foto produk sendiri biar produknya beneran sama</li>
                  <li>Gambar karakter & produk buat bahan video gratis</li>
                  <li>Gagal generate? Kredit balik otomatis</li>
                </ul>
              </div>
              <div className="item">
                <span className="tag">Bonus</span>
                <h3>Kalimat pembuka 3 detik pertama</h3>
                <p>Jurus pembuka yang bikin orang berhenti scroll sudah dipasang otomatis di adegan pertama. Tinggal pilih jenisnya.</p>
              </div>
              <div className="item">
                <span className="tag">Bonus</span>
                <h3>Bikin banyak video sekaligus</h3>
                <p>Punya banyak produk? Masukkan lewat CSV dan tool siapkan paket video untuk semuanya.</p>
              </div>
            </div>
          </section>
        </div>

        <div className="wrap">
          <section className="sec">
            <h2>
              Cocok <span className="cap">buat siapa?</span>
            </h2>
            <div className="who">
              <div>
                <b>Affiliate Shopee dan TikTok</b>
                <p>Bikin banyak video buat banyak produk tanpa harus beli dan rekam produknya satu-satu.</p>
              </div>
              <div>
                <b>Penjual online dan UMKM</b>
                <p>Punya video iklan rutin tanpa bayar kreator tiap minggu.</p>
              </div>
              <div>
                <b>Kreator dan penyedia jasa</b>
                <p>Jual jasa bikin video UGC ke toko lain, kerjanya lebih cepat.</p>
              </div>
            </div>
          </section>
        </div>

        <div className="wrap">
          <section className="sec">
            <h2>
              Kata yang <span className="cap">sudah pakai</span>
            </h2>
            <div className="tsm">
              {TESTIMONIALS.map((t) => (
                <figure key={t.name}>
                  <blockquote>{highlight(t.text)}</blockquote>
                  <figcaption>
                    <i style={{ background: t.color }}>{t.name.charAt(0)}</i>
                    <span>
                      <b>{t.name}</b>
                      <small>{t.role}</small>
                    </span>
                  </figcaption>
                </figure>
              ))}
            </div>
          </section>
        </div>

        <div className="wrap">
          <section className="sec">
            <h2>
              Yang sering <span className="cap">ditanya</span>
            </h2>
            <div className="faq">
              <details open>
                <summary>Saya gaptek, bisa ikut?</summary>
                <p>
                  Bisa. Tool-nya tinggal isi dan pilih, ga ada prompt yang harus diketik sendiri. Videonya tinggal klik generate. Kalau mentok,
                  dibantu lewat WhatsApp sampai bisa.
                </p>
              </details>
              <details>
                <summary>Bisa dikerjakan pakai HP?</summary>
                <p>Bisa. Semuanya jalan di browser HP dan laptop, termasuk generate videonya. Laptop bikin kerja lebih cepat, tapi ga wajib.</p>
              </details>
              <details>
                <summary>Perlu bayar aplikasi lain?</summary>
                <p>
                  Ga perlu. Videonya dibuat langsung di aplikasi ini pakai kredit dari paket yang kamu beli: 1 kredit = 1 video AI (5–8 detik),
                  tinggal disambung jadi iklan sepanjang yang kamu mau. Mau bikin manual di Google Flow pakai akun Google sendiri juga bisa.
                </p>
              </details>
              <details>
                <summary>Bayarnya langganan bulanan?</summary>
                <p>
                  Bukan. Beli paket kredit sekali, bukan langganan otomatis. Kreditnya berlaku 30 hari, dan prompt & naskah bisa dibuat tanpa batas.
                  Kredit habis? Tinggal beli paket lagi kapan saja.
                </p>
              </details>
              <details>
                <summary>Sudah beli UGC Marketing di Member Area?</summary>
                <p>
                  Buka UGC Marketing dari Member Area akbaralatas.com atau daftar di sini pakai email yang sama, kamu langsung dapat {bonusVideos} video
                  + {bonusImages} gambar gratis.
                </p>
              </details>
              <details>
                <summary>Cocok buat produk apa aja?</summary>
                <p>
                  Hampir semua produk: skincare, makanan, fashion, alat rumah tangga, gadget, sampai aplikasi dan jasa. Produk yang butuh klaim
                  kesehatan perlu lebih hati-hati dengan kalimatnya.
                </p>
              </details>
              <details>
                <summary>Aman buat akun saya?</summary>
                <p>
                  Platform seperti TikTok minta konten AI ditandai. Nyalakan label konten AI saat upload, dan hindari klaim berlebihan, supaya akun
                  dan komisi kamu tetap aman.
                </p>
              </details>
            </div>
          </section>
        </div>

        <div className="price" id="harga" ref={priceRef}>
          <div className="wrap">
            <section className="sec">
              <h2 style={{ textAlign: 'center' }}>
                Mulai bikin video <span className="cap">hari ini</span>
              </h2>
              <div className="pgrid">
                {packages.map((p) => (
                  <div key={p.id} className={`pbox${p.highlight ? ' hot' : ''}`}>
                    {p.highlight && <span className="pita">Paling laris</span>}
                    <h3>Paket {p.name}</h3>
                    <div>
                      <div className="now">{formatRupiah(p.priceIdr)}</div>
                      <div className="jml">
                        {p.credits} video AI · cuma ±{formatRupiah(perVideo(p))}/video
                      </div>
                      <div className="sekali">Sekali beli, bukan langganan · berlaku {p.days} hari</div>
                    </div>
                    <ul>
                      <li>
                        <span>
                          Bikin sampai {p.credits} video AI
                          <small>5–8 detik per video, sambung jadi iklan sepanjang yang kamu mau</small>
                        </span>
                      </li>
                      <li>Naskah & prompt jualan tanpa batas</li>
                      <li>Gambar karakter & produk gratis, pakai foto sendiri juga bisa</li>
                      <li>Bebas tukar jadi {p.credits} foto produk ala studio</li>
                      <li>Gagal generate? Kredit balik otomatis</li>
                    </ul>
                    <button type="button" className={`btn${p.highlight ? ' y' : ''}`} style={{ width: '100%' }} onClick={buy}>
                      {user ? 'Beli paket' : 'Daftar & beli paket'}
                    </button>
                  </div>
                ))}
              </div>
              <div className="paylogo" aria-label="Metode pembayaran">
                {methods.map((pm) => (
                  <span key={pm.id} title={pm.name}>
                    <img src={`${BASE}bayar/${pm.id}.webp`} alt={pm.name} loading="lazy" decoding="async" />
                  </span>
                ))}
              </div>
              <p className="pay-ket">
                Bayar pakai QRIS (semua e-wallet & m-banking) atau transfer bank. Masih ragu?{' '}
                <a href={WA} target="_blank" rel="noreferrer">
                  Tanya lewat WhatsApp
                </a>
              </p>
            </section>
          </div>
        </div>
      </main>

      <footer className="aa-ft" style={{ ['--ft-bg' as string]: '#101114' }}>
        <div className="ft-isi">
          <div className="ft-merek">
            <b>akbaralatas</b>
            <p>Semua cara cuan pakai AI, ada di sini</p>
          </div>
          <nav aria-label="Informasi">
            <h3>Informasi</h3>
            <div className="ft-nav">
              <a href="https://akbaralatas.com/#produk">Semua produk</a>
              <a href="https://akbaralatas.com/member">Member Area</a>
              <a href="https://akbaralatas.com/faq">FAQ</a>
              <a href="https://akbaralatas.com/kebijakan-refund">Refund</a>
              <a href="https://akbaralatas.com/syarat-ketentuan">Syarat &amp; Ketentuan</a>
              <a href="https://akbaralatas.com/kontak">Kontak</a>
            </div>
          </nav>
          <div className="ft-kontak">
            <h3>Hubungi kami</h3>
            <ul>
              <li>
                <a className="ft-baris" href={WA} target="_blank" rel="noreferrer">
                  <span className="ft-ic">
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M3 21l1.6-4.7A8.5 8.5 0 1 1 8 19.6L3 21z" />
                      <path d="M9 9.5c.3 2.2 2.3 4.2 4.6 4.6l1.2-1.2-1.8-1-.9.7a3.6 3.6 0 0 1-1.7-1.7l.7-.9-1-1.8L9 9.5z" />
                    </svg>
                  </span>
                  <span>
                    <small>WhatsApp</small>
                    <b>0821-2638-792</b>
                  </span>
                </a>
              </li>
              <li>
                <a className="ft-baris" href="mailto:email@akbaralatas.com">
                  <span className="ft-ic">
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <rect x="3" y="5" width="18" height="14" rx="2.5" />
                      <path d="M4 7.5l8 6 8-6" />
                    </svg>
                  </span>
                  <span>
                    <small>Email</small>
                    <b>email@akbaralatas.com</b>
                  </span>
                </a>
              </li>
              <li className="ft-alamat">
                <span className="ft-ic">
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21z" />
                    <circle cx="12" cy="9.5" r="2.6" />
                  </svg>
                </span>
                <span>
                  <small>Alamat</small>
                  <b>Bogor, Indonesia</b>
                </span>
              </li>
            </ul>
          </div>
        </div>
        <div className="ft-bawah">
          <div>
            <span>&copy; 2026 Akbar Alatas. Google Flow adalah layanan milik Google.</span>
            <span>Pembayaran aman lewat QRIS &amp; transfer bank</span>
          </div>
        </div>
      </footer>

      <dialog
        className="lb"
        ref={lbRef}
        aria-label="Foto tool diperbesar"
        onClose={() => {
          setLightbox(null);
          document.body.classList.remove('lb-buka');
          document.body.style.overflow = '';
        }}
        onClick={(e) => {
          if (e.target === e.currentTarget) setLightbox(null);
        }}
      >
        <button className="lb-tutup" type="button" aria-label="Tutup" onClick={() => setLightbox(null)}>
          &times;
        </button>
        <div className="lb-isi">{lightbox && <img src={lightbox} alt={current.alt} />}</div>
      </dialog>

      <div className={`bar${barHidden ? ' hide' : ''}`}>
        <div>
          <b>UGC Marketing</b>
          <small>
            {cheapest.credits} video AI · mulai <span>{formatRupiah(cheapest.priceIdr)}</span>
          </small>
        </div>
        <a href="#harga">Lihat harga</a>
      </div>
    </div>
  );
}
