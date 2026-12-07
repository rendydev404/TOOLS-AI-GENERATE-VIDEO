// Penyusun prompt FOTO PRODUK profesional untuk Google Flow (model gambar Nano Banana, gratis 0 kredit).
// Satu foto HP produk -> beberapa foto studio dari berbagai sudut. Deterministik, tanpa jaringan (<1 ms).
import { cleanSingleLinePrompt, WEAR_SLOTS, WEAR_SLOT_ORDER } from './director';
import flowGuide from './flow-guide.json';
import type { WearSlot } from './types';

export type PhotoCategory = 'kemasan' | 'makanan' | 'elektronik' | 'rumah' | 'fashion';
export type PhotoStyleId = 'putih' | 'warna' | 'podium' | 'mewah' | 'natural' | 'lifestyle';
export type PhotoAspect = '1:1' | '3:4' | '9:16' | '16:9';
export type PhotoModel = 'cewek' | 'cewek-hijab' | 'cowok';
export type PhotoShotId =
  | 'depan'
  | 'tiga-perempat'
  | 'samping'
  | 'atas'
  | 'bawah'
  | 'detail'
  | 'melayang'
  | 'properti'
  | 'tangan'
  | 'ghost'
  | 'model'
  | 'model-dekat'
  | 'lifestyle';

export interface PhotoAnswers {
  product: string;
  /** Ciri tambahan dari pengguna (bahasa bebas), mis. "botol kaca amber 30 ml, tutup pipet". */
  details?: string;
  productPhotoId?: string;
  hasPhoto: boolean;
  category: PhotoCategory;
  /** Hanya untuk fashion: bagian badan tempat produk dipakai. */
  wearSlot?: WearSlot;
  /** Hanya untuk foto yang ada modelnya. */
  model?: PhotoModel;
  style: PhotoStyleId;
  shots: PhotoShotId[];
  aspect: PhotoAspect;
}

export interface PhotoShotPrompt {
  id: PhotoShotId;
  num: number;
  title: string;
  /** Untuk apa foto ini paling cocok, bahasa sehari-hari. */
  use: string;
  prompt: string;
  hasPerson: boolean;
}

export interface PhotoGuideStep {
  id: string;
  title: string;
  substeps: string[];
  tips: string[];
  showPhoto?: boolean;
}

export interface PhotoPack {
  title: string;
  shots: PhotoShotPrompt[];
  steps: PhotoGuideStep[];
  /** Semua prompt dalam satu teks, untuk disalin/diunduh sekaligus. */
  allText: string;
}

// ---------------------------------------------------------------- Pilihan untuk UI

export interface CategoryPreset {
  id: PhotoCategory;
  label: string;
  sub: string;
  nounEn: string;
  /** Sifat bahan yang harus terlihat nyata. */
  finishEn: string;
  /** Properti pendamping untuk flat lay / tata letak. */
  propsEn: string;
  /** Elemen yang ikut melayang di foto dinamis. */
  floatEn: string;
  /** Tempat produk dipakai sehari-hari (foto lifestyle). */
  lifestyleEn: string;
  /** Aksi orang memakai produk di foto lifestyle. */
  useEn: string;
  /** Detail yang disorot di foto close-up. */
  detailEn: string;
  defaults: PhotoShotId[];
}

