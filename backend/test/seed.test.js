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
  assert.deepEqual([st.closeExpect.cash, st.closeExpect.qris, st.closeExpect.float], [0, 0, 0]);
  assert.deepEqual([st.bookingRules.openHour, st.bookingRules.lastStartHour, st.bookingRules.closeLabel, st.bookingRules.graceMin], [10, 24, '02.30', 5]);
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
  r = await call('PUT', '/api/owner/rewards', { rp: 5000, pts: 5, rows: [{ name: 'Free TV 1 · 1 jam', cost: 20, hours: 1, rooms: ['billing-tv1'] }] }, o);
  assert.equal(r.json.state.rewardCatalog[0].name, 'Free TV 1 · 1 jam');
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

test('QRIS image: owner uploads, the public can fetch it, bad files are refused', async () => {
  const o = (await call('POST', '/api/auth/login', { role: 'owner', name: 'owner', password: 'newpass' })).json.token;
  const op = (await call('POST', '/api/auth/login', { role: 'operator', name: 'Zeke', password: 'Zeke' })).json.token;
  assert.equal((await call('GET', '/api/state')).json.state.qrisImage, null);
  assert.equal((await fetch(base + '/api/qris')).status, 404);
  /* a real 1×1 PNG */
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  assert.equal((await call('PUT', '/api/owner/qris', { image: 'data:image/png;base64,' + png }, op)).status, 403);
  assert.equal((await call('PUT', '/api/owner/qris', { image: 'data:text/html;base64,PGgxPg==' }, o)).status, 400);
  assert.equal((await call('PUT', '/api/owner/qris', { image: 'data:image/png;base64,' + Buffer.from('not a png').toString('base64') }, o)).status, 400);
  const big = Buffer.alloc(2 * 1024 * 1024 + 10); big[0] = 0x89; big.write('PNG', 1, 'latin1');
  assert.equal((await call('PUT', '/api/owner/qris', { image: 'data:image/png;base64,' + big.toString('base64') }, o)).status, 400);

  const r = await call('PUT', '/api/owner/qris', { image: 'data:image/png;base64,' + png }, o);
  assert.equal(r.status, 200);
  const url = r.json.state.qrisImage;
  assert.match(url, /^\/api\/qris\?v=\d+$/);
  assert.equal((await call('GET', '/api/state')).json.state.qrisImage, url);   // customers see it too
  const img = await fetch(base + url);
  assert.equal(img.status, 200);
  assert.equal(img.headers.get('content-type'), 'image/png');
  assert.match(img.headers.get('cache-control'), /immutable/);
  assert.deepEqual(Buffer.from(await img.arrayBuffer()), Buffer.from(png, 'base64'));

  assert.equal((await call('DELETE', '/api/owner/qris', undefined, o)).json.state.qrisImage, null);
  assert.equal((await fetch(base + '/api/qris')).status, 404);
});

test('owner password: needs the current one, at least 4 characters', async () => {
  const o = (await call('POST', '/api/auth/login', { role: 'owner', name: 'owner', password: 'newpass' })).json.token;
  assert.equal((await call('POST', '/api/owner/password', { current: 'newpass', next: 'abc' }, o)).status, 400);
  assert.equal((await call('POST', '/api/owner/password', { current: 'newpass', next: 'owner' }, o)).status, 200);
  assert.equal((await call('POST', '/api/auth/login', { role: 'owner', name: 'owner', password: 'owner' })).status, 200);
});

