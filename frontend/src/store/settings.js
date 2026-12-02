/* ================= OWNER SETTINGS =================
   The shop's QRIS image and the owner's own password. */
import { S } from './state';
import { api } from './api';
import { QRIS_IMAGE_URL } from './config';

/* What the customer's QRIS page shows: the uploaded image, else the build-time one */
export function qrisImageSrc() {
  return S.qrisImage || QRIS_IMAGE_URL;
}

const MAX_BYTES = 2 * 1024 * 1024;
const MAX_SIDE = 1600;

function readAsDataUrl(blob) {
  return new Promise((ok, fail) => {
    const r = new FileReader();
    r.onload = () => ok(r.result);
    r.onerror = () => fail(new Error('Could not read that file.'));
    r.readAsDataURL(blob);
  });
}

function loadImage(src) {
  return new Promise((ok, fail) => {
    const img = new Image();
    img.onload = () => ok(img);
    img.onerror = () => fail(new Error('That file is not an image the browser can open.'));
    img.src = src;
  });
}

/* Phone photos can be huge: anything over 2 MB or wider than 1600 px is scaled
   down in the browser (PNG keeps the QR's sharp edges) before it is sent. */
async function prepareImage(file) {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error('Pick a PNG, JPG or WebP image.');
  const url = await readAsDataUrl(file);
  const img = await loadImage(url);
  const side = Math.max(img.naturalWidth, img.naturalHeight);
  if (file.size <= MAX_BYTES && side <= MAX_SIDE) return url;
  const scale = Math.min(1, MAX_SIDE / side);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(img.naturalWidth * scale);
  canvas.height = Math.round(img.naturalHeight * scale);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  let out = canvas.toDataURL('image/png');
  if (out.length * 0.75 > MAX_BYTES) out = canvas.toDataURL('image/jpeg', 0.92);
  if (out.length * 0.75 > MAX_BYTES) throw new Error('That image is still over 2 MB after resizing — try a smaller screenshot of the QR.');
  return out;
}

/* Each returns an error message, or '' on success */
export async function ownerUploadQris(file) {
  try {
    const image = await prepareImage(file);
    await api('PUT', '/owner/qris', { image });
    return '';
  } catch (e) { return e.message; }
}

export async function ownerRemoveQris() {
  try { await api('DELETE', '/owner/qris'); return ''; }
  catch (e) { return e.message; }
}

export async function ownerChangePassword(current, next, confirm) {
  if (!current) return 'Enter your current password.';
  if (String(next).length < 4) return 'The new password needs at least 4 characters.';
  if (next !== confirm) return 'The two new passwords don’t match.';
  try { await api('POST', '/owner/password', { current, next }); return ''; }
  catch (e) { return e.message; }
}
