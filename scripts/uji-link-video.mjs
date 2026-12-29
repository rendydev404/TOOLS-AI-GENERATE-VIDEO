// Uji API "video dari link" setelah naskah disetujui: kredit, foto AI, video, cek ucapan, ulangan otomatis, kredit kembali,
// dan server yang dimuat ulang di tengah jalan. Dijalankan CI di cabang ci/** setelah uji-link.mjs (lihat deploy.yml).
// Penulis naskah, pembuat foto, dan pembuat video ditiru di sini; videonya contoh dari landing page, jadi pengenal suara,
// pemotong, dan subtitle yang diuji adalah yang sebenarnya.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';

const BASE = process.env.UJI_URL || 'http://127.0.0.1:8787';
const PORT = Number(process.env.UJI_LLM_PORT || 9999);
const TIRUAN = process.env.UJI_TIRUAN || `http://host.docker.internal:${PORT}`;
const aset = (n) => readFileSync(new URL(`../public/affiliasi/aset/${n}`, import.meta.url));
// Seperti video mentah dari AI: suaranya habis di detik 10,6, lalu 2 detik hening. Ucapannya sama dengan naskah di bawah.
const COCOK = readFileSync(new URL('../tests/bahan/jam-mentah.mp4', import.meta.url));
const BEDA = aset('kopi.mp4'); // ucapan produk lain
const FOTO = aset('foto-kasur.webp');
const naskah = {
  hook: 'Mumpung lagi murah, Xiaomi Watch S4 cocok menemani aktivitas harian.',
  voiceover: 'Layar AMOLED, desain ramping dan elegan, lebih dari seratus mode olahraga.',
  cta: 'Kalau cocok, cek keranjang kuning sekarang ya.',
  caption: 'Jam andalan.',
  hashtags: ['jam'],
  imagePrompts: ['Use the exact product from image 1: close-up', 'Use the exact product from image 1: on wrist'],
  videoPrompt: 'A young Indonesian man shows the watch.',
  presenter: 'laki-laki',
  format: 'review jujur',
};

// ---- Penyedia tiruan. `atur` diubah tiap skenario.
const atur = { foto: 'ok', fotoDetik: 0, video: [] };
const catat = { foto: 0, cepat: 0, video: [], naskah: [] };
const pekerjaan = new Map();
const tiruan = createServer((req, res) => {
  const bagian = [];
  req.on('data', (c) => bagian.push(c));
  req.on('end', () => {
    const json = (v, kode = 200) => res.writeHead(kode, { 'content-type': 'application/json' }).end(JSON.stringify(v));
    const url = req.url;
    if (url.endsWith('/chat/completions')) {
      catat.naskah.push(Buffer.concat(bagian).toString());
      return json({ choices: [{ message: { content: JSON.stringify(naskah) } }] });
    }
    if (url === '/uapi/v1/generate_image') {
      if (atur.foto === 'mati') return json({ detail: 'down' }, 500);
      catat.foto++;
      const uuid = randomBytes(8).toString('hex');
      pekerjaan.set(uuid, Date.now() + atur.fotoDetik * 1000);
      return json({ uuid });
    }
    if (url.startsWith('/uapi/v1/history/')) {
      const siap = Date.now() >= (pekerjaan.get(url.split('/').pop()) ?? 0);
      return json(siap ? { status: 2, generated_image: [{ image_url: `${TIRUAN}/foto.webp` }] } : { status: 1 });
    }
    if (url === '/foto.webp') return res.writeHead(200, { 'content-type': 'image/webp' }).end(FOTO);
    if (url === '/api/v1/api') {
      const body = JSON.parse(Buffer.concat(bagian).toString());
      const id = randomBytes(8).toString('hex');
      if (body.mode === 'img') {
        catat.cepat++;
        pekerjaan.set(id, FOTO);
        return json({ ok: true, success: true, job_id: id });
      }
      const berikut = atur.video.shift();
      if (!berikut) return json({ error: 'down' }, 500);
      catat.video.push(body);
      pekerjaan.set(id, berikut);
      return json({ ok: true, success: true, job_id: id, est_seconds: 5 });
    }
    const m = url.match(/^\/api\/v1\/jobs\/([0-9a-f]+)(\/download)?$/);
    if (m && pekerjaan.has(m[1])) {
      const isi = pekerjaan.get(m[1]);
      if (!m[2]) return json({ ok: true, success: true, job: { status: 'done', width: 540, height: 960, finished_at: Date.now() } });
      return res.writeHead(200, { 'content-type': isi === FOTO ? 'image/webp' : 'video/mp4', 'content-length': isi.length }).end(isi);
    }
    json({ error: 'tidak ada' }, 404);
  });
});
await new Promise((r) => tiruan.listen(PORT, '0.0.0.0', r));