export const PHOTO_CATEGORIES: Record<PhotoCategory, CategoryPreset> = {
  kemasan: {
    id: 'kemasan',
    label: 'Kemasan',
    sub: 'Skincare, parfum, botol, box, sachet',
    nounEn: 'packaged product',
    finishEn: 'true-to-life packaging materials (glass, plastic, paper, metal) with clean edges and a crisp printed label',
    propsEn: 'a few minimal complementary props such as smooth stones, a small dried flower and a soft fabric fold',
    floatEn: 'crystal-clear water splashes and droplets frozen in mid-air',
    lifestyleEn: 'a bright clean bathroom vanity or dressing table with soft morning daylight',
    useEn: 'about to use it as part of a calm daily routine',
    detailEn: 'the cap, the label print and the surface texture of the packaging',
    defaults: ['depan', 'tiga-perempat', 'atas', 'detail', 'melayang', 'tangan', 'lifestyle'],
  },
  makanan: {
    id: 'makanan',
    label: 'Makanan & minuman',
    sub: 'Snack, kopi, frozen food, sambal',
    nounEn: 'food or drink product',
    finishEn: 'appetizing true-to-life food textures, fresh glistening highlights, light condensation droplets on cold drinks',
    propsEn: 'its fresh key ingredients and a few crumbs arranged naturally around it',
    floatEn: 'its fresh key ingredients and crumbs bursting around it, frozen in mid-air',
    lifestyleEn: 'a cozy café or home dining table with warm natural daylight',
    useEn: 'enjoying it, mid-bite or mid-sip, looking genuinely satisfied',
    detailEn: 'the appetizing texture of the food or drink and the packaging print',
    defaults: ['depan', 'tiga-perempat', 'atas', 'detail', 'melayang', 'lifestyle'],
  },
  elektronik: {
    id: 'elektronik',
    label: 'Gadget & elektronik',
    sub: 'Earbuds, HP, charger, aksesori',
    nounEn: 'electronic gadget',
    finishEn: 'precise industrial design with clean edges, controlled reflections on glossy surfaces and a clean dark screen if it has one',
    propsEn: 'a few minimal tech-desk props such as a notebook and a cable neatly coiled',
    floatEn: 'subtle glowing light streaks and floating components arranged around it',
    lifestyleEn: 'a modern minimal work desk or a commute setting with soft daylight',
    useEn: 'using it naturally in the middle of their day',
    detailEn: 'the materials, ports, buttons and fine finishing details',
    defaults: ['depan', 'tiga-perempat', 'samping', 'detail', 'tangan', 'lifestyle'],
  },
  rumah: {
    id: 'rumah',
    label: 'Rumah & lainnya',
    sub: 'Alat dapur, dekorasi, mainan, alat tulis',
    nounEn: 'household product',
    finishEn: 'true-to-life materials and finishes with clean edges and accurate proportions',
    propsEn: 'a few minimal complementary household props that suit it',
    floatEn: 'soft floating particles and a few related small items suspended around it',
    lifestyleEn: 'a tidy bright modern Indonesian home interior with natural daylight',
    useEn: 'using it naturally at home',
    detailEn: 'the material, texture and finishing details',
    defaults: ['depan', 'tiga-perempat', 'atas', 'detail', 'lifestyle'],
  },
  fashion: {
    id: 'fashion',
    label: 'Fashion dipakai',
    sub: 'Baju, hijab, sepatu, tas, jam, kacamata',
    nounEn: 'fashion item',
    finishEn: 'true-to-life fabric or material texture, accurate colors, neat stitching, wrinkle-free and well pressed',
    propsEn: 'a few minimal styling accessories that do not compete with it',
    floatEn: 'the item floating gracefully with gentle motion as if caught by a soft breeze',
    lifestyleEn: 'a bright urban street or a stylish café with soft natural daylight',
    useEn: 'walking naturally and confidently',
    detailEn: 'the fabric or material texture, stitching, print and any logo',
    defaults: ['depan', 'atas', 'detail', 'model', 'model-dekat', 'lifestyle'],
  },
};

export const PHOTO_CATEGORY_ORDER: PhotoCategory[] = ['kemasan', 'makanan', 'elektronik', 'rumah', 'fashion'];

export interface StylePreset {
  id: PhotoStyleId;
  label: string;
  sub: string;
  /** Latar untuk produk berdiri (depan, serong, samping, dsb.). */
  setEn: string;
  /** Permukaan untuk foto dari atas (flat lay). */
  flatEn: string;
  /** Latar untuk foto yang ada orangnya. */
  personEn: string;
  lightEn: string;
  /** Warna contoh di UI. */
  swatch: string[];
}

