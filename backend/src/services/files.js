/* Uploaded images, stored in the database (no separate file storage needed):
   the shop's QRIS (shown on the customer's QRIS payment page) and staff
   profile pictures. */
import { bad, notFound } from '../util.js';

const TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

/* image: a data URL ("data:image/png;base64,....") — checked, then stored as `name` */
export async function saveImage(db, name, image) {
  const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=\s]+)$/.exec(String(image || ''));
  if (!m) throw bad('Upload a PNG, JPG or WebP image.');
  const data = Buffer.from(m[2], 'base64');
  if (!data.length) throw bad('That image is empty.');
  if (data.length > MAX_IMAGE_BYTES) throw bad('The image is too large (max 2 MB).');
  /* check the file really is the image type it claims to be */
  const sig = data.subarray(0, 12);
  const ok = (m[1] === 'image/png' && sig[0] === 0x89 && sig.toString('latin1', 1, 4) === 'PNG')
    || (m[1] === 'image/jpeg' && sig[0] === 0xff && sig[1] === 0xd8)
    || (m[1] === 'image/webp' && sig.toString('latin1', 0, 4) === 'RIFF' && sig.toString('latin1', 8, 12) === 'WEBP');
  if (!ok) throw bad('That file is not a valid image.');
  const now = Date.now();
  await db.run(`INSERT INTO files (name,mime,data,updated) VALUES (?,?,?,?)
    ON CONFLICT (name) DO UPDATE SET mime=EXCLUDED.mime, data=EXCLUDED.data, updated=EXCLUDED.updated`, name, m[1], data, now);
  return now;
}

export async function getImage(db, name, missing) {
  const r = await db.get('SELECT mime,data FROM files WHERE name=?', name);
  if (!r) throw notFound(missing || 'Image not found');
  return r;
}

export async function saveQris(db, body) {
  await saveImage(db, 'qris', body && body.image);
}

export async function removeQris(db) {
  await db.run("DELETE FROM files WHERE name='qris'");
}

/* '/api/qris?v=<updated>' or null; the version makes browsers fetch a new upload at once */
export async function qrisUrl(db) {
  const r = await db.get("SELECT updated FROM files WHERE name='qris'");
  return r ? '/api/qris?v=' + r.updated : null;
}

export function getQris(db) {
  return getImage(db, 'qris', 'No QRIS image uploaded yet');
}

export { TYPES };

/* ---------- TV / room photos (owner, from the rate editor) ---------- */
export async function saveRoomPhoto(db, roomId, body) {
  const r = await db.get('SELECT id FROM rooms WHERE id=?', String(roomId));
  if (!r) throw notFound('Unknown room');
  const v = await saveImage(db, 'room:' + r.id, body && body.image);
  await db.run('UPDATE rooms SET photo_v=? WHERE id=?', v, r.id);
}
export async function removeRoomPhoto(db, roomId) {
  await db.run('DELETE FROM files WHERE name=?', 'room:' + String(roomId));
  await db.run('UPDATE rooms SET photo_v=NULL WHERE id=?', String(roomId));
}
export function getRoomPhoto(db, roomId) {
  return getImage(db, 'room:' + String(roomId), 'No photo for this unit');
}
