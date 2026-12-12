import flowGuideData from './flow-guide.json';
import { FREE_TEMPLATE_ID, GENRES, isAutoCharacter, isGenreId, splitIdea, titleFromIdea } from './genres';
import { getPlanForDuration, getTemplateRole } from './templates';
import type {
  Answers,
  Asset,
  Bible,
  ContentMode,
  EpisodeRecap,
  GuideStep,
  HookStrategyId,
  Pack,
  PackSettings,
  QualityTier,
  Scene,
  SceneScript,
  SellingStyle,
  Template,
  TryOnItem,
  VibeId,
  VideoStyleId,
  WearSlot,
} from './types';

// ---------- 1. Gaya Visual Video (Render & Medium Style) ----------
export interface VideoStylePreset {
  id: VideoStyleId;
  name: string;
  badge: string;
  shortDesc: string;
  previewImage: string;
  previewCaption: string;
  mediumLock: string;
  assetStyleEn: string;
  characterAdapterEn: string;
}

export const VIDEO_STYLES: Record<VideoStyleId, VideoStylePreset> = {
  'real-live': {
    id: 'real-live',
    name: 'Orang & Objek Realistis',
    badge: 'Paling Laris',
    shortDesc: 'Tampilan nyata seperti rekaman kamera profesional asli.',
    previewImage: '/style-previews/real-live.webp',
    previewCaption: 'Contoh Matahari: cahaya optik kamera sinema asli, awan & lembah fotorealistis.',
    mediumLock:
      'Photorealistic live-action footage shot on ARRI Alexa Mini LF with prime cinema lenses, authentic physical materials, true optical depth of field, natural motion blur, realistic skin pores and lighting physics',
    assetStyleEn:
      'photorealistic studio reference photography, shot on full-frame 85mm prime lens, true-to-life physical materials and textures',
    characterAdapterEn: 'photorealistic real human appearance, natural skin texture',
  },
  'real-ugc': {
    id: 'real-ugc',
    name: 'Rekaman HP Kreator (UGC)',
    badge: 'Natural',
    shortDesc: 'Gaya kamera HP jujur ala review TikTok & Reels sehari-hari.',
    previewImage: '/style-previews/real-ugc-barmen.webp',
    previewCaption: 'Contoh Matahari: rekaman jujur kamera HP dari balkon rumah sehari-hari.',
    mediumLock:
      'Casual unedited vertical smartphone video in an everyday creator vlog style, not a studio production: phone camera at arm\'s length with a 24-26mm wide smartphone lens look, deep phone-sensor depth of field, auto-exposure and auto white balance that shift slightly with movement, faint sensor noise in shadows, organic handheld micro-jitter, raw believable everyday social-media realism',
    assetStyleEn:
      'candid unretouched smartphone photo taken in soft window daylight inside a lived-in home room, natural skin texture with fine detail, no beauty filter, no studio lighting',
    characterAdapterEn: 'original fictional everyday character filmed on a phone camera, natural no-glam look',
  },
  'kartun-3d': {
    id: 'kartun-3d',
    name: '3D Video Kartun',
    badge: 'Animasi 3D',
    shortDesc: 'Animasi 3D halus, ekspresif, dan cerah ala film animasi modern.',
    previewImage: '/style-previews/kartun-3d.webp',
    previewCaption: 'Contoh Matahari: karakter 3D halus, bulat ekspresif, dan warna cerah ala film animasi.',
    mediumLock:
      'High-end stylized 3D CGI feature animation in Pixar and DreamWorks aesthetic, appealing rounded proportions, soft subsurface scattering, tactile stylized 3D shaders, expressive squash-and-stretch smooth 3D keyframe animation',
    assetStyleEn:
      'stylized 3D CGI animated character/object reference render, Pixar-grade clean 3D modeling and soft studio shaders',
    characterAdapterEn: 'appealing stylized 3D animated cartoon character with expressive eyes',
  },
  'animasi-2d': {
    id: 'animasi-2d',
    name: '2D Video / Anime',
    badge: 'Ilustrasi 2D',
    shortDesc: 'Gambar animasi 2D garis tajam dan warna hidup ala anime.',
    previewImage: '/style-previews/animasi-2d.webp',
    previewCaption: 'Contoh Matahari: ilustrasi 2D anime cel-shading dengan garis tegas & langit dramatis.',
    mediumLock:
      'High-budget modern 2D cel-shaded anime animation, crisp hand-drawn keyframe linework, lush painted background art in Makoto Shinkai aesthetic, expressive 2D sakuga motion and cel highlights',
    assetStyleEn:
      'clean 2D anime cel-shaded model sheet illustration, crisp line art, vibrant flat-and-cel shading',
    characterAdapterEn: '2D anime illustrated character with clean cel-shaded linework',
  },
  'minecraft-voxel': {
    id: 'minecraft-voxel',
    name: 'Style Minecraft (Voxel)',
    badge: 'Unik & Viral',
    shortDesc: 'Dunia serba kotak 3D blok piksel ala game Minecraft.',
    previewImage: '/style-previews/minecraft-voxel.webp',
    previewCaption: 'Contoh Matahari: dunia serba kubus 3D voxel piksel lengkap dengan blok awan & pohon.',
    mediumLock:
      'Authentic Minecraft-style 3D cubic voxel block world animation, everything built from crisp 3D pixel-art blocks and cubic geometry, blocky voxel props and characters, RTX voxel path-traced sunlight, crisp blocky particle physics',
    assetStyleEn:
      '3D cubic voxel block model in authentic Minecraft aesthetic, crisp 16x16 pixel-art block textures, isometric clean render',
    characterAdapterEn: 'blocky 3D Minecraft-style cubic voxel character avatar',
  },
  'clay-stopmotion': {
    id: 'clay-stopmotion',
    name: 'Stop-Motion Clay (Lilin)',
    badge: 'Kreatif',
    shortDesc: 'Tekstur kerajinan plastisin / tanah liat bergerak yang unik.',
    previewImage: '/style-previews/clay-stopmotion.webp',
    previewCaption: 'Contoh Matahari: bentuk lilin plastisin buatan tangan dengan tekstur sidik jari.',
    mediumLock:
      'Charming handcrafted claymation stop-motion video, sculpted matte plasticine clay surfaces with subtle artisan fingerprint textures, miniature tabletop studio lighting, tactile 12fps stop-motion animation feel',
    assetStyleEn:
      'handcrafted sculpted plasticine clay model reference photo on a clean miniature tabletop stage',
    characterAdapterEn: 'hand-sculpted cute claymation stop-motion figurine character',
  },
  'miniatur-diorama': {
    id: 'miniatur-diorama',
    name: 'Dunia Miniatur Mungil',
    badge: 'Bikin Melirik',
    shortDesc: 'Efek dunia serba kecil (diorama makro) yang memanjakan mata.',
    previewImage: '/style-previews/miniatur-diorama.webp',
    previewCaption: 'Contoh Matahari: panggung maket diorama skala mungil dengan efek lensa makro.',
    mediumLock:
      'Hyper-detailed tilt-shift macro miniature diorama world, tiny 1:87 scale artisan figures working around the hero object, ultra-shallow macro lens depth of field, crisp miniature craftsmanship',
    assetStyleEn:
      'macro tilt-shift miniature studio photography with ultra-shallow depth of field and crisp scale detail',
    characterAdapterEn: 'tiny detailed miniature diorama scale figure',
  },
  'iklan-studio': {
    id: 'iklan-studio',
    name: 'Iklan TV Sinematik',
    badge: 'Premium',
    shortDesc: 'Visual dramatis kelas iklan brand besar dengan gerak presisi.',
    previewImage: '/style-previews/iklan-studio.webp',
    previewCaption: 'Contoh Matahari: tata cahaya panggung studio mewah dengan pantulan emas dramatis.',
    mediumLock:
      'Flagship global brand TV commercial cinematography shot on Phantom Flex4K high-speed cinema camera, precision motorized motion-control rig, sculpted specular rim lighting, razor-sharp commercial clarity',
    assetStyleEn:
      'flagship commercial hero product studio photography, dramatic sculpted rim light, flawless optical sharpness',
    characterAdapterEn: 'polished commercial talent under cinematic studio lighting',
  },
};

// ---------- 2. Jurus Hook 3 Detik Pertama (Scroll-Stopper Architecture) ----------
export interface HookStrategyPreset {
  id: HookStrategyId;
  name: string;
  softSellingName: string;
  marketingName: string;
  tag: string;
  shortDesc: string;
  softSellingShortDesc: string;
  marketingShortDesc: string;
  whyItWorks: string;
  shotOverride: string;
  cameraOverride: string;
  cameraIdOverride: string;
  visualHookEn: string;
  descHookId: string;
  spokenHookId: string;
  spokenHookSoftId: string;
  spokenHookMarketingId: string;
  sfxOverride: string;
}

export const HOOK_STRATEGIES: Record<HookStrategyId, HookStrategyPreset> = {
  'rahasia-pov': {
    id: 'rahasia-pov',
    name: 'Curiosity Gap ("99% Belum Sadar")',
    softSellingName: 'Cerita Rahasia ("Jarang yang Sadar")',
    marketingName: 'POV Rekomendasi ("Wajib Tahu Ini")',
    tag: 'Paling Viral',
    shortDesc: 'Memicu rasa penasaran penonton dengan fakta atau sisi tersembunyi dari topikmu.',
    softSellingShortDesc: 'Membuka dengan insight menarik sehari-hari sebelum mengenalkan produk secara halus di akhir.',
    marketingShortDesc: 'Membuka langsung dengan alasan kuat kenapa banyak orang memilih produkmu.',
    whyItWorks: 'Otak manusia sulit mengabaikan informasi yang terasa eksklusif atau belum lengkap (curiosity gap).',
    shotOverride: 'intimate creator medium close-up, 35mm prime lens, shallow depth of field',
    cameraOverride: 'engaging push-in as the scene reveals the key visual clue of {product}',
    cameraIdOverride: 'Push-in',
    visualHookEn:
      'SCROLL-STOPPING 0.0s CURIOSITY HOOK: immediate expressive lean-in toward the camera as visual clues illustrating "{product}" come into sharp focus, creating instant intrigue like sharing an untold insight',
    descHookId:
      'Detik pertama langsung memancing rasa ingin tahu penonton lewat sisi menarik dari {product}.',
    spokenHookId:
      'Jarang banget yang sadar kalau soal {product}, bagian paling pentingnya justru sering terlewat. Makanya simak sebentar, karena detail kecil ini bakal ubah cara pandangmu.',
    spokenHookSoftId:
      'Jarang yang nyangka kalau kebiasaan kecil sehari-hari ini ternyata bikin semuanya jauh lebih gampang. Awalnya aku juga ragu, sampai akhirnya nemuin pola simpelnya sendiri.',
    spokenHookMarketingId:
      'Wajib tahu soal {product} ini kalau kamu lagi cari solusi yang beneran {adv1}. Biar nggak salah pilih lagi, lihat langsung kenapa banyak orang pindah ke sini.',
    sfxOverride: 'subtle intriguing whoosh and crisp studio focus tone',
  },
  'masalah-relatable': {
    id: 'masalah-relatable',
    name: 'Situasi Relatable ("Pernah Nggak Sih?")',
    softSellingName: 'Curhat Relatable ("Pernah Ngalamin?")',
    marketingName: 'Pain-Point Pembeli -> Solusi Cepat',
    tag: 'Tinggi Share',
    shortDesc: 'Membuka dengan situasi sehari-hari yang langsung bikin penonton merasa "wah gue banget".',
    softSellingShortDesc: 'Curhat masalah harian tanpa terlihat jualan agar penonton betah menyimak sampai akhir.',
    marketingShortDesc: 'Sentuh masalah utama calon pembeli lalu langsung perlihatkan produkmu sebagai jawaban.',
    whyItWorks: 'Konten yang relevan dengan pengalaman pribadi atau keluhan penonton menahan perhatian lebih lama.',
    shotOverride: 'expressive medium close-up, 35mm lens, immediate eye-level creator connection',
    cameraOverride: 'natural handheld snap-focus capturing a relatable everyday moment around {product}',
    cameraIdOverride: 'Handheld',
    visualHookEn:
      'SCROLL-STOPPING 0.0s RELATABLE HOOK: authentic everyday slice-of-life moment illustrating the real situation around "{product}" in the very first second, expressive natural reaction that viewers immediately relate to',
    descHookId:
      'Dibuka dengan situasi keseharian seputar {product} yang dekat dengan pengalaman penonton.',
    spokenHookId:
      'Pernah nggak sih kamu lagi ngadepin urusan {product}, terus bingung kenapa hasilnya selalu mentok? Tenang, kamu nggak sendirian, dan ternyata penyebab utamanya simpel banget.',
    spokenHookSoftId:
      'Pernah nggak sih ngerasa capek sendiri tiap kali harus beresin urusan harian yang itu-itu terus? Dulu aku juga sering stres di situ, sebelum tahu trik simpelnya.',
    spokenHookMarketingId:
      'Stop buang waktu pakai cara lama yang bikin ribet tiap hari. Saatnya kenalan sama {product} yang bikin urusanmu jauh lebih cepat dan {adv1}.',
    sfxOverride: 'crisp everyday foley beat into natural creator room tone',
  },
  'visual-kejutan': {
    id: 'visual-kejutan',
    name: 'Visual Kejutan Detik 0.0 (Pattern Interrupt)',
    softSellingName: 'Momen Visual Estetik Bikin Berhenti Scroll',
    marketingName: 'Close-Up Produk Menggoda Detik 0.0',
    tag: 'Tahan Jempol',
    shortDesc: 'Detik 0.0 langsung dibuka gerakan visual unik & dekat supaya jempol berhenti scroll.',
    softSellingShortDesc: 'Visual pembuka estetik yang memanjakan mata sambil masuk ke alur cerita dengan halus.',
    marketingShortDesc: 'Detik 0.0 langsung memamerkan detail tajam & kualitas unggulan dari produkmu.',
    whyItWorks: 'Gerakan kontras di 1 detik pertama memutus pola scroll otomatis penonton di feed.',
    shotOverride: 'dynamic close-up perspective, 50mm lens, shallow depth of field',
    cameraOverride: 'rapid punchy push-in decelerating into crisp slow-motion focus',
    cameraIdOverride: 'Push-in',
    visualHookEn:
      'SCROLL-STOPPING 0.0s PATTERN-INTERRUPT HOOK: immediate kinetic visual motion right in front of the lens illustrating "{product}" with dramatic light and crisp detail in the first second before settling cleanly into focus',
    descHookId:
      'Detik pertama langsung menyuguhkan visual dinamis seputar {product} agar penonton otomatis berhenti scroll.',
    spokenHookId:
      'Tunggu, jangan di-scroll dulu, coba perhatiin apa yang sebenernya terjadi di balik {product} ini. Begitu lihat detailnya dari dekat, kamu pasti langsung kaget sendiri.',
    spokenHookSoftId:
      'Tunggu sebentar, kadang justru hal kecil yang kelihatannya sederhana ini yang paling ngubah mood seharian. Lihat deh gimana suasana langsung terasa beda dari awal.',
    spokenHookMarketingId:
      'Lihat langsung detail kualitas {product} ini dari dekat, beneran kelihatan {adv1} sejak pandangan pertama. Ini alasan kenapa stoknya selalu cepat habis dicari orang.',
    sfxOverride: 'crisp tactile micro-impact and subtle cinematic whoosh',
  },
  'transformasi-instan': {
    id: 'transformasi-instan',
    name: 'Patahkan Mitos / Sudut Pandang Baru',
    softSellingName: 'Edukasi Cara Lama vs Cara Cerdas',
    marketingName: 'Bukti Sebelum vs Sesudah Instan',
    tag: 'Kontras Kuat',
    shortDesc: 'Membuka dengan mematahkan anggapan umum supaya penonton penasaran mendengar alasannya.',
    softSellingShortDesc: 'Mengedukasi perbedaan cara lama yang melelahkan dibanding pendekatan baru yang lebih santai.',
    marketingShortDesc: 'Kontras hasil nyata begitu produk/layananmu dipakai langsung di layar.',
    whyItWorks: 'Kontras kuat membuat otak penonton penasaran menunggu penjelasan sampai akhir.',
    shotOverride: 'confident creator medium shot, 35mm lens, centered framing',
    cameraOverride: 'whip-reveal camera motion snapping into a crisp focused frame',
    cameraIdOverride: 'Whip pan',
    visualHookEn:
      'SCROLL-STOPPING 0.0s CONTRARIAN HOOK: starts for one beat on a conventional ordinary moment, then snaps cleanly into a vibrant fresh visual perspective on "{product}"',
    descHookId:
      'Membuka dengan kontras perubahan sudut pandang atau hasil nyata seputar {product}.',
    spokenHookId:
      'Banyak orang masih salah paham soal {product}, padahal kenyataan di lapangannya beda jauh banget. Kalau kamu tahu sisi aslinya, kamu nggak bakal kejebak pola lama lagi.',
    spokenHookSoftId:
      'Ternyata selama ini kita sering salah langkah waktu ngatur rutinitas sehari-hari kayak gini. Begitu ganti pendekatannya sedikit aja, bedanya langsung kerasa jauh lebih ringan.',
    spokenHookMarketingId:
      'Cuma butuh hitungan detik buat lihat bedanya sebelum dan sesudah pakai {product} ini. Hasilnya langsung rapi, terasa {adv1}, dan jauh lebih hemat tenaga.',
    sfxOverride: 'energetic snap transition into clean studio ambience',
  },
  'skala-unik': {
    id: 'skala-unik',
    name: 'Pembuka Sinematik Bikin Melirik',
    softSellingName: 'Vibes Sinematik & Mood Cerita',
    marketingName: 'Hero Shot Iklan Kelas Brand Besar',
    tag: 'Visual Mahal',
    shortDesc: 'Kamera meluncur dramatis menembus ruang untuk membangun atmosfer cerita yang kuat.',
    softSellingShortDesc: 'Membangun mood cerita sinematik yang hangat sebelum produk muncul alami di tengah cerita.',
    marketingShortDesc: 'Kamera meluncur rendah sinematik langsung menyorot produk secara megah & meyakinkan.',
    whyItWorks: 'Komposisi sinematik membuat video terlihat bernilai tinggi dan meningkatkan kepercayaan.',
    shotOverride: 'dramatic low-angle cinematic perspective, 24mm wide cinema lens',
    cameraOverride: 'sweeping low-altitude glide moving smoothly into the world of {product}',
    cameraIdOverride: 'Dolly-in',
    visualHookEn:
      'SCROLL-STOPPING 0.0s CINEMATIC HOOK: sweeping cinema camera glides smoothly through the environment into the core scene of "{product}", creating an iconic, immersive opening',
    descHookId:
      'Kamera meluncur sinematik membangun atmosfer ikonik seputar {product} sejak detik pertama.',
    spokenHookId:
      'Bayangin gimana jadinya kalau kita melihat {product} dari sudut pandang yang jauh lebih dekat dan utuh. Di balik suasananya, ada cerita menarik yang jarang dibahas.',
    spokenHookSoftId:
      'Ada satu momen tenang di tengah hari yang akhirnya bikin aku sadar pentingnya punya ritme yang pas. Semua berawal dari perubahan kecil yang terasa sederhana banget.',
    spokenHookMarketingId:
      'Kenalan lebih dekat sama {product}, dirancang khusus buat kamu yang mengutamakan kualitas {adv1}. Setiap detailnya dibuat rapi supaya pengalaman pakainya terasa berkelas.',
    sfxOverride: 'cinematic smooth air glide and warm atmospheric swell',
  },
  'bukti-langsung': {
    id: 'bukti-langsung',
    name: 'To The Point Tanpa Basa-Basi',
    softSellingName: 'Tips Praktis Langsung ke Inti',
    marketingName: 'Demo Keunggulan & Promo Tanpa Intro',
    tag: 'To The Point',
    shortDesc: 'Tanpa sapaan bertele-tele, detik pertama langsung masuk ke inti bahasan utama.',
    softSellingShortDesc: 'Langsung bagikan tips praktis yang bermanfaat bagi penonton sebelum menyentuh produk.',
    marketingShortDesc: 'Tanpa intro bertele-tele, detik pertama langsung mendemonstrasikan produk & keunggulannya.',
    whyItWorks: 'Penonton TikTok/Reels menyukai video yang langsung memberi bukti & isi sejak detik pertama.',
    shotOverride: 'crisp 45-degree creator framing, 50mm prime lens',
    cameraOverride: 'steady precision tracking focused tightly on the main subject',
    cameraIdOverride: 'Slow motion',
    visualHookEn:
      'SCROLL-STOPPING 0.0s VALUE-FIRST HOOK: zero-delay visual illustration right from frame one demonstrating {advantages_en} of "{product}" with crisp clarity',
    descHookId:
      'Tanpa intro panjang, detik pertama langsung masuk ke inti {product} ({advantages}).',
    spokenHookId:
      'Tanpa basa-basi, ini poin paling penting soal {product} yang wajib kamu pahami sekarang juga. Begitu tahu intinya, kamu langsung paham kenapa ini sering dibahas.',
    spokenHookSoftId:
      'Langsung ke intinya, ada satu tips praktis buat kamu yang pengen urusan harian beres lebih cepat. Caranya gampang banget dan bisa langsung kamu coba hari ini.',
    spokenHookMarketingId:
      'Tanpa intro panjang, langsung buktiin sendiri kenapa {product} jadi andalan utama soal {adv1}. Dari tampilan sampai performanya, semua dibuat buat hasil yang nyata.',
    sfxOverride: 'clean modern creator pop and crisp room tone',
  },
};

