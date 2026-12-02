/* Full backup of the shop's data as one JSON file.
     owner:  GET /api/owner/backup            (Settings → Download backup)
     robot:  GET /api/backup  + header X-Backup-Key: <BACKUP_KEY>
             (the Google Drive Apps Script in docs/google-drive-backup.gs)
   Left out so a leaked file cannot be used to sign in: password hashes and the
   token-signing key. Rate-limit counters are left out (they are not data). */
import crypto from 'node:crypto';
import { TABLES } from '../db.js';
import { fmtDate, parts } from '../util.js';

const SKIP = new Set(['rate_hits']);

export async function buildBackup(db) {
  const tables = {};
  for (const t of TABLES) {
    if (SKIP.has(t)) continue;
    let rows = await db.all('SELECT * FROM ' + t);
    if (t === 'users') rows = rows.map(({ pass_hash, ...u }) => u);
    if (t === 'settings') rows = rows.filter((r) => r.key !== 'auth_secret');
    if (t === 'files') rows = rows.map((f) => ({ ...f, data: Buffer.from(f.data).toString('base64'), encoding: 'base64' }));
    tables[t] = rows;
  }
  const now = Date.now();
  return {
    app: 'rad-playstation', kind: 'backup', version: 1,
    createdAt: new Date(now).toISOString(), createdFor: fmtDate(now),
    counts: Object.fromEntries(Object.entries(tables).map(([k, v]) => [k, v.length])),
    tables
  };
}

/* rad-backup-2026-12-04-0315.json, in the shop's time zone */
const pad = (n) => (n < 10 ? '0' + n : '' + n);
export function backupFileName() {
  const q = parts(Date.now());
  return 'rad-backup-' + q.y + '-' + pad(q.m) + '-' + pad(q.d) + '-' + pad(q.h) + pad(q.min) + '.json';
}

/* BACKUP_KEY (Vercel env, 24+ characters) unlocks GET /api/backup; unset = off.
   Spaces / quotes around either copy (easy to paste by accident) are ignored. */
const cleanKey = (k) => String(k || '').trim().replace(/^["']+|["']+$/g, '').trim();
export function backupKeyStatus(given) {
  const want = cleanKey(process.env.BACKUP_KEY);
  if (!want) return 'off';
  if (want.length < 24) return 'short';
  const got = cleanKey(given);
  if (!got) return 'missing';
  const a = crypto.createHash('sha256').update(got).digest();
  const b = crypto.createHash('sha256').update(want).digest();
  return crypto.timingSafeEqual(a, b) ? 'ok' : 'wrong';
}
export const backupKeyOk = (given) => backupKeyStatus(given) === 'ok';