let cookie = '';
async function api(method, path, body) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  for (const c of res.headers.getSetCookie()) cookie = c.split(';')[0];
  const type = res.headers.get('content-type') || '';
  return { status: res.status, type, data: type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()) };
}
const saldo = async () => (await api('GET', '/api/auth/me')).data.user.credits.balance;
const proyek = async (id) => (await api('GET', `/api/link/projects/${id}`)).data.project;
async function sampai(id, syarat, detik = 180) {
  let p;
  for (const habis = Date.now() + detik * 1000; Date.now() < habis; await new Promise((r) => setTimeout(r, 1000))) {
    p = await proyek(id).catch(() => null);
    if (p && syarat(p)) return p;
  }
  throw new Error(`tidak tercapai: ${JSON.stringify(p)}`);
}
const berhenti = (p) => p.status === 'draft' && p.video && p.video.state !== 'processing';
async function siapkan(tulis = true) {
  const { id } = (await api('POST', '/api/link/projects', {})).data.project;
  await api('PATCH', `/api/link/projects/${id}`, { product: { title: 'Xiaomi Watch S4', description: 'Jam tangan' } });
  for (let i = 0; i < 2; i++) await api('POST', `/api/link/projects/${id}/photos`, { photo: `data:image/webp;base64,${FOTO.toString('base64')}` });
  if (!tulis) return id;
  assert.equal((await api('POST', `/api/link/projects/${id}/script`)).status, 200);
  const p = await sampai(id, (x) => x.status === 'draft');
  assert.ok(p.script, p.error);
  return id;
}
const setuju = (id, after = null) => api('POST', `/api/link/projects/${id}/video`, { after });