export const PHOTO_STYLES: Record<PhotoStyleId, StylePreset> = {
  putih: {
    id: 'putih',
    label: 'Latar putih',
    sub: 'Standar marketplace',
    setEn: 'seamless pure white studio backdrop (#FFFFFF) with a subtle natural contact shadow under the product',
    flatEn: "seamless pure white surface seen from above",
    personEn: "clean seamless pure white studio backdrop",
    lightEn: 'bright even high-key studio lighting from two large softboxes, no harsh shadows',
    swatch: ['#FFFFFF', '#F1F3F4', '#DADCE0'],
  },
  warna: {
    id: 'warna',
    label: 'Latar warna',
    sub: 'Pastel, cerah, kekinian',
    setEn: "seamless solid pastel color backdrop in a tone that complements the product's own colors",
    flatEn: "smooth solid pastel color surface that complements the product's own colors",
    personEn: "seamless solid pastel color studio backdrop that complements the product's colors",
    lightEn: 'soft diffused key light from the front-left with a gentle shadow falling to the right',
    swatch: ['#F6C9C2', '#C9E3D6', '#CFD8F6'],
  },
  podium: {
    id: 'podium',
    label: 'Podium 3D',
    sub: 'Panggung ala iklan',
    setEn:
      "minimalist geometric podium set: the product stands on a matte cylinder plinth with soft arches and blocks behind it, in tones that complement the product's colors",
    flatEn: "matte pastel surface with a few small geometric blocks and arches casting soft shadows",
    personEn: "minimalist studio with soft matte geometric arches in the background",
    lightEn: 'soft studio key light with a gentle rim light that separates the product from the background',
    swatch: ['#E8DCCB', '#CDBBA4', '#F4EEE6'],
  },
  mewah: {
    id: 'mewah',
    label: 'Gelap mewah',
    sub: 'Premium, elegan',
    setEn: 'dark moody premium set with a deep charcoal background and a glossy black reflective surface',
    flatEn: "glossy black reflective surface with a hint of deep charcoal texture",
    personEn: "dark moody studio with a deep charcoal backdrop",
    lightEn: 'dramatic low-key lighting with a crisp rim light outlining the silhouette and soft controlled reflections',
    swatch: ['#121212', '#2A2A2A', '#B08D57'],
  },
  natural: {
    id: 'natural',
    label: 'Natural hangat',
    sub: 'Kayu, linen, daun',
    setEn: 'warm natural set on light oak wood and soft linen with a few subtle green leaves',
    flatEn: "light oak wood tabletop with soft linen and a few subtle green leaves",
    personEn: "warm natural studio with a light oak and linen backdrop and a few green leaves",
    lightEn: 'soft dappled window daylight with gentle natural shadows',
    swatch: ['#D9B98C', '#EFE6D8', '#7C9A6B'],
  },
  lifestyle: {
    id: 'lifestyle',
    label: 'Suasana nyata',
    sub: 'Seperti di rumah/kafe',
    setEn: '', // diisi per kategori
    flatEn: "",
    personEn: "",
    lightEn: 'soft natural daylight with a shallow depth of field so the background falls into a pleasant blur',
    swatch: ['#C8B6A0', '#E6D9C7', '#8C9C8A'],
  },
};

export const PHOTO_STYLE_ORDER: PhotoStyleId[] = ['putih', 'warna', 'podium', 'mewah', 'natural', 'lifestyle'];

export interface ShotPreset {
  id: PhotoShotId;
  label: string;
  title: string;
  use: string;
  /** Kategori yang boleh memakai sudut ini; kosong = semua. */
  only?: PhotoCategory[];
  except?: PhotoCategory[];
  person?: boolean;
}

