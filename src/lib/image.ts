// Kompres foto di browser sebelum disimpan atau diunggah. Bebas dari kode alat, jadi boleh dipakai halaman mana pun.
const MAX_SIDE = 1600;
const MAX_INPUT_BYTES = 25 * 1024 * 1024;

/** Perkecil ke sisi terpanjang 1600 px, JPEG. Latar transparan (PNG produk) diisi putih supaya tidak jadi hitam. */
export async function compressImage(file: File): Promise<Blob> {
  if (!file.type.startsWith('image/')) throw new Error('File harus berupa foto (JPG, PNG, atau WEBP).');
  if (file.size > MAX_INPUT_BYTES) throw new Error('Foto terlalu besar. Maksimal 25 MB.');
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error('Foto tidak bisa dibuka. Coba foto lain.');
  });
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * scale);
  const h = Math.round(bitmap.height * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Browser tidak bisa memproses foto.');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.9));
  if (!blob) throw new Error('Foto gagal diproses. Coba lagi.');
  return blob;
}
