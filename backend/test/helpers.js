/* Shared test setup: a real Postgres database, wiped and re-seeded (with the
   SEED_DEMO sample history) at the start of every test file.
   TEST_DATABASE_URL defaults to a local Postgres; never point it at Neon prod. */
import { createDb } from '../src/db.js';
import { createApp } from '../src/server.js';

export const TEST_URL = process.env.TEST_DATABASE_URL || 'postgres://postgres:postgres@127.0.0.1:5432/rad_test';

export async function startServer() {
  const db = createDb(TEST_URL, { reset: true, demo: true });
  await db.ready();
  let server;
  await new Promise((ok) => { server = createApp(db).listen(0, ok); });
  const base = 'http://localhost:' + server.address().port + '/api';
  async function call(method, path, body, token) {
    const res = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch (e) { json = text; }
    return { status: res.status, json, headers: res.headers };
  }
  const login = async (role, name, password) => (await call('POST', '/auth/login', { role, name, password })).json;
  const stop = async () => { await new Promise((ok) => server.close(ok)); await db.close(); };
  return { db, base, call, login, stop };
}
