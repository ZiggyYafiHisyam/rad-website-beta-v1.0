import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.js';

let call, login, stop, base, db;
test.before(async () => { ({ call, login, stop, base, db } = await startServer()); });
test.after(() => stop());

test('public state hides staff data', async () => {
  const { json } = await call('GET', '/state');
  assert.equal(json.state.LIVE_ROOMS.length, 8);
  assert.equal(json.state.ownerMembers, undefined);
  assert.equal(json.state.ownerReceipts, undefined);
});

test('auth: wrong password, roles enforced', async () => {
  assert.equal((await call('POST', '/auth/login', { role: 'operator', name: 'Qori', password: 'nope' })).status, 401);
  assert.equal((await call('POST', '/operator/sessions', { boxId: 'billing-tv1', customer: 'x' })).status, 401);
  const op = await login('operator', 'Qori', 'Qori');
  assert.equal((await call('PUT', '/owner/rates', { rows: [] }, op.token)).status, 403);
});

test('full session: start, charge, pay, points, receipts', async () => {
  const op = (await login('operator', 'Qori', 'Qori')).token;
  let r = await call('POST', '/operator/sessions', { boxId: 'billing-tv1', customer: 'Tester', mode: 'fixed', hours: 2 }, op);
  assert.equal(r.status, 200);
  assert.equal(r.json.state.billingState['billing-tv1'].totalSec, 7200);
  assert.equal((await call('POST', '/operator/sessions', { boxId: 'billing-tv1', customer: 'B', mode: 'fixed', hours: 1 }, op)).status, 409);

  const snack = r.json.state.snackStock.find((s) => s.name === 'Pucuk');
  r = await call('POST', '/operator/sessions/billing-tv1/charges', { snacks: [{ id: snack.id, qty: 2 }] }, op);
  assert.equal(r.json.state.sessionCharges['billing-tv1'][0].qty, 2);
  assert.equal(r.json.state.snackStock.find((s) => s.name === 'Pucuk').qty, 39);
  assert.equal((await call('POST', '/operator/sessions/billing-tv1/charges', { snacks: [{ id: snack.id, qty: 999 }] }, op)).status, 409);

  // stopping early needs a reason
  assert.equal((await call('POST', '/operator/sessions/billing-tv1/checkout', { method: 'Cash' }, op)).status, 400);
  const before = r.json.state.ownerMembers.find((m) => m.name === 'Andi Saputra').points;
  r = await call('POST', '/operator/sessions/billing-tv1/checkout',
    { method: 'Cash', reason: 'customer left', memberPhone: '0812-3456-7890' }, op);
  assert.equal(r.status, 200);
  const rec = r.json.data;
  /* stopped after a few seconds of a 2-hour session: the started hour is charged in full */
  assert.equal(rec.hours, 1);
  assert.equal(rec.roomAmt, 50000);
  assert.equal(rec.total, 50000 + 2 * 6000);
  assert.equal(rec.pts, 50);
  assert.equal(r.json.state.ownerMembers.find((m) => m.name === 'Andi Saputra').points, before + 50);
  assert.equal(r.json.state.billingState['billing-tv1'], undefined);
  assert.ok(r.json.state.ownerReceipts.some((x) => x.id === rec.id));
});

test('personal stopwatch pause/resume and pricing', async () => {
  const op = (await login('operator', 'Zeke', 'Zeke')).token;
  await call('POST', '/operator/sessions', { boxId: 'billing-tv2', customer: 'P', mode: 'personal' }, op);
  let r = await call('POST', '/operator/sessions/billing-tv2/pause', undefined, op);
  assert.equal(r.json.state.billingState['billing-tv2'].paused, true);
  r = await call('POST', '/operator/sessions/billing-tv2/pause', undefined, op);
  assert.equal(r.json.state.billingState['billing-tv2'].paused, false);
  r = await call('POST', '/operator/sessions/billing-tv2/checkout', { method: 'QRIS' }, op);
  assert.equal(r.json.data.hours, 1);
  assert.equal(r.json.data.total, 50000);
});

