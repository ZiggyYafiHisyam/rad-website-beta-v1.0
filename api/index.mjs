/* Vercel serverless entry: the whole Express API as one function.
   vercel.json rewrites /api/<anything> here as /api/index?__path=<anything>;
   the original path is put back before Express routes the request.
   Needs DATABASE_URL (Neon's pooled connection string) in the project's
   environment variables. */
import { createApp } from '../backend/src/server.js';
import { createDb } from '../backend/src/db.js';

let app = null;

export default function handler(req, res) {
  if (!app) app = createApp(createDb());
  const url = new URL(req.url, 'http://local');
  if (url.pathname === '/api/index' || url.pathname === '/api/index.mjs') {
    const p = url.searchParams.get('__path') || '';
    url.searchParams.delete('__path');
    const qs = url.searchParams.toString();
    req.url = '/api/' + p.replace(/^\/+/, '') + (qs ? '?' + qs : '');
  }
  return app(req, res);
}
