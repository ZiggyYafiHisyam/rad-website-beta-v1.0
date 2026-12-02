/* Writes frontend/src/demo/snapshot.json: what a freshly seeded (empty) backend
   sends to a visitor, an operator and the owner. The frontend falls back to it
   only when built with VITE_DEMO_FALLBACK=true and no backend answers.
   It WIPES the database it runs against, so it uses a scratch database:
   SNAPSHOT_DATABASE_URL (default: a local Postgres rad_test). Never point it at Neon.
   Regenerate: npm run demo:snapshot */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDb } from '../src/db.js';
import { stateFor } from '../src/services/snapshot.js';
import { stats } from '../src/services/reports.js';

const url = process.env.SNAPSHOT_DATABASE_URL || 'postgres://postgres:postgres@127.0.0.1:5432/rad_test';
const db = createDb(url, { reset: true, demo: false });
await db.ready();
const users = await db.all('SELECT id,role,name FROM users ORDER BY id');
const out = { public: await stateFor(db, null), operators: {}, owner: null, ownerUser: null };
for (const u of users) {
  const user = { id: u.id, role: u.role, name: u.name };
  if (u.role === 'owner' && !out.owner) { out.owner = { ...(await stateFor(db, user)), ownerStats: await stats(db, 6) }; out.ownerUser = user; }
  if (u.role === 'operator') out.operators[u.name] = { user, state: await stateFor(db, user) };
}
await db.close();
const file = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'frontend', 'src', 'demo', 'snapshot.json');
fs.writeFileSync(file, JSON.stringify(out));
console.log('Wrote', file, Object.keys(out.operators).join(', '));