test('customer booking: validation, slot blocking, future dates, start from booking', async () => {
  const bad = await call('POST', '/public/bookings', { boxId: 'billing-tv3', startIdx: 5, endIdx: 4, name: 'A', wa: '1', method: 'QRIS' });
  assert.equal(bad.status, 400);
  const { json: pub } = await call('GET', '/state');
  const tomorrow = pub.state.bookingDates[1].date;

  /* tomorrow is always fully open, whatever the time of day the test runs */
  const ok = await call('POST', '/public/bookings', { boxId: 'billing-tv3', date: tomorrow, startIdx: 3, endIdx: 3, name: 'Cust', wa: '0811-0000-1111', method: 'Cash di Lokasi' });
  assert.equal(ok.status, 200);
  assert.match(ok.json.data.code, /^CASH03-\d{8}-\d{3}$/);
  assert.equal(ok.json.data.total, 50000);
  assert.ok(ok.json.state.slotsByDate[tomorrow]['billing-tv3'].includes(3));
  const dup = await call('POST', '/public/bookings', { boxId: 'billing-tv3', date: tomorrow, startIdx: 3, endIdx: 3, name: 'Cust2', wa: '0812-0000-2222', method: 'QRIS' });
  assert.equal(dup.status, 409);

  const op = (await login('operator', 'Mutya', 'Mutya')).token;
  let st = (await call('GET', '/state', undefined, op)).json.state;
  const up = st.upcomingBookings.find((b) => b.code === ok.json.data.code);
  assert.ok(up);
  assert.equal((await call('POST', '/operator/sessions/from-booking', { bookingId: up.dbId }, op)).status, 409);

  /* today: only while the shop still has an hour left */
  const free = [...Array(14).keys()].filter((i) => pub.state.slotsTaken['billing-tv3'].indexOf(i) === -1);
  const idx = free[free.length - 1];
  if (idx === undefined) return;
  const t = await call('POST', '/public/bookings', { boxId: 'billing-tv3', startIdx: idx, endIdx: idx, name: 'Today', wa: '0811-0000-3333', method: 'QRIS' });
  assert.equal(t.status, 200);
  st = (await call('GET', '/state', undefined, op)).json.state;
  const bk = st.todayBookings.find((b) => b.code === t.json.data.code);
  assert.ok(bk);
  /* a booking only starts at its slot time */
  if (bk.startsAt > Date.now()) {
    const early = await call('POST', '/operator/sessions/from-booking', { bookingId: bk.dbId }, op);
    assert.equal(early.status, 409);
    assert.match(early.json.error, /can be started from then/);
  }
  await db.run('UPDATE bookings SET slot_ts=? WHERE id=?', Date.now() - 60000, bk.dbId);   // pretend it is time
  /* QRIS: locked until an operator confirms the money arrived */
  assert.equal(bk.paid, false);
  const locked = await call('POST', '/operator/sessions/from-booking', { bookingId: bk.dbId }, op);
  assert.equal(locked.status, 409);
  assert.match(locked.json.error, /Confirm the QRIS payment/);
  const conf = await call('POST', '/operator/bookings/' + bk.dbId + '/confirm-qris', undefined, op);
  assert.equal(conf.status, 200);
  const paid = conf.json.state.todayBookings.find((b) => b.code === bk.code);
  assert.equal(paid.paid, true);
  assert.equal(paid.paidBy, 'Mutya');
  assert.equal((await call('POST', '/operator/bookings/' + bk.dbId + '/confirm-qris', undefined, op)).status, 409);
  const pub2 = await call('GET', '/public/bookings/' + bk.code);
  assert.equal(pub2.json.data.paid, true);   // the customer's QRIS page sees it
  const s = await call('POST', '/operator/sessions/from-booking', { bookingId: bk.dbId }, op);
  assert.equal(s.status, 200);
  assert.ok(s.json.state.billingState['billing-tv3'].log.some((l) => /Paid in advance by QRIS/.test(l.text)));
  assert.ok(s.json.state.billingState['billing-tv3']);
  assert.ok(!s.json.state.todayBookings.some((b) => b.code === bk.code));
});

test('refund workflow: request, owner approves, second decision refused', async () => {
  const op = (await login('operator', 'Qori', 'Qori')).token;
  const owner = (await login('owner', 'owner', 'owner')).token;
  const st = (await call('GET', '/state', undefined, op)).json.state;
  assert.ok(st.ownerReceipts.find((r) => r.id === 'RCP-1039'));
  assert.equal((await call('POST', '/operator/refunds', { recId: 'RCP-1039', amount: 999999999, reason: 'x' }, op)).status, 400);
  const req = await call('POST', '/operator/refunds', { recId: 'RCP-1039', amount: 101000, reason: 'Stick rusak' }, op);
  assert.equal(req.status, 200);
  assert.equal((await call('POST', '/operator/refunds', { recId: 'RCP-1039', amount: 1, reason: 'again' }, op)).status, 409);
  const id = req.json.data;
  assert.equal((await call('POST', `/owner/refunds/${id}/approve`, undefined, op)).status, 403);
  const ap = await call('POST', `/owner/refunds/${id}/approve`, undefined, owner);
  assert.equal(ap.status, 200);
  assert.equal(ap.json.state.refunds.find((r) => r.id === id).status, 'approved');
  assert.equal((await call('POST', `/owner/refunds/${id}/approve`, undefined, owner)).status, 409);
});