test('my profile: operator renames, sets a picture and changes password; the owner too', async () => {
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const login = async (role, name, password) => (await call('POST', '/api/auth/login', { role, name, password })).json;
  const zeke = (await login('operator', 'Zeke', 'Zeke')).token;
  assert.equal((await call('PUT', '/api/me/name', { name: 'Qori' }, zeke)).status, 409);       // taken
  assert.equal((await call('PUT', '/api/me/name', { name: 'x' }, zeke)).status, 400);          // too short
  let r = await call('PUT', '/api/me/name', { name: '  Zeke   Putra ' }, zeke);
  assert.equal(r.status, 200);
  assert.equal(r.json.data.name, 'Zeke Putra');
  assert.equal(r.json.state.activeOperator, 'Zeke Putra');
  assert.equal(r.json.state.me.name, 'Zeke Putra');
  assert.ok(r.json.state.operatorNames.includes('Zeke Putra'));
  /* the same token keeps working and already carries the new name */
  r = await call('POST', '/api/operator/counter-orders', { method: 'Cash', items: [] }, zeke);
  assert.equal(r.status, 400);   // rejected for the empty order, not for the sign-in
  assert.equal((await call('GET', '/api/auth/me', undefined, zeke)).json.user.name, 'Zeke Putra');
  assert.equal((await call('POST', '/api/auth/login', { role: 'operator', name: 'Zeke', password: 'Zeke' })).status, 401);
  assert.ok((await login('operator', 'zeke putra', 'Zeke')).token);

  r = await call('PUT', '/api/me/avatar', { image: 'data:image/png;base64,' + png }, zeke);
  assert.equal(r.status, 200);
  const url = r.json.state.me.avatar;
  assert.match(url, /^\/api\/avatar\/\d+\?v=\d+$/);
  const img = await fetch(base + url);
  assert.equal(img.status, 200);
  assert.equal(img.headers.get('content-type'), 'image/png');
  assert.equal((await call('PUT', '/api/me/avatar', { image: 'data:image/png;base64,AAAA' }, zeke)).status, 400);
  const owner = (await login('owner', 'owner', 'owner')).token;
  assert.equal((await call('GET', '/api/state', undefined, owner)).json.state.ownerOperators.find((o) => o.name === 'Zeke Putra').avatar, url);
  assert.equal((await call('DELETE', '/api/me/avatar', undefined, zeke)).json.state.me.avatar, null);
  assert.equal((await fetch(base + url)).status, 404);

  assert.equal((await call('POST', '/api/me/password', { current: 'nope', next: 'baru1' }, zeke)).status, 400);
  assert.equal((await call('POST', '/api/me/password', { current: 'Zeke', next: 'baru1' }, zeke)).status, 200);
  assert.ok((await login('operator', 'Zeke Putra', 'baru1')).token);

  /* owner: rename changes the sign-in username */
  r = await call('PUT', '/api/me/name', { name: 'Ziggy' }, owner);
  assert.equal(r.json.state.me.role, 'owner');
  assert.equal((await call('POST', '/api/auth/login', { role: 'owner', name: 'owner', password: 'owner' })).status, 401);
  assert.ok((await login('owner', 'ziggy', 'owner')).token);
  assert.equal((await call('PUT', '/api/me/name', { name: 'owner' }, owner)).status, 200);
  assert.equal((await call('PUT', '/api/me/name', { name: 'x y' })).status, 401);
});

test('a deleted operator is signed out at once', async () => {
  const login = async (role, name, password) => (await call('POST', '/api/auth/login', { role, name, password })).json;
  const owner = (await login('owner', 'owner', 'owner')).token;
  const mutya = (await login('operator', 'Mutya', 'Mutya')).token;
  assert.equal((await call('GET', '/api/auth/me', undefined, mutya)).status, 200);
  const ops = (await call('GET', '/api/state', undefined, owner)).json.state.ownerOperators.filter((o) => o.name !== 'Mutya');
  assert.equal((await call('PUT', '/api/owner/operators', { rows: ops }, owner)).status, 200);
  assert.equal((await call('GET', '/api/auth/me', undefined, mutya)).status, 401);
  assert.equal((await call('POST', '/api/operator/notices/read', undefined, mutya)).status, 401);
});

test('a shift cannot end before its drawer is closed (and closed again after later payments)', async () => {
  const login = async (role, name, password) => (await call('POST', '/api/auth/login', { role, name, password })).json;
  const owner = (await login('owner', 'owner', 'owner')).token;
  const q = await login('operator', 'Zeke Putra', 'baru1');   // renamed earlier in this file; no closing yet
  assert.equal(q.state.myShift.onShift, true);
  assert.equal(q.state.myShift.closed, false);
  let r = await call('POST', '/api/operator/shift/end', undefined, q.token);
  assert.equal(r.status, 409);
  assert.match(r.json.error, /Close the drawer/);
  assert.ok((await call('GET', '/api/state')).json.state.onShift.some((o) => o.name === 'Zeke Putra'));

  r = await call('POST', '/api/operator/shift/close', { cashActual: 0, qrisActual: 0, snackCounts: {} }, q.token);
  assert.equal(r.json.state.myShift.closed, true);
  /* a payment after the closing re-opens the drawer */
  const snacks = (await call('PUT', '/api/owner/snacks', { rows: [{ name: 'Aqua', qty: 5, cost: 1000, price: 4000 }] }, owner)).json.state.snackStock;
  r = await call('POST', '/api/operator/counter-orders', { method: 'Cash', items: [{ id: snacks[0].id, qty: 1 }] }, q.token);
  assert.equal(r.json.state.myShift.closed, false);
  assert.equal((await call('POST', '/api/operator/shift/end', undefined, q.token)).status, 409);
  await new Promise((ok) => setTimeout(ok, 5));
  await call('POST', '/api/operator/shift/close', { cashActual: 4000, qrisActual: 0, snackCounts: {} }, q.token);
  r = await call('POST', '/api/operator/shift/end', undefined, q.token);
  assert.equal(r.status, 200);
  assert.ok(!(await call('GET', '/api/state')).json.state.onShift.some((o) => o.name === 'Zeke Putra'));
});