let nomor = 0;
const lolos = (nama) => console.log(`${++nomor}. ${nama}: lolos`);
try {
  const masuk = await api('POST', '/api/auth/login', { email: process.env.UJI_EMAIL, password: process.env.UJI_PASSWORD });
  assert.equal(masuk.status, 200);
  const aku = (await api('GET', '/api/auth/me')).data.user.id;

  const a = await siapkan();
  const kurang = await setuju(a);
  assert.equal(kurang.status, 402, JSON.stringify(kurang.data));
  assert.match(kurang.data.error, /5 kredit/);
  assert.equal((await proyek(a)).status, 'draft');
  const langsung = (id) => api('POST', `/api/link/projects/${id}/direct`);
  const l = await siapkan(false);
  assert.equal((await langsung(l)).status, 402);
  assert.equal((await proyek(l)).script, null, 'naskah tidak ditulis bila kreditnya kurang');
  const isi = await api('POST', `/api/admin/users/${aku}/credits`, { amount: 50, note: 'uji' });
  assert.equal(isi.status, 200, JSON.stringify(isi.data));
  let uang = await saldo();
  lolos('kredit kurang: ditolak, tidak ada yang berjalan');

  // Jalur langsung: satu permintaan dari produk sampai video, tanpa menyetujui naskah, walau pembuat foto mati.
  atur.video = [COCOK];
  atur.foto = 'mati';
  await api('PATCH', `/api/link/projects/${l}`, { settings: { wish: 'presenter berhijab' } });
  for (const r of await Promise.all([langsung(l), langsung(l)])) assert.equal(r.status, 200, JSON.stringify(r.data));
  const lihat = new Set();
  const q = await sampai(l, (x) => (lihat.add(x.status), berhenti(x) || x.status === 'photos_wait'));
  assert.equal(q.video?.state, 'done', JSON.stringify(q));
  assert.equal(q.settings.wish, 'presenter berhijab');
  assert.ok(catat.naskah.at(-1).includes('presenter berhijab'), 'keinginan pengguna sampai ke penulis naskah');
  assert.deepEqual(q.aiPhotos, []);
  assert.equal(catat.video.length, 1);
  assert.equal(catat.video[0].media.length, 2, 'memakai foto tokonya');
  assert.equal(await saldo(), uang - 5, 'klik ganda hanya dipotong sekali');
  await langsung(l);
  assert.equal(await saldo(), uang - 5, 'permintaan yang terlambat tidak membuat video kedua');
  lolos('langsung: dari produk sampai video tanpa berhenti, pembuat foto mati pun lanjut');

  // Data yang tidak terbaca dari link diminta dulu, tidak ada kredit yang terpotong.
  const buta = await api('POST', '/api/link/projects', { link: 'https://shopee.co.id/Sabun-Wajah-Pria-i.123.456', direct: true });
  assert.equal(buta.status, 200, JSON.stringify(buta.data));
  assert.equal(buta.data.project.status, 'draft');
  assert.equal(buta.data.project.photos.length, 0);
  assert.equal((await langsung(buta.data.project.id)).status, 400);
  assert.equal(await saldo(), uang - 5);
  lolos('langsung tanpa foto: fotonya diminta, kredit utuh');

  uang = await saldo();
  catat.video.length = 0;
  atur.foto = 'ok';
  atur.video = [COCOK];
  const dobel = await Promise.all([setuju(a), setuju(a), setuju(a)]);
  for (const r of dobel) assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(await saldo(), uang - 5, 'klik ganda hanya dipotong sekali');
  assert.equal((await api('PUT', `/api/link/projects/${a}/script`, naskah)).status, 400);
  let p = await sampai(a, berhenti);
  assert.equal(p.video.state, 'done', JSON.stringify(p.video));
  assert.equal(p.video.attempt, 1);
  assert.deepEqual(p.video.issues, []);
  assert.equal(p.aiPhotos.length, 2);
  assert.equal(p.photos.length, 2);
  assert.equal(catat.video.length, 1);
  assert.equal(catat.video[0].media.length, 2);
  assert.equal(catat.video[0].ratio, 2);
  assert.ok(catat.video[0].prompt.length > 300 && catat.video[0].prompt.length <= 1500);
  assert.ok(p.video.seconds > 10.95 && p.video.seconds < 11.35, `dipotong 0,5 detik setelah suaranya habis: ${p.video.seconds}`);
  const file = await api('GET', `/api/videos/${p.video.id}/file`);
  assert.equal(file.type, 'video/mp4');
  assert.notEqual(file.data.length, COCOK.length);
  if (process.env.UJI_SIMPAN) writeFileSync(process.env.UJI_SIMPAN, file.data);
  assert.equal((await api('GET', `/api/videos/${p.video.id}/thumb`)).type, 'image/jpeg');
  const daftar = (await api('GET', '/api/videos')).data;
  assert.ok(JSON.stringify(daftar).includes('Xiaomi Watch S4'), 'muncul di Proyek Saya');
  lolos('sekali jadi: 5 kredit, 2 foto AI, dipotong, bersubtitle, masuk Proyek Saya');

  // Editor: versi tanpa subtitle + waktu katanya, lalu ekspor dengan gaya lain (gratis).
  const simpanan = daftar.videos.find((v) => v.id === p.video.id);
  assert.equal(p.video.ref, simpanan.ref);
  const { items, cutAt, durationS } = simpanan.subtitles;
  assert.ok(items.length >= 6 && items[0].words[0].text === 'Mumpung', JSON.stringify(items[0]));
  assert.ok(Math.abs(cutAt - p.video.seconds) < 0.1 && durationS > cutAt + 1, `${cutAt} dari ${durationS}`);
  const bersih = await api('GET', `/api/videos/${p.video.id}/file?clean=1`);
  assert.equal(bersih.type, 'video/mp4');
  assert.notEqual(bersih.data.length, file.data.length);
  const gaya = {
    aspect_ratio: '9:16',
    title: 'Uji subtitle',
    clips: [{ source: `clean:${p.video.ref}`, trim_start: 0, trim_end: cutAt }],
    captions: {
      items: items.map((c) => ({ ...c, text: c.words.map((w) => w.text).join(' ') })),
      mode: 'karaoke', font: 'poppins', size: 6, y: 40, color: '#FFFFFF', highlight: '#2BD46B', box: null,
    },
  };
  assert.equal((await api('POST', '/api/edit/render', { ...gaya, captions: { ...gaya.captions, mode: 'ngawur' } })).status, 400);
  const uangEdit = await saldo();
  const ekspor = await api('POST', '/api/edit/render', gaya);
  assert.equal(ekspor.status, 200, JSON.stringify(ekspor.data));
  let hasil;
  for (let i = 0; i < 120 && hasil?.state !== 'done' && hasil?.state !== 'failed'; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    hasil = (await api('GET', `/api/edit/jobs/${ekspor.data.videoId}`)).data;
  }
  assert.equal(hasil.state, 'done', JSON.stringify(hasil));
  assert.ok(Math.abs(hasil.durationS - cutAt) < 0.2);
  assert.equal(await saldo(), uangEdit, 'edit gratis');
  if (process.env.UJI_SIMPAN) writeFileSync(process.env.UJI_SIMPAN.replace('.mp4', '-edit.mp4'), (await api('GET', `/api/videos/${hasil.id}/file`)).data);
  lolos('masuk editor: subtitlenya diganti gaya lalu diekspor, gratis');

  uang = await saldo();
  const lama = p.video.id;
  const tabLama = await setuju(a, null);
  assert.equal(tabLama.data.project.video.id, lama, 'tab lama tidak membuat video baru');
  assert.equal(await saldo(), uang);
  atur.video = [BEDA, COCOK];
  await setuju(a, lama);
  p = await sampai(a, berhenti);
  assert.notEqual(p.video.id, lama);
  assert.equal(p.video.state, 'done');
  assert.equal(p.video.attempt, 2);
  assert.deepEqual(p.video.issues, []);
  assert.equal(await saldo(), uang - 5, 'ulangan otomatis tidak memotong kredit');
  assert.equal((await api('GET', `/api/videos/${lama}/file`)).status, 200, 'video sebelumnya masih ada');
  lolos('ucapan salah: diulang otomatis tanpa memotong kredit lagi');

  uang = await saldo();
  atur.video = [BEDA]; // ulangannya gagal dikirim
  await setuju(a, p.video.id);
  p = await sampai(a, berhenti);
  assert.equal(p.video.state, 'done', 'percobaan pertama tetap diberikan');
  assert.ok(p.video.issues.length > 0, 'masalahnya disebutkan');
  assert.equal(await saldo(), uang - 5);
  lolos('ulangan gagal: percobaan pertama yang diberikan, masalahnya disebutkan');

  uang = await saldo();
  atur.video = [];
  await setuju(a, p.video.id);
  p = await sampai(a, berhenti);
  assert.equal(p.video.state, 'failed');
  assert.ok(p.error);
  assert.equal(await saldo(), uang, 'kredit kembali utuh');
  lolos('pembuat video mati: gagal dan 5 kredit kembali');

  atur.foto = 'mati';
  await setuju(a, p.video.id);
  p = await sampai(a, (x) => x.status === 'photos_wait');
  assert.equal((await api('POST', `/api/link/projects/${a}/photo-choice`, { choice: 'ngawur' })).status, 400);
  await api('POST', `/api/link/projects/${a}/photo-choice`, { choice: 'cancel' });
  p = await proyek(a);
  assert.equal(p.status, 'draft');
  assert.match(p.error, /Dibatalkan/);
  assert.equal(await saldo(), uang);
  lolos('pembuat foto mati lalu batal: kredit kembali');

  atur.video = [COCOK, COCOK];
  await setuju(a, p.video.id);
  await sampai(a, (x) => x.status === 'photos_wait');
  await api('POST', `/api/link/projects/${a}/photo-choice`, { choice: 'product' });
  p = await sampai(a, berhenti);
  assert.equal(p.video.state, 'done');
  assert.equal(p.aiPhotos.length, 0);
  assert.equal(catat.video.at(-1).media.length, 2);
  await setuju(a, p.video.id);
  await sampai(a, (x) => x.status === 'photos_wait');
  await api('POST', `/api/link/projects/${a}/photo-choice`, { choice: 'fast' });
  p = await sampai(a, berhenti);
  assert.equal(p.video.state, 'done');
  assert.equal(catat.cepat, 2);
  assert.equal(await saldo(), uang - 10);
  lolos('pembuat foto mati: lanjut dengan foto produk atau gambar cepat');

  if (process.env.UJI_CONTAINER) {
    uang = await saldo();
    Object.assign(atur, { foto: 'ok', fotoDetik: 20, video: [COCOK] });
    const sebelum = catat.video.length;
    await setuju(a, p.video.id);
    await new Promise((r) => setTimeout(r, 4000));
    execFileSync('docker', ['restart', process.env.UJI_CONTAINER]);
    atur.fotoDetik = 0;
    p = await sampai(a, berhenti);
    assert.equal(p.video.state, 'done', JSON.stringify(p));
    assert.equal(catat.video.length, sebelum + 1, 'videonya dikirim sekali saja');
    assert.equal(await saldo(), uang - 5);
    lolos('server dimuat ulang di tengah jalan: dilanjutkan');
  }
  // Pengguna biasa: beli paket, lalu dari produk sampai jadi video. Produk milik orang lain tidak bisa dibuka.
  cookie = '';
  Object.assign(atur, { foto: 'ok', fotoDetik: 0, video: [COCOK] });
  const akun = await api('POST', '/api/auth/register', { name: 'Pembeli', email: `pembeli-${Date.now()}@contoh.test`, password: process.env.UJI_PASSWORD });
  assert.equal(akun.status, 200, JSON.stringify(akun.data));
  assert.equal((await api('POST', '/api/link/projects', {})).status, 403);
  const config = (await api('GET', '/api/config')).data;
  const paket = config.packages.find((p) => p.credits >= 5);
  const pesan = await api('POST', '/api/orders', { packageId: paket.id, method: config.paymentMethods.find((m) => !m.needsPhone).id });
  assert.equal(pesan.status, 200, JSON.stringify(pesan.data));
  const bayar = await api('POST', `/api/orders/${pesan.data.orderId}/dev-pay`);
  assert.equal(bayar.status, 200, JSON.stringify(bayar.data));
  const awal = await saldo();
  assert.equal((await api('GET', `/api/link/projects/${a}`)).status, 404);
  assert.equal((await api('GET', `/api/videos/${lama}/file?clean=1`)).status, 404);
  assert.equal((await setuju(a)).status, 404);
  const milikku = await siapkan();
  assert.equal((await setuju(milikku)).status, 200);
  const jadi = await sampai(milikku, berhenti);
  assert.equal(jadi.video.state, 'done', JSON.stringify(jadi));
  assert.equal(await saldo(), awal - 5);
  lolos('pengguna biasa: beli kredit lalu jadi video, produk orang lain tertutup');

  console.log(`SEMUA ${nomor} UJI VIDEO LOLOS`);
} finally {
  tiruan.close();
}
