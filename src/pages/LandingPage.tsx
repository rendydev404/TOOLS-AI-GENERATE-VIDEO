// Landing page UGC Marketing: penawaran "upload foto produk, video iklan langsung jadi" (dari draf ugcvideo.html),
// tampilan terang kuning dengan tombol hitam. Harga diambil dari paket di server (sama dengan halaman Kredit).
// Gaya ada di ./landing/ugc-landing.css, semuanya di bawah kelas .ul supaya tidak bocor ke aplikasi.
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { DEFAULT_PACKAGES, DEFAULT_PAYMENT_METHODS, formatRupiah, useSession } from '@/lib/session';
import './landing/ugc-landing.css';

const BASE = import.meta.env.BASE_URL;
const lp = (file: string) => `${BASE}lp/${file}`;
const WA = 'https://wa.me/628212638792?text=' + encodeURIComponent('Halo, saya mau tanya soal UGC Marketing');
const FONT_URL = 'https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap';
/** 1 video iklan 20 detik = 4 adegan = 4 kredit. */
const SCENES_PER_AD = 4;

const EXAMPLES = [
  ['ugc-barmen', 'Iklan sabun cuci muka pria, 20 detik'],
  ['ugc-ngobrol-kamera', 'Review produk langsung ke kamera'],
  ['ugc-demo-aplikasi', 'Demo aplikasi di HP'],
  ['ugc-ngobrol-kamar', 'Rekomendasi santai dari kamar'],
  ['ugc-kerja-meja', 'Pakai produk sambil kerja di meja'],
  ['ugc-mencatat', 'Menjelaskan sambil mencatat'],
  ['ugc-latar-polos', 'Ngomong ke kamera, latar polos'],
  ['ugc-perpustakaan', 'Cerita pengalaman dari perpustakaan'],
] as const;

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
function ExampleCard({ file, title, badge }: { file: string; title: string; badge?: string }) {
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
    <figure ref={ref} className={`ul-card ${playing ? 'playing' : ''}`} style={{ margin: 0 }}>
      <img src={lp(`${file}.webp`)} alt={title} loading="lazy" decoding="async" width={360} height={560} />
      <video ref={vid} muted loop playsInline preload="none" aria-hidden style={{ opacity: playing ? 1 : 0 }} />
      {badge && <span className="ul-badge">{badge}</span>}
      <span className="ul-play" aria-hidden>
        ▶
      </span>
      <figcaption>{title}</figcaption>
    </figure>
  );
}