// ---------- 3. Kamus Suasana Cahaya, Musik, Model, Karakter ----------
export interface VibePreset {
  id: VibeId;
  name: string;
  shortDesc: string;
  art: string;
  style: string;
  lighting: string;
  palette: string;
  setting: string;
  settingId: string;
  surface: string;
}

export const VIBES: Record<VibeId, VibePreset> = {
  hangat: {
    id: 'hangat',
    name: 'Hangat Sore',
    shortDesc: 'Cahaya keemasan akrab',
    art: 'vibe-hangat',
    style: 'warm inviting color grade, soft natural contrast',
    lighting: 'golden-hour sunlight streaming from the side, soft natural shadows, warm 3200K tone',
    palette: 'caramel, cream, warm wood and soft amber tones',
    setting: 'a cozy sunlit space with warm wooden textures',
    settingId: 'cahaya sore yang hangat',
    surface: 'a warm oak wooden table',
  },
  mewah: {
    id: 'mewah',
    name: 'Gelap Elegan',
    shortDesc: 'Mewah & berkelas',
    art: 'vibe-mewah',
    style: 'refined luxury contrast, deep rich blacks, controlled highlights',
    lighting: 'low-key lighting with crisp rim light and clean specular reflections',
    palette: 'matte black, deep charcoal and warm champagne gold accents',
    setting: 'a minimalist dark marble studio environment',
    settingId: 'latar gelap yang elegan',
    surface: 'a polished dark marble surface',
  },
  ceria: {
    id: 'ceria',
    name: 'Cerah Segar',
    shortDesc: 'Terang penuh energi',
    art: 'vibe-ceria',
    style: 'bright punchy vibrant colors, clean energetic commercial feel',
    lighting: 'high-key soft daylight, bright and even, minimal shadows',
    palette: 'sunny yellow, coral, fresh mint and crisp white',
    setting: 'a bright sunlit modern tabletop set',
    settingId: 'latar cerah segar',
    surface: 'a clean bright pastel surface',
  },
  sinematik: {
    id: 'sinematik',
    name: 'Sinematik Film',
    shortDesc: 'Dramatis & kontras',
    art: 'vibe-sinematik',
    style: 'anamorphic cinema grade, high dynamic range, subtle film grain',
    lighting: 'dramatic side key light with soft atmospheric depth and rich shadows',
    palette: 'deep slate teal shadows with warm tungsten highlights',
    setting: 'a moody architectural space with dramatic side light',
    settingId: 'cahaya dramatis ala film',
    surface: 'a dark textured stone surface',
  },
  minimalis: {
    id: 'minimalis',
    name: 'Studio Bersih',
    shortDesc: 'Latar polos rapi',
    art: 'vibe-minimalis',
    style: 'ultra-clean modern minimalist aesthetic, generous negative space',
    lighting: 'large soft diffused overhead studio light, smooth clean shadows',
    palette: 'pure white, soft warm grey and natural neutral accents',
    setting: 'a seamless clean light-grey studio backdrop',
    settingId: 'latar studio bersih',
    surface: 'a clean matte white studio surface',
  },
  retro: {
    id: 'retro',
    name: 'Klasik 80-an',
    shortDesc: 'Nostalgia hangat',
    art: 'vibe-retro',
    style: 'nostalgic 1980s analog film color grade, gentle halation, warm grain',
    lighting: 'warm nostalgic tungsten practical light',
    palette: 'warm peach, muted teal, mustard and vintage cream',
    setting: 'a charming retro counter with classic tiles',
    settingId: 'nuansa klasik hangat',
    surface: 'a vintage formica counter',
  },
};

export const MUSIC_EN: Record<string, string> = {
  santai: 'soft relaxed lo-fi acoustic background music',
  upbeat: 'upbeat modern rhythmic pop background music',
  akustik: 'warm acoustic guitar background music',
  sinematik: 'premium cinematic commercial score with soft swelling strings and gentle percussion',
  none: '',
};

export const MUSIC_LABELS: Record<string, string> = {
  santai: 'Santai',
  upbeat: 'Ceria',
  akustik: 'Akustik',
  sinematik: 'Sinematik',
  none: 'Tanpa Musik',
};

export interface ModelSpec {
  id: QualityTier;
  title: string;
  /** Nama model persis seperti di menu pengaturan Google Flow. */
  label: string;
  note: string;
  /** Kredit Flow per adegan (Video · 720p · 8 detik · x1), dicek langsung di menu Flow. */
  credits: number;
  clipS: number;
  /** Tidak ditampilkan sebagai pilihan (alias untuk data lama). */
  hidden?: boolean;
}

// Model Google Flow per 4 Des 2026. Veo 3.1 - Fast, Veo 3.1 - Quality, dan Omni 1.1 Flash dihapus Flow pada 7 Des 2026,
// jadi yang dipakai hanya model yang tetap ada. Prompt dirancang untuk Veo 3.1, karena itu Veo 3.1 - Lite jadi bawaan.
// ID tingkat (hemat/seimbang/terbaik) tidak diubah supaya proyek & setelan lama tetap terbaca.
const VEO_LITE = {
  label: 'Veo 3.1 - Lite',
  credits: 5,
  clipS: 8,
} as const;

export const MODELS: Record<QualityTier, ModelSpec> = {
  seimbang: {
    id: 'seimbang',
    title: 'Veo 3.1 Lite (Disarankan)',
    note: 'Paling hemat kredit dan cocok dengan prompt ini, termasuk suara Bahasa Indonesia.',
    ...VEO_LITE,
  },
  terbaik: {
    id: 'terbaik',
    title: 'Omni 1.2 Flash',
    label: 'Omni 1.2 Flash',
    note: 'Model terbaru Google, kreditnya hampir 5x lipat. Belum diuji khusus untuk prompt ini.',
    credits: 24,
    clipS: 8,
  },
  hemat: {
    id: 'hemat',
    title: 'Veo 3.1 Lite',
    note: 'Sama dengan pilihan yang disarankan.',
    ...VEO_LITE,
    hidden: true,
  },
};

/** Model yang ditampilkan sebagai pilihan (urut: disarankan dulu). */
export const MODEL_CHOICES: ModelSpec[] = Object.values(MODELS).filter((m) => !m.hidden);

export interface CharacterPreset {
  id: string;
  name: string;
  desc: string;
  art: string;
  lock: string;
  voiceLock: string;
}

export const CHARACTERS: Record<string, CharacterPreset> = {
  sinta: {
    id: 'sinta',
    name: 'Sinta',
    desc: 'Perempuan 25 thn, rambut hitam sebahu belah tengah, sweter rajut krem',
    art: 'char-1',
    lock: 'Sinta, a 25-year-old Indonesian woman, slender build, oval face, warm golden-tan complexion, expressive dark-brown almond eyes, neat arched dark eyebrows, sleek straight jet-black shoulder-length bob hair with a clean center part tucked behind her left ear, no bangs, no glasses, wearing a solid cream crew-neck knit sweater over a crisp white shirt collar, dark charcoal tailored trousers, and a small silver wristwatch on her left wrist',
    voiceLock: 'consistent warm friendly 25-year-old female Indonesian voice timbre',
  },
  raka: {
    id: 'raka',
    name: 'Raka',
    desc: 'Laki-laki 27 thn, rambut pendek rapi, jaket kasual biru dongker & kaos putih',
    art: 'char-2',
    lock: 'Raka, a 27-year-old Indonesian man, lean athletic build, clean-shaven defined jawline, warm tan skin, short neat tapered black hair parted cleanly on the left, thick neat eyebrows, no glasses, wearing a solid navy-blue casual overshirt unbuttoned over a plain crisp white crew-neck t-shirt, dark slate chinos, and a matte-black watch on his left wrist',
    voiceLock: 'consistent energetic clear 27-year-old male Indonesian voice timbre',
  },
  laras: {
    id: 'laras',
    name: 'Laras',
    desc: 'Perempuan 24 thn, hijab biru muda rapi, kemeja putih panjang',
    art: 'char-3',
    lock: 'Laras, a 24-year-old Indonesian woman, gentle oval face, fair-warm complexion, bright dark-brown eyes, no glasses, wearing a neatly draped pastel sky-blue matte chiffon hijab covering her shoulders cleanly, paired with a crisp white long-sleeve button-up tunic shirt and light-beige tailored trousers',
    voiceLock: 'consistent soft articulate 24-year-old female Indonesian voice timbre',
  },
  arjuna: {
    id: 'arjuna',
    name: 'Arjuna',
    desc: 'Kreator muda 22 thn, kacamata bulat tipis, rambut ikal rapi, hoodie hitam',
    art: 'char-2',
    lock: 'Arjuna, a 22-year-old Indonesian male creator, slim build, warm tan skin, clean-shaven, neat wavy textured black hair with light forehead fringe, wearing thin round black-rimmed eyeglasses, a solid matte-black pullover hoodie, and dark charcoal cargo pants',
    voiceLock: 'consistent casual enthusiastic 22-year-old male Indonesian voice timbre',
  },
  nadia: {
    id: 'nadia',
    name: 'Nadia',
    desc: 'Profesional 29 thn, kacamata tipis emas, rambut ikat rapi, blazer abu modern',
    art: 'char-1',
    lock: 'Nadia, a 29-year-old Indonesian professional woman, defined oval face, warm olive skin, sleek jet-black hair tied in a neat low ponytail, wearing thin gold-rimmed round eyeglasses, a tailored stone-grey blazer over a solid black crew-neck top, and dark trousers',
    voiceLock: 'consistent confident crisp 29-year-old female Indonesian voice timbre',
  },
  bima: {
    id: 'bima',
    name: 'Bima',
    desc: 'Laki-laki 40 thn, kacamata kotak tipis, rambut pendek rapi, kemeja cokelat',
    art: 'char-4',
    lock: 'Bima, a 40-year-old Indonesian man, approachable warm smile, oval clean-shaven face, neatly combed short black hair with subtle silver at the temples, wearing thin black rectangular eyeglasses and a neat modern earth-brown collared casual shirt with dark trousers',
    voiceLock: 'consistent calm trustworthy 40-year-old male Indonesian voice timbre',
  },
};

const ID_TRAIT_MAP: Array<[RegExp, string]> = [
  [/\bcowok\b|\bpria\b|\blaki[- ]?laki\b/gi, 'young Indonesian man'],
  [/\bcewek\b|\bwanita\b|\bperempuan\b/gi, 'young Indonesian woman'],
  [/\banak kecil\b|\bocil\b|\banak[- ]?anak\b/gi, ' cheerful 8-year-old Indonesian child'],
  [/\bbapak[- ]?bapak\b/gi, 'friendly 42-year-old Indonesian man'],
  [/\bibu[- ]?ibu\b/gi, 'friendly 38-year-old Indonesian woman'],
  [/\bberhijab\b|\bhijab\b|\bkerudung\b/gi, 'wearing a neat solid-colored hijab'],
  [/\bkacamata bulat\b/gi, 'wearing thin round eyeglasses'],
  [/\bkacamata\b|\bberkacamata\b/gi, 'wearing neat thin-framed eyeglasses'],
  [/\brambut ikal\b|\brambut keriting\b/gi, 'neat wavy curly black hair'],
  [/\brambut pendek\b/gi, 'short neat black hair'],
  [/\brambut panjang\b/gi, 'long straight black hair'],
  [/\brambut sebahu\b/gi, 'shoulder-length straight black hair'],
  [/\bhoodie hitam\b/gi, 'wearing a solid matte-black pullover hoodie'],
  [/\bhoodie\b/gi, 'wearing a clean solid pullover hoodie'],
  [/\bjaket hitam\b/gi, 'wearing a sleek black casual jacket'],
  [/\bjaket\b/gi, 'wearing a neat casual jacket'],
  [/\bkaos putih\b/gi, 'wearing a crisp plain white crew-neck t-shirt'],
  [/\bkaos hitam\b/gi, 'wearing a plain matte-black crew-neck t-shirt'],
  [/\bkemeja putih\b/gi, 'wearing a crisp white collared shirt'],
];

export function buildCustomCharacterLock(
  rawCustom: string,
  vStyle: VideoStylePreset
): { lock: string; voiceLock: string } {
  const clean = rawCustom.trim();
  let translated = clean;
  for (const [pattern, replacement] of ID_TRAIT_MAP) {
    translated = translated.replace(pattern, replacement);
  }
  const lower = clean.toLowerCase();
  const isFemale =
    /\b(cewek|wanita|perempuan|ibu|hijab|kerudung|woman|girl|female|she)\b/.test(lower);
  const hasGlasses = /\b(kacamata|glasses|eyeglasses|spectacles)\b/.test(lower);
  const eyewearAnchor = hasGlasses ? 'keep exact same eyeglasses frame in every shot' : 'no glasses';

  return {
    lock: `Main Character (${translated}; ${eyewearAnchor}; original fictional character; keep the same hairstyle, skin tone, eyewear and clothing colors in every scene), ${vStyle.characterAdapterEn}`,
    voiceLock: isFemale
      ? 'consistent clear natural female Indonesian voice timbre'
      : 'consistent clear natural male Indonesian voice timbre',
  };
}

export interface CameraPreset {
  id: string;
  label: string;
  en: string;
}

export const CAMERA_PRESETS: CameraPreset[] = [
  { id: 'Push-in', label: 'Maju Dekat (Push-in)', en: 'slow smooth push-in toward the subject' },
  { id: 'Orbit', label: 'Memutar (Orbit)', en: 'smooth 180-degree orbit around the subject' },
  { id: 'Slow motion', label: 'Gerak Lambat (Slow-mo)', en: 'high-frame-rate slow-motion glide across the detail' },
  { id: 'Tracking', label: 'Mengikuti (Tracking)', en: 'gentle tracking movement following the action' },
  { id: 'Slide', label: 'Geser Samping (Slide)', en: 'slow lateral slider movement' },
  { id: 'Dolly-in', label: 'Mendekat Halus', en: 'slow dolly-in ending in a steady hero hold' },
  { id: 'Dolly-out', label: 'Mundur Luas', en: 'slow reveal dolly-out' },
  { id: 'Whip pan', label: 'Transisi Cepat', en: 'energetic smooth whip-pan landing cleanly on the subject' },
  { id: 'Crane', label: 'Turun dari Atas', en: 'smooth crane-down movement' },
  { id: 'Selfie', label: 'Kamera Depan (Selfie)', en: 'natural steady handheld selfie perspective' },
  { id: 'Handheld', label: 'Genggam Natural', en: 'subtle organic handheld movement' },
  { id: 'Statis', label: 'Diam Stabil (Tripod)', en: 'locked-off steady tripod camera' },
];

export const CREATOR_ANGLE_SUGGESTIONS = [
  'Fakta jarang diketahui',
  'Relatable sehari-hari',
  'Penjelasan simpel',
  'Mudah dipraktikkan',
  'Sudut pandang baru',
  'Contoh nyata',
  'Langkah demi langkah',
  'Bikin penasaran',
  'Solusi praktis',
  'Logis & mudah paham',
  'Cocok buat pemula',
];

export const MARKETING_ADVANTAGE_SUGGESTIONS = [
  'Praktis & cepat',
  'Mudah dipakai',
  'Hemat biaya',
  'Hasil instan',
  'Fitur lengkap',
  'Kualitas premium',
  'Terbukti efektif',
  'Hemat waktu',
  'Desain modern',
  'Tahan lama',
  'Garansi aman',
  'Harga terjangkau',
];

export const CREATOR_CTA_SUGGESTIONS = [
  'Menurut kamu gimana? Tulis di kolom komentar',
  'Save video ini biar gampang dicari lagi nanti',
  'Follow buat bahasan seru lainnya setiap hari',
  'Share ke temanmu yang butuh bahasan ini',
];

export const SOFT_SELLING_CTA_SUGGESTIONS = [
  'Yang penasaran sama yang aku pakai, infonya aku taruh di bio ya',
  'Kalau kamu lagi butuh juga, boleh intip detailnya di bio',
  'Save dulu videonya siapa tahu nanti kepakai',
  'Ada yang udah pernah coba juga? Cerita di komentar ya',
];

export const HARD_SELLING_CTA_SUGGESTIONS = [
  'Klik keranjang kuning sekarang mumpung masih promo',
  'Checkout hari ini lewat link di bio sebelum kehabisan',
  'Ambil promonya sekarang juga di link bio',
  'Hubungi kami di link bio untuk pesan sekarang',
];

export const MARKETING_CTA_SUGGESTIONS = HARD_SELLING_CTA_SUGGESTIONS;

export const CINEMATIC_CTA_SUGGESTIONS = [
  'Dapatkan sekarang di toko resmi kami',
  'Cek keranjang kuning dan rasakan bedanya',
  'Tersedia sekarang di marketplace favoritmu',
  'Pesan sekarang lewat link di bio',
];

export const ADVANTAGE_SUGGESTIONS = CREATOR_ANGLE_SUGGESTIONS;
export const CTA_SUGGESTIONS = CREATOR_CTA_SUGGESTIONS;

const ADV_EN: Record<string, string> = {
  'fakta jarang diketahui': 'surprising lesser-known facts and insights',
  'relatable sehari-hari': 'relatable everyday real-life context',
  'penjelasan simpel': 'simple, crystal-clear visual explanation',
  'mudah dipraktikkan': 'easy-to-apply practical actionability',
  'sudut pandang baru': 'fresh eye-opening perspective',
  'contoh nyata': 'concrete real-world illustration',
  'langkah demi langkah': 'clear step-by-step progression',
  'bikin penasaran': 'high-curiosity narrative tension',
  'solusi praktis': 'practical everyday solution',
  'logis & mudah paham': 'clear logical breakdown that is easy to grasp',
  'cocok buat pemula': 'beginner-friendly clarity',
  'praktis & cepat': 'fast, practical, and effortless workflow',
  'mudah dipakai': 'intuitive and easy to use',
  'hemat biaya': 'cost-effective great value',
  'hasil instan': 'instant visible results',
  'fitur lengkap': 'complete all-in-one features',
  'kualitas premium': 'premium build and craftsmanship',
  'terbukti efektif': 'proven effective performance',
  'hemat waktu': 'time-saving efficiency',
  'desain modern': 'sleek modern design',
  'aman & terpercaya': 'safe, reliable, and trustworthy',
  'garansi aman': 'backed by reliable warranty and trust',
  'harga terjangkau': 'accessible great-value pricing',
  'cocok untuk pemula': 'beginner-friendly accessibility',
  gratis: 'free and accessible',
  otomatis: 'smart automated workflow',
  akurat: 'high accuracy and precision',
  serbaguna: 'versatile multi-purpose utility',
  'manis pas': 'perfectly balanced sweetness',
  'gula aren asli': 'made with real palm sugar',
  segar: 'refreshing and fresh',
  murah: 'great value',
  praktis: 'convenient and easy to use',
  premium: 'premium quality craftsmanship',
  sehat: 'wholesome and healthy',
  renyah: 'crispy texture',
  pedas: 'bold spicy kick',
  'pedas nampol': 'bold spicy kick',
  lembut: 'soft and smooth finish',
  wangi: 'pleasant aroma',
  'tahan lama': 'long-lasting durability',
  halal: 'clean certified preparation',
  creamy: 'smooth rich consistency',
  gurih: 'savory flavor',
  lumer: 'smooth rich texture',
  hangat: 'warm and inviting',
  kental: 'rich consistency',
  'porsi besar': 'generous capacity',
  enak: 'pleasant experience',
  original: 'authentic original quality',
  alami: 'natural materials',
  awet: 'long-lasting quality',
};

