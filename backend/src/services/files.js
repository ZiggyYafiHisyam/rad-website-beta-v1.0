/* The shop's QRIS image: uploaded by the owner, shown on the customer's QRIS
   payment page. Stored in the database (no separate file storage needed). */
import { bad, notFound } from '../util.js';

const TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

/* body.image: a data URL ("data:image/png;base64,....") */
export async function saveQris(db, body) {
  const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=\s]+)$/.exec(String((body && body.image) || ''));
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
  await db.run(`INSERT INTO files (name,mime,data,updated) VALUES ('qris',?,?,?)
    ON CONFLICT (name) DO UPDATE SET mime=EXCLUDED.mime, data=EXCLUDED.data, updated=EXCLUDED.updated`, m[1], data, Date.now());
}

export async function removeQris(db) {
  await db.run("DELETE FROM files WHERE name='qris'");
}

/* '/api/qris?v=<updated>' or null; the version makes browsers fetch a new upload at once */
export async function qrisUrl(db) {
  const r = await db.get("SELECT updated FROM files WHERE name='qris'");
  return r ? '/api/qris?v=' + r.updated : null;
}

export async function getQris(db) {
  const r = await db.get("SELECT mime,data FROM files WHERE name='qris'");
  if (!r) throw notFound('No QRIS image uploaded yet');
  return r;
}

export { TYPES };
