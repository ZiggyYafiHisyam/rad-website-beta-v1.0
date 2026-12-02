/* Abuse control for the public endpoints (no OTP in launch 1):
     rateLimit()  per-IP limits stored in the database, so a cold start or a
                  redeploy does not reset them
     turnstile()  Cloudflare Turnstile check on the booking form, active as soon
                  as TURNSTILE_SECRET_KEY is set
   The per-phone cap on pending bookings lives in services/booking.js. */
import { HttpError } from './util.js';

let lastPrune = 0;
async function prune(db, now) {
  if (now - lastPrune < 10 * 60000) return;
  lastPrune = now;
  await db.run('DELETE FROM rate_hits WHERE ts < ?', now - 24 * 3600000);
}

/* At most `max` hits per `windowMs` for one key (the caller's IP by default) */
export function rateLimit(db, bucket, max, windowMs, message) {
  return async (req, res, next) => {
    try {
      const now = Date.now();
      const key = String(req.ip || 'unknown');
      await prune(db, now);
      const { c } = await db.get('SELECT COUNT(*) AS c FROM rate_hits WHERE bucket=? AND key=? AND ts>=?', bucket, key, now - windowMs);
      if (c >= max) {
        res.setHeader('Retry-After', String(Math.ceil(windowMs / 1000)));
        return next(new HttpError(429, message || 'Too many requests — try again in a minute'));
      }
      await db.run('INSERT INTO rate_hits (bucket,key,ts) VALUES (?,?,?)', bucket, key, now);
      next();
    } catch (e) { next(e); }
  };
}

export async function clearRate(db, bucket, req) {
  await db.run('DELETE FROM rate_hits WHERE bucket=? AND key=?', bucket, String(req.ip || 'unknown'));
}

/* ---------- Cloudflare Turnstile ---------- */
const VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
export const turnstileEnabled = () => !!process.env.TURNSTILE_SECRET_KEY;

export function turnstile() {
  return async (req, res, next) => {
    if (!turnstileEnabled()) return next();
    const token = req.body && typeof req.body.captchaToken === 'string' ? req.body.captchaToken : '';
    if (!token) return next(new HttpError(400, 'Selesaikan verifikasi captcha dulu.'));
    let ok = false;
    try {
      const form = new URLSearchParams({ secret: process.env.TURNSTILE_SECRET_KEY, response: token });
      if (req.ip) form.set('remoteip', req.ip);
      const r = await fetch(VERIFY_URL, { method: 'POST', body: form, signal: AbortSignal.timeout(8000) });
      const json = await r.json();
      ok = !!json.success;
    } catch (e) {
      console.error('Turnstile verification failed to run:', e.message);
      return next(new HttpError(503, 'Verifikasi captcha sedang gangguan — coba lagi sebentar.'));
    }
    if (!ok) return next(new HttpError(400, 'Verifikasi captcha gagal — muat ulang halaman lalu coba lagi.'));
    next();
  };
}
