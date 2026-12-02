/* Passwords (scrypt) and session tokens (HMAC-signed, no extra packages). */
import crypto from 'node:crypto';
import { HttpError } from './util.js';

export function hashPassword(plain) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(plain), salt, 64).toString('hex');
  return salt + ':' + hash;
}

export function verifyPassword(plain, stored) {
  if (!stored || stored.indexOf(':') === -1) return false;
  const [salt, hash] = stored.split(':');
  const test = crypto.scryptSync(String(plain), salt, 64);
  const real = Buffer.from(hash, 'hex');
  return real.length === test.length && crypto.timingSafeEqual(real, test);
}

const TOKEN_TTL_MS = 12 * 3600 * 1000;
let secret = null;
export function setSecret(s) { secret = s; }

const b64 = (buf) => Buffer.from(buf).toString('base64url');

export function signToken(user) {
  const payload = b64(JSON.stringify({ id: user.id, role: user.role, name: user.name, exp: Date.now() + TOKEN_TTL_MS }));
  const sig = b64(crypto.createHmac('sha256', secret).update(payload).digest());
  return payload + '.' + sig;
}

export function readToken(token) {
  if (!token || token.indexOf('.') === -1) return null;
  const [payload, sig] = token.split('.');
  const want = b64(crypto.createHmac('sha256', secret).update(payload).digest());
  const a = Buffer.from(sig), b = Buffer.from(want);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString());
    return data.exp > Date.now() ? data : null;
  } catch (e) { return null; }
}

/* Attaches req.user when a valid Bearer token is present; never rejects.
   The account is read fresh from the database, so a renamed account shows its
   new name at once and a deleted operator's sign-in stops working immediately. */
export function attachUser(db) {
  return async (req, res, next) => {
    try {
      const h = req.headers.authorization || '';
      const t = h.indexOf('Bearer ') === 0 ? readToken(h.slice(7)) : null;
      req.user = null;
      if (t) {
        const u = await db.get('SELECT id,role,name FROM users WHERE id=? AND role=?', t.id, t.role);
        if (u) req.user = { id: u.id, role: u.role, name: u.name };
      }
      next();
    } catch (e) { next(e); }
  };
}

/* requireRole('operator') lets operators AND the owner in; requireRole('owner') is owner only */
export function requireRole(role) {
  return (req, res, next) => {
    if (!req.user) return next(new HttpError(401, 'Please sign in'));
    if (role === 'owner' && req.user.role !== 'owner') return next(new HttpError(403, 'Owner access only'));
    if (role === 'operator' && req.user.role !== 'operator' && req.user.role !== 'owner') return next(new HttpError(403, 'Staff access only'));
    next();
  };
}
