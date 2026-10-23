/* Abuse control for the public endpoints (no OTP in launch 1):
     rateLimit()  per-IP limits stored in SQLite, so a restart or redeploy does
                  not reset them (the old in-memory limiter did)
     turnstile()  Cloudflare Turnstile check on the booking form, active as soon
                  as TURNSTILE_SECRET_KEY is set
   The per-phone cap on pending bookings lives in services/booking.js. */
import { HttpError } from './util.js';

let lastPrune = 0;
function prune(db, now) {
  if (now - lastPrune < 10 * 60000) return;
  lastPrune = now;
  db.prepare('DELETE FROM rate_hits WHERE ts < ?').run(now - 24 * 3600000);
}

/* At most `max` hits per `windowMs` for one key (the caller's IP by default) */
export function rateLimit(db, bucket, max, windowMs, message) {
  const count = db.prepare('SELECT COUNT(*) c FROM rate_hits WHERE bucket=? AND key=? AND ts>=?');
  const add = db.prepare('INSERT INTO rate_hits (bucket,key,ts) VALUES (?,?,?)');
  return (req, res, next) => {
    const now = Date.now();
    const key = String(req.ip || 'unknown');
    prune(db, now);
    if (count.get(bucket, key, now - windowMs).c >= max) {
      res.setHeader('Retry-After', String(Math.ceil(windowMs / 1000)));
      return next(new HttpError(429, message || 'Too many requests — try again in a minute'));
    }
    add.run(bucket, key, now);
    next();
  };
}

export function clearRate(db, bucket, req) {
  db.prepare('DELETE FROM rate_hits WHERE bucket=? AND key=?').run(bucket, String(req.ip || 'unknown'));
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