export const PHOTO_SHOTS: Record<PhotoShotId, ShotPreset> = {
  depan: { id: 'depan', label: 'Depan', title: 'Tampak depan', use: 'Foto utama di Shopee, Tokopedia, dan TikTok Shop.' },
  'tiga-perempat': {
    id: 'tiga-perempat',
    label: 'Serong 45°',
    title: 'Sudut serong 45°',
    use: 'Memperlihatkan bentuk dan ketebalan produk. Foto ke-2 di etalase.',
  },
  samping: { id: 'samping', label: 'Samping', title: 'Tampak samping', use: 'Menunjukkan tebal dan siluet produk.' },
  atas: {
    id: 'atas',
    label: 'Dari atas',
    title: 'Dari atas (flat lay)',
    use: 'Rapi dan estetik untuk feed Instagram dan katalog.',
  },
  bawah: {
    id: 'bawah',
    label: 'Dari bawah',
    title: 'Dari bawah (hero)',
    use: 'Produk terlihat gagah dan mewah. Cocok untuk banner.',
  },
  detail: {
    id: 'detail',
    label: 'Close-up',
    title: 'Close-up detail',
    use: 'Menonjolkan bahan dan kualitas. Membuat pembeli lebih yakin.',
  },
  melayang: {
    id: 'melayang',
    label: 'Melayang',
    title: 'Melayang dinamis',
    use: 'Bikin berhenti scroll. Cocok untuk iklan dan thumbnail.',
    except: ['fashion'],
  },
  properti: {
    id: 'properti',
    label: 'Ditata properti',
    title: 'Ditata dengan properti',
    use: 'Foto iklan yang bercerita, cocok untuk feed dan promo.',
    except: ['fashion'],
  },
  tangan: {
    id: 'tangan',
    label: 'Dipegang tangan',
    title: 'Dipegang tangan',
    use: 'Terasa nyata dan ukurannya jelas. Cocok untuk konten affiliate.',
    except: ['fashion'],
    person: true,
  },
  ghost: {
    id: 'ghost',
    label: 'Manekin tak terlihat',
    title: 'Manekin tak terlihat',
    use: 'Baju terlihat berbentuk tanpa model. Standar toko baju online.',
    only: ['fashion'],
  },
  model: {
    id: 'model',
    label: 'Dipakai model',
    title: 'Dipakai model',
    use: 'Pembeli bisa membayangkan saat dipakai. Foto paling laku untuk fashion.',
    only: ['fashion'],
    person: true,
  },
  'model-dekat': {
    id: 'model-dekat',
    label: 'Dipakai, dekat',
    title: 'Dipakai, dari dekat',
    use: 'Detail saat dipakai: jatuhnya kain, ukuran di badan.',
    only: ['fashion'],
    person: true,
  },
  lifestyle: {
    id: 'lifestyle',
    label: 'Sedang dipakai',
    title: 'Sedang dipakai (lifestyle)',
    use: 'Suasana sehari-hari yang bikin pengin beli. Cocok untuk iklan & story.',
    person: true,
  },
};

export const PHOTO_SHOT_ORDER: PhotoShotId[] = [
  'depan',
  'tiga-perempat',
  'samping',
  'atas',
  'bawah',
  'detail',
  'ghost',
  'melayang',
  'properti',
  'tangan',
  'model',
  'model-dekat',
  'lifestyle',
];

/** Baju yang bisa difoto dengan manekin tak terlihat. */
const GHOST_SLOTS: WearSlot[] = ['atasan', 'bawahan', 'terusan'];
/** Kain yang difoto terlipat rapi saat tampil sendiri (tanpa model). */
const FOLDED_SLOTS: WearSlot[] = ['atasan', 'bawahan', 'terusan', 'hijab'];

export function shotsForCategory(category: PhotoCategory, wearSlot?: WearSlot): PhotoShotId[] {
  return PHOTO_SHOT_ORDER.filter((id) => {
    const s = PHOTO_SHOTS[id];
    if (s.only && !s.only.includes(category)) return false;
    if (s.except && s.except.includes(category)) return false;
    if (id === 'ghost' && !GHOST_SLOTS.includes(wearSlot ?? 'atasan')) return false;
    return true;
  });
}

export function defaultShotsFor(category: PhotoCategory, wearSlot?: WearSlot): PhotoShotId[] {
  const allowed = shotsForCategory(category, wearSlot);
  const base = PHOTO_CATEGORIES[category].defaults.filter((id) => allowed.includes(id));
  if (category === 'fashion' && allowed.includes('ghost') && !base.includes('ghost')) base.splice(1, 0, 'ghost');
  return base;
}

export const PHOTO_ASPECTS: Array<{ value: PhotoAspect; label: string; sub: string }> = [
  { value: '1:1', label: '1:1', sub: 'Shopee, Tokopedia' },
  { value: '3:4', label: '3:4', sub: 'Feed Instagram' },
  { value: '9:16', label: '9:16', sub: 'Story, TikTok' },
  { value: '16:9', label: '16:9', sub: 'Banner toko' },
];

export const PHOTO_MODELS: Array<{ value: PhotoModel; label: string }> = [
  { value: 'cewek', label: 'Cewek' },
  { value: 'cewek-hijab', label: 'Cewek berhijab' },
  { value: 'cowok', label: 'Cowok' },
];

export function defaultPhotoAnswers(): PhotoAnswers {
  return {
    product: '',
    details: '',
    hasPhoto: false,
    category: 'kemasan',
    wearSlot: 'atasan',
    model: 'cewek',
    style: 'putih',
    shots: defaultShotsFor('kemasan'),
    aspect: '1:1',
  };
}

// ---------------------------------------------------------------- Penyusun prompt