// ---------- UGC Realism (kamera HP asli, kulit & perilaku manusia nyata) ----------
const UGC_CAMERA_REALISM =
  'UGC LOOK — a casual creator phone video, never an ad shoot: phone held or propped on a shelf, slightly off-center framing with small reframing; only available real-world light (window daylight or a ceiling lamp), no studio lights; a lived-in Indonesian home room with ordinary believable clutter';
const UGC_HUMAN_REALISM =
  'NATURAL LOOK: natural skin texture with fine pores, slight shine and a few stray hairs; relaxed natural expressions; normal blinking, small head tilts, glancing at the product or away while thinking, spontaneous small smiles; anatomically correct hands';
const UGC_SPEECH_REALISM =
  'unscripted casual delivery like a voice note to a friend, natural micro-pauses and breaths, light Indonesian fillers (eh, jujur, nah), recorded by the phone\'s built-in mic with soft room reverb, never an announcer voice';
const UGC_NEGATIVES_FULL =
  'AVOID: CGI or 3D-render look, waxy airbrushed skin, beauty filter, doll-like symmetrical face, studio or rim light, cinematic color grade, cinema bokeh, slow motion, lens flares, gimbal or drone moves, model posing, warped hands, morphing product logo.';
const UGC_NEGATIVES_HUMAN =
  'AVOID: waxy plastic or airbrushed skin, beauty-filter smoothing, perfectly symmetrical doll face, model-like posing, warped hands or extra fingers, morphing product logo.';

export const PHOTOREAL_STYLES: VideoStyleId[] = ['real-live', 'real-ugc', 'iklan-studio'];

/**
 * Realism for UGC: the phone-camera style gets the full lock; the UGC template filmed in another
 * photoreal style gets human/skin/speech realism only (its camera look stays as chosen).
 */
export function resolveRealism(
  videoStyle: VideoStyleId,
  templateId?: string
): Pick<Bible, 'realismLock' | 'speechRealism' | 'negativeExtra'> {
  if (videoStyle === 'real-ugc') {
    return {
      realismLock: `${UGC_CAMERA_REALISM}. ${UGC_HUMAN_REALISM}`,
      speechRealism: UGC_SPEECH_REALISM,
      negativeExtra: UGC_NEGATIVES_FULL,
    };
  }
  if (templateId === 'ugc-affiliate' && PHOTOREAL_STYLES.includes(videoStyle)) {
    return {
      realismLock: UGC_HUMAN_REALISM,
      speechRealism: UGC_SPEECH_REALISM,
      negativeExtra: UGC_NEGATIVES_HUMAN,
    };
  }
  return {};
}

export interface CharacterAssetOptions {
  /** Produk dipakai di badan: gambar acuan langsung memakai produk dari foto. */
  wear?: { product: string; slot: WearSlot };
  /** Orangnya dari foto avatar yang diunggah. */
  fromAvatarPhoto?: boolean;
}

export function buildCharacterAssetPrompt(
  characterLock: string,
  vStyle: VideoStylePreset,
  palette?: string,
  opts: CharacterAssetOptions = {}
): string {
  if (opts.wear || opts.fromAvatarPhoto) {
    const slot = opts.wear ? WEAR_SLOTS[opts.wear.slot] ?? WEAR_SLOTS.atasan : null;
    const who = opts.fromAvatarPhoto
      ? 'the original character from the attached person photo, keeping their face shape, hairstyle, skin tone and eyewear'
      : `an original fictional character: ${characterLock}`;
    const wearing = opts.wear && slot
      ? `, wearing "${opts.wear.product}" from the attached product photo ${slot.wornEn}, exactly the same color, material, cut, print and logo placement as the photo, ${slot.outfitEn}`
      : '';
    const framing = slot?.fullBody
      ? 'full-body standing pose from head to shoes'
      : 'waist-up pose with the upper outfit clearly visible';
    const look =
      vStyle.id === 'real-ugc'
        ? `candid smartphone photo, ${vStyle.assetStyleEn}, plain lived-in room background, natural skin texture`
        : `${vStyle.assetStyleEn}, solid clean neutral background${palette ? ` matching ${palette}` : ''}`;
    return cleanSingleLinePrompt(
      `Character reference image of ${who}${wearing}, ${framing}, facing the camera naturally, ${look}, no text, no watermark.`
    );
  }
  if (vStyle.id === 'real-ugc') {
    return cleanSingleLinePrompt(
      `Candid smartphone photo of an original fictional character: ${characterLock}, rendered as ${vStyle.assetStyleEn}, waist-up facing the phone camera naturally with hair and upper outfit clearly visible, plain lived-in room background, natural skin texture, no text, no watermark.`
    );
  }
  const bg = palette ? `solid clean neutral background matching ${palette}` : 'solid clean neutral background';
  return cleanSingleLinePrompt(
    `Clean character reference portrait of an original fictional character: ${characterLock}, rendered in ${vStyle.assetStyleEn}, waist-up front-facing natural pose showing hair and upper outfit clearly, ${bg}, sharp consistent character sheet details, no text, no watermark.`
  );
}

// ---------- Iklan Produk Sinematik (dari foto produk asli, tanpa presenter) ----------
/** Pembuka adegan 1 versi produk: tiap jurus Hook diterjemahkan jadi gerak kamera & cahaya, bukan gestur orang. */
const CINEMATIC_PRODUCT_HOOKS: Record<HookStrategyId, string> = {
  'rahasia-pov':
    'SCROLL-STOPPING 0.0s CURIOSITY REVEAL: the frame opens in near darkness and a single sliver of light slowly uncovers the product label piece by piece',
  'masalah-relatable':
    'SCROLL-STOPPING 0.0s PROBLEM-TO-SOLUTION: a split-second glimpse of the everyday problem the product solves, then a clean whip transition lands on the product hero',
  'visual-kejutan':
    'SCROLL-STOPPING 0.0s PATTERN INTERRUPT: the product appears through a burst of its own key elements in slow motion and lands perfectly upright in razor-sharp focus',
  'transformasi-instan':
    'SCROLL-STOPPING 0.0s INSTANT UPGRADE: dull flat grey light snaps into rich premium commercial light the moment the product is revealed',
  'skala-unik':
    'SCROLL-STOPPING 0.0s SCALE SURPRISE: an extreme macro detail of the product surface pulls back in one smooth move to reveal the whole product',
  'bukti-langsung':
    'SCROLL-STOPPING 0.0s DIRECT PROOF: the product key benefit happens visibly in macro right in front of the lens (a pour, a texture, a fizz, a snap)',
};

const CINEMATIC_DIRECTION =
  'COMMERCIAL DIRECTION: premium broadcast TV commercial where the product is the hero and stays in sharp focus; no presenter speaks to the camera; no hands unless the shot explicitly asks for them; clean uncluttered frames; true-to-life food, liquid and material textures';
const CINEMATIC_NEG_START =
  "NO SUBTITLES, NO CAPTIONS, NO ADDED TEXT ON SCREEN; the ONLY lettering allowed is the product's own printed label, reproduced exactly from the reference.";
const CINEMATIC_NEG_END =
  'NO ADDED TEXT: never add subtitles, captions, titles, watermarks or graphics; keep the product label exactly as printed. AVOID: warped, melted or bent packaging, misspelled or invented label text, extra or duplicated products, floating logos, distorted proportions, cartoonish or plastic CGI look, people talking to the camera.';

// Label kemasan boleh tampil kalau ada foto produk asli; teks tambahan tetap dilarang.
const PRODUCT_LABEL_NEG_END =
  'NO ADDED TEXT: never add subtitles, captions, titles, watermarks or graphics; the product label stays exactly as printed on the real product, never misspelled, invented or morphed.';

/** UGC & marketing berkarakter: kreator memegang produk asli dari foto, label menghadap kamera. */
export function buildUgcProductPhotoLock(): string {
  return 'PRODUCT FROM PHOTO (HIGHEST PRIORITY FOR THE PRODUCT): whenever the product appears it matches the attached product photo: same packaging shape, size relative to the hand, label layout, logo, brand name, printed text and colors; the character holds or uses it naturally with the front label turned toward the camera and fingers never covering the logo; do not redesign, re-letter, mirror, resize, duplicate or morph it';
}

// ---------- Produk dipakai di badan (pakaian & aksesoris) ----------
export interface WearSlotPreset {
  id: WearSlot;
  label: string;
  examples: string;
  /** Cara memakai, disambung setelah nama produk. */
  wornEn: string;
  /** Gerak memamerkan produk yang dipakai, ditambahkan ke aksi adegan yang menampilkan produk. */
  showEn: string;
  /** Sisa pakaian supaya tidak bentrok dengan produk. */
  outfitEn: string;
  /** Gambar acuan: setengah badan atau seluruh badan. */
  fullBody: boolean;
}

export const WEAR_SLOTS: Record<WearSlot, WearSlotPreset> = {
  atasan: {
    id: 'atasan',
    label: 'Atasan',
    examples: 'Kaos, kemeja, jaket, hoodie',
    wornEn: 'as their top',
    showEn: 'turning slightly and smoothing the fabric so the fit, fabric and any print on the chest are clearly visible',
    outfitEn: 'paired with plain simple neutral bottoms, and no other jacket, scarf or layer covers it',
    fullBody: false,
  },
  bawahan: {
    id: 'bawahan',
    label: 'Bawahan',
    examples: 'Celana, rok',
    wornEn: 'as their bottoms',
    showEn: 'stepping back so the frame shows them from waist to shoes, turning to show the cut, length and fit',
    outfitEn: 'paired with a plain simple neutral top that does not cover the waistband',
    fullBody: true,
  },
  terusan: {
    id: 'terusan',
    label: 'Dress / gamis',
    examples: 'Dress, gamis, setelan',
    wornEn: 'as their full outfit',
    showEn: 'in a full-body frame turning gently so the drape, length and details are clearly visible',
    outfitEn: 'and no other garment covers it',
    fullBody: true,
  },
  hijab: {
    id: 'hijab',
    label: 'Hijab',
    examples: 'Hijab, kerudung, pashmina',
    wornEn: 'neatly as their hijab',
    showEn: 'gently adjusting the hijab near the face so its color, fabric and drape are clearly visible',
    outfitEn: 'paired with a plain modest outfit in a neutral color that matches it',
    fullBody: false,
  },
  topi: {
    id: 'topi',
    label: 'Topi',
    examples: 'Topi, kupluk, bucket hat',
    wornEn: 'on their head',
    showEn: 'tilting the head slightly so the front of the hat and its logo face the camera',
    outfitEn: 'with the rest of the outfit plain and neutral',
    fullBody: false,
  },
  'alas-kaki': {
    id: 'alas-kaki',
    label: 'Sepatu / sandal',
    examples: 'Sepatu, sandal, sneakers',
    wornEn: 'on their feet',
    showEn: 'with the camera tilting down to the shoes on their feet, then a step forward to show them in motion',
    outfitEn: 'with plain neutral clothes and the bottoms short or slim enough that the footwear is fully visible',
    fullBody: true,
  },
  tas: {
    id: 'tas',
    label: 'Tas',
    examples: 'Tas, dompet, sling bag',
    wornEn: 'carried on the shoulder or in the hand the way it is meant to be worn',
    showEn: 'turning so the front of the bag and its details face the camera',
    outfitEn: 'with the rest of the outfit plain and neutral',
    fullBody: false,
  },
  'jam-perhiasan': {
    id: 'jam-perhiasan',
    label: 'Jam tangan / perhiasan',
    examples: 'Jam, kalung, cincin, anting',
    wornEn: 'on the wrist, neck, ears or fingers where it belongs',
    showEn: 'raising the hand or turning toward the camera so the piece catches the light in a clear close-up',
    outfitEn: 'and no other watch or jewelry is worn',
    fullBody: false,
  },
  kacamata: {
    id: 'kacamata',
    label: 'Kacamata',
    examples: 'Kacamata, sunglasses',
    wornEn: 'on their face',
    showEn: 'gently adjusting the frames and turning the head so the frame shape is clearly visible',
    outfitEn: 'replacing any eyewear described for the character',
    fullBody: false,
  },
};

export const WEAR_SLOT_ORDER: WearSlot[] = [
  'atasan',
  'bawahan',
  'terusan',
  'hijab',
  'topi',
  'alas-kaki',
  'tas',
  'jam-perhiasan',
  'kacamata',
];

/** Iklan produk yang dipakai di badan dan ada orangnya (bukan iklan ala TV). */
export function isWearAnswers(a: Pick<Answers, 'contentMode' | 'sellingStyle' | 'productUse' | 'cast'>): boolean {
  return a.contentMode === 'marketing' && a.sellingStyle !== 'sinematik' && a.productUse === 'wear' && a.cast === 'person';
}

export function buildWearLock(product: string, slotId: WearSlot): string {
  const slot = WEAR_SLOTS[slotId] ?? WEAR_SLOTS.atasan;
  return `WORN PRODUCT (HIGHEST PRIORITY FOR THE PRODUCT): the character is WEARING "${product}" ${slot.wornEn}, never just holding it up or showing it on a hanger; it matches the attached product image exactly: same color, fabric or material, cut and silhouette, print, graphic or text, logo and its placement, and fit on the body; WARDROBE OVERRIDE: this product replaces the matching part of the outfit described for the character, ${slot.outfitEn}; it looks identical in every scene; do not redesign, recolor, re-letter, mirror, resize or morph it`;
}

/** Bagian badan yang menggantikan pakaian utama: baju bawaan karakter jadi dibuang supaya tidak bentrok. */
const OUTFIT_SLOTS: WearSlot[] = ['atasan', 'bawahan', 'terusan', 'hijab'];

/** Buang deskripsi pakaian dari kunci karakter jadi ("..., wearing a navy overshirt ..."), wajah & rambut tetap. */
export function stripOutfitFromLock(lock: string, slot: WearSlot): string {
  if (!OUTFIT_SLOTS.includes(slot)) return lock;
  const cut = lock.search(/,?\s+wearing\b/i);
  if (cut < 0) return lock;
  return `${lock.slice(0, cut)}, dressed in plain simple neutral clothes apart from the promoted product`;
}

/** Lokasi konten OOTD: cermin full-length wajib ada untuk mirror selfie. */
const TRYON_SETTING = 'a tidy, bright bedroom with soft window daylight';
const NTH_ID = ['pertama', 'kedua', 'ketiga', 'keempat'];
const COUNT_ID = ['satu', 'dua', 'tiga', 'empat'];
/** Transisi ganti baju khas try-on haul, berganti tiap produk supaya tidak monoton. */
const HAUL_TRANSITIONS = [
  'a finger snap that cuts straight into the new outfit',
  'a hand covering the lens and pulling away to reveal the new outfit',
  'a small jump that lands in the new outfit',
];
/** Produk genap: HP ditaruh, putar badan full body. Produk ganjil: mirror selfie lalu detail bahan dari dekat. */
const HAUL_FRAMING = {
  propped: {
    pose: 'the phone is propped on a shelf filming the full body; they do one slow turn showing the front, side and back fit, then step closer so the fabric and details are visible',
    shot: 'static full-body shot from a phone propped at waist height, 26mm smartphone lens',
    camera: 'locked-off static phone camera, no movement',
    cameraId: 'Statis',
  },
  mirror: {
    pose: 'in front of the full-length mirror they show the full look head to toe, then bring the phone closer to show the fabric texture and stitching up close',
    shot: 'full-body mirror selfie moving into a close-up of the fabric, phone visible in the reflection, 24mm smartphone lens',
    camera: 'handheld mirror selfie that moves closer',
    cameraId: 'Selfie',
  },
} as const;

/** Isi placeholder adegan Try-On Haul untuk produk ke-`n` dari `count` produk. */
export function haulReplacements(item: TryOnItem, n: number, count: number): Record<string, string> {
  const framing = n % 2 === 0 ? HAUL_FRAMING.propped : HAUL_FRAMING.mirror;
  const note = item.note?.trim().replace(/[.!]+$/, '');
  return {
    '{product}': item.product,
    '{count}': COUNT_ID[count - 1] ?? String(count),
    '{nth}': NTH_ID[n - 1] ?? `ke-${n}`,
    '{adv1}': note ? note.toLowerCase() : 'gampang dipadu-padankan',
    '{note_line}': note
      ? `${capFirst(note)}, dan nyaman banget dipakai.`
      : 'Jatuhnya enak banget di badan dan gampang dipadu-padankan.',
    '{transition}': HAUL_TRANSITIONS[(n - 2 + HAUL_TRANSITIONS.length) % HAUL_TRANSITIONS.length],
    '{pose}': framing.pose,
    '{shot}': framing.shot,
    '{camera}': framing.camera,
    '{camera_id}': framing.cameraId,
  };
}

/** Aksi template yang memegang produk diubah jadi memakai produk, lalu ditambah gerak memamerkannya. */
export function toWearAction(actionTemplate: string, slotId: WearSlot): string {
  const slot = WEAR_SLOTS[slotId] ?? WEAR_SLOTS.atasan;
  if (!actionTemplate.includes('{product}')) return actionTemplate;
  const worn = actionTemplate
    .replace(
      /\b(?:holding|holds|hold)\s+\{product\}(?:\s+(?:clearly|closer|steady|up))?(?:\s+(?:toward|towards|to|beside|next to)\s+(?:the\s+|their\s+)?(?:natural\s+)?(?:handheld\s+)?(?:smartphone\s+)?(?:camera|face))?/gi,
      'wearing {product}'
    )
    .replace(/\b(?:demonstrates and uses|demonstrates|uses|using)\s+\{product\}/gi, 'shows off the {product} they are wearing')
    .replace(/\b(?:while showing|showing|shows|presents|presenting)\s+\{product\}/gi, 'while showing off the {product} they are wearing');
  return `${worn}, ${slot.showEn}`;
}

export function isCinematicAnswers(a: Pick<Answers, 'contentMode' | 'sellingStyle'>): boolean {
  return a.contentMode === 'marketing' && a.sellingStyle === 'sinematik';
}

/** Kunci produk paling tegas: foto asli = patokan mutlak. Disimpan terpisah supaya tidak tertimpa LLM. */
export function buildCommercialLock(hasPhoto: boolean): string {
  const fidelity = hasPhoto
    ? 'PRODUCT MATCH (HIGHEST PRIORITY): the product matches the attached product photo in every shot: same silhouette, proportions, packaging shape, cap or lid, label layout, logo, brand name, printed text, colors and materials; do not redesign, re-letter, translate, mirror, resize, melt, bend or morph it; the product stays rigid and solid and its label stays sharp and legible as printed'
    : 'PRODUCT MATCH (HIGHEST PRIORITY): the product matches the attached product reference image in every shot: same shape, proportions, label layout, logo and colors; do not redesign, morph or duplicate it';
  return `${fidelity}. ${CINEMATIC_DIRECTION}`;
}

function buildCinematicPacing(ctx?: ScenePacingContext): { visualPacing: string; vocalTone: string } {
  const idx = ctx?.sceneIdx ?? 0;
  const total = Math.max(ctx?.totalScenes ?? 1, 1);
  const isFirst = idx === 0;
  const isLast = total > 1 && idx >= total - 1;
  const prevNote = ctx?.prevLabel ? ` from "${ctx.prevLabel}"` : '';
  const nextNote = ctx?.nextLabel ? ` into "${ctx.nextLabel}"` : '';
  const head = `8-Second Product Commercial Pacing (Scene ${idx + 1} of ${total}`;
  const visualPacing = isFirst
    ? `${head}, Opening Hook): 0.0s-2.0s scroll-stopping product reveal with bold light and motion; 2.0s-6.5s the camera glides to show the product clearly and beautifully; 6.5s-8.0s graceful settle${nextNote} with no abrupt freeze.`
    : isLast
      ? `${head}, Final Packshot): 0.0s-2.0s seamless continuation${prevNote}; 2.0s-6.0s the camera eases into the final packshot composition; 6.0s-8.0s locked-off still hold on the packshot with the label fully legible so a slogan can be added in editing.`
      : `${head}): 0.0s-2.0s seamless continuation${prevNote}; 2.0s-6.5s one clear hero action that shows the product detail; 6.5s-8.0s smooth handoff${nextNote}.`;
  const closing = isLast
    ? 'CLOSING TONE: confident resolved downward cadence on the final phrase'
    : `CLOSING TONE: open connective cadence${nextNote}`;
  const vocalTone = `premium Indonesian TV-commercial voice-over, warm, confident and unhurried, starts at 0.5s and lands the final word by 7.3s with breathing room; OPENING TONE: ${
    isFirst ? 'intriguing hook voice from the first syllable' : `seamless continuation${prevNote} in the exact same narrator voice`
  }; ${closing}`;
  return { visualPacing, vocalTone };
}

