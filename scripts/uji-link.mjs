// Uji API "video dari link produk" terhadap server sungguhan (dijalankan CI di cabang ci/**, lihat deploy.yml).
// Penulis naskah (9Router) ditiru oleh server kecil di berkas ini, jadi tidak ada biaya dan tidak butuh kunci.
// Pakai: UJI_URL=http://127.0.0.1:8787 UJI_EMAIL=... UJI_PASSWORD=... node scripts/uji-link.mjs
import assert from 'node:assert/strict';
import { createServer } from 'node:http';

const BASE = process.env.UJI_URL || 'http://127.0.0.1:8787';
const EMAIL = process.env.UJI_EMAIL;
const PASSWORD = process.env.UJI_PASSWORD;

const naskah = (voiceover) => ({
  hook: 'Mumpung lagi murah, sabun muka Kahf ini wajib kamu coba.',
  voiceover,
  cta: 'Langsung amankan di keranjang kuning ya.',
  caption: 'Sabun muka andalan.',
  hashtags: ['kahf', 'sabunmuka'],
  imagePrompts: ['Use the exact product from image 1: close-up', 'Use the exact product from image 1: in hand'],
  videoPrompt: 'A young Indonesian man holds the product.',
  presenter: 'laki-laki',
  format: 'review jujur',
});
const PAS = 'Busanya lembut dan wajah langsung terasa segar. Ukurannya pas masuk tas kerja. Cocok buat cowok yang kulitnya gampang berminyak.';

// ---- Penulis naskah tiruan
let jawaban = [];
const diterima = [];
const llm = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    diterima.push(JSON.parse(body));
    const isi = jawaban.shift();
    res.writeHead(isi ? 200 : 500, { 'content-type': 'application/json' });
    res.end(JSON.stringify(isi ? { choices: [{ message: { content: JSON.stringify(isi) } }] } : { error: 'rusak' }));
  });
});
await new Promise((r) => llm.listen(Number(process.env.UJI_LLM_PORT || 9999), '0.0.0.0', r));