const Icon = {
  photo: (
    <svg viewBox="0 0 24 24" fill="none" stroke="#111" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <circle cx="9" cy="11" r="2" />
      <path d="m21 16-5-5-8 8" />
    </svg>
  ),
  face: (
    <svg viewBox="0 0 24 24" fill="none" stroke="#111" strokeWidth="2" strokeLinecap="round">
      <circle cx="12" cy="9" r="4" />
      <path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" />
    </svg>
  ),
  shirt: (
    <svg viewBox="0 0 24 24" fill="none" stroke="#111" strokeWidth="2" strokeLinejoin="round">
      <path d="M8 3 4 6l2 4 2-1v12h8V9l2 1 2-4-4-3c-.5 1.5-2 2.5-4 2.5S8.5 4.5 8 3Z" />
    </svg>
  ),
};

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
  const appHome = user ? (user.hasAccess ? '/mulai' : '/kredit') : '/masuk';
  const buy = () => navigate(user ? '/kredit' : '/daftar');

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
    ['Bisa dari HP?', 'Bisa. Semua jalan di browser HP maupun laptop, termasuk bikin videonya.'],
    [
      '1 paket dapat berapa video?',
      `Dihitung dari video iklan 20 detik (${SCENES_PER_AD} adegan, ${SCENES_PER_AD} kredit). ${packages
        .map((p) => `Paket ${p.name} ${ads(p.credits)} video`)
        .join(', ')}. Video lebih pendek = dapat lebih banyak.`,
    ],
    ['Langganan bulanan?', 'Bukan. Sekali bayar, kredit berlaku 30 hari. Habis? Tinggal beli paket lagi kapan saja.'],
    ['Sudah beli UGC Marketing di Member Area?', `Login pakai email yang sama, kamu langsung dapat ${bonusVideos} video + ${bonusImages} gambar gratis buat mencoba.`],
    ['Kalau videonya gagal dibuat?', 'Kreditnya dikembalikan otomatis. Kamu hanya membayar video yang berhasil jadi.'],
    ['Aman buat akun saya?', 'Platform seperti TikTok meminta konten AI ditandai. Nyalakan label konten AI saat upload dan hindari klaim berlebihan, supaya akun dan komisi kamu aman.'],
  ];

  return (
    <div className="ul">
      <header className="ul-head">
        <div className="ul-wrap">
          <Link to="/" className="ul-logo">
            <i>▶</i>
            <span>
              UGC Marketing
              <small>by akbaralatas · Video iklan otomatis</small>
            </span>
          </Link>
          <nav className="ul-nav" aria-label="Menu">
            <a href="#fitur" className="hide-sm">Fitur</a>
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
              <span /> Baru: tool + panduan jadi satu
            </span>
            <h1>
              Upload foto produk.
              <br />
              <em>Video iklan langsung jadi.</em>
            </h1>
            <p className="ul-lead">
              Panduan bikin video UGC sudah ditanam di dalam tool. Kamu cukup kasih input: foto + nama produk. Keluar{' '}
              <b>video iklan jadi yang siap posting</b>. Tidak perlu tampil, tidak perlu sewa kreator, tidak perlu buka
              Google Flow atau aplikasi AI lain.
            </p>
            <div className="ul-ctas">
              <button type="button" className="ul-btn" onClick={buy}>
                Mulai {short(cheapest.priceIdr)} · {ads(cheapest.credits)} video iklan
              </button>
              <a className="ul-btn ghost" href="#contoh">
                Lihat contoh hasil
              </a>
            </div>
            <ul className="ul-trust">
              <li>Upload foto produk</li>
              <li>Pakai wajah sendiri</li>
              <li>Try-on outfit</li>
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
              <h2>Apa itu video UGC, dan kenapa harus pakai ini?</h2>
            </div>
            <div>
              <p>
                <b>UGC</b> itu video yang kelihatan seperti <b>review orang biasa</b>: direkam pakai HP, ngomong santai sambil
                menunjukkan produk. Ini jenis video yang paling dipercaya pembeli di TikTok, Reels, dan Shopee Video, karena
                terasa jujur, bukan iklan.
              </p>
              <p>
                Masalahnya, bikinnya ribet: harus tampil, rekam ulang, edit, atau bayar kreator. Tool ini bikinin video UGC-nya
                buat kamu. <b>Semua video di bawah tidak ada yang direkam.</b>
              </p>
            </div>
          </div>
          <div className="ul-grid">
            {EXAMPLES.map(([f, t], i) => (
              <ExampleCard key={f} file={f} title={t} badge={i === 0 ? 'Dibuat di tool ini' : undefined} />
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
          <span className="ul-kicker">Fitur</span>
          <h2>Semuanya bisa di sini</h2>
          <p className="ul-lead">
            Mau iklan review, iklan pakai wajah kamu sendiri, sampai try-on outfit buat affiliate fashion. Satu tempat, tidak
            perlu pindah aplikasi.
          </p>
          <div className="ul-feat">
            <div className="ul-f">
              <div className="ic">{Icon.photo}</div>
              <h3>Upload foto produk</h3>
              <p>
                Cukup foto HP seadanya. Tool bikin produkmu tampil persis sama di video: bentuk, warna, kemasan, bukan produk
                asal mirip.
              </p>
              <div className="in">
                Kamu kasih: <span>foto produk + nama</span>
                <br />
                Kamu terima: iklan UGC dengan produk aslimu
              </div>
            </div>
            <div className="ul-f">
              <div className="ic">{Icon.face}</div>
              <h3>Wajahmu jadi bintang iklan</h3>
              <p>
                Upload foto wajah, tool bikin kamu "ngomong" dan menunjukkan produk tanpa syuting. Atau pilih dari 10 avatar
                siap pakai, cewek dan cowok.
              </p>
              <div className="in">
                Kamu kasih: <span>foto wajah + produk</span>
                <br />
                Kamu terima: video kamu lagi review produk
              </div>
            </div>
            <div className="ul-f hot">
              <span className="new">BARU</span>
              <div className="ic">{Icon.shirt}</div>
              <h3>Try-on & Outfit Check</h3>
              <p>
                Buat affiliate fashion: mirror selfie OOTD, putar badan, detail bahan, sampai try-on haul 2–4 produk dengan
                transisi ganti baju. Produknya dipakai, bukan cuma dipegang.
              </p>
              <div className="in">
                Kamu kasih: <span>foto baju / sepatu / hijab</span>
                <br />
                Kamu terima: video try-on siap posting
              </div>
            </div>
          </div>
          <ul className="ul-also">
            {['Review ke kamera', 'Demo pemakaian', 'Unboxing', 'Sebelum vs sesudah', 'Iklan ala TV', '3D kartun', 'Foto produk ala studio', 'Banyak produk sekaligus (CSV)'].map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
          <p className="ul-consent">
            Upload wajah hanya boleh wajah kamu sendiri atau orang yang sudah kasih izin. Nyalakan label konten AI saat posting.
          </p>
        </div>
      </section>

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
              <h3>Tonton prosesnya, 1 menit</h3>
              <p className="ul-lead">Dari isi data produk sampai video iklan 20 detik jadi dan siap diunduh.</p>
            </div>
            <video src={lp('tutorial-1-menit.mp4')} poster={lp('tutorial-1-menit-poster.webp')} controls playsInline preload="none" />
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
                <th>Pakai UGC Marketing</th>
              </tr>
            </thead>
            <tbody>
              {[
                ['Bikin 1 video', 'Berjam-jam rekam ulang dan edit', 'Beberapa menit, kamu tinggal menunggu'],
                ['Talent', 'Tampil sendiri atau bayar kreator', 'Avatar AI, atau wajahmu sendiri tanpa syuting'],
                ['Konten fashion', 'Ganti baju, rekam, edit transisi', 'Outfit check & try-on haul otomatis'],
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
                    <li>Naskah & hook 3 detik tanpa batas</li>
                    <li>10 avatar siap pakai atau wajahmu sendiri</li>
                    <li>Bebas tukar jadi foto produk ala studio</li>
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
            pendek (8–15 detik)? Jumlah videonya jadi lebih banyak. Naskah dan prompt bisa dibuat tanpa batas, yang dihitung hanya
            video yang dibuat.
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
          <p className="ul-lead">Upload foto produkmu, biarkan tool yang kerja. Video pertama bisa jadi dalam beberapa menit.</p>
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
            <a href="https://akbaralatas.com/kebijakan-refund">Refund</a>
            <a href="https://akbaralatas.com/syarat-ketentuan">Syarat &amp; Ketentuan</a>
          </div>
          <div style={{ width: '100%' }}>© 2026 Akbar Alatas. Konten dibuat dengan AI, nyalakan label konten AI saat upload.</div>
        </div>
      </footer>

      <div className={`ul-sticky ${sticky ? 'show' : ''}`} aria-hidden={!sticky}>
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