const NEGATIVES_START = 'NO SUBTITLES, NO CAPTIONS, NO TEXT OF ANY KIND ON SCREEN.';
const NEGATIVES_END =
  'NO TEXT ON SCREEN: never add subtitles, captions, titles, watermarks, words or letters anywhere in the frame; keep product geometry, style consistency, and proportions locked.';

/** Larangan penutup untuk cerita: sama, tanpa menyebut produk. */
const STORY_NEG_END =
  'NO TEXT ON SCREEN: never add subtitles, captions, titles, watermarks, words or letters anywhere in the frame; keep the characters, place and art style consistent.';

function joinEn(items: string[]): string {
  if (items.length === 0) return '';
  if (items.length === 1) return items[0];
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

export function joinId(items: string[]): string {
  const clean = items.map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (clean.length === 0) return 'isi bahasan utamanya';
  if (clean.length === 1) return clean[0];
  return `${clean.slice(0, -1).join(', ')} dan ${clean[clean.length - 1]}`;
}

export function translateAdvantages(items: string[]): string {
  const out: string[] = [];
  for (const raw of items) {
    const s = raw.trim();
    if (!s) continue;
    const mapped = ADV_EN[s.toLowerCase()];
    out.push(mapped ?? `"${s}"`);
  }
  return out.length > 0 ? joinEn(out) : 'clear, engaging creator storytelling and visual clarity';
}

function capFirst(s: string): string {
  if (!s) return s;
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function normalizeAnswers(input: Answers): Answers {
  const a: Answers = { ...input };
  a.contentMode = a.contentMode === 'marketing' ? 'marketing' : 'creator';
  if (a.contentMode === 'marketing') {
    a.sellingStyle =
      a.sellingStyle === 'hard' || a.sellingStyle === 'sinematik' ? a.sellingStyle : 'soft';
  } else {
    a.sellingStyle = undefined;
  }
  a.product = (a.product || '').trim();
  // Video Bebas: ide pengguna adalah ceritanya; judul boleh kosong.
  a.genre = a.contentMode === 'creator' && isGenreId(a.genre) ? a.genre : undefined;
  if (a.genre) {
    a.story = (a.story || '').trim().slice(0, MAX_IDEA_CHARS);
    if (!a.product) a.product = titleFromIdea(a.story);
    a.otherCharacters = (a.otherCharacters || '').replace(/\s+/g, ' ').trim().slice(0, MAX_OTHERS_CHARS) || undefined;
  } else {
    a.otherCharacters = undefined;
  }
  if (!a.videoStyle || !VIDEO_STYLES[a.videoStyle]) {
    a.videoStyle = 'real-live';
  }
  if (!a.hookStyle || !HOOK_STRATEGIES[a.hookStyle]) {
    a.hookStyle = 'rahasia-pov';
  }
  if (a.durationS !== 15 && a.durationS !== 20 && a.durationS !== 30 && a.durationS !== 60) {
    a.durationS = 20;
  }
  if (a.aspect !== '16:9') {
    a.aspect = '9:16';
  }
  if (!MODELS[a.quality]) {
    a.quality = 'seimbang';
  }
  if (!VIBES[a.vibe]) {
    a.vibe = 'hangat';
  }
  if (!(a.music in MUSIC_EN)) {
    a.music = 'santai';
  }
  if (a.voice !== 'dialog' && a.voice !== 'narasi') {
    a.voice = 'none';
  }
  a.sceneScripts = normalizeSceneScripts(a.sceneScripts);
  // Naskah sendiri butuh suara: kalau suara bicara mati, nyalakan (karakter bicara, atau narator tanpa karakter).
  if (a.voice === 'none' && a.sceneScripts?.some((s) => s.mode === 'custom' && s.text)) {
    a.voice = a.cast === 'person' ? 'dialog' : 'narasi';
  }
  if (a.sellingStyle === 'sinematik') {
    // Iklan sinematik: produk jadi bintang, tanpa presenter; suara hanya narator.
    if (a.voice === 'dialog') a.voice = 'narasi';
    a.cast = 'product';
    a.characterId = undefined;
    a.characterCustom = undefined;
  }
  if (a.voice === 'dialog') {
    a.cast = 'person';
  }
  if (a.cast !== 'person') {
    a.cast = 'product';
  }
  // Produk dipakai di badan hanya untuk iklan produk; bagian badan bawaan: atasan.
  if (a.contentMode === 'marketing' && a.productUse === 'wear') {
    if (!a.wearSlot || !WEAR_SLOTS[a.wearSlot]) a.wearSlot = 'atasan';
  } else {
    a.productUse = 'hold';
    a.wearSlot = undefined;
  }
  // Try-On Haul: produk ke-2 s/d ke-4, hanya untuk produk yang dipakai di badan.
  a.tryOnExtras =
    a.productUse === 'wear'
      ? (a.tryOnExtras || [])
          .map((it) => ({
            product: (it?.product || '').trim().slice(0, 120),
            wearSlot: it?.wearSlot && WEAR_SLOTS[it.wearSlot] ? it.wearSlot : 'atasan',
            photoId: it?.photoId || undefined,
            note: (it?.note || '').trim().slice(0, 80) || undefined,
          }))
          .filter((it) => it.product)
          .slice(0, MAX_TRYON_EXTRAS)
      : undefined;
  if (!a.tryOnExtras?.length) a.tryOnExtras = undefined;
  // Foto avatar tanpa fotonya: kembali ke karakter jadi.
  if (a.avatarSource === 'photo' && !a.avatarPhotoId) {
    a.avatarSource = 'preset';
  }
  if (a.avatarSource === 'photo') {
    a.avatarGender = a.avatarGender === 'male' ? 'male' : 'female';
  }
  if (a.genre) {
    // Cerita tidak dipaksa punya ajakan; kalimat penutup hanya dipakai bila pengguna menulisnya.
    a.cta = (a.cta || '').trim();
  } else if (!a.cta || !a.cta.trim()) {
    if (a.contentMode === 'marketing') {
      a.cta =
        a.sellingStyle === 'sinematik'
          ? CINEMATIC_CTA_SUGGESTIONS[0]
          : a.sellingStyle === 'hard'
            ? 'Klik keranjang kuning sekarang mumpung masih promo'
            : 'Yang penasaran sama yang aku pakai, infonya aku taruh di bio ya';
    } else {
      a.cta = 'Menurut kamu gimana? Tulis di kolom komentar';
    }
  } else {
    a.cta = a.cta.trim();
  }
  a.advantages = (a.advantages || []).map((x) => x.trim()).filter(Boolean);
  // Iklan produk selalu sekali jadi; video berseri hanya untuk Konten Biasa.
  if (a.seriesMode === 'series' && a.contentMode !== 'marketing') {
    a.seriesTitle = (a.seriesTitle || '').trim() || a.product;
    const n = Math.floor(Number(a.episodeNumber) || 1);
    a.episodeNumber = Math.min(Math.max(n, 1), 99);
    a.episodeGoal = (a.episodeGoal || '').trim();
    a.previousEpisodes = (a.previousEpisodes || []).slice(-MAX_RECAPS);
  } else {
    a.seriesMode = 'single';
    a.seriesTitle = undefined;
    a.episodeNumber = undefined;
    a.episodeGoal = undefined;
    a.previousEpisodes = undefined;
    a.continuity = undefined;
  }
  return a;
}

const MAX_RECAPS = 3;
/** Video Bebas: batas panjang ide & tokoh lain. */
export const MAX_IDEA_CHARS = 1200;
export const MAX_OTHERS_CHARS = 300;
/** Try-On Haul: maksimal 4 produk (1 utama + 3 tambahan). */
export const MAX_TRYON_EXTRAS = 3;
const MAX_SCENE_SCRIPTS = 12;
const MAX_SCRIPT_CHARS = 400;

/** Rapikan naskah pengguna: satu baris, tanpa tanda kutip ganda (memutus kutipan di prompt), panjang dibatasi. */
export function normalizeSceneScripts(input?: SceneScript[]): SceneScript[] | undefined {
  if (!Array.isArray(input) || input.length === 0) return undefined;
  const out = input.slice(0, MAX_SCENE_SCRIPTS).map((s): SceneScript => {
    const mode = s?.mode === 'custom' || s?.mode === 'mute' ? s.mode : 'auto';
    const text = (s?.text || '')
      .replace(/[“”"]/g, "'")
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, MAX_SCRIPT_CHARS);
    return mode === 'custom' ? (text ? { mode, text } : { mode: 'auto' }) : { mode };
  });
  return out.some((s) => s.mode !== 'auto') ? out : undefined;
}

/** Klip Veo 8 detik muat sekitar 15–25 kata Bahasa Indonesia. */
export function scriptWordCount(text?: string): number {
  return (text || '').trim().split(/\s+/).filter(Boolean).length;
}

function limitWords(text: string, max: number): string {
  const words = text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  if (words.length <= max) return words.join(' ');
  return `${words.slice(0, max).join(' ').replace(/[,;:]+$/, '')}...`;
}

function firstSentence(text: string): string {
  const m = text.trim().match(/^[^.!?]+[.!?]/);
  return (m ? m[0] : text).trim();
}

function stripTrailingPunct(text: string): string {
  return text.trim().replace(/[.!?…]+$/, '');
}

function wordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

/** First `max` words without ellipsis or trailing punctuation, for building spoken lines. */
function clipWords(text: string, max: number): string {
  return stripTrailingPunct(limitWords(stripTrailingPunct(text), max).replace(/\.\.\.$/, ''));
}

/** Lower-cases the first letter for mid-sentence use, except when the text starts with a name. */
function lowerFirst(s: string, keepNames: Array<string | undefined> = []): string {
  if (!s) return s;
  const firstWord = s.split(/\s+/)[0].toLowerCase();
  const names = keepNames.filter(Boolean).map((n) => n!.split(/\s+/)[0].toLowerCase());
  if (names.includes(firstWord)) return s;
  return s.charAt(0).toLowerCase() + s.slice(1);
}

/** Final visual moment of an episode, with the long character lock shortened to the name. */
export function describeEndState(actionEn: string, bible: Pick<Bible, 'characterLock' | 'characterName'>): string {
  let text = actionEn;
  if (bible.characterLock) {
    text = text.split(bible.characterLock).join(bible.characterName || 'the main character');
  }
  return limitWords(text, 45);
}

/**
 * Episodes after the first rotate through the template's other middle beats so each part says
 * something new even without the AI server; the opening hook and closing beat stay in place.
 */
function rotateMiddleRoles(template: Template, roles: string[], episodeNumber?: number): string[] {
  if (!episodeNumber || episodeNumber <= 1 || roles.length < 3) return roles;
  const first = roles[0];
  const last = roles[roles.length - 1];
  const pool = template.roles.map((r) => r.role).filter((r) => r !== first && r !== last);
  const middleCount = roles.length - 2;
  if (pool.length <= middleCount) return roles;
  const start = ((episodeNumber - 1) * middleCount) % pool.length;
  const middle = Array.from({ length: middleCount }, (_, k) => pool[(start + k) % pool.length]);
  return [first, ...middle, last];
}

function applyPlaceholders(text: string, map: Record<string, string>): string {
  let out = text;
  for (const [k, v] of Object.entries(map)) {
    out = out.split(k).join(v);
  }
  return out;
}

/**
 * Google Flow rejects prompts that read like copying a real person's likeness ("prominent people"
 * policy). These phrases ask for the same consistency in safe words: a fictional character or a
 * product matching its reference image. Applied to every prompt, including LLM and user text.
 */
const POLICY_SAFE_REWRITES: Array<[RegExp, string]> = [
  [/\b(?:an?\s+)?exact\s+1:1\s+replica\s+of\b/gi, 'a match for'],
  [/\b1:1\s+replica\b/gi, 'match'],
  [/\breplicas?\b/gi, 'match'],
  [/\b(?:the\s+)?(?:same\s+exact|exact\s+same)\s+(?:person|people|human|face)\b/gi, 'the same character'],
  [/\bidentical\s+(?:face|faces|facial\s+features)\b/gi, 'consistent look'],
  [/\b(?:face|facial)\s+(?:geometry|bone\s+structure|structure)\b/gi, 'look'],
  [/\blikeness\b/gi, 'look'],
  [/\bforensic\b/gi, 'detailed'],
  [/\breal\s+person'?s\b/gi, "everyday creator's"],
  [/\breal\s+(?:person|human)\b/gi, 'everyday creator'],
  [/\breal\s+people\b/gi, 'everyday people'],
  [/\bcelebrit(?:y|ies)\b/gi, 'character'],
  [/\b(?:look-?alike|doppelg[aä]nger)\b/gi, 'character'],
];

export function softenPolicyTriggers(text: string): string {
  let out = text;
  for (const [re, to] of POLICY_SAFE_REWRITES) out = out.replace(re, to);
  return out;
}

export function cleanSingleLinePrompt(prompt: string): string {
  return softenPolicyTriggers(prompt.replace(/\s*\n+\s*/g, ' ').replace(/\s{2,}/g, ' ').trim());
}

export interface ScenePacingContext {
  sceneIdx: number;
  totalScenes: number;
  prevLabel?: string;
  nextLabel?: string;
  /** Nomor episode bila video berseri. */
  episodeNumber?: number;
}

function buildPacingAndToneDirectives(ctx?: ScenePacingContext): {
  visualPacing: string;
  vocalTone: string;
} {
  const idx = ctx?.sceneIdx ?? 0;
  const total = Math.max(ctx?.totalScenes ?? 1, 1);
  const isFirst = idx === 0;
  const isLast = total > 1 && idx >= total - 1;
  const prevNote = ctx?.prevLabel ? ` from previous beat "${ctx.prevLabel}"` : '';
  const nextNote = ctx?.nextLabel ? ` into next beat "${ctx.nextLabel}"` : '';
  const ep = ctx?.episodeNumber;

  if (isFirst && ep && ep > 1) {
    return {
      visualPacing: `8-Second Clip Pacing (Episode ${ep} Cold Open, Scene 1 of ${total}): 0.0s-2.0s picks up instantly where the previous episode ended with the same pose, wardrobe and location, no re-introduction; 2.0s-6.5s a fresh complication or reveal pushes the story forward with lively expressive motion; 6.5s-8.0s forward-leaning handoff${nextNote} with no freeze.`,
      vocalTone: `8-second spoken cadence (starts cleanly at 0.3s, fills 0.3s-7.4s with zero dead air, final word lands by 7.5s); OPENING TONE: quick confident "previously" recap in one breath as if the viewer already knows the character, never a fresh greeting; CLOSING TONE: curious forward-leaning intonation${nextNote} that keeps the story open`,
    };
  }

  if (isLast && ep) {
    return {
      visualPacing: `8-Second Clip Pacing (Episode ${ep} Ending, Scene ${idx + 1} of ${total}): 0.0s-2.0s seamless continuation${prevNote}; 2.0s-6.0s small payoff of this episode, then a sudden unresolved twist, discovery or interruption; 6.0s-8.0s hold on a tense or surprised reaction looking toward the twist so the episode ends on an open loop.`,
      vocalTone: `8-second spoken cadence (starts cleanly at 0.3s, fills 0.3s-7.3s, final word lands by 7.4s with a short charged pause until 8.0s); OPENING TONE: seamless continuation${prevNote} with the exact same voice and zero restart greeting; CLOSING TONE: suspenseful rising cliffhanger cadence that leaves the question unanswered and invites the viewer to the next part, never a finished resolved ending`,
    };
  }

  if (isFirst) {
    return {
      visualPacing: `8-Second Clip Pacing (Scene 1 of ${total}, Opening Hook): 0.0s-2.5s immediate scroll-stopping entry with crisp eye contact and expressive gesture; 2.5s-6.5s rich substantive visual development maintaining lively motion; 6.5s-8.0s smooth forward-leaning beat transition${nextNote} with live expressive gaze and no abrupt freeze.`,
      vocalTone: `8-second spoken cadence (starts cleanly at 0.3s, steady articulate conversational pace filling 0.3s-7.4s with zero dead air, finishes the final word cleanly by 7.5s with 0.5s natural breath tail so nothing is ever cut off at 8.0s); OPENING TONE: bright, energetic, curiosity-sparking hook voice from the first syllable; CLOSING TONE: warm forward-leaning bridging intonation${nextNote} so the clip stays open and pulls naturally into Scene 2 without sounding finished`,
    };
  }

  if (isLast) {
    return {
      visualPacing: `8-Second Clip Pacing (Scene ${idx + 1} of ${total}, Final Closing): 0.0s-2.0s seamless visual continuation${prevNote} with warm settled confidence; 2.0s-6.8s clear decisive payoff gesture reinforcing the takeaway and call-to-action; 6.8s-8.0s natural warm smile and gentle nod hold so the video ends gracefully.`,
      vocalTone: `8-second spoken cadence (starts cleanly at 0.3s, steady warm conversational pace filling 0.3s-7.3s without rushing, lands the final word cleanly by 7.4s with 0.6s relaxed quiet room tail until 8.0s); OPENING TONE: seamless confident continuation${prevNote} carrying the exact same voice pitch and warmth with zero restart greeting; CLOSING TONE: clear, warm, resolved downward closing cadence on the final phrase so the ending feels complete and satisfying`,
    };
  }

  return {
    visualPacing: `8-Second Clip Pacing (Scene ${idx + 1} of ${total}, Continuous Story Beat): 0.0s-2.0s seamless visual entry continuing naturally${prevNote} with matching energy and posture; 2.0s-6.5s substantive expressive explanation and concrete visual demonstration filling the frame with purposeful movement; 6.5s-8.0s smooth anticipatory beat handoff${nextNote} keeping eye contact and motion fluid.`,
    vocalTone: `8-second spoken cadence (starts cleanly at 0.3s, steady rich conversational Indonesian pace filling 0.3s-7.4s with zero awkward silence, finishes the last word cleanly by 7.5s with 0.5s natural breath room so no syllable is clipped at 8.0s); OPENING TONE: seamless mid-story continuation${prevNote} matching the exact prior voice timbre, pitch, and flow with zero restart greeting; CLOSING TONE: open connective cadence${nextNote} that hands off smoothly to the next clip without dropping dead or sounding final`,
  };
}

/**
 * Try-On Haul: adegan produk ke-2 dst. memakai kunci produknya sendiri (nama, cara pakai), bukan produk utama.
 * Dipakai di semua tempat yang merakit prompt adegan supaya hasilnya selalu sama.
 */
export function bibleForScene(bible: Bible, scene: Pick<Scene, 'wearItem'>): Bible {
  const item = scene.wearItem;
  if (!item || item.product === bible.product) return bible;
  return {
    ...bible,
    product: item.product,
    productLock: bible.productLock.split(bible.product).join(item.product),
    wearLock: buildWearLock(item.product, item.slot),
  };
}

/** Irama adegan untuk cerita (Video Bebas) yang tokohnya tidak bicara ke kamera: gaya film, bukan konten kreator. */
function buildFilmPacing(ctx?: ScenePacingContext): { visualPacing: string; vocalTone: string } {
  const idx = ctx?.sceneIdx ?? 0;
  const total = Math.max(ctx?.totalScenes ?? 1, 1);
  const last = total > 1 && idx >= total - 1;
  const from = ctx?.prevLabel ? ` from "${ctx.prevLabel}"` : '';
  const beat =
    idx === 0
      ? 'opens in the middle of a visually striking moment, no greeting or introduction'
      : last
        ? `continues directly${from}, then holds on the closing image long enough to feel complete`
        : `continues directly${from} and moves the story one clear step forward`;
  return {
    visualPacing: `Story Pacing (Scene ${idx + 1} of ${total}): ${beat}; natural film acting with real pauses and reactions, nobody looks into the camera.`,
    vocalTone: 'natural film performance with honest emotion, starts cleanly and finishes before the clip ends',
  };
}

export function buildSceneVideoPrompt(
  sharedBible: Bible,
  scene: Pick<Scene, 'shot' | 'camera' | 'dialogue' | 'sfx' | 'chainFromPrev' | 'others' | 'speaker'> & { idx?: number; wearItem?: Scene['wearItem'] },
  actionEn: string,
  voice: Answers['voice'],
  pacingCtx?: ScenePacingContext
): string {
  const bible = bibleForScene(sharedBible, scene);
  const cinematic = bible.sellingStyle === 'sinematik';
  const labelAllowed = cinematic || Boolean(bible.productPhotoLock || bible.wearLock);
  const parts: string[] = [labelAllowed ? CINEMATIC_NEG_START : NEGATIVES_START];
  const resolvedPacingCtx: ScenePacingContext | undefined =
    pacingCtx ??
    (typeof scene.idx === 'number'
      ? { sceneIdx: scene.idx, totalScenes: Math.max(scene.idx + 2, 3) }
      : undefined);
  const { visualPacing, vocalTone } = cinematic
    ? buildCinematicPacing(resolvedPacingCtx)
    : isFilmStory(bible)
    ? buildFilmPacing(resolvedPacingCtx)
    : buildPacingAndToneDirectives(resolvedPacingCtx);

  // 1. Medium / Video Style Lock comes FIRST so Veo 3.1 immediately locks 2D/3D/Minecraft/Live-Action medium
  parts.push(`Visual Medium & Render Style: ${bible.videoStyleLock}.`);
  if (bible.realismLock) {
    parts.push(`${bible.realismLock}.`);
  }
  // Iklan sinematik: kunci kemiripan produk ditaruh di zona perhatian tertinggi, sebelum aksi.
  if (bible.commercialLock) {
    parts.push(`${bible.commercialLock}.`);
  }

  // 2. Character consistency anchor near the top of every scene prompt. Wording stays about a fictional
  // character matching the reference image (never "same exact person / identical face"), which Flow's
  // prominent-people filter reads as copying a real person's likeness.
  if (bible.characterLock) {
    parts.push(
      `CONSISTENT CHARACTER (an original fictional character; same look as the attached character reference image in every scene: hairstyle, age, eyewear, skin tone and outfit): ${bible.characterLock}.`
    );
  }
  if (scene.others) {
    parts.push(`OTHER CHARACTERS IN THIS SCENE (original fictional characters, same look in every scene): ${scene.others}.`);
  }
  if (bible.seriesLock) {
    parts.push(`${bible.seriesLock}.`);
  }
  if (bible.wearLock) {
    parts.push(`${bible.wearLock}.`);
  } else if (bible.productPhotoLock) {
    parts.push(`${bible.productPhotoLock}.`);
  }

  if (scene.chainFromPrev) {
    parts.push(
      'Seamless continuation from the attached Start frame: keep the subject position, character look and clothing, visual style, lighting continuity, and environment.'
    );
  }

  // 3. Ensure action explicitly binds to the locked character if active so no random person/hands appear
  let boundAction = actionEn.replace(/\.+$/, '');
  if (bible.characterLock) {
    const cName = (bible.characterName || '').toLowerCase();
    const lowerAct = boundAction.toLowerCase();
    const mentionsCharacter =
      (cName && lowerAct.includes(cName)) ||
      lowerAct.includes('main character') ||
      lowerAct.includes(bible.characterLock.slice(0, 24).toLowerCase());
    if (!mentionsCharacter) {
      boundAction = `Featuring the character ${bible.characterName || 'Main Character'} from the reference image (same hairstyle and outfit as described above) in the scene: ${boundAction}`;
    }
  }

  parts.push(`${capFirst(scene.shot)}. ${capFirst(boundAction)}.`);
  parts.push(visualPacing);
  parts.push(`Environment: ${bible.setting}.`);
  parts.push(`Lighting & Color: ${bible.lighting}; ${bible.style}; color palette of ${bible.palette}.`);
  parts.push(`Camera Choreography: ${scene.camera}, one fluid continuous 8-second shot.`);
  parts.push(`${bible.productLock}.`);

  const audio: string[] = [];
  if (scene.sfx) audio.push(scene.sfx);
  if (bible.music) {
    audio.push(bible.speechRealism ? `${bible.music} kept barely audible under the voice` : bible.music);
  }
  const speechStyle = bible.speechRealism ? `; ${bible.speechRealism}` : '';
  if (scene.dialogue) {
    if (voice === 'narasi' && cinematic) {
      audio.push(
        `off-screen narrator only, nobody on screen speaks or moves their lips (${vocalTone}) says in natural Bahasa Indonesia: "${scene.dialogue}"`
      );
    } else if (voice === 'narasi') {
      audio.push(
        `a consistent clear engaging Indonesian narrator voice-over (${vocalTone}${speechStyle}) says in natural Bahasa Indonesia: "${scene.dialogue}"`
      );
    } else if (isFilmStory(bible)) {
      const main = !scene.speaker;
      audio.push(
        `${scene.speaker || `the character ${bible.characterName || ''}`.trim()} speaks in-scene, never to the camera, in fluent Bahasa Indonesia (${main && bible.characterVoiceLock ? `${bible.characterVoiceLock}; ` : ''}${vocalTone}) with accurate lip sync while the others stay silent: "${scene.dialogue}"`
      );
    } else {
      const voiceAnchor =
        bible.characterVoiceLock || 'consistent natural Indonesian voice timbre across all clips';
      audio.push(
        `the character ${bible.characterName || ''} speaks naturally in fluent Bahasa Indonesia (${voiceAnchor}; ${vocalTone}${speechStyle}) with accurate lip sync and matching facial expressions: "${scene.dialogue}"`
      );
    }
  }
  if (audio.length > 0) {
    parts.push(`Audio: ${audio.join('; ')}.`);
  }

  if (bible.characterLock) {
    parts.push(
      `${bible.productPhotoLock || bible.wearLock ? PRODUCT_LABEL_NEG_END : bible.genre ? STORY_NEG_END : NEGATIVES_END} CHARACTER CONSISTENCY: keep the character's hairstyle, glasses or hijab, skin tone and outfit colors the same in every shot.`
    );
  } else {
    parts.push(cinematic ? CINEMATIC_NEG_END : bible.productPhotoLock ? PRODUCT_LABEL_NEG_END : bible.genre ? STORY_NEG_END : NEGATIVES_END);
  }
  if (bible.negativeExtra) {
    parts.push(bible.negativeExtra);
  }

  return cleanSingleLinePrompt(parts.join(' '));
}

function defaultNarration(role: string, a: Answers, advId: string, mode: ContentMode): string {
  const cleanCta = a.cta.replace(/[.!]+$/, '');
  if (mode === 'marketing') {
    switch (role) {
      case 'produk':
      case 'kemasan':
      case 'buka':
      case 'transisi':
      case 'keluhan':
      case 'tips':
        return `Nah, kenalan langsung sama ${a.product}, solusi yang dirancang rapi supaya aktivitas harianmu jauh lebih praktis. Begitu dipakai pertama kali, bedanya langsung kerasa nyata.`;
      case 'manfaat':
      case 'pakai':
      case 'sesudah':
      case 'isi':
      case 'keunggulan':
      case 'jembatan':
        return `Keunggulan utamanya langsung kelihatan jelas karena ${a.product} ini ${advId}. Makanya banyak orang yang begitu coba sekali langsung betah pakai terus setiap hari.`;
      case 'detail':
      case 'rekomendasi':
      case 'bukti':
        return `Kalau diperhatiin dari dekat, detail kualitas ${a.product} ini beneran rapi dan konsisten. Nggak heran ini jadi pilihan paling aman buat kebutuhanmu sekarang.`;
      case 'ajakan':
        return `Jadi daripada terus pakai cara lama yang bikin ribet, mending langsung rasain sendiri bedanya ${a.product} sekarang juga. ${cleanCta}!`;
      default:
        return `Menariknya lagi, ${a.product} hadir membawa kualitas ${advId} yang bikin urusan sehari-hari jauh lebih tenang dan tertata.`;
    }
  }

  switch (role) {
    case 'latar':
    case 'miskonsepsi':
    case 'realita':
    case 'ekspektasi':
    case 'poin1':
    case 'alasan':
    case 'produk':
    case 'suasana':
    case 'transisi':
      return `Nah, kalau kita perhatiin lebih dekat, bahasan soal ${a.product} ini punya sisi penting yang sering banget dilewatin orang. Padahal dari sinilah semua alurnya bermula.`;
    case 'konflik':
    case 'inti':
    case 'perspektif':
    case 'poin2':
    case 'uji':
    case 'manfaat':
    case 'sesudah':
      return `Intinya justru ada di bagian ${advId} yang bikin semuanya langsung masuk akal. Begitu kamu paham pola utamanya, cara melihat ${a.product} bakal terasa jauh lebih jernih.`;
    case 'puncak':
    case 'contoh':
    case 'dampak':
    case 'solusi':
    case 'hasil':
    case 'nilai':
    case 'detail':
      return `Begitu pola soal ${a.product} ini kamu terapin langsung di keseharian, perubahannya langsung kerasa signifikan. Hal kecil yang konsisten ternyata dampaknya jauh lebih besar.`;
    case 'penutup':
    case 'diskusi':
    case 'outro':
    case 'simpan':
    case 'ajakan':
      return `Nah, itu dia gambaran utuh soal ${a.product} yang semoga bisa langsung kasih sudut pandang baru buat kamu hari ini. ${cleanCta}!`;
    default:
      return `Terus kalau kita telusuri lebih jauh, topik ${a.product} ini selalu menarik karena menyentuh sisi ${advId} yang dekat dengan keseharian kita.`;
  }
}

/** Cerita dengan tokoh yang berakting atau diceritakan narator (bukan presenter yang bicara ke kamera). */
export function isFilmStory(b: Pick<Bible, 'genre'>): boolean {
  return Boolean(b.genre && GENRES[b.genre].delivery !== 'kamera');
}

function buildAssets(bible: Bible, a: Answers, vibe: VibePreset, vStyle: VideoStylePreset): Asset[] {
  const out: Asset[] = [];
  const isMarketing = bible.contentMode === 'marketing';

  if (bible.sellingStyle === 'sinematik') {
    out.push({
      id: 'product',
      name: a.hasPhoto ? 'Foto Produk Asli' : 'Gambar Produk',
      upload: a.hasPhoto,
      purpose: a.hasPhoto
        ? 'Foto produk aslimu, dipakai di setiap adegan supaya kemasannya sama persis.'
        : `Gambar produk "${bible.product}" buatan AI, dipakai di setiap adegan. Hasil paling mirip tetap dari foto asli.`,
      prompt: cleanSingleLinePrompt(
        `Professional studio packshot of "${bible.product}", front-facing, perfectly upright and centered on ${vibe.surface}, rendered in ${vStyle.assetStyleEn}, ${vibe.lighting}, color palette of ${vibe.palette}, label and logo sharp and legible, exact consistent shape and colors, no extra text, no watermark.`
      ),
    });
    return out;
  }

  if (bible.characterLock) {
    const wear = bible.wearLock && a.wearSlot ? { product: bible.product, slot: a.wearSlot } : undefined;
    const who = bible.avatarFromPhoto
      ? 'Avatar'
      : bible.characterName && bible.characterName !== 'Karakter Utama'
        ? bible.characterName
        : 'Karakter';
    if (bible.avatarFromPhoto && !wear) {
      // Foto avatar langsung dipakai sebagai bahan adegan; tidak perlu membuat gambar.
      out.push({
        id: 'character',
        name: 'Foto Avatar',
        upload: true,
        purpose: 'Foto avatar yang kamu unggah, dipakai di setiap adegan supaya orangnya sama.',
        prompt: '',
      });
    } else {
      out.push({
        id: 'character',
        name: wear
          ? `Gambar ${who} Memakai Produk`
          : bible.genre && who === 'Karakter'
            ? 'Gambar Tokoh Utama'
            : `Gambar Karakter ${bible.characterName || 'Kreator'}`,
        upload: false,
        purpose: wear
          ? `Satu gambar ${who === 'Avatar' || who === 'Karakter' ? who.toLowerCase() : who} yang sudah memakai ${bible.product}. Dipakai di semua adegan supaya warna, potongan, dan motifnya sama.`
          : `Gambar ini jadi acuan ${bible.genre && who === 'Karakter' ? 'tokoh utama' : bible.characterName || 'karakter'} supaya penampilan dan bajunya sama di semua adegan.`,
        prompt: buildCharacterAssetPrompt(bible.characterLock, vStyle, vibe.palette, {
          wear,
          fromAvatarPhoto: bible.avatarFromPhoto,
        }),
      });
    }
  }

  out.push({
    id: 'product',
    name: isMarketing
      ? a.hasPhoto
        ? bible.wearLock
          ? 'Foto Produk Asli (Dipakai)'
          : 'Foto Produk Asli (Dipegang Kreator)'
        : 'Gambar Produk'
      : bible.genre
        ? a.hasPhoto
          ? 'Gambar Acuanmu'
          : 'Gambar Tempat'
        : 'Gambar Referensi',
    upload: a.hasPhoto,
    purpose: a.hasPhoto
      ? isMarketing
        ? 'Foto produk aslimu, dipakai bersama gambar karakter di setiap adegan.'
        : 'Gambar referensimu, dipakai supaya suasana video sama di semua adegan.'
      : isMarketing
        ? `Gambar produk "${bible.product}" buatan AI supaya bentuk produknya sama di semua adegan.`
        : bible.genre
          ? 'Gambar tempat ceritanya, supaya lokasi dan suasananya sama di semua adegan.'
          : `Gambar referensi untuk "${bible.product}" supaya suasana video sama di semua adegan.`,
    prompt: isMarketing
      ? cleanSingleLinePrompt(
          `Hero commercial reference sheet of "${bible.product}", rendered in ${vStyle.assetStyleEn}, centered composition on ${vibe.surface}, ${vibe.lighting}, color palette of ${vibe.palette}, exact consistent shape, colors, and clean details, no text overlays, no watermark.`
        )
      : bible.genre
        ? cleanSingleLinePrompt(
            `Establishing location reference for a story titled "${bible.product}": ${bible.setting}, rendered in ${vStyle.assetStyleEn}, ${bible.lighting}, color palette of ${vibe.palette}, empty place with no people, coherent props, no text overlays, no watermark.`
          )
        : cleanSingleLinePrompt(
          `Key visual concept & scene reference illustrating the topic "${bible.product}", rendered in ${vStyle.assetStyleEn}, set in ${vibe.setting}, ${vibe.lighting}, color palette of ${vibe.palette}, coherent props and visual details, no text overlays, no watermark.`
        ),
  });

  // Try-On Haul: setiap produk tambahan punya gambar "orang memakai produk ini" + foto produknya sendiri.
  if (bible.wearLock && bible.characterLock && a.tryOnExtras?.length) {
    const who = bible.avatarFromPhoto
      ? 'Avatar'
      : bible.characterName && bible.characterName !== 'Karakter Utama'
        ? bible.characterName
        : 'Karakter';
    a.tryOnExtras.forEach((item, i) => {
      const n = i + 2;
      out.push({
        id: `character-${n}`,
        name: `Gambar ${who} Memakai Produk ${n}`,
        upload: false,
        purpose: `${who} yang sudah memakai ${item.product}. Dipakai di adegan outfit ke-${n}.`,
        prompt: buildCharacterAssetPrompt(bible.characterLock!, vStyle, vibe.palette, {
          wear: { product: item.product, slot: item.wearSlot },
          fromAvatarPhoto: bible.avatarFromPhoto,
        }),
      });
      out.push({
        id: `product-${n}`,
        name: item.photoId ? `Foto Produk ${n} (Dipakai)` : `Gambar Produk ${n}`,
        upload: Boolean(item.photoId),
        purpose: item.photoId
          ? `Foto asli ${item.product}, dipakai bersama gambar di atas di adegan outfit ke-${n}.`
          : `Gambar ${item.product} buatan AI. Hasil paling mirip tetap dari foto asli.`,
        prompt: cleanSingleLinePrompt(
          `Clean e-commerce product photo of "${item.product}" laid flat on ${vibe.surface}, ${vibe.lighting}, true-to-life colors, fabric texture and details sharp, no model, no text overlays, no watermark.`
        ),
      });
    });
  }

  return out;
}

function buildSceneTips(
  scene: Pick<Scene, 'idx' | 'role' | 'dialogue' | 'chainFromPrev'>,
  a: Answers
): string[] {
  // Tips dibuat singkat dan sedikit: hanya hal yang benar-benar sering bikin hasil gagal.
  const tips: string[] = [];
  const ep = a.seriesMode === 'series' ? (a.episodeNumber ?? 1) : 0;
  const marketingPhoto = a.hasPhoto && a.contentMode === 'marketing';
  if (scene.idx === 0 && ep > 1) {
    tips.push(
      `Supaya nyambung dengan Part ${ep - 1}: buka video terakhir Part ${ep - 1}, klik "Save frame", lalu pakai gambar itu di kotak "Start".`
    );
  }
  if (scene.chainFromPrev) {
    tips.push('Jangan lupa pasang gambar terakhir dari adegan sebelumnya di kotak "Start".');
  } else if (marketingPhoto) {
    tips.push('Jangan lupa lampirkan foto produk. Kalau logo atau tulisan di kemasan berubah, buat ulang videonya.');
  }
  tips.push('Hasil kurang bagus atau ucapannya kurang pas? Klik tombol panah lagi, prompt tidak perlu diubah.');
  const words = scriptWordCount(scene.dialogue);
  if (words > 28) {
    tips.push(
      `Naskah adegan ini ${words} kata, bisa terpotong di video 8 detik. Pendekkan jadi 15–25 kata lewat tombol "Ubah".`
    );
  }
  if (scene.role === 'ajakan' && isCinematicAnswers(a)) {
    tips.push('Detik terakhir sengaja diam. Tambahkan logo dan ajakan beli saat edit di CapCut.');
  } else if (scene.role === 'ajakan') {
    tips.push(flowGuideData.commonTips.textInVideo);
  }
  if (a.cast === 'person' || a.hasPhoto) {
    tips.push(flowGuideData.commonTips.policyRejected);
  }
  return tips;
}

function buildCaption(
  a: Answers,
  advId: string,
  mode: ContentMode
): { caption: string; hashtags: string[] } {
  const cleanCta = a.cta.replace(/[.!]+$/, '');
  const extraContext = a.story?.trim() ? ` ${a.story.trim().replace(/[.!]+$/, '')}.` : '';
  const slug = a.product.toLowerCase().replace(/[^a-z0-9]/g, '');
  const hashtags: string[] = [];
  if (slug) hashtags.push(`#${slug.slice(0, 24)}`);

  if (isCinematicAnswers(a)) {
    const caption = `${a.product} — ${advId}.${extraContext} ${cleanCta}!`;
    hashtags.push('#iklanproduk', '#produklokal', '#rekomendasi', '#belanjaonline');
    return { caption, hashtags };
  }

  if (mode === 'marketing') {
    const caption = `Kenalin ${a.product} — solusi dengan ${advId}.${extraContext} ${cleanCta}!`;
    hashtags.push('#rekomendasi', '#reviewjujur', '#worthit', '#infopromo');
    return { caption, hashtags };
  }

  if (a.genre) {
    const opening = firstSentence(a.story || '').replace(/[.!]+$/, '');
    const caption = [a.product, opening && opening !== a.product ? opening : '', cleanCta].filter(Boolean).join('. ') + '.';
    hashtags.push(...GENRES[a.genre].hashtags, '#fypindonesia');
    return { caption, hashtags };
  }

  const caption = `Bahas ${a.product} — mulai dari ${advId}.${extraContext} ${cleanCta}!`;
  hashtags.push('#kontenkreator', '#bahasanseru', '#edukasisingkat', '#fypindonesia');
  return { caption, hashtags };
}

export function buildFlowSteps(
  pack: Omit<Pack, 'steps' | 'guideUpdatedAt'>,
  a: Answers
): GuideStep[] {
  // Panduan untuk orang awam: satu baris = satu aksi, kalimat pendek. Tombol Flow disebut seperti yang TERLIHAT
  // di layar (teks atau bentuknya), bukan nama teknis tersembunyinya ("Settings trigger" dsb. tidak pernah tampil).
  const L = flowGuideData.labels;
  const V = flowGuideData.visible;
  const steps: GuideStep[] = [];
  const ep = pack.episode;
  const isNextEpisode = Boolean(ep && ep.number > 1);
  const cinematic = isCinematicAnswers(a);
  const marketing = a.contentMode === 'marketing';
  const aspect = pack.settings.aspect;
  const model = pack.settings.model;
  const copyPaste = 'Klik "Salin Prompt Ini" di bawah, tempel di kotak ketik Flow, lalu klik tombol panah di kanan.';
  const settingsBadge = { label: V.settingsShort, hint: 'pengaturan', kind: 'button' as const };
  const generateBadge = { label: 'Panah', hint: 'mulai buat', kind: 'button' as const };
  const agentBadge = { label: 'Saklar bintang', hint: 'harus mati', kind: 'button' as const };

  // 1. Buka Google Flow
  if (ep && isNextEpisode) {
    steps.push({
      id: 'step-prep-project',
      phase: 'persiapan',
      title: `Buka Proyek "${ep.seriesTitle}"`,
      instruction: 'Part baru dibuat di proyek yang sama supaya hasilnya tetap nyambung.',
      substeps: [
        'Klik tombol "Buka Google Flow" di atas.',
        `Buka proyek "${ep.seriesTitle}" yang dulu dipakai. Jangan buat proyek baru.`,
        `Cek ${V.agent}: harus abu-abu (mati), bukan biru.`,
      ],
      buttons: [agentBadge],
      credits: 0,
      tips: [
        'Proyek lama sudah terhapus? Buat proyek baru dengan nama yang sama, lalu buat ulang gambarnya.',
        flowGuideData.commonTips.agentOff,
      ],
    });
  } else {
    steps.push({
      id: 'step-prep-project',
      phase: 'persiapan',
      title: 'Buka Google Flow',
      instruction: ep
        ? 'Siapkan satu proyek untuk seri ini. Part berikutnya dibuat di proyek yang sama.'
        : 'Siapkan tempat kerja baru di Google Flow.',
      substeps: [
        'Klik tombol "Buka Google Flow" di atas, lalu masuk dengan akun Google kamu.',
        `Klik tombol "${L.newProject}" di bagian bawah halaman.`,
        `Klik ${V.projectTitle}, ganti jadi "${ep ? ep.seriesTitle : pack.title}", lalu tekan Enter.`,
        `Cek ${V.agent}: harus abu-abu (mati), bukan biru.`,
      ],
      buttons: [{ label: L.newProject, kind: 'button' }, agentBadge],
      credits: 0,
      tips: [flowGuideData.commonTips.agentOff],
    });
  }

  // 2. Foto produk / gambar acuan
  const avatarPhoto = Boolean(pack.bible.avatarFromPhoto);
  const wear = Boolean(pack.bible.wearLock);
  const productAsset = pack.assets.find((x) => x.id === 'product');
  const charAsset = pack.assets.find((x) => x.id === 'character');
  const productName = productAsset?.upload ? 'foto produk' : 'gambar produk';
  const genImageStep = (asset: Asset, refs: string): GuideStep => ({
    id: `step-asset-${asset.id}`,
    phase: 'aset',
    title: `Buat ${asset.name} (Gratis)`,
    instruction: asset.purpose,
    substeps: [
      `Klik ${V.settings}. Pilih "${L.radioImage}", "${aspect}", dan "x1".`,
      ...(refs ? [`Klik ${V.addIngredients}, lalu pilih ${refs}.`] : []),
      'Klik "Salin Prompt Ini" di bawah, lalu tempel di kotak ketik Flow.',
      `Klik ${V.generate}. Gambarnya jadi dalam ±20 detik.`,
    ],
    buttons: [
      settingsBadge,
      { label: L.radioImage, kind: 'radio' },
      { label: aspect, kind: 'radio' },
      ...(refs ? [{ label: '+', hint: 'kiri kotak ketik', kind: 'button' as const }] : []),
      generateBadge,
    ],
    prompt: asset.prompt,
    promptLabel: `Prompt ${asset.name}`,
    credits: 0,
    tips: [
      wear
        ? 'Cek gambarnya: warna, motif, dan logo produk harus sama dengan foto. Kalau belum, klik tombol panah lagi (gratis).'
        : 'Gratis. Kalau kurang pas, klik tombol panah lagi.',
      flowGuideData.commonTips.policyRejected,
    ],
  });

  if (marketing && !cinematic && (avatarPhoto || wear)) {
    // Alur affiliate: unggah semua foto dulu, lalu (bila perlu) satu gambar acuan yang dipakai semua adegan.
    const uploads: Array<'avatar' | 'product'> = [];
    if (avatarPhoto) uploads.push('avatar');
    if (productAsset?.upload) uploads.push('product');
    if (uploads.length > 0) {
      const both = uploads.length === 2;
      steps.push({
        id: 'step-asset-upload',
        phase: 'aset',
        title: both ? 'Unggah 2 Foto: Avatar & Produk' : avatarPhoto ? 'Unggah Foto Avatar' : 'Unggah Foto Produk Asli',
        instruction: both
          ? 'Unggah foto yang sama dengan yang kamu pasang di Video Jualan. Fotonya ada di bawah.'
          : 'Unggah foto yang sama dengan yang kamu pasang di Video Jualan. Fotonya ada di bawah.',
        substeps: [
          `Klik ${V.addMedia}, lalu pilih "${L.menuUpload}".`,
          both
            ? 'Pilih foto avatar dan foto produk (boleh dua sekaligus). Tunggu sampai keduanya muncul.'
            : `Pilih ${avatarPhoto ? 'foto avatar' : 'foto produk'}, lalu tunggu sampai muncul.`,
        ],
        buttons: [
          { label: '+', hint: 'kanan atas', kind: 'button' },
          { label: L.menuUpload, kind: 'menu' },
        ],
        credits: 0,
        tips: [
          'Fotonya tidak ada di HP atau laptop ini? Klik "Unduh" di bawah foto, lalu unggah file itu.',
          ...(avatarPhoto
            ? ['Flow menolak foto avatar? Pakai foto avatar buatan AI atau wajahmu sendiri, jangan foto artis atau orang lain.']
            : []),
        ],
        photos: uploads,
      });
    }
    if (productAsset && !productAsset.upload) {
      steps.push(genImageStep(productAsset, ''));
    }
    if (charAsset && !charAsset.upload) {
      const refs = wear
        ? avatarPhoto
          ? `foto avatar dan ${productName}`
          : productName
        : avatarPhoto
          ? 'foto avatar'
          : '';
      steps.push(genImageStep(charAsset, refs));
    }
    // Try-On Haul: produk ke-2 dst. masing-masing butuh foto produk + gambar orang memakainya.
    for (const extra of pack.assets.filter((x) => /^product-\d+$/.test(x.id))) {
      const n = Number(extra.id.split('-')[1]);
      const look = pack.assets.find((x) => x.id === `character-${n}`);
      if (extra.upload) {
        steps.push({
          id: `step-asset-upload-${n}`,
          phase: 'aset',
          title: `Unggah Foto Produk ${n}`,
          instruction: 'Unggah foto yang sama dengan yang kamu pasang di Video Jualan. Fotonya ada di bawah.',
          substeps: [`Klik ${V.addMedia}, lalu pilih "${L.menuUpload}".`, `Pilih foto produk ${n}, lalu tunggu sampai muncul.`],
          buttons: [
            { label: '+', hint: 'kanan atas', kind: 'button' },
            { label: L.menuUpload, kind: 'menu' },
          ],
          credits: 0,
          tips: ['Fotonya tidak ada di HP atau laptop ini? Klik "Unduh" di bawah foto, lalu unggah file itu.'],
          photos: [`product-${n}`],
        });
      } else {
        steps.push(genImageStep(extra, ''));
      }
      if (look) {
        const photoName = extra.upload ? `foto produk ${n}` : `gambar produk ${n}`;
        steps.push(genImageStep(look, avatarPhoto ? `foto avatar dan ${photoName}` : photoName));
      }
    }
  } else {
    for (const asset of pack.assets) {
      if (asset.id === 'product' && asset.upload) {
        const isProduct = marketing;
        steps.push({
          id: 'step-asset-product-upload',
          phase: 'aset',
          title: isProduct ? 'Unggah Foto Produk Asli' : 'Unggah Gambar Referensi',
          instruction: cinematic
            ? 'Google Flow akan meniru kemasan produk dari foto ini. Pakai foto yang paling jelas.'
            : isProduct
              ? 'Karakter di video akan memegang produk dari foto ini. Pakai foto yang paling jelas.'
              : 'Gambar ini dipakai supaya suasana video sama di semua adegan.',
          substeps: isProduct
            ? [
                `Siapkan 1 foto ${a.product}: tampak depan, label menghadap kamera, terang, dan tidak buram.`,
                `Klik ${V.addMedia}, lalu pilih "${L.menuUpload}".`,
                `Pilih foto ${a.product} dari HP atau laptop, lalu tunggu sampai muncul.`,
              ]
            : [
                `Klik ${V.addMedia}, lalu pilih "${L.menuUpload}".`,
                'Pilih gambarnya dari HP atau laptop, lalu tunggu sampai muncul.',
              ],
          buttons: [
            { label: '+', hint: 'kanan atas', kind: 'button' },
            { label: L.menuUpload, kind: 'menu' },
          ],
          credits: 0,
          photos: isProduct ? ['product'] : undefined,
          tips: isProduct
            ? [
                'Hindari foto yang ada stiker promo, tulisan tambahan, atau watermark.',
                'Kemasan ada foto wajah (bayi, model)? Potong fotonya supaya wajahnya tidak ikut.',
                ...(cinematic ? [] : ['Jualan jasa atau aplikasi? Pakai screenshot aplikasi atau logo.']),
              ]
            : ['Pakai gambar yang terang dan jelas.'],
        });
      } else {
        steps.push({
          id: `step-asset-${asset.id}`,
          phase: 'aset',
          title: `Buat ${asset.name} (Gratis)`,
          instruction: asset.purpose,
          substeps: [
            `Klik ${V.settings}. Pilih "${L.radioImage}", "${aspect}", dan "x1".`,
            'Klik "Salin Prompt Ini" di bawah, lalu tempel di kotak ketik Flow.',
            `Klik ${V.generate}. Gambarnya jadi dalam ±20 detik.`,
          ],
          buttons: [
            settingsBadge,
            { label: L.radioImage, kind: 'radio' },
            { label: aspect, kind: 'radio' },
            generateBadge,
          ],
          prompt: asset.prompt,
          promptLabel: `Prompt ${asset.name}`,
          credits: 0,
          tips: isNextEpisode
            ? [
                'Gambar ini sudah ada dari part sebelumnya? Lewati langkah ini dan pakai gambar yang sama.',
                flowGuideData.commonTips.policyRejected,
              ]
            : [
                'Gratis. Kalau kurang pas, klik tombol panah lagi.',
                flowGuideData.commonTips.policyRejected,
              ],
        });
      }
    }
  }

  // 3. Video per adegan
  const hasCharacter = pack.assets.some((x) => x.id === 'character');
  const refList = wear
    ? `"${charAsset?.name ?? 'gambar memakai produk'}" dan ${productName}`
    : avatarPhoto
      ? `foto avatar dan ${productName}`
      : cinematic
    ? a.hasPhoto
      ? 'foto produk tadi'
      : 'gambar produk tadi'
    : hasCharacter
      ? marketing
        ? 'gambar karakter dan foto produk'
        : 'gambar karakter dan gambar referensi'
      : marketing
        ? 'foto produk tadi'
        : 'gambar referensi tadi';
  for (const sc of pack.scenes) {
    const n = sc.idx + 1;
    const isFrames = sc.chainFromPrev && sc.idx > 0;
    // Adegan produk try-on ke-k memakai gambar & foto produk ke-k.
    const k = sc.wearItem?.n ?? 1;
    const sceneRefs =
      k > 1
        ? `"${pack.assets.find((x) => x.id === `character-${k}`)?.name ?? `gambar memakai produk ${k}`}" dan ${
            pack.assets.find((x) => x.id === `product-${k}`)?.upload ? 'foto' : 'gambar'
          } produk ${k}`
        : refList;
    const substeps = isFrames
      ? [
          `Buka video Adegan ${n - 1}, geser ke paling akhir, lalu klik "Save frame".`,
          `Klik tombol pengaturan di kanan bawah kotak ketik. Pilih "${L.radioVideo}", "${L.radioFrames}", "${aspect}", lalu model "${model}".`,
          `Klik kotak "${L.frameStart}" di kiri kotak ketik, lalu pilih gambar yang tadi disimpan.`,
          copyPaste,
          'Tunggu 1–3 menit sampai videonya jadi.',
        ]
      : [
          `Klik tombol pengaturan di kanan bawah kotak ketik. Pilih "${L.radioVideo}", "${L.radioIngredients}", "${aspect}", lalu model "${model}".`,
          `Klik ${V.addIngredients}, lalu pilih ${sceneRefs}.`,
          copyPaste,
          'Tunggu 1–3 menit sampai videonya jadi.',
        ];
    const buttons: GuideStep['buttons'] = isFrames
      ? [
          settingsBadge,
          { label: L.radioVideo, kind: 'radio' },
          { label: L.radioFrames, kind: 'radio' },
          { label: L.frameStart, kind: 'button' },
          generateBadge,
        ]
      : [
          settingsBadge,
          { label: L.radioVideo, kind: 'radio' },
          { label: L.radioIngredients, kind: 'radio' },
          { label: model, kind: 'menu' },
          { label: '+', hint: 'kiri kotak ketik', kind: 'button' },
          generateBadge,
        ];

    steps.push({
      id: `step-scene-${sc.id}`,
      phase: 'scene',
      sceneIdx: sc.idx,
      title: sc.idx === 0 ? 'Buat Adegan 1 (Pembuka)' : `Buat Adegan ${n}: ${sc.label}`,
      instruction: sc.description,
      substeps,
      buttons,
      prompt: sc.prompt,
      promptLabel: `Prompt Video Adegan ${n}`,
      credits: sc.credits,
      tips: sc.tips,
    });
  }

  // 4. Unduh & gabungkan
  const finishing = ep
    ? `Tambahkan tulisan "Part ${ep.number}" di awal dan "Bersambung ke Part ${ep.number + 1}" di akhir.`
    : cinematic
      ? `Tambahkan tulisan manfaat (${a.advantages.slice(0, 3).join(', ') || 'keunggulan produk'}), logo, dan "${pack.cta}" di adegan terakhir.`
      : pack.cta
        ? `Tambahkan tulisan "${pack.cta}" di adegan terakhir.`
        : 'Tambahkan judul di adegan pertama kalau perlu.';
  steps.push({
    id: 'step-assemble-download',
    phase: 'rakit',
    title: 'Unduh & Gabungkan Video',
    instruction: 'Semua adegan sudah jadi. Tinggal unduh dan gabungkan.',
    substeps: [
      `Di setiap video, klik ${V.more}, pilih "${L.menuDownload}", lalu "${L.download720p}".`,
      'Gabungkan semua video sesuai urutan adegan di CapCut atau Canva.',
      finishing,
      'Posting dengan caption di bawah.',
    ],
    buttons: [
      { label: 'Titik tiga', hint: 'pojok video', kind: 'button' },
      { label: L.menuDownload, kind: 'menu' },
      { label: L.download720p, kind: 'menu' },
    ],
    prompt: `${pack.caption}\n\n${pack.hashtags.join(' ')}`,
    promptLabel: 'Caption & Hashtag Siap Posting',
    credits: 0,
    tips: [flowGuideData.commonTips.upscaleSlow, flowGuideData.commonTips.textInVideo],
  });

  return steps;
}

export function generateOfflinePack(template: Template, rawAnswers: Answers): Pack {
  const resolvedMode: ContentMode = rawAnswers.contentMode ?? template.mode ?? 'creator';
  const resolvedSelling: SellingStyle | undefined =
    resolvedMode === 'marketing'
      ? (rawAnswers.sellingStyle ?? template.sellingStyle ?? 'soft')
      : undefined;
  const a = normalizeAnswers({
    ...rawAnswers,
    contentMode: resolvedMode,
    sellingStyle: resolvedSelling,
    // Template try-on selalu "produk dipakai" (dirapikan bersama daftar produk haul).
    ...(template.tryOn ? { productUse: 'wear' as const } : {}),
  });
  if (!a.product) {
    throw new Error(
      resolvedMode === 'marketing'
        ? 'Nama produk/layanan wajib diisi.'
        : a.genre
          ? 'Tulis dulu ide ceritanya.'
          : 'Topik konten wajib diisi.'
    );
  }
  if (template.cast === 'person') {
    a.cast = 'person';
    if (a.voice === 'none') {
      a.voice = 'dialog';
    }
  }
  // Template try-on: produk selalu DIPAKAI orangnya (bukan dipegang), seperti konten OOTD affiliate.
  const tryOn = template.tryOn;
  if (tryOn) {
    a.cast = 'person';
    if (a.sellingStyle === 'sinematik') a.sellingStyle = 'soft';
    a.productUse = 'wear';
    if (!a.wearSlot || !WEAR_SLOTS[a.wearSlot]) a.wearSlot = 'atasan';
    if (tryOn !== 'haul') a.tryOnExtras = undefined;
  } else {
    a.tryOnExtras = undefined;
  }
  /** Produk yang dicoba, urut: produk utama lalu produk tambahan (haul). */
  const tryOnItems: TryOnItem[] = [
    { product: a.product, wearSlot: a.wearSlot ?? 'atasan', photoId: a.productPhotoId, note: a.advantages[0] },
    ...(a.tryOnExtras ?? []),
  ];
  const cinematic = isCinematicAnswers(a);

  const vStyle = VIDEO_STYLES[a.videoStyle || 'real-live'];
  const hookPreset = HOOK_STRATEGIES[a.hookStyle || 'rahasia-pov'];
  const vibe = VIBES[a.vibe];
  const model = MODELS[a.quality];
  const activeHookTitle =
    resolvedMode === 'marketing'
      ? resolvedSelling === 'soft'
        ? hookPreset.softSellingName
        : hookPreset.marketingName
      : hookPreset.name;

  let productLock =
    a.productLockCustom?.trim() ||
    (resolvedMode === 'marketing'
      ? `Hero Product / Service Lock: the promoted subject is "${a.product}" rendered consistently in ${vStyle.name} aesthetic; keep its geometry, colors, proportions, packaging/interface and design consistent in every shot`
      : `Core Topic & Visual Motif: every scene visually illustrates the topic "${a.product}" rendered consistently in ${vStyle.name} aesthetic; keep visual props, environment motifs, and world design coherent across all shots`);
  if (a.hasPhoto && !productLock.toLowerCase().includes('reference image')) {
    productLock += ', matching the attached visual reference image faithfully';
  }

  const bible: Bible = {
    contentMode: resolvedMode,
    sellingStyle: resolvedSelling,
    ...(a.genre ? { genre: a.genre } : {}),
    product: a.product,
    productLock,
    videoStyleName: vStyle.name,
    videoStyleLock: vStyle.mediumLock,
    hookStrategyName: activeHookTitle,
    styleName: vibe.name,
    style: vibe.style,
    lighting: vibe.lighting,
    palette: vibe.palette,
    setting: tryOn ? TRYON_SETTING : (a.genre && GENRES[a.genre].settingEn) || vibe.setting,
    music: (a.genre && a.music === 'sinematik' ? 'cinematic film score that follows the emotion of the scene' : MUSIC_EN[a.music]) ?? '',
    source: 'offline',
    ...(cinematic ? { commercialLock: buildCommercialLock(a.hasPhoto) } : resolveRealism(vStyle.id, template.id)),
    ...(!cinematic && resolvedMode === 'marketing' && a.hasPhoto
      ? { productPhotoLock: buildUgcProductPhotoLock() }
      : {}),
  };

  if (a.cast === 'person' && a.avatarSource === 'photo') {
    const male = a.avatarGender === 'male';
    bible.characterName = 'Karakter Utama';
    bible.avatarFromPhoto = true;
    bible.characterLock = `Main Character (the original character shown in the attached person reference photo: same face shape, hairstyle, skin tone, eyewear and body build as in that photo; a ${male ? 'young Indonesian man' : 'young Indonesian woman'}), ${vStyle.characterAdapterEn}`;
    bible.characterVoiceLock = male
      ? 'consistent clear natural male Indonesian voice timbre'
      : 'consistent clear natural female Indonesian voice timbre';
  } else if (isAutoCharacter(a)) {
    bible.characterName = 'Karakter Utama';
    bible.characterLock = `Main Character (an original fictional protagonist whose species, age and gender follow this story: "${limitWords(a.story || a.product, 30).replace(/"/g, "'")}"), simple distinctive outfit, ${vStyle.characterAdapterEn}`;
    bible.characterVoiceLock = 'consistent natural Indonesian voice timbre that fits the character';
  } else if (a.cast === 'person') {
    if (a.characterCustom?.trim()) {
      const built = buildCustomCharacterLock(a.characterCustom, vStyle);
      bible.characterName = 'Karakter Utama';
      bible.characterLock = built.lock;
      bible.characterVoiceLock = built.voiceLock;
    } else if (a.characterId && CHARACTERS[a.characterId]) {
      const preset = CHARACTERS[a.characterId];
      // Haul: baju bawaan dibuang bila salah satu produk yang dicoba adalah pakaian utama.
      const stripSlot = tryOnItems.map((it) => it.wearSlot).find((s) => OUTFIT_SLOTS.includes(s)) ?? a.wearSlot;
      const presetLock = isWearAnswers(a) && stripSlot ? stripOutfitFromLock(preset.lock, stripSlot) : preset.lock;
      bible.characterName = preset.name;
      bible.characterLock = `${presetLock}, ${vStyle.characterAdapterEn}`;
      bible.characterVoiceLock = preset.voiceLock;
    } else {
      bible.characterName = CHARACTERS.sinta.name;
      bible.characterLock = `${CHARACTERS.sinta.lock}, ${vStyle.characterAdapterEn}`;
      bible.characterVoiceLock = CHARACTERS.sinta.voiceLock;
    }
  }

  const wear = isWearAnswers(a) && Boolean(bible.characterLock);
  if (wear) {
    bible.wearLock = buildWearLock(a.product, a.wearSlot!);
    delete bible.productPhotoLock;
  }

  // ---------- Video berseri: kunci dunia cerita & arah episode ----------
  const isSeries = a.seriesMode === 'series';
  const episodeNumber = isSeries ? (a.episodeNumber ?? 1) : undefined;
  const seriesTitle = isSeries ? a.seriesTitle || a.product : '';
  const isContinuation = Boolean(episodeNumber && episodeNumber > 1);
  const prevRecap = isContinuation ? a.previousEpisodes?.[a.previousEpisodes.length - 1] : undefined;
  const episodeGoal = isSeries ? a.episodeGoal?.trim() || '' : '';

  if (isSeries && a.continuity) {
    const c = a.continuity;
    bible.productLock = c.productLock || bible.productLock;
    bible.setting = c.setting || bible.setting;
    bible.lighting = c.lighting || bible.lighting;
    bible.palette = c.palette || bible.palette;
    bible.style = c.style || bible.style;
    if (c.characterLock) {
      bible.characterName = c.characterName || bible.characterName;
      bible.characterLock = c.characterLock;
      bible.characterVoiceLock = c.characterVoiceLock || bible.characterVoiceLock;
    }
  }
  if (isSeries) {
    bible.seriesLock = isContinuation
      ? `SERIES CONTINUITY (Episode ${episodeNumber} of the ongoing series "${seriesTitle}"): the exact same established world, location layout, props, wardrobe, time-of-day, lighting and color grade as the earlier episodes; the story moves forward from where it left off and never restarts or re-introduces the character`
      : `SERIES CONTINUITY (Episode 1 of the series "${seriesTitle}"): clearly establish the character, location layout, wardrobe, props and lighting so every later episode can continue in the identical world`;
  }

  const advId = joinId(a.advantages);
  const advEn = translateAdvantages(a.advantages);
  const adv1 = a.advantages[0]?.trim().toLowerCase() || 'menarik buat dibahas';
  // Actions name the character only; the full appearance is written once in the CONSISTENT CHARACTER
  // block. Repeating a detailed face description makes prompts long and trips Flow's people filter.
  const charRef = bible.characterLock
    ? bible.characterName && bible.characterName !== 'Karakter Utama'
      ? bible.characterName
      : 'the main character'
    : 'the creator';
  const charId = bible.characterName || 'Kreator';

  const replacements: Record<string, string> = {
    '{product}': a.product,
    '{advantages}': advId,
    '{advantages_en}': advEn,
    '{adv1}': adv1,
    '{adv_all}': advId,
    '{cta}': a.cta.replace(/[.!]+$/, ''),
    '{setting_id}': tryOn ? 'kamar dengan cermin besar' : vibe.settingId,
    '{setting}': bible.setting,
    '{vibe_id}': vibe.name.toLowerCase(),
    '{surface}': vibe.surface,
    '{character}': charRef,
    '{character_id}': charId,
    '{detail}': a.story?.trim()
      ? `"${a.story.trim().replace(/[.!]+$/, '')}"`
      : 'its signature ingredients, materials or components',
    '{detail_id}': a.story?.trim() ? a.story.trim().replace(/[.!]+$/, '') : 'bahan dan detail pilihannya',
  };

  const plan = getPlanForDuration(template, a.durationS);
  const assetIds = bible.characterLock ? ['product', 'character'] : ['product'];
  const scenes: Scene[] = [];

  // Try-On Haul: susunan adegan mengikuti jumlah produk (pembuka = produk 1, satu adegan per produk berikutnya,
  // penutup memakai produk terakhir), bukan pilihan durasi.
  const isHaul = tryOn === 'haul';
  const planRoles = isHaul
    ? ['haul_hook', ...(tryOnItems.length > 1 ? tryOnItems.slice(1) : tryOnItems).map(() => 'haul_try'), 'haul_cta']
    : rotateMiddleRoles(template, plan.roles, episodeNumber);
  const planDurations = isHaul ? planRoles.map((_, i) => (i === planRoles.length - 1 ? 5 : 6)) : plan.durations;
  // Video Bebas: ide pengguna dibagi urut ke tiap adegan.
  const beats =
    template.id === FREE_TEMPLATE_ID
      ? splitIdea(isContinuation ? episodeGoal : a.story?.trim() || a.product, planRoles.length)
      : [];
  planRoles.forEach((roleName, i) => {
    const r = getTemplateRole(template, roleName);
    if (!r) return;
    const beat = beats[i] || '';
    const durationS = planDurations[i] ?? 5;
    const isOpeningHook = i === 0;
    const itemNo = !isHaul ? 1 : i === planRoles.length - 1 ? tryOnItems.length : Math.min(i + 1, tryOnItems.length);
    const item = tryOnItems[itemNo - 1];
    const rep = isHaul
      ? { ...replacements, ...haulReplacements(item, itemNo, tryOnItems.length) }
      : beats.length
        ? {
            '{beat_id}': beat || 'Kelanjutan momen sebelumnya, diceritakan lewat gambar dan ekspresi.',
            '{beat}': stripTrailingPunct(beat) || 'the previous moment continues, told through looks and small actions',
            '{beat_subject}': bible.characterLock ? charRef : 'the story moment',
            ...replacements,
          }
        : replacements;

    // Scene 1 uses our High-Converting Scroll-Stopper Hook Architecture!
    // Iklan sinematik memakai framing produk dari template; jurusnya diterjemahkan ke gerak & cahaya.
    // Try-on memakai pembuka OOTD dari template-nya sendiri (mirror selfie), bukan jurus hook umum.
    const ownOpening = Boolean(tryOn || template.ownHook);
    const useHookFraming = isOpeningHook && !cinematic && !ownOpening;
    const hookOpening = isOpeningHook && !ownOpening;
    let shot = useHookFraming ? hookPreset.shotOverride : applyPlaceholders(r.shot, rep);
    let camera = useHookFraming
      ? applyPlaceholders(hookPreset.cameraOverride, replacements)
      : applyPlaceholders(r.camera, rep);
    let cameraId = useHookFraming ? hookPreset.cameraIdOverride : applyPlaceholders(r.cameraId, rep);
    let sfx = useHookFraming ? hookPreset.sfxOverride : r.sfx;
    let description = hookOpening
      ? `[Hook: ${activeHookTitle}] ${applyPlaceholders(hookPreset.descHookId, replacements)}`
      : applyPlaceholders(r.descId, rep);

    const hookVisual = cinematic
      ? CINEMATIC_PRODUCT_HOOKS[hookPreset.id]
      : applyPlaceholders(hookPreset.visualHookEn, replacements);
    const roleAction = wear ? toWearAction(r.action, item.wearSlot) : r.action;
    let actionEn = hookOpening
      ? `${hookVisual}. Context: ${applyPlaceholders(roleAction, replacements)}`
      : applyPlaceholders(roleAction, rep);

    const isClosing = i === planRoles.length - 1 && planRoles.length > 1;

    if (!cinematic && !beats.length && !isOpeningHook && i < planRoles.length - 1 && a.story?.trim()) {
      actionEn += ` (narrative context: "${a.story.trim()}")`;
    }
    if (!isOpeningHook && !isClosing && episodeGoal) {
      actionEn += ` (this episode's story beat: "${episodeGoal}")`;
    }

    if (isOpeningHook && isContinuation) {
      const endState = prevRecap?.endStateEn
        ? ` (${limitWords(prevRecap.endStateEn, 40)})`
        : '';
      actionEn = `Cold open that continues directly from the final moment of the previous episode${endState}, same location and wardrobe, no re-introduction. ${applyPlaceholders(hookPreset.visualHookEn, replacements)}. Context: ${applyPlaceholders(r.action, replacements)}`;
      if (episodeGoal) actionEn += ` (new story beat for this episode: "${episodeGoal}")`;
      description = `[Lanjutan Part ${episodeNumber! - 1}] Membuka langsung dari akhir episode sebelumnya, lalu ${
        episodeGoal ? `masuk ke kejadian baru: ${stripTrailingPunct(episodeGoal)}.` : 'cerita bergerak maju.'
      }`;
    }
    if (isClosing && isSeries) {
      actionEn += `, then a sudden unresolved twist, discovery or interruption appears and the character reacts with genuine surprise toward it, ending on an open cliffhanger`;
      description += ` Ditutup cliffhanger yang menggantung menuju Part ${episodeNumber! + 1}.`;
    }

    let dialogue: string | undefined;
    if (beats.length && a.voice !== 'none' && !(isOpeningHook && isContinuation)) {
      // Tanpa AI penulis naskah: kalimat dari ide pengguna dipakai apa adanya, adegan tanpa kalimat dibiarkan hening.
      const line = isOpeningHook && a.customHookLine?.trim() ? a.customHookLine.trim() : clipWords(beat, 24);
      dialogue = (isClosing && a.cta ? `${line} ${a.cta}`.trim() : line) || undefined;
    } else if (a.voice !== 'none') {
      if (isOpeningHook && ownOpening && !isContinuation) {
        dialogue = a.customHookLine?.trim() || applyPlaceholders(r.dialogue || '', rep);
      } else if (isOpeningHook) {
        const hookLineTemplate =
          resolvedMode === 'marketing'
            ? resolvedSelling === 'soft'
              ? hookPreset.spokenHookSoftId
              : hookPreset.spokenHookMarketingId
            : hookPreset.spokenHookId;
        dialogue = a.customHookLine?.trim() || applyPlaceholders(hookLineTemplate, replacements);
        if (isContinuation) {
          const keepNames = [bible.characterName, a.product];
          const prevGoal = prevRecap?.goalId?.trim();
          const recap = prevGoal
            ? `Buat yang ketinggalan, di part ${episodeNumber! - 1} ${lowerFirst(clipWords(prevGoal, 12), keepNames)}.`
            : `Lanjut dari part ${episodeNumber! - 1} kemarin ya.`;
          const next = a.customHookLine?.trim()
            ? a.customHookLine.trim()
            : episodeGoal
              ? `Nah sekarang, ${lowerFirst(clipWords(episodeGoal, 14), keepNames)}.`
              : 'Dan ternyata yang terjadi selanjutnya bikin aku kaget banget.';
          dialogue = `${recap} ${next}`;
        }
      } else if (r.dialogue) {
        dialogue = applyPlaceholders(r.dialogue, rep);
      } else {
        dialogue = defaultNarration(r.role, a, advId, resolvedMode);
      }
      if (isClosing && isSeries && dialogue) {
        // Keep the episode's own payoff only when it is a complete short sentence, then a cliffhanger.
        const payoff = firstSentence(dialogue);
        const tease = `Lanjut di part ${episodeNumber! + 1} ya!`;
        dialogue =
          wordCount(payoff) <= 11
            ? `${payoff} Tapi tunggu, ada satu hal yang bikin aku kaget banget. ${tease}`
            : `Tapi tunggu dulu, barusan ada kejadian yang bikin aku kaget banget dan ini penting. ${tease}`;
      }
    }

    // Cerita tanpa ajakan: buang sisa tanda baca dari kalimat template yang biasanya ditutup ajakan.
    if (a.genre && !a.cta && dialogue) dialogue = dialogue.replace(/([.!?])\s*!/g, '$1').trim() || undefined;

    // Naskah per adegan dari pengguna menang atas naskah otomatis (termasuk hook & cliffhanger).
    const userScript = a.sceneScripts?.[i];
    if (userScript?.mode === 'mute') {
      dialogue = undefined;
    } else if (userScript?.mode === 'custom' && userScript.text && a.voice !== 'none') {
      dialogue = userScript.text;
    }

    const chainFromPrev = Boolean(a.seamlessChain && scenes.length > 0);
    const scBase: Scene = {
      id: `sc-${scenes.length + 1}`,
      idx: scenes.length,
      role: r.role,
      label: hookOpening
        ? `Hook (${activeHookTitle})`
        : isHaul && roleName === 'haul_try'
          ? `Outfit ${itemNo}: ${item.product}`
          : r.label,
      art: r.art || template.art,
      description,
      actionEn,
      prompt: '',
      dialogue,
      shot,
      camera,
      cameraId,
      durationS,
      mode: chainFromPrev ? 'frames' : 'ingredients',
      chainFromPrev,
      assets: itemNo === 1 ? assetIds : [`product-${itemNo}`, `character-${itemNo}`],
      credits: model.credits,
      tips: [],
      sfx,
      ...(a.genre && a.otherCharacters ? { others: a.otherCharacters } : {}),
      ...(isHaul ? { wearItem: { product: item.product, slot: item.wearSlot, n: itemNo } } : {}),
    };

    scBase.tips = buildSceneTips(scBase, a);
    scenes.push(scBase);
  });

  if (scenes.length === 0) {
    throw new Error('Template belum memiliki susunan scene untuk durasi ini.');
  }

  for (let i = 0; i < scenes.length; i++) {
    const sc = scenes[i];
    sc.prompt = buildSceneVideoPrompt(bible, sc, sc.actionEn, a.voice, {
      sceneIdx: i,
      totalScenes: scenes.length,
      prevLabel: i > 0 ? scenes[i - 1].label : undefined,
      nextLabel: i < scenes.length - 1 ? scenes[i + 1].label : undefined,
      episodeNumber,
    });
  }

  const assets = buildAssets(bible, a, vibe, vStyle);
  const settings: PackSettings = {
    aspect: a.aspect,
    model: model.label,
    modelNote: model.note,
    imageModel: 'Nano Banana',
    creditsScene: model.credits,
    creditsTotal: model.credits * scenes.length,
    durationS: a.durationS,
    clipSeconds: model.clipS,
  };

  const built = buildCaption(a, advId, resolvedMode);
  let caption = built.caption;
  let hashtags = built.hashtags;
  const modeLabel =
    resolvedMode === 'marketing'
      ? resolvedSelling === 'sinematik'
        ? 'Iklan Sinematik'
        : resolvedSelling === 'hard'
          ? 'Hard Selling'
          : 'Soft Selling'
      : a.genre
        ? GENRES[a.genre].name
        : 'Konten Kreator';
  const durationLabel = a.durationS === 60 ? '1 menit' : `±${a.durationS} dtk`;
  const seriesLabel = isSeries ? `Seri Part ${episodeNumber} · ` : '';
  const summary = `${seriesLabel}${modeLabel} · ${scenes.length} klip · ${durationLabel} · ${a.aspect} · ${vStyle.name}.`;

  let episode: Pack['episode'];
  if (isSeries && episodeNumber) {
    const first = scenes[0];
    const last = scenes[scenes.length - 1];
    const cleanDesc = (s: string) => s.replace(/^\[[^\]]*\]\s*/, '').trim();
    episode = {
      seriesTitle,
      number: episodeNumber,
      previouslyId: isContinuation ? firstSentence(first.dialogue || first.description) : '',
      cliffhangerId: last.dialogue || cleanDesc(last.description),
      summaryId: limitWords(
        episodeGoal
          ? `Part ${episodeNumber}: ${stripTrailingPunct(episodeGoal)}.`
          : `Part ${episodeNumber}: ${cleanDesc(first.description)}`,
        40
      ),
      endStateEn: describeEndState(last.actionEn, bible),
    };
    caption = `Part ${episodeNumber} · ${seriesTitle} — ${caption} Lanjut ke part ${episodeNumber + 1}, follow biar nggak ketinggalan!`;
    hashtags = [...hashtags.slice(0, 3), `#part${episodeNumber}`, '#bersambung'];
  }

  const basePack: Omit<Pack, 'steps' | 'guideUpdatedAt'> = {
    title: isSeries ? `${seriesTitle} · Part ${episodeNumber}` : a.product,
    summary,
    bible,
    settings,
    assets,
    scenes,
    cta: a.cta,
    caption,
    hashtags,
    episode,
  };

  return {
    ...basePack,
    steps: buildFlowSteps(basePack, a),
    guideUpdatedAt: flowGuideData.updatedAt,
  };
}

const itemNo = (id: string) => Number(/-(\d+)$/.exec(id)?.[1] ?? 1);

/** Prompt gambar "karakter memakai produk ke-n" untuk aset 'character-n' (Try-On Haul); selain itu null. */
function tryOnLookPrompt(
  assetId: string,
  characterLock: string,
  answers: Answers,
  vStyle: VideoStylePreset,
  palette: string,
  fromAvatarPhoto?: boolean
): string | null {
  if (!/^character-\d+$/.test(assetId)) return null;
  const item = answers.tryOnExtras?.[itemNo(assetId) - 2];
  if (!item) return null;
  return buildCharacterAssetPrompt(characterLock, vStyle, palette, {
    wear: { product: item.product, slot: item.wearSlot },
    fromAvatarPhoto,
  });
}

export function recalculatePack(pack: Pack, answers: Answers): Pack {
  const model = MODELS[answers.quality] ?? MODELS.seimbang;
  const vStyle = VIDEO_STYLES[answers.videoStyle || 'real-live'];
  const vibe = VIBES[answers.vibe] ?? VIBES.minimalis;

  const updatedAssets = pack.assets.map((asset) => {
    if (asset.id === 'character' && pack.bible.characterLock && !asset.upload) {
      return {
        ...asset,
        prompt: buildCharacterAssetPrompt(pack.bible.characterLock, vStyle, vibe.palette, {
          wear: pack.bible.wearLock && answers.wearSlot ? { product: pack.bible.product, slot: answers.wearSlot } : undefined,
          fromAvatarPhoto: pack.bible.avatarFromPhoto,
        }),
      };
    }
    if (pack.bible.characterLock && !asset.upload) {
      const look = tryOnLookPrompt(asset.id, pack.bible.characterLock, answers, vStyle, vibe.palette, pack.bible.avatarFromPhoto);
      if (look) return { ...asset, prompt: look };
    }
    return asset;
  });

  const normalizedScenes = pack.scenes.map((sc, idx) => {
    const chainFromPrev = idx === 0 ? false : sc.chainFromPrev;
    const mode: Scene['mode'] = chainFromPrev ? 'frames' : 'ingredients';
    const updated: Scene = {
      ...sc,
      idx,
      chainFromPrev,
      mode,
      credits: model.credits,
    };
    updated.prompt = buildSceneVideoPrompt(pack.bible, updated, updated.actionEn, answers.voice, {
      sceneIdx: idx,
      totalScenes: pack.scenes.length,
      prevLabel: idx > 0 ? pack.scenes[idx - 1].label : undefined,
      nextLabel: idx < pack.scenes.length - 1 ? pack.scenes[idx + 1].label : undefined,
      episodeNumber: pack.episode?.number,
    });
    updated.tips = buildSceneTips(updated, answers);
    return updated;
  });

  const totalDuration = normalizedScenes.reduce((acc, s) => acc + s.durationS, 0);
  const settings: PackSettings = {
    ...pack.settings,
    aspect: answers.aspect,
    model: model.label,
    modelNote: model.note,
    creditsScene: model.credits,
    creditsTotal: model.credits * normalizedScenes.length,
    durationS: totalDuration,
  };

  const durationLabel = totalDuration === 60 ? '1 menit' : `±${totalDuration} dtk`;
  const seriesLabel = pack.episode ? `Seri Part ${pack.episode.number} · ` : '';
  const summary = `${seriesLabel}${normalizedScenes.length} klip · ${durationLabel} · ${settings.aspect} · ${pack.bible.videoStyleName}.`;

  // Keep the episode hand-off in sync when the last scene is edited, deleted or added.
  const lastScene = normalizedScenes[normalizedScenes.length - 1];
  const episode: Pack['episode'] =
    pack.episode && lastScene
      ? {
          ...pack.episode,
          cliffhangerId:
            lastScene.dialogue || lastScene.description.replace(/^\[[^\]]*\]\s*/, '').trim(),
          endStateEn: describeEndState(lastScene.actionEn, pack.bible),
        }
      : pack.episode;

  const basePack: Omit<Pack, 'steps' | 'guideUpdatedAt'> = {
    ...pack,
    assets: updatedAssets,
    summary,
    settings,
    scenes: normalizedScenes,
    episode,
  };

  return {
    ...basePack,
    steps: buildFlowSteps(basePack, answers),
    guideUpdatedAt: flowGuideData.updatedAt,
  };
}

/**
 * Answers for the next episode of a series: same template, style, character and world (locked from
 * the finished episode's bible), episode number + 1, and the story so far for the cold-open recap.
 */
export function buildNextEpisodeAnswers(answers: Answers, pack: Pack, episodeGoal = ''): Answers {
  const current = pack.episode?.number ?? answers.episodeNumber ?? 1;
  const recap: EpisodeRecap = {
    number: current,
    title: pack.title,
    goalId: answers.episodeGoal?.trim() || undefined,
    summaryId: pack.episode?.summaryId || pack.scenes.map((s) => s.description).join(' ').slice(0, 280),
    cliffhangerId: pack.episode?.cliffhangerId || '',
    endStateEn:
      pack.episode?.endStateEn ||
      describeEndState(pack.scenes[pack.scenes.length - 1]?.actionEn || '', pack.bible),
  };
  const b = pack.bible;
  return {
    ...answers,
    seriesMode: 'series',
    seriesTitle: pack.episode?.seriesTitle || answers.seriesTitle || answers.product,
    episodeNumber: current + 1,
    episodeGoal: episodeGoal.trim(),
    customHookLine: '',
    previousEpisodes: [...(answers.previousEpisodes || []), recap].slice(-MAX_RECAPS),
    continuity: {
      characterName: b.characterName,
      characterLock: b.characterLock,
      characterVoiceLock: b.characterVoiceLock,
      productLock: b.productLock,
      setting: b.setting,
      lighting: b.lighting,
      palette: b.palette,
      style: b.style,
    },
  };
}

export type CharacterSwapSelection =
  | { mode: 'preset'; presetId: string }
  | { mode: 'library'; id: string; name: string; lockText: string }
  | { mode: 'custom'; name: string; customTraits: string }
  | { mode: 'none' };

function detectGenderFromLock(text: string): 'female' | 'male' {
  if (/\b(woman|female|girl|hijab|she|her|perempuan|wanita|cewek|ibu)\b/i.test(text)) {
    return 'female';
  }
  return 'male';
}

function escapeRegExpStr(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function rewriteCharacterMentions(
  text: string,
  oldName: string | undefined,
  newName: string,
  oldGender: 'female' | 'male' | null,
  newGender: 'female' | 'male'
): string {
  if (!text) return text;
  let out = text;

  if (oldName && oldName.trim() && oldName !== 'Karakter Utama') {
    const escapedOld = escapeRegExpStr(oldName.trim());
    out = out.replace(new RegExp(`\\b${escapedOld}'s\\b`, 'g'), `${newName}'s`);
    out = out.replace(new RegExp(`\\b${escapedOld}\\b`, 'g'), newName);
  }

  if (oldGender && oldGender !== newGender) {
    if (oldGender === 'female' && newGender === 'male') {
      out = out
        .replace(/\bShe\b/g, 'He')
        .replace(/\bshe\b/g, 'he')
        .replace(/\bHerself\b/g, 'Himself')
        .replace(/\bherself\b/g, 'himself')
        // Object pronouns after common prepositions/verbs -> him
        .replace(
          /\b(behind|around|toward|towards|beside|near|with|follows|following|passes|around|at|to|for)\s+her\b/gi,
          (_, prep: string) => `${prep} him`
        )
        // Remaining "her" in visual descriptions are possessives (her face, her outfit, her left wrist) -> his
        .replace(/\bHer\b/g, 'His')
        .replace(/\bher\b/g, 'his');
    } else if (oldGender === 'male' && newGender === 'female') {
      out = out
        .replace(/\bHe\b/g, 'She')
        .replace(/\bhe\b/g, 'she')
        .replace(/\bHimself\b/g, 'Herself')
        .replace(/\bhimself\b/g, 'herself')
        .replace(/\bHis\b/g, 'Her')
        .replace(/\bhis\b/g, 'her')
        .replace(/\bHim\b/g, 'Her')
        .replace(/\bhim\b/g, 'her');
    }
  }

  return out;
}

export function swapPackCharacter(
  pack: Pack,
  answers: Answers,
  selection: CharacterSwapSelection
): { pack: Pack; answers: Answers } {
  const vStyle = VIDEO_STYLES[answers.videoStyle || 'real-live'];
  const vibe = VIBES[answers.vibe] ?? VIBES.minimalis;

  const oldName = pack.bible.characterName;
  const hadCharacter = Boolean(pack.bible.characterLock);
  const oldGender: 'female' | 'male' | null = hadCharacter
    ? detectGenderFromLock(`${pack.bible.characterLock} ${pack.bible.characterVoiceLock || ''}`)
    : null;

  if (selection.mode === 'none') {
    const nextAnswers: Answers = {
      ...answers,
      cast: 'product',
      characterId: undefined,
      characterCustom: '',
      voice: answers.voice === 'dialog' ? 'narasi' : answers.voice,
    };
    const nextBible: Bible = {
      ...pack.bible,
      characterName: '',
      characterLock: '',
      characterVoiceLock: '',
      avatarFromPhoto: undefined,
      wearLock: undefined,
    };
    const nextAssets = pack.assets.filter((a) => a.id !== 'character');
    const nextScenes = pack.scenes.map((sc) => {
      let cleanAction = sc.actionEn;
      if (oldName && oldName.trim()) {
        const escapedOld = escapeRegExpStr(oldName.trim());
        cleanAction = cleanAction.replace(new RegExp(`\\b${escapedOld}\\b`, 'g'), 'the presenter');
      }
      return { ...sc, actionEn: cleanAction };
    });
    const nextPack = recalculatePack(
      { ...pack, bible: nextBible, assets: nextAssets, scenes: nextScenes },
      nextAnswers
    );
    return { pack: nextPack, answers: nextAnswers };
  }

  let newName = 'Karakter Utama';
  let newLock = '';
  let newVoiceLock = 'consistent natural Indonesian voice timbre';
  let nextCharId: string | undefined = answers.characterId;
  let nextCharCustom = answers.characterCustom || '';

  if (selection.mode === 'preset') {
    const preset = CHARACTERS[selection.presetId] ?? CHARACTERS.sinta;
    newName = preset.name;
    const presetLock =
      pack.bible.wearLock && answers.wearSlot ? stripOutfitFromLock(preset.lock, answers.wearSlot) : preset.lock;
    newLock = `${presetLock}, ${vStyle.characterAdapterEn}`;
    newVoiceLock = preset.voiceLock;
    nextCharId = preset.id;
    nextCharCustom = '';
  } else if (selection.mode === 'library') {
    newName = selection.name.trim() || 'Karakter Pustaka';
    const raw = selection.lockText.trim();
    newLock = raw.includes(vStyle.characterAdapterEn)
      ? raw
      : `${raw}, ${vStyle.characterAdapterEn}`;
    const g = detectGenderFromLock(raw);
    newVoiceLock =
      g === 'female'
        ? 'consistent warm friendly female Indonesian voice timbre'
        : 'consistent clear natural male Indonesian voice timbre';
    nextCharId = selection.id;
    nextCharCustom = raw;
  } else {
    newName = selection.name.trim() || 'Karakter Utama';
    const raw = selection.customTraits.trim();
    const isAlreadyDetailedEn =
      raw.length > 90 && /\b(wearing|hair|face|eyes)\b/i.test(raw);
    if (isAlreadyDetailedEn) {
      newLock = raw;
      const g = detectGenderFromLock(raw);
      newVoiceLock =
        g === 'female'
          ? 'consistent warm friendly female Indonesian voice timbre'
          : 'consistent clear natural male Indonesian voice timbre';
    } else {
      const built = buildCustomCharacterLock(
        raw.toLowerCase().includes(newName.toLowerCase()) ? raw : `${newName}, ${raw}`,
        vStyle
      );
      newLock = built.lock;
      newVoiceLock = built.voiceLock;
    }
    nextCharId = 'custom';
    nextCharCustom = raw;
  }

  const newGender = detectGenderFromLock(`${newLock} ${newVoiceLock}`);

  const updatedLighting = rewriteCharacterMentions(
    pack.bible.lighting,
    oldName,
    newName,
    oldGender,
    newGender
  );

  const nextBible: Bible = {
    ...pack.bible,
    lighting: updatedLighting,
    characterName: newName,
    characterLock: newLock,
    characterVoiceLock: newVoiceLock,
    avatarFromPhoto: undefined,
  };

  const wearOpt =
    nextBible.wearLock && answers.wearSlot ? { product: nextBible.product, slot: answers.wearSlot } : undefined;
  const charAsset: Asset = {
    id: 'character',
    name: wearOpt ? `Gambar ${newName} Memakai Produk` : `Gambar Karakter ${newName}`,
    upload: false,
    purpose: wearOpt
      ? `Satu gambar ${newName} yang sudah memakai ${nextBible.product}. Dipakai di semua adegan supaya warna, potongan, dan motifnya sama.`
      : `Gambar ini jadi acuan ${newName} supaya penampilan dan bajunya sama di semua adegan.`,
    prompt: buildCharacterAssetPrompt(newLock, vStyle, vibe.palette, { wear: wearOpt }),
  };

  const hasCharAsset = pack.assets.some((a) => a.id === 'character');
  const nextAssets = (hasCharAsset ? pack.assets.map((a) => (a.id === 'character' ? charAsset : a)) : [charAsset, ...pack.assets]).map(
    (a) => {
      // Try-On Haul: gambar look produk ke-2 dst. ikut memakai karakter baru.
      const look = tryOnLookPrompt(a.id, newLock, answers, vStyle, vibe.palette, false);
      return look ? { ...a, prompt: look, name: `Gambar ${newName} Memakai Produk ${itemNo(a.id)}` } : a;
    }
  );

  const nextScenes = pack.scenes.map((sc) => {
    if (!hadCharacter) {
      // Project originally had no character -> inject newName seamlessly while keeping exact scene action & setting!
      const injectedAction = cleanSingleLinePrompt(
        `${newName}, wearing ${newGender === 'female' ? 'her' : 'his'} exact locked outfit, appears naturally in the scene with expressive engagement while ${sc.actionEn.charAt(0).toLowerCase()}${sc.actionEn.slice(1)}`
      );
      return {
        ...sc,
        description: `${newName} hadir membawakan adegan: ${sc.description}`,
        actionEn: injectedAction,
      };
    }

    return {
      ...sc,
      description: rewriteCharacterMentions(sc.description, oldName, newName, oldGender, newGender),
      shot: rewriteCharacterMentions(sc.shot, oldName, newName, oldGender, newGender),
      camera: rewriteCharacterMentions(sc.camera, oldName, newName, oldGender, newGender),
      actionEn: rewriteCharacterMentions(sc.actionEn, oldName, newName, oldGender, newGender),
    };
  });

  const nextAnswers: Answers = {
    ...answers,
    cast: 'person',
    avatarSource: nextCharId === 'custom' ? 'custom' : 'preset',
    characterId: nextCharId,
    characterCustom: nextCharCustom,
    voice: answers.voice === 'none' ? 'dialog' : answers.voice,
  };

  const nextPack = recalculatePack(
    { ...pack, bible: nextBible, assets: nextAssets, scenes: nextScenes },
    nextAnswers
  );

  return { pack: nextPack, answers: nextAnswers };
}

const VARIATION_ANGLES = [
  {
    shot: 'dynamic 45-degree close-up, 50mm prime lens, shallow depth of field',
    nuance: 'subtle light reflection glides across the hero surface with crisp tactile clarity',
  },
  {
    shot: 'low-angle hero framing, 35mm lens, clean foreground depth',
    nuance: 'confident commercial framing emphasizing stature, proportions, and clean silhouette',
  },
  {
    shot: 'intimate macro-medium framing, 85mm lens, creamy bokeh background',
    nuance: 'focused attention on fine craftsmanship, authentic texture, and inviting atmosphere',
  },
  {
    shot: 'overhead tabletop perspective, 50mm lens, balanced geometric composition',
    nuance: 'curated props arranged cleanly around the hero product without clutter',
  },
];

export function createOfflineSceneVariation(
  scene: Scene,
  bible: Bible,
  answers: Answers,
  seed: number,
  pacingCtx?: ScenePacingContext
): Scene {
  const v = VARIATION_ANGLES[Math.abs(seed) % VARIATION_ANGLES.length];
  const baseVariation = scene.actionEn.split(' [angle variation:')[0];
  const nextAction = `${baseVariation} [angle variation: ${v.nuance}]`;
  const updated: Scene = {
    ...scene,
    shot: v.shot,
    actionEn: nextAction,
  };
  updated.prompt = buildSceneVideoPrompt(bible, updated, updated.actionEn, answers.voice, pacingCtx);
  return updated;
}

export function exportPackAsText(pack: Pack): string {
  const lines: string[] = [
    `PAKET PROMPT UGC MARKETING — ${pack.title.toUpperCase()}`,
    `${pack.summary}`,
    `Gaya Visual: ${pack.bible.videoStyleName} | Strategi Hook: ${pack.bible.hookStrategyName}`,
    `Diperbarui untuk UI Google Flow: ${pack.guideUpdatedAt}`,
    '============================================================',
    '',
    '1. PENGATURAN GOOGLE FLOW',
    `- URL: ${flowGuideData.flowUrl}`,
    `- Rasio: ${pack.settings.aspect}`,
    `- Model Video: ${pack.settings.model} (${pack.settings.creditsScene} credit/klip)`,
    `- Model Gambar Patokan: ${pack.settings.imageModel} (0 credit)`,
    `- Total Estimasi: ${pack.settings.creditsTotal} credit`,
    '',
    '2. GAMBAR PATOKAN KONSISTENSI (INGREDIENTS)',
  ];

  for (const asset of pack.assets) {
    lines.push(`- ${asset.name}: ${asset.purpose}`);
    if (!asset.upload) {
      lines.push(`  Prompt Gambar: ${asset.prompt}`);
    } else {
      lines.push('  Tindakan: Unggah foto produk asli melalui menu "+" -> Upload di Google Flow.');
    }
    lines.push('');
  }

  lines.push('3. PROMPT VIDEO PER ADEGAN');
  for (const sc of pack.scenes) {
    lines.push(
      `[Adegan ${sc.idx + 1} · ${sc.label} · ${sc.durationS} dtk · Kamera: ${sc.cameraId} · Mode: ${sc.mode === 'frames' ? 'Frames (Sambung Mulus)' : 'Ingredients'}]`
    );
    lines.push(`Alur: ${sc.description}`);
    if (sc.dialogue) {
      lines.push(`Dialog/Narasi: "${sc.dialogue}"`);
    }
    lines.push(`Prompt Flow:`);
    lines.push(sc.prompt);
    lines.push('');
  }

  lines.push('4. CAPTION & HASHTAG');
  lines.push(pack.caption);
  lines.push(pack.hashtags.join(' '));
  lines.push('');
  if (pack.cta) lines.push(`Teks Penutup di Video: ${pack.cta}`);

  return lines.join('\n');
}

export function exportPackAsMarkdown(pack: Pack): string {
  const lines: string[] = [
    `# Paket Prompt Video Jualan — ${pack.title}`,
    '',
    `> ${pack.summary}`,
    '',
    '## Pengaturan Google Flow',
    `- **URL**: ${flowGuideData.flowUrl}`,
    `- **Gaya Visual**: ${pack.bible.videoStyleName}`,
    `- **Jurus Hook Pembuka**: ${pack.bible.hookStrategyName}`,
    `- **Rasio**: \`${pack.settings.aspect}\``,
    `- **Model Video**: \`${pack.settings.model}\` (±${pack.settings.creditsScene} credit/klip)`,
    `- **Estimasi Total**: **${pack.settings.creditsTotal} credit**`,
    '',
    '## Gambar Patokan Konsistensi (Ingredients)',
  ];

  for (const asset of pack.assets) {
    lines.push(`### ${asset.name}`);
    lines.push(asset.purpose);
    if (!asset.upload) {
      lines.push('```text');
      lines.push(asset.prompt);
      lines.push('```');
    }
    lines.push('');
  }

  lines.push('## Prompt Video per Adegan');
  for (const sc of pack.scenes) {
    lines.push(
      `### Adegan ${sc.idx + 1}: ${sc.label} (${sc.durationS} dtk · ${sc.cameraId} · ${sc.mode === 'frames' ? 'Frames' : 'Ingredients'})`
    );
    lines.push(`**Alur**: ${sc.description}`);
    if (sc.dialogue) {
      lines.push(`**Dialog/Narasi**: "${sc.dialogue}"`);
    }
    lines.push('');
    lines.push('```text');
    lines.push(sc.prompt);
    lines.push('```');
    lines.push('');
  }

  lines.push('## Caption & Teks Penutup');
  if (pack.cta) lines.push(`- **Teks Penutup di Video**: ${pack.cta}`);
  lines.push('');
  lines.push('```text');
  lines.push(pack.caption);
  lines.push(pack.hashtags.join(' '));
  lines.push('```');

  return lines.join('\n');
}

function escapeCsvCell(val: string): string {
  const clean = val.replace(/"/g, '""');
  return `"${clean}"`;
}

export function exportBatchPacksAsCsv(items: Array<{ product: string; pack: Pack }>): string {
  const maxScenes = items.reduce((m, it) => Math.max(m, it.pack.scenes.length), 0);
  const headers = [
    'Produk',
    'Gaya_Video',
    'Hook_Pembuka',
    'Model_Flow',
    'Estimasi_Credit',
    'Prompt_Gambar_Produk',
    ...Array.from({ length: maxScenes }, (_, i) => `Adegan_${i + 1}_Prompt`),
    'Caption',
    'Hashtags',
  ];

  const rows = [headers.map(escapeCsvCell).join(',')];
  for (const { product, pack } of items) {
    const prodAsset = pack.assets.find((a) => a.id === 'product')?.prompt ?? '';
    const cols = [
      product,
      pack.bible.videoStyleName,
      pack.bible.hookStrategyName,
      pack.settings.model,
      String(pack.settings.creditsTotal),
      prodAsset,
      ...Array.from({ length: maxScenes }, (_, i) => pack.scenes[i]?.prompt ?? ''),
      pack.caption,
      pack.hashtags.join(' '),
    ];
    rows.push(cols.map(escapeCsvCell).join(','));
  }
  return rows.join('\n');
}
