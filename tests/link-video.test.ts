import { describe, expect, it } from 'vitest';
import { pageNote, readProductPage, titleFromSlug } from '../shared/link/page-reader';
import { hostOf, parseProductLink } from '../shared/link/product-url';
import { finalizeScript, prepareScript, reviewScript } from '../shared/link/script-writer';
import { buildVideoPrompt, DEFAULT_SETTINGS, estimateSpeechSeconds, type VideoScript } from '../shared/link/video-rules';

describe('link produk', () => {
  it('mengambil link dari teks yang ikut ditempel', () => {
    expect(parseProductLink('Cek ini ya https://vt.tokopedia.com/t/ZS9abc/, murah')).toEqual({
      url: 'https://vt.tokopedia.com/t/ZS9abc/',
      marketplace: 'tiktok',
    });
    expect(parseProductLink('s.shopee.co.id/7AbCd').marketplace).toBe('shopee');
  });

  it('menolak yang bukan marketplace, termasuk alamat yang menyamar', () => {
    for (const bad of [
      '', 'halo', 'https://evil.com/?x=tiktok.com', 'https://tiktok.com.evil.com/a', 'https://tiktok.com@evil.com/a',
      'https://eviltiktok.com/a', 'https://127.0.0.1/a', 'ftp://tiktok.com/a', 'https://tiktok.com:8080/a',
    ]) {
      expect(() => parseProductLink(bad), bad).toThrow();
    }
    expect(hostOf('https://tiktok.com\\@evil.com/')).toBe('tiktok.com');
  });
});

const tiktokPage = (info: object) =>
  `<html><title>Produk</title><script id="__MODERN_ROUTER_DATA__" type="application/json">${JSON.stringify({
    loaderData: { page: { a: [{ product_info: info }] } },
  })}</script></html>`;

describe('pembaca halaman', () => {
  it('membaca TikTok Shop lengkap', () => {
    const r = readProductPage(
      tiktokPage({
        title: 'Kahf Face Wash 50 ml',
        images: [{ url_list: ['https://p16-oec-sg.ibyteimg.com/a.webp'] }, { url_list: [] }],
        desc_blocks: [{ type: 'text', text: 'Bikin wajah bersih.' }, { type: 'image' }],
        specifications: [{ name: 'Isi', value: '50 ml' }],
        sale_props: [{ prop_name: 'Varian', sale_prop_values: [{ prop_value: 'Oil' }, { prop_value: 'Acne' }] }],
        sold_count: 12345,
        price: { real_price: 'Rp35.000' },
      }),
      'https://shop-id.tokopedia.com/view/product/1',
    );
    expect(r.status).toBe('ok');
    expect(r.title).toBe('Kahf Face Wash 50 ml');
    expect(r.imageUrls).toEqual(['https://p16-oec-sg.ibyteimg.com/a.webp']);
    expect(r.description).toContain('- Isi: 50 ml');
    expect(r.description).toContain('Oil, Acne');
    expect(r.description).toContain('Terjual: 12.345');
    expect(pageNote(r, 'https://www.tiktok.com/x')).toBeNull();
  });

  it('mengenali halaman verifikasi dan memberi petunjuk Bagikan', () => {
    const url = 'https://www.tiktok.com/view/product/1731373726259840588';
    const r = readProductPage('<html><head><title>Security Check</title></head></html>', url);
    expect(r).toMatchObject({ status: 'ditahan', title: null, imageUrls: [] });
    expect(pageNote(r, url)).toContain('Bagikan');
  });

  it('Shopee: nama dari link, judul umum halaman tidak dipakai', () => {
    const url = 'https://shopee.co.id/Sabun-Wajah-Pria-i.123.456?sp=1';
    expect(titleFromSlug(url)).toBe('Sabun Wajah Pria');
    expect(titleFromSlug('https://s.shopee.co.id/7AbCdEfGh')).toBeNull();
    const r = readProductPage(
      '<title>Shopee</title><meta property="og:title" content="Shopee Indonesia | Situs Belanja Online"><meta property="og:image" content="https://x/logo.png">',
      url,
    );
    expect(r).toMatchObject({ status: 'sebagian', title: 'Sabun Wajah Pria', imageUrls: [] });
    expect(pageNote(r, url)).toContain('Unggah foto');
  });

  it('membaca JSON-LD', () => {
    const ld = { '@type': 'Product', name: 'Tas &amp; Dompet', image: ['https://img/x.jpg'], offers: { price: 125000, priceCurrency: 'IDR' } };
    const r = readProductPage(`<script type="application/ld+json">${JSON.stringify(ld)}</script>`, 'https://www.tokopedia.com/a/b');
    expect(r).toMatchObject({ status: 'ok', title: 'Tas & Dompet', price: 'Rp125.000' });
  });
});

const bagus = {
  hook: 'Mumpung lagi murah, sabun muka Kahf ini wajib kamu coba.',
  voiceover: 'Busanya lembut dan wajah langsung terasa segar. Ukurannya pas masuk tas kerja. Cocok buat cowok yang kulitnya gampang berminyak.',
  cta: 'Langsung amankan di keranjang kuning ya.',
  caption: 'Sabun muka andalan.',
  hashtags: ['kahf', '#sabun muka'],
  imagePrompts: ['Use the exact product from image 1: a', 'b', 'c'],
  videoPrompt: 'A young Indonesian man holds the product.',
  presenter: 'laki-laki',
  format: 'Review Jujur',
};

