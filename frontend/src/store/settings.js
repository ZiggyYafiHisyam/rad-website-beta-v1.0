/* ================= SETTINGS & PROFILE =================
   The shop's QRIS image (owner) and every staff account's own profile:
   name, picture and password. */
import { S, notify } from './state';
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
   down in the browser (PNG keeps the QR's sharp edges) before it is sent.
   square: crop to the centre square and size it to `side` (profile pictures). */
async function prepareImage(file, opts = {}) {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error('Pick a PNG, JPG or WebP image.');
  const url = await readAsDataUrl(file);
  const img = await loadImage(url);
  const w = img.naturalWidth, h = img.naturalHeight;
  const side = Math.max(w, h);
  if (!opts.square && file.size <= MAX_BYTES && side <= MAX_SIDE) return url;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (opts.square) {
    const crop = Math.min(w, h), out = Math.min(opts.side || 400, crop);
    canvas.width = canvas.height = out;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, out, out);
    ctx.drawImage(img, (w - crop) / 2, (h - crop) / 2, crop, crop, 0, 0, out, out);
    return canvas.toDataURL('image/jpeg', 0.9);
  }
  const scale = Math.min(1, MAX_SIDE / side);
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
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

/* ---------- my profile (operators and the owner alike) ---------- */
export function myName() {
  return (S.me && S.me.name) || S.activeOperator || '';
}
export function myAvatar() {
  return (S.me && S.me.avatar) || null;
}

export async function myRename(name) {
  const clean = String(name || '').trim().replace(/\s+/g, ' ');
  if (clean.length < 2) return 'The name needs at least 2 characters.';
  if (clean === myName()) return '';
  try {
    const user = await api('PUT', '/me/name', { name: clean });
    /* keep the remembered sign-in in step with the new name */
    try { localStorage.setItem('rad.user', JSON.stringify(user)); } catch (e) { /* private mode */ }
    if (S.adminLoginOperator && user.role === 'operator') { S.adminLoginOperator = user.name; notify(); }
    return '';
  } catch (e) { return e.message; }
}

export async function myUploadAvatar(file) {
  try {
    const image = await prepareImage(file, { square: true, side: 400 });
    await api('PUT', '/me/avatar', { image });
    return '';
  } catch (e) { return e.message; }
}

export async function myRemoveAvatar() {
  try { await api('DELETE', '/me/avatar'); return ''; }
  catch (e) { return e.message; }
}

export async function myChangePassword(current, next, confirm) {
  if (!current) return 'Enter your current password.';
  if (String(next).length < 4) return 'The new password needs at least 4 characters.';
  if (next !== confirm) return 'The two new passwords don’t match.';
  try { await api('POST', '/me/password', { current, next }); return ''; }
  catch (e) { return e.message; }
}

/* ---------- selisih: the owner settles a closing's gap with a note ---------- */
export async function ownerResolveGap(shift) {
  const note = window.prompt('How was the gap of ' + (shift.disc < 0 ? '−' : '+') + 'Rp ' + Math.abs(shift.disc).toLocaleString('id-ID') +
    ' (' + shift.by + ', ' + shift.at + ') settled?\nE.g. "Short Rp 5.000 — Qori pays it back" or "Counting mistake, found in the drawer".');
  if (note === null) return;
  if (!note.trim()) { alert('Write a short note on how it was settled.'); return; }
  try { await api('POST', '/owner/shifts/' + shift.id + '/resolve', { note: note.trim() }); }
  catch (e) { alert(e.message); }
}

/* ---------- shop hours & money (owner) ---------- */
export async function ownerSaveShopRules(form) {
  try { return { changed: await api('PUT', '/owner/shop-rules', form) }; }
  catch (e) { return { error: e.message }; }
}