// ---- Klien kecil dengan cookie
function klien() {
  let cookie = '';
  return async (method, path, body) => {
    const res = await fetch(`${BASE}${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    for (const c of res.headers.getSetCookie()) cookie = c.split(';')[0];
    const type = res.headers.get('content-type') || '';
    return { status: res.status, type, data: type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()) };
  };
}
const tunggu = async (api, id) => {
  for (let i = 0; i < 60; i++) {
    const { data } = await api('GET', `/api/link/projects/${id}`);
    if (data.project.status !== 'writing') return data.project;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('naskah tidak selesai');
};
const PNG = `data:image/png;base64,${Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000100ffff03000006000557bfabd40000000049454e44ae426082', 'hex').toString('base64')}`;

let nomor = 0;
const lolos = (nama) => console.log(`${++nomor}. ${nama}: lolos`);

try {
  const admin = klien();
  assert.equal((await klien()('POST', '/api/link/projects', { link: 'x' })).status, 401);
  assert.equal((await admin('POST', '/api/auth/login', { email: EMAIL, password: PASSWORD })).status, 200);
  assert.equal((await admin('GET', '/api/config')).data.linkVideoOpen, true);
  lolos('wajib login');

  const tamu = klien();
  const daftar = await tamu('POST', '/api/auth/register', { name: 'Uji', email: `uji-${Date.now()}@contoh.test`, password: PASSWORD });
  assert.equal(daftar.status, 200, JSON.stringify(daftar.data));
  const ditolak = await tamu('POST', '/api/link/projects', {});
  assert.equal(ditolak.status, 403);
  assert.equal(ditolak.data.code, 'no_access');
  lolos('akun yang belum membeli kredit ditolak');

  for (const link of ['halo', 'https://example.com/produk', 'https://tiktok.com@example.com/a', 'http://127.0.0.1:8787/api/health']) {
    const r = await admin('POST', '/api/link/projects', { link });
    assert.equal(r.status, 400, link);
  }
  lolos('link di luar marketplace ditolak');

  const shopee = await admin('POST', '/api/link/projects', { link: 'Cek ini https://shopee.co.id/Sabun-Wajah-Pria-i.123.456?x=1' });
  assert.equal(shopee.status, 200, JSON.stringify(shopee.data));
  assert.equal(shopee.data.project.marketplace, 'shopee');
  assert.equal(shopee.data.project.product.title, 'Sabun Wajah Pria');
  assert.match(shopee.data.project.product.note, /Unggah foto/);
  lolos('Shopee: nama dari link, diminta unggah foto');

  const id = (await admin('POST', '/api/link/projects', {})).data.project.id;
  const url = `/api/link/projects/${id}`;
  assert.equal((await admin('POST', `${url}/script`)).status, 400);
  assert.equal((await admin('PATCH', url, { product: { title: ' ' } })).status, 400);
  const isi = await admin('PATCH', url, {
    product: { title: 'Kahf Face Wash', description: 'Sabun muka pria' },
    settings: { voice: 'male', style: 'unboxing' },
    marketplace: 'shopee',
  });
  assert.equal(isi.data.project.marketplace, 'shopee');
  assert.deepEqual(isi.data.project.settings, { voice: 'male', style: 'unboxing', wish: '' });
  await admin('PATCH', url, { settings: { voice: 'auto', style: 'ngawur' }, marketplace: 'tiktok' });
  lolos('isi sendiri dan pengaturan');

  assert.equal((await admin('POST', `${url}/photos`, { photo: 'data:image/png;base64,aGFsbw==' })).status, 400);
  let foto;
  for (let i = 0; i < 4; i++) foto = (await admin('POST', `${url}/photos`, { photo: PNG })).data.project.photos;
  assert.equal(foto.length, 4);
  assert.equal((await admin('POST', `${url}/photos`, { photo: PNG })).status, 400);
  const lihat = await admin('GET', `${url}/photos/${foto[0].id}`);
  assert.equal(lihat.type, 'image/png');
  assert.equal((await tamu('GET', `${url}/photos/${foto[0].id}`)).status, 404);
  assert.equal((await admin('DELETE', `${url}/photos/${foto[0].id}`)).data.project.photos.length, 3);
  lolos('foto: simpan, batas 4, privat, hapus');

  jawaban = [naskah('Enak.'), naskah(PAS)];
  const [a, b] = await Promise.all([admin('POST', `${url}/script`), admin('POST', `${url}/script`)]);
  assert.ok(a.status === 200 && b.status === 200, JSON.stringify([a.data, b.data]));
  let p = await tunggu(admin, id);
  assert.equal(p.error, null);
  assert.equal(p.script.voiceover, PAS);
  assert.equal(p.script.presenter, 'male');
  assert.equal(p.scriptsLeft, 4, 'klik dobel hanya dihitung satu');
  assert.equal(diterima.length, 2);
  assert.match(diterima[1].messages[1].content, /PERBAIKAN/);
  assert.deepEqual(diterima[0].response_format, { type: 'json_object' });
  lolos('naskah ditulis, yang kependekan diulang dengan umpan balik');

  await admin('POST', `${url}/script`);
  p = await tunggu(admin, id);
  assert.match(p.error, /Coba lagi/);
  assert.equal(p.script.voiceover, PAS, 'naskah lama tetap ada');
  assert.equal(p.scriptsLeft, 4, 'gagal tidak mengurangi jatah');
  lolos('penulis naskah mati: naskah lama aman, jatah utuh');

  const edit = await admin('PUT', `${url}/script`, { ...p.script, hook: 'Lagi murah nih!', hashtags: ['#baru', 'dua kata'] });
  assert.equal(edit.data.project.script.hook, 'Lagi murah nih!');
  assert.deepEqual(edit.data.project.script.hashtags, ['#baru', '#duakata']);
  assert.equal(edit.data.project.script.videoPrompt, p.script.videoPrompt);
  assert.equal((await admin('PUT', `${url}/script`, { hook: '' })).status, 400);
  lolos('suntingan tersimpan');

  for (let i = 0; i < 4; i++) {
    jawaban = [naskah(PAS)];
    await admin('POST', `${url}/script`);
    p = await tunggu(admin, id);
  }
  assert.equal(p.scriptsLeft, 0);
  assert.equal((await admin('POST', `${url}/script`)).status, 400);
  lolos('batas 5 naskah per produk');

  console.log(`SEMUA ${nomor} UJI LOLOS`);
} finally {
  llm.close();
}