describe('penulis naskah', () => {
  const plan = prepareScript({ product: { title: 'Kahf Face Wash', description: 'Sabun muka pria' }, marketplace: 'tiktok' });

  it('menyiapkan permintaan dengan batas kata dan tanpa format sebelumnya', () => {
    expect(plan.system).not.toMatch(/\{M(AX|IN)_WORDS\}/);
    expect(plan.user).toContain('Nama produk: Kahf Face Wash');
    const lagi = prepareScript({
      product: { title: 'A', description: '' }, marketplace: 'shopee', settings: { voice: 'male' },
      previous: { hook: 'x', cta: 'y', format: 'pov' },
    });
    expect(lagi.formats).not.toContain('pov');
    expect(lagi.choosePresenter).toBe(false);
    expect(lagi.user).toContain('NASKAH SEBELUMNYA');
    expect(() => prepareScript({ product: { title: ' ', description: '' }, marketplace: 'tiktok' })).toThrow('nama produk');
  });

  it('keinginan pengguna diutamakan, dan tanpa keinginan tidak ada ketentuan pakaian', () => {
    const bebas = prepareScript({ product: { title: 'Kahf', description: '' }, marketplace: 'tiktok', settings: { wish: '  ' } });
    expect(bebas.user).not.toMatch(/KEINGINAN PENGGUNA|hijab(?!\/perlengkapan)/);
    expect(bebas.opener).toBeTruthy();
    const mau = prepareScript({ product: { title: 'Kahf', description: '' }, marketplace: 'tiktok', settings: { wish: 'presenter berhijab,\n sebut harganya 50 ribu' } });
    expect(mau.user).toContain('KEINGINAN PENGGUNA (utamakan ini): "presenter berhijab, sebut harganya 50 ribu"');
    expect(mau.user).not.toContain('undefined');
    // Pembuka "lagi murah" dan larangan harga tidak dipaksakan bila pengguna meminta lain.
    const sendiri = { ...bagus, hook: 'Sabun muka Kahf ini cuma lima puluh ribu.' };
    expect(reviewScript(JSON.stringify(sendiri), mau).problem).toBeNull();
    expect(finalizeScript(sendiri as unknown as VideoScript, mau).hook).toBe(sendiri.hook);
    expect(reviewScript(JSON.stringify(sendiri), plan).problem).toBeTruthy();
  });

  it('meloloskan naskah yang pas dan merapikannya', () => {
    const r = reviewScript('```json\n' + JSON.stringify(bagus) + '\n```', plan);
    expect(r.problem).toBeNull();
    const s = finalizeScript(r.candidate!, plan);
    expect(s.presenter).toBe('male');
    expect(s.format).toBe('review jujur');
    expect(s.hashtags).toEqual(['#kahf', '#sabunmuka']);
    expect(s.imagePrompts).toHaveLength(2);
  });

  it('menolak harga, terlalu pendek, dan jawaban yang bukan JSON', () => {
    expect(reviewScript(JSON.stringify({ ...bagus, voiceover: bagus.voiceover.replace('Ukurannya pas', 'Cuma lima puluh ribu dan') }), plan).problem).toBeTruthy();
    const pendek = reviewScript(JSON.stringify({ ...bagus, voiceover: 'Enak.' }), plan);
    expect(pendek.feedback).toContain('TAMBAH');
    expect(pendek.score).toBeGreaterThan(0);
    expect(reviewScript('maaf tidak bisa', plan)).toMatchObject({ candidate: null });
    expect(reviewScript(JSON.stringify({ ...bagus, imagePrompts: [] }), plan).candidate).toBeNull();
  });

  it('nama toko yang panjang tidak dibacakan utuh', () => {
    const judul = { ...plan, title: 'Kahf Face Wash Oil and Acne Care 50 ml - Sabun Cuci Muka Pria' };
    const panjang = { ...bagus, hook: 'Mumpung lagi murah, Kahf Face Wash Oil and Acne Care wajib kamu coba.' };
    expect(reviewScript(JSON.stringify(panjang), judul).feedback).toMatch(/ringkas|KURANGI/);
    expect(reviewScript(JSON.stringify(bagus), judul).problem).toBeNull();
  });

  it('pembuka murah ditambahkan bila penulis melewatkannya', () => {
    expect(finalizeScript({ ...bagus, hook: 'Sabun ini enak.', presenter: undefined } as VideoScript, plan).hook).toBe('Mumpung lagi murah, sabun ini enak.');
  });
});

describe('prompt video', () => {
  it('dialog lengkap, maksimal 1.500 karakter, dan pakaian presenter tidak dipaksa', () => {
    const s = { ...bagus, videoPrompt: `A young woman in casual clothes films a selfie vlog. ${'Soft light fills the room. '.repeat(60)}` } as VideoScript;
    const p = buildVideoPrompt(s, DEFAULT_SETTINGS);
    expect(p.length).toBeLessThanOrEqual(1500);
    expect(p).toContain('keranjang kuning ya.');
    expect(p).toContain('Presenter: a young Indonesian woman.');
    expect(p).toContain('A young woman in casual clothes');
    expect(p).not.toMatch(/hijab/i);
    expect(p).not.toMatch(/vlog|selfie/i);
    expect(estimateSpeechSeconds(s)).toBeGreaterThan(8);
  });
});
