/* What a brand-new (empty) Neon database looks like after the first request:
   staff accounts whose passwords equal their names, the eight units, and no
   other data at all. Also checks the Vercel entry's path rewrite. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDb, SEED_OPERATORS, SEED_OWNER } from '../src/db.js';
import { createApp } from '../src/server.js';
import { TEST_URL } from './helpers.js';

let server, base, db;
test.before(async () => {
  db = createDb(TEST_URL, { reset: true, demo: false });
  await db.ready();
  await new Promise((ok) => { server = createApp(db).listen(0, ok); });
  base = 'http://localhost:' + server.address().port;
});
test.after(async () => { await new Promise((ok) => server.close(ok)); await db.close(); });

const call = async (method, p, body, token) => {
  const res = await fetch(base + p, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  return { status: res.status, json: await res.json().catch(() => null) };
};

test('every staff account logs in with its name as the password (any letter case for the name)', async () => {
  assert.deepEqual(SEED_OPERATORS, ['Zeke', 'Qori', 'Mutya']);
  for (const n of SEED_OPERATORS) {
    const r = await call('POST', '/api/auth/login', { role: 'operator', name: n.toLowerCase(), password: n });
    assert.equal(r.status, 200, n);
    assert.equal(r.json.user.name, n);
    assert.equal(r.json.state.role, 'operator');
  }
  const o = await call('POST', '/api/auth/login', { role: 'owner', name: SEED_OWNER, password: SEED_OWNER });
  assert.equal(o.status, 200);
  assert.equal((await call('GET', '/api/auth/me', undefined, o.json.token)).json.user.role, 'owner');
  assert.equal((await call('POST', '/api/auth/login', { role: 'owner', name: 'Zeke', password: 'Zeke' })).status, 401);
  assert.equal((await call('POST', '/api/auth/login', { role: 'operator', name: 'Zeke', password: 'zeke' })).status, 401);
});

test('a fresh database holds only the units — no sample data anywhere', async () => {
  const o = (await call('POST', '/api/auth/login', { role: 'owner', name: 'owner', password: 'owner' })).json;
  const st = (await call('GET', '/api/state', undefined, o.token)).json.state;
  assert.equal(st.LIVE_ROOMS.length, 8);
  assert.deepEqual(st.operatorNames, SEED_OPERATORS);
  for (const k of ['snackStock', 'addOns', 'rewardCatalog', 'ownerMembers', 'memberRequests', 'ownerNotices',
    'ownerReceipts', 'refunds', 'ownerShifts', 'auditLog', 'liveTxns', 'ownerFeedbacks', 'todayBookings', 'upcomingBookings']) {
    assert.deepEqual(st[k], [], k);
  }
  assert.deepEqual(st.billingState, {});
  assert.equal(st.liveCollectedToday, 0);
  assert.deepEqual(st.closeSeed, { cash: 0, qris: 0 });
  const s = (await call('GET', '/api/owner/stats', undefined, o.token)).json.data;
  assert.deepEqual(s.days, []);
});

test('the owner can set everything up from empty, and a password change sticks', async () => {
  const o = (await call('POST', '/api/auth/login', { role: 'owner', name: 'owner', password: 'owner' })).json.token;
  let r = await call('PUT', '/api/owner/snacks', { rows: [{ name: 'Teh Botol', qty: 24, cost: 3000, price: 5000 }] }, o);
  assert.equal(r.status, 200);
  assert.equal(r.json.state.snackStock[0].code, 'B-1');
  r = await call('PUT', '/api/owner/addons', { rows: [{ name: 'Extra controller', price: 5000, scope: 'all', units: 2 }] }, o);
  assert.equal(r.json.state.addOns[0].free, 2);
  r = await call('PUT', '/api/owner/rewards', { rp: 5000, pts: 5, rows: [{ name: 'Free drink', cost: 20 }] }, o);
  assert.equal(r.json.state.rewardCatalog[0].name, 'Free drink');
  /* first receipt / refund / shift numbers on an empty database */
  const op = (await call('POST', '/api/auth/login', { role: 'operator', name: 'Qori', password: 'Qori' })).json.token;
  r = await call('POST', '/api/operator/counter-orders', { method: 'Cash', items: [{ id: r.json.state.snackStock[0].id, qty: 2 }] }, op);
  assert.equal(r.json.data.id, 'RCP-1041');
  assert.equal(r.json.data.total, 10000);
  r = await call('POST', '/api/operator/refunds', { recId: 'RCP-1041', amount: 5000, reason: 'salah ambil' }, op);
  assert.equal(r.json.data, 'RFD-302');
  r = await call('POST', '/api/operator/shift/close', { cashActual: 10000, qrisActual: 0, snackCounts: {} }, op);
  assert.equal(r.json.data, 201);

  assert.equal((await call('POST', '/api/owner/password', { current: 'wrong', next: 'newpass' }, o)).status, 400);
  assert.equal((await call('POST', '/api/owner/password', { current: 'owner', next: 'newpass' }, o)).status, 200);
  assert.equal((await call('POST', '/api/auth/login', { role: 'owner', name: 'owner', password: 'owner' })).status, 401);
  assert.equal((await call('POST', '/api/auth/login', { role: 'owner', name: 'owner', password: 'newpass' })).status, 200);
});

test('Vercel entry: a rewritten /api/index?__path=… request reaches the right route', async () => {
  const { default: handler } = await import('../../api/index.mjs');
  process.env.DATABASE_URL = TEST_URL;
  const http = await import('node:http');
  const srv = http.createServer(handler);
  await new Promise((ok) => srv.listen(0, ok));
  try {
    const u = 'http://localhost:' + srv.address().port;
    const h = await (await fetch(u + '/api/index?__path=health')).json();
    assert.equal(h.ok, true);
    const st = await (await fetch(u + '/api/index?__path=state')).json();
    assert.equal(st.state.LIVE_ROOMS.length, 8);
    const nf = await fetch(u + '/api/index?__path=public/bookings/NOPE&x=1');
    assert.equal(nf.status, 404);
    assert.equal((await nf.json()).error, 'Booking not found');
  } finally {
    await new Promise((ok) => srv.close(ok));
  }
});