test('shift closing computes expected figures server-side', async () => {
  const op = (await login('operator', 'Qori', 'Qori')).token;
  const r = await call('POST', '/operator/shift/close', { cashActual: 0, qrisActual: 0, snackCounts: {} }, op);
  assert.equal(r.status, 200);
  const owner = (await login('owner', 'owner', 'owner')).token;
  const mine = (await call('GET', '/state', undefined, owner)).json.state.ownerShifts[0];
  assert.equal(mine.by, 'Qori');
  assert.equal(mine.disc, -(mine.cashExpected + mine.qrisExpected));
  assert.equal((await call('POST', '/operator/shift/close', { cashActual: '', qrisActual: 5 }, op)).status, 400);
});

test('owner editors keep ids, validate, and rates create a notice', async () => {
  const owner = (await login('owner', 'owner', 'owner')).token;
  const st = (await call('GET', '/state', undefined, owner)).json.state;
  assert.equal(st.LIVE_ROOMS[0].weekend, undefined);
  const rows = st.LIVE_ROOMS.map((r) => ({ id: r.id, rate: r.rate }));
  rows[0].rate = 60000;
  const rr = await call('PUT', '/owner/rates', { rows }, owner);
  assert.equal(rr.json.data.length, 1);
  assert.equal(rr.json.state.LIVE_ROOMS[0].rate, 60000);
  assert.match(rr.json.state.ownerNotices[0].title, /Price update/);
  assert.equal((await call('PUT', '/owner/rates', { rows: [{ id: 'billing-tv1', rate: 0 }] }, owner)).status, 400);

  const snacks = st.snackStock.map((s) => ({ ...s }));
  snacks.pop();
  snacks.push({ name: 'New chips', qty: 10, cost: 1000, price: 3000 });
  const sr = await call('PUT', '/owner/snacks', { rows: snacks }, owner);
  assert.equal(sr.json.state.snackStock.length, 6);
  assert.equal(sr.json.state.snackStock[5].name, 'New chips');

  const ops = st.ownerOperators.map((o) => ({ ...o }));
  assert.equal((await call('PUT', '/owner/operators', { rows: [...ops, { name: 'Newbie', pass: '' }] }, owner)).status, 400);
  const ok = await call('PUT', '/owner/operators', { rows: [...ops, { name: 'Newbie', pass: 'secret12' }] }, owner);
  assert.equal(ok.status, 200);
  assert.ok((await login('operator', 'Newbie', 'secret12')).token);
  assert.ok((await login('operator', 'Zeke', 'Zeke')).token);
});

test('members: cap, approve requests, public lookup', async () => {
  const owner = (await login('owner', 'owner', 'owner')).token;
  const op = (await login('operator', 'Zeke', 'Zeke')).token;
  const st = (await call('GET', '/state', undefined, owner)).json.state;
  const m = st.ownerMembers[0];
  assert.equal((await call('PATCH', `/owner/members/${m.id}`, { name: m.name, phone: m.phone, points: 301 }, owner)).status, 400);
  assert.equal((await call('POST', '/operator/member-requests', { name: 'Zed', phone: '0899-1111-2222' }, op)).status, 200);
  const zed = (await call('GET', '/state', undefined, owner)).json.state.memberRequests.find((r) => r.name === 'Zed');
  const ap = await call('POST', `/owner/member-requests/${zed.id}/approve`, undefined, owner);
  assert.ok(ap.json.state.ownerMembers.some((x) => x.name === 'Zed'));
  const look = await call('POST', '/public/member-lookup', { phone: '08991111 2222' });
  assert.equal(look.json.data.name, 'Zed');
  assert.equal((await call('POST', '/public/member-lookup', { phone: '0800000000' })).status, 404);
});

