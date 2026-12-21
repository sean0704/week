// 圖片前處理：在瀏覽器內縮小並重新編碼成 JPEG。
// 重新編碼會去掉相片內嵌的拍攝地點等資訊；圖片只放在記憶體，不會儲存。
import { AI } from '../config.js';
import { el } from './dom.js';

export class ImageError extends Error {}

const MAX_FILE = 30 * 1024 * 1024;

function toBase64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(new ImageError('圖片讀取失敗，請再試一次'));
    r.readAsDataURL(blob);
  });
}

// 回傳 { mediaType, data, thumb, name }；thumb 是可直接放進畫面的小縮圖（canvas）。
export async function prepareImage(file) {
  if (!file || !String(file.type).startsWith('image/')) throw new ImageError('請選擇圖片檔');
  if (file.size > MAX_FILE) throw new ImageError('圖片太大，請改用截圖或較小的照片');
  let bmp;
  try {
    bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new ImageError('這種圖片格式無法讀取，請改用 JPG、PNG 或螢幕截圖');
  }
  try {
    const scale = Math.min(1, AI.imageMaxEdge / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * scale)), h = Math.max(1, Math.round(bmp.height * scale));
    const canvas = el('canvas', { width: w, height: h });
    const g = canvas.getContext('2d');
    g.fillStyle = '#fff'; // 透明背景的 PNG 轉成 JPEG 時墊白底
    g.fillRect(0, 0, w, h);
    g.drawImage(bmp, 0, 0, w, h);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
    if (!blob) throw new ImageError('圖片處理失敗，請再試一次');

    const T = 88; // 縮圖以 2 倍密度繪製，顯示為 44px
    const thumb = el('canvas', { width: T, height: T, class: 'attach-thumb' });
    const side = Math.min(bmp.width, bmp.height);
    thumb.getContext('2d').drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, T, T);

    return { mediaType: 'image/jpeg', data: await toBase64(blob), thumb, name: String(file.name ?? '').slice(0, 40) };
  } finally {
    bmp.close?.();
  }
}
