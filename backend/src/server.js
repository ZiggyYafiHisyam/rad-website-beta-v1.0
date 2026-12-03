/* RAD PlayStation backend: the JSON API only, on Postgres (Neon).
     prod:  Vercel runs createApp() as one serverless function (/api/index.js at
            the repo root) on the same domain as the site — no CORS needed.
     dev:   npm run dev here (port 3001) + npm run dev in /frontend (Vite proxies /api).
            Both need DATABASE_URL (a Neon branch or a local Postgres). */
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDb, loadShopRules } from './db.js';
import { attachUser } from './auth.js';
import api from './routes/api.js';
import { HttpError } from './util.js';
import { releaseNoShows } from './services/noshow.js';
import { turnstileEnabled } from './guard.js';

const PROD = process.env.NODE_ENV === 'production';

/* CORS_ORIGIN=https://rad.vercel.app,https://radplaystation.id (comma-separated).
   Exact origins only; '*' is refused in production. */
function corsOrigins() {
  const list = (process.env.CORS_ORIGIN || '').split(',').map((o) => o.trim().replace(/\/+$/, '')).filter(Boolean);
  if (PROD && list.includes('*')) throw new Error("CORS_ORIGIN='*' is not allowed in production — list the site's real origin(s).");
  return list;
}

export function createApp(db) {
  const app = express();
  app.disable('x-powered-by');
  /* Vercel puts the visitor's address in X-Forwarded-For: trust one hop there,
     so the rate limits count visitors rather than Vercel's proxy */
  app.set('trust proxy', process.env.TRUST_PROXY ? +process.env.TRUST_PROXY || 1 : (process.env.VERCEL ? 1 : false));

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cache-Control', 'no-store');
    if (PROD) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    next();
  });

  /* The frontend lives on another origin (Vercel), so the browser needs CORS.
     Auth is a Bearer token, not a cookie, so no credentials mode is involved. */
  const origins = corsOrigins();
  if (origins.length) {
    app.use('/api', (req, res, next) => {
      const o = req.headers.origin;
      if (o && (origins.includes('*') || origins.includes(o))) {
        res.setHeader('Access-Control-Allow-Origin', o);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
        res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
        res.setHeader('Access-Control-Max-Age', '600');
      }
      if (req.method === 'OPTIONS') return res.sendStatus(204);
      next();
    });
  }
  /* the first request after a cold start creates / seeds the schema if needed */
  app.use('/api', async (req, res, next) => {
    try { await db.ready(); await loadShopRules(db); next(); } catch (e) { next(e); }
  });
  /* the QRIS and profile-picture uploads carry an image (max 2 MB, ~2.7 MB as base64); everything else is small */
  app.use(['/api/owner/qris', '/api/me/avatar', '/api/owner/rooms'], express.json({ limit: '3mb' }));
  app.use('/api', express.json({ limit: '100kb' }), attachUser(db), api(db));
  app.use('/api', (req, res) => res.status(404).json({ error: 'Unknown API route' }));
  app.get('/', (req, res) => res.json({ ok: true, service: 'rad-playstation-api', health: '/api/health' }));
  app.use((req, res) => res.status(404).json({ error: 'Not found' }));

  /* eslint-disable-next-line no-unused-vars */
  app.use((err, req, res, next) => {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
    if (err && err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON' });
    if (err && err.type === 'entity.too.large') return res.status(413).json({ error: 'Request too large' });
    /* Postgres: 23xxx = constraint (duplicate number, unique name…), 22xxx = bad value */
    if (err && typeof err.code === 'string' && err.code.startsWith('23')) {
      return res.status(409).json({ error: 'That conflicts with existing data' });
    }
    if (err && typeof err.code === 'string' && err.code.startsWith('22')) {
      return res.status(400).json({ error: 'One of the values is not valid' });
    }
    console.error(err);
    res.status(500).json({ error: 'Something went wrong on the server' });
  });
  return app;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const db = createDb();
  const port = +process.env.PORT || 3001;
  const origins = corsOrigins();
  if (PROD && !origins.length) console.warn('[warn] CORS_ORIGIN is empty — the Vercel site will not be able to call this API.');
  if (PROD && !turnstileEnabled()) console.warn('[warn] TURNSTILE_SECRET_KEY is unset — the booking form runs without a captcha.');

  /* No-show release keeps running even when nobody has the site open */
  const sweep = setInterval(() => {
    db.ready().then(() => loadShopRules(db)).then(() => releaseNoShows(db)).catch((e) => console.error('no-show sweep failed:', e.message));
  }, 60000);

  const server = createApp(db).listen(port, () => {
    console.log('RAD backend listening on port ' + port + (PROD ? ' (production)' : ''));
  });

  /* SIGTERM: finish open requests, then close the connection pool */
  const stop = (sig) => {
    console.log(sig + ' received — shutting down');
    clearInterval(sweep);
    server.close(() => {
      db.close().catch(() => {}).finally(() => process.exit(0));
    });
    setTimeout(() => process.exit(0), 8000).unref();
  };
  process.on('SIGTERM', () => stop('SIGTERM'));
  process.on('SIGINT', () => stop('SIGINT'));
}