function quoteProduct(name: string): string {
  return name.trim().replace(/"/g, "'") || 'the product';
}

function compositionFor(aspect: PhotoAspect): string {
  switch (aspect) {
    case '1:1':
      return 'square 1:1 frame with the product centered and filling about 70 percent of the frame, even margins on every side';
    case '3:4':
      return 'vertical 3:4 frame with the product centered and comfortable space above and below';
    case '9:16':
      return 'tall vertical 9:16 frame with the product in the middle third and clean empty space at the top and bottom for text added later';
    case '16:9':
      return 'wide 16:9 frame with the product placed on the right third and clean empty space on the left for text added later';
  }
}

function modelPerson(a: PhotoAnswers): string {
  const hijabProduct = a.category === 'fashion' && a.wearSlot === 'hijab';
  const m: PhotoModel = hijabProduct ? 'cewek-hijab' : (a.model ?? 'cewek');
  if (m === 'cowok') return 'an original fictional young Indonesian man model with a neat natural look';
  if (m === 'cewek-hijab') {
    return hijabProduct
      ? 'an original fictional young Indonesian woman model with natural makeup'
      : 'an original fictional young Indonesian woman model with natural makeup, wearing a plain neutral hijab';
  }
  return 'an original fictional young Indonesian woman model with natural makeup';
}

/** Bagian "SHOT" per sudut foto. */
function shotDirection(id: PhotoShotId, a: PhotoAnswers, cat: CategoryPreset, product: string): string {
  const slot = a.category === 'fashion' ? WEAR_SLOTS[a.wearSlot ?? 'atasan'] ?? WEAR_SLOTS.atasan : null;
  const person = modelPerson(a);
  switch (id) {
    case 'depan':
      if (slot && FOLDED_SLOTS.includes(a.wearSlot ?? 'atasan')) {
        return 'front view slightly above eye level, the garment neatly folded into a crisp rectangle with its front design, print or logo fully visible, no person';
      }
      return slot
        ? 'straight-on front view at eye level, the item displayed on its own, neatly shaped and perfectly symmetrical, front side facing the camera squarely, no person'
        : 'straight-on front view at eye level, the product perfectly upright and centered with its front label facing the camera squarely';
    case 'tiga-perempat':
      return 'three-quarter view with the product rotated about 45 degrees, showing the front and one side to reveal its depth and form, camera slightly above eye level';
    case 'samping':
      return 'clean side profile view at eye level showing the silhouette and thickness of the product';
    case 'atas':
      return slot
        ? `top-down flat lay shot from directly above (90 degrees), the item laid flat, neatly smoothed and arranged with ${cat.propsEn} in a balanced composition`
        : `top-down flat lay shot from directly above (90 degrees), the product lying neatly with ${cat.propsEn} in a balanced composition`;
    case 'bawah':
      return 'low-angle hero shot from slightly below, making the product look bold, tall and premium';
    case 'detail':
      return `extreme macro close-up of ${cat.detailEn}, very shallow depth of field with the rest falling into a soft blur`;
    case 'melayang':
      return `dynamic levitation shot: the product floats in mid-air at a slight tilt with ${cat.floatEn}, frozen motion, high shutter speed`;
    case 'properti':
      return `styled hero shot with the product as the clear center of attention, surrounded by ${cat.propsEn}, arranged artfully with depth`;
    case 'tangan':
      return 'a well-groomed hand with natural skin holding the product naturally toward the camera, only the hand and wrist in frame, fingers never covering the logo or label';
    case 'ghost':
      return 'invisible ghost mannequin shot: the garment keeps a natural 3D worn shape as if on an invisible body, front view, no mannequin, no person and no hanger visible';
    case 'model':
      return `${slot!.fullBody ? 'full-body' : 'waist-up'} fashion catalog shot of ${person} wearing "${product}" ${slot!.wornEn}, ${slot!.outfitEn}, relaxed confident pose facing the camera, the item fully visible and in sharp focus`;
    case 'model-dekat':
      return `close-up fashion detail shot of ${person} wearing "${product}" ${slot!.wornEn}, framed tightly on the item to show its texture, fit and drape on the body, the face may be partly out of frame`;
    case 'lifestyle':
      return slot
        ? `candid lifestyle fashion shot in ${cat.lifestyleEn}: ${person} wearing "${product}" ${slot.wornEn}, ${slot.outfitEn}, ${cat.useEn}, the item clearly visible and in sharp focus`
        : `candid lifestyle shot in ${cat.lifestyleEn}: ${person.replace(' model', '')} ${cat.useEn} with the product, the product clearly visible, label toward the camera and in sharp focus`;
  }
}

function setFor(id: PhotoShotId, a: PhotoAnswers, cat: CategoryPreset): string {
  // Foto lifestyle selalu di tempat nyata; gaya lain menentukan latar studio sesuai jenis sudut.
  if (id === 'lifestyle') return 'the real location described above, tidy and uncluttered, with believable everyday details';
  if (a.style === 'lifestyle') return cat.lifestyleEn;
  const st = PHOTO_STYLES[a.style];
  if (id === 'atas') return st.flatEn;
  if (PHOTO_SHOTS[id].person || id === 'ghost') return st.personEn;
  return st.setEn;
}

function lightFor(id: PhotoShotId, a: PhotoAnswers): string {
  if (id === 'lifestyle') return PHOTO_STYLES.lifestyle.lightEn;
  return PHOTO_STYLES[a.style].lightEn;
}

function cameraFor(id: PhotoShotId): string {
  switch (id) {
    case 'detail':
      return '100mm macro lens, f/4, focus stacked on the key detail';
    case 'model':
    case 'lifestyle':
      return '85mm portrait lens, f/2.8, focus on the product';
    case 'model-dekat':
    case 'tangan':
      return '70mm lens, f/4, focus on the product';
    case 'atas':
      return '50mm lens straight down, f/8, everything in sharp focus';
    case 'melayang':
      return '85mm lens, f/8, 1/4000s freeze motion';
    default:
      return '100mm lens, f/11, the whole product tack-sharp from front to back';
  }
}

function productMatch(a: PhotoAnswers, cat: CategoryPreset, product: string): string {
  const extra = a.details?.trim() ? ` Product details: ${a.details.trim().replace(/[.\s]+$/, '')}.` : '';
  if (a.hasPhoto) {
    return `PRODUCT MATCH (HIGHEST PRIORITY): the product is exactly the "${product}" from the attached product photo: same shape, proportions, colors, materials, label layout, logo, brand name and printed text; do not redesign, re-letter, recolor, mirror, resize or morph it; only the camera angle, set and lighting change.${extra}`;
  }
  return `PRODUCT: a realistic ${cat.nounEn} named "${product}", designed as a believable real retail product with consistent shape and colors.${extra}`;
}

export function buildShotPrompt(id: PhotoShotId, a: PhotoAnswers): string {
  const cat = PHOTO_CATEGORIES[a.category];
  const product = quoteProduct(a.product);
  const hasPerson = Boolean(PHOTO_SHOTS[id].person);
  const avoid = [
    'any added text, captions, watermarks, price tags or logos other than what is printed on the real product',
    'extra or duplicated products',
    'warped, melted or bent shapes',
    'misspelled or invented label text',
    'plastic CGI look',
    'cluttered background',
    // Kata "celebrity" sengaja tidak dipakai: memicu filter "tokoh berpengaruh" di Flow.
    ...(hasPerson ? ['extra fingers or distorted hands'] : []),
  ];
  return cleanSingleLinePrompt(
    [
      `Professional commercial product photograph of "${product}".`,
      productMatch(a, cat, product),
      `SHOT: ${shotDirection(id, a, cat, product)}.`,
      `SET: ${setFor(id, a, cat)}.`,
      `LIGHTING: ${lightFor(id, a)}.`,
      `CAMERA: ${cameraFor(id)}.`,
      `COMPOSITION: ${compositionFor(a.aspect)}.`,
      `FINISH: high-end advertising photography, ${cat.finishEn}, realistic soft shadows and reflections, accurate color, ultra-detailed and sharp.`,
      `AVOID: ${avoid.join(', ')}.`,
    ].join(' ')
  );
}

function buildPhotoSteps(a: PhotoAnswers, title: string, shotCount: number): PhotoGuideStep[] {
  const L = flowGuide.labels;
  const V = flowGuide.visible;
  const steps: PhotoGuideStep[] = [
    {
      id: 'foto-buka',
      title: 'Buka Google Flow',
      substeps: [
        'Klik tombol "Buka Google Flow", lalu masuk dengan akun Google kamu.',
        `Klik tombol "${L.newProject}" di bagian bawah halaman.`,
        `Klik ${V.projectTitle}, ganti jadi "${title}", lalu tekan Enter.`,
        `Cek ${V.agent}: harus abu-abu (mati), bukan biru.`,
      ],
      tips: [flowGuide.commonTips.agentOff],
    },
  ];
  if (a.hasPhoto) {
    steps.push({
      id: 'foto-unggah',
      title: 'Unggah foto produk',
      substeps: [
        `Klik ${V.addMedia}, lalu pilih "${L.menuUpload}".`,
        'Pilih foto produk yang sama dengan di bawah ini, lalu tunggu sampai muncul.',
      ],
      tips: [
        'Fotonya tidak ada di HP atau laptop ini? Klik "Unduh" di bawah foto, lalu unggah file itu.',
        'Punya foto sisi lain (samping/belakang)? Unggah juga dan lampirkan bersama. Flow bisa memakai sampai 3 foto sekaligus.',
      ],
      showPhoto: true,
    });
  }
  steps.push({
    id: 'foto-atur',
    title: 'Atur sekali saja: gambar, ukuran, 4 hasil',
    substeps: [
      `Klik ${V.settings}.`,
      `Pilih "${L.radioImage}", lalu ukuran "${a.aspect}", lalu "x4" (4 pilihan sekaligus).`,
      'Model gambar biarkan "Nano Banana" yang paling baru. Membuat gambar gratis, tidak memakai kredit.',
    ],
    tips: ['Pengaturan ini tetap tersimpan, jadi cukup sekali untuk semua foto di bawah.'],
  });
  steps.push({
    id: 'foto-buat',
    title: `Buat ${shotCount} foto, satu per satu`,
    substeps: [
      ...(a.hasPhoto ? [`Klik ${V.addIngredients}, lalu pilih foto produk tadi.`] : []),
      'Di kartu foto di bawah, klik "Salin Prompt", lalu tempel di kotak ketik Flow.',
      `Klik ${V.generate}. Fotonya jadi dalam ±20 detik.`,
      'Ulangi untuk kartu berikutnya. Centang "Sudah" supaya tidak bingung.',
    ],
    tips: [
      'Logo atau tulisan di kemasan berubah? Klik tombol panah lagi. Gratis, prompt tidak perlu diubah.',
      flowGuide.commonTips.policyRejected,
    ],
  });
  steps.push({
    id: 'foto-unduh',
    title: 'Simpan foto terbaik',
    substeps: [
      'Klik foto yang paling bagus untuk membukanya.',
      `Klik tombol titik tiga di pojok gambar, pilih "${L.menuDownload}", lalu "2K Upscaled" supaya lebih tajam.`,
      'Tulisan harga atau promo ditambahkan di Canva/CapCut, jangan di Flow.',
    ],
    tips: [`"2K Upscaled" lebih tajam untuk marketplace. Kalau lama, pilih "${L.downloadImage1k}".`],
  });
  return steps;
}

export function buildPhotoPack(input: PhotoAnswers): PhotoPack {
  const allowed = shotsForCategory(input.category, input.wearSlot);
  const a: PhotoAnswers = {
    ...input,
    wearSlot: input.category === 'fashion' && input.wearSlot && WEAR_SLOT_ORDER.includes(input.wearSlot) ? input.wearSlot : 'atasan',
  };
  const chosen = PHOTO_SHOT_ORDER.filter((id) => a.shots.includes(id) && allowed.includes(id));
  const name = a.product.trim() || 'Produk';
  const title = `Foto ${name}`.slice(0, 60);
  const shots: PhotoShotPrompt[] = chosen.map((id, i) => ({
    id,
    num: i + 1,
    title: PHOTO_SHOTS[id].title,
    use: PHOTO_SHOTS[id].use,
    prompt: buildShotPrompt(id, a),
    hasPerson: Boolean(PHOTO_SHOTS[id].person),
  }));
  const allText = [
    `${title} — prompt foto produk untuk Google Flow (Image, ${a.aspect}, x4)`,
    '',
    ...shots.flatMap((s) => [`${s.num}. ${s.title}`, s.prompt, '']),
  ].join('\n');
  return { title, shots, steps: buildPhotoSteps(a, title, shots.length), allText };
}