test('summary and csv export are owner only', async () => {
  const owner = (await login('owner', 'owner', 'owner')).token;
  const op = (await login('operator', 'Qori', 'Qori')).token;
  assert.equal((await call('GET', '/owner/summary', undefined, op)).status, 403);
  const s = await call('GET', '/owner/summary?days=30', undefined, owner);
  assert.equal(s.status, 200);
  assert.ok(s.json.data.gross > 0);
  const csv = await call('GET', '/owner/export/receipts.csv', undefined, owner);
  assert.match(csv.json, /^id,date,room/);
});

test('owner can reset every transaction; the shop setup stays', async () => {
  const owner = (await login('owner', 'owner', 'owner')).token;
  const op = (await login('operator', 'Qori', 'Qori')).token;
  let st = (await call('GET', '/state', undefined, owner)).json.state;
  assert.ok(st.ownerReceipts.length && st.bookingHistory.length && st.auditLog.length);
  const snacksBefore = st.snackStock.length, membersBefore = st.ownerMembers.length;
  assert.equal((await call('POST', '/owner/reset-transactions', { confirm: 'RESET', password: 'owner' }, op)).status, 403);
  assert.equal((await call('POST', '/owner/reset-transactions', { confirm: 'reset', password: 'owner' }, owner)).status, 400);
  assert.equal((await call('POST', '/owner/reset-transactions', { confirm: 'RESET', password: 'nope' }, owner)).status, 400);
  const r = await call('POST', '/owner/reset-transactions', { confirm: 'RESET', password: 'owner' }, owner);
  assert.equal(r.status, 200);
  assert.ok(r.json.data.receipts > 0);
  st = r.json.state;
  for (const k of ['ownerReceipts', 'refunds', 'ownerShifts', 'auditLog', 'liveTxns', 'todayBookings', 'upcomingBookings', 'bookingHistory', 'ownerNotices']) assert.deepEqual(st[k], [], k);
  assert.deepEqual(st.billingState, {});
  assert.equal(st.liveCollectedToday, 0);
  assert.equal(st.snackStock.length, snacksBefore);
  assert.equal(st.ownerMembers.length, membersBefore);
  assert.ok(st.ownerMembers.every((m) => m.points === 0 && !m.ledger.length));
  assert.ok(st.addOns.every((a) => a.booked === 0));
  /* numbering starts again */
  const sn = st.snackStock.find((s) => s.qty > 0);
  const rec = await call('POST', '/operator/counter-orders', { method: 'Cash', items: [{ id: sn.id, qty: 1 }] }, op);
  assert.equal(rec.json.data.id, 'RCP-1041');
});

test('backup: owner download and key-protected robot endpoint; no password hashes or signing key', async () => {
  const owner = (await login('owner', 'owner', 'owner')).token;
  const op = (await login('operator', 'Qori', 'Qori')).token;
  assert.equal((await call('GET', '/owner/backup', undefined, op)).status, 403);
  const r = await call('GET', '/owner/backup', undefined, owner);
  assert.equal(r.status, 200);
  const bk = r.json;
  assert.equal(bk.kind, 'backup');
  assert.equal(bk.tables.rooms.length, 8);
  assert.ok(bk.tables.users.length >= 4 && bk.tables.users.every((u) => !('pass_hash' in u)));
  assert.ok(!bk.tables.settings.some((s) => s.key === 'auth_secret'));
  assert.equal(bk.tables.rate_hits, undefined);
  assert.ok(!JSON.stringify(bk).includes('scrypt') && !/[0-9a-f]{32}:[0-9a-f]{128}/.test(JSON.stringify(bk)));

  const off = await call('GET', '/backup');   // BACKUP_KEY not set: off, and it says so
  assert.equal(off.status, 503);
  assert.match(off.json.error, /BACKUP_KEY is not set/);
  process.env.BACKUP_KEY = 'short';
  assert.match((await call('GET', '/backup')).json.error, /shorter than 24/);
  process.env.BACKUP_KEY = '  "' + 'k'.repeat(30) + '"\n';   // pasted with quotes / spaces
  assert.match((await call('GET', '/backup')).json.error, /No backup key/);
  try {
    const res = await fetch(base + '/backup', { headers: { 'X-Backup-Key': 'wrong' } });
    assert.equal(res.status, 401);
    assert.match((await res.json()).error, /does not match/);
    const ok = await fetch(base + '/backup', { headers: { 'X-Backup-Key': ' ' + 'k'.repeat(30) + ' ' } });
    assert.equal(ok.status, 200);
    assert.match(ok.headers.get('content-disposition'), /rad-backup-.*\.json/);
    assert.equal((await ok.json()).tables.rooms.length, 8);
  } finally { delete process.env.BACKUP_KEY; }
});
