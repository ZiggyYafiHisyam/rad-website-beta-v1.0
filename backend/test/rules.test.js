/* Business day (03:00 → 03:00), shop hours, starting cash, per-shift closing,
   gap resolution, 5-minute no-show and prepaid QRIS. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.js';
import { bizDate, bizHour, zonedTs, hourLabel, closeTs, todayStr, bookingDates } from '../src/util.js';

let db, call, stop, loginJson;
test.before(async () => { ({ db, call, stop, login: loginJson } = await startServer()); });
test.after(() => stop());
const login = async (role, name, password) => (await loginJson(role, name, password)).token;

test('the business day runs 03:00 → 03:00', () => {
  assert.equal(bizDate(zonedTs(2026, 12, 4, 1, 30)), '03 Dec 2026');   // 01:30 on the 4th = night of the 3rd
  assert.equal(bizDate(zonedTs(2026, 12, 4, 2, 59)), '03 Dec 2026');
  assert.equal(bizDate(zonedTs(2026, 12, 4, 3, 0)), '04 Dec 2026');
  assert.equal(bizHour(zonedTs(2026, 12, 4, 0, 10)), 24);
  assert.equal(bizHour(zonedTs(2026, 12, 3, 23, 10)), 23);
  assert.equal(hourLabel(24), '00.00');
  assert.equal(closeTs('03 Dec 2026'), zonedTs(2026, 12, 4, 2, 30));   // default closing 02:30
});

test('slots run 10.00 … 00.00; a midnight slot belongs to the night of its date', async () => {
  const st = (await call('GET', '/state')).json.state;
  assert.equal(st.bookingRules.slotCount, 15);
  const tomorrow = bookingDates()[1];
  const r = await call('POST', '/public/bookings', { boxId: 'billing-tv4', date: tomorrow, startIdx: 14, endIdx: 14, name: 'Malam', wa: '0812-7000-0001', method: 'Cash di Lokasi' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.start, '00.00');
  assert.equal(r.json.data.end, '01.00');
  assert.equal(r.json.data.afterMidnight, true);
  assert.equal(r.json.data.date, tomorrow);
  const b = await db.get('SELECT * FROM bookings WHERE code=?', r.json.data.code);
  assert.equal(b.time, '00:00');
  assert.equal(bizDate(b.slot_ts), tomorrow);          // midnight after `tomorrow`
  assert.ok(r.json.data.code.indexOf(tomorrow.slice(0, 2)) !== -1);   // the code carries the play date
  assert.ok(r.json.state.slotsByDate[tomorrow]['billing-tv4'].includes(14));
});

test('owner edits hours, no-show minutes and starting cash; limits enforced', async () => {
  const owner = await login('owner', 'owner', 'owner');
  const op = await login('operator', 'Zeke', 'Zeke');
  const put = (b, t = owner) => call('PUT', '/owner/shop-rules', b, t);
  const ok = { openHour: 10, lastStart: '00:00', close: '02:30', graceMin: 5, drawerFloat: 200000 };
  assert.equal((await put(ok, op)).status, 403);
  assert.equal((await put({ ...ok, close: '03:00' })).status, 400);            // past 02:30
  assert.equal((await put({ ...ok, lastStart: '02:00' })).status, 400);        // would end after closing
  assert.equal((await put({ ...ok, lastStart: '23:30' })).status, 400);        // not on the hour
  assert.equal((await put({ ...ok, graceMin: 0 })).status, 400);
  const r = await put(ok);
  assert.equal(r.status, 200);
  assert.equal(r.json.state.bookingRules.closeLabel, '02.30');
  assert.match(r.json.state.ownerNotices[0].body, /starting cash Rp 200\.000/);
  const st = (await call('GET', '/state', undefined, op)).json.state;
  assert.equal(st.closeExpect.float, 200000);
});

test('closing covers only the money since the previous closing; gaps can be resolved', async () => {
  const owner = await login('owner', 'owner', 'owner');
  const op = await login('operator', 'Qori', 'Qori');
  /* the demo history has receipts at fixed clock times that may still be ahead today */
  await db.run('UPDATE receipts SET ts=LEAST(ts, ?)', Date.now() - 60000);
  await db.run('UPDATE refunds SET ts=LEAST(ts, ?), settled_ts=LEAST(settled_ts, ?)', Date.now() - 60000, Date.now() - 60000);
  /* first closing settles everything taken so far */
  let st = (await call('GET', '/state', undefined, op)).json.state;
  const e1 = st.closeExpect;
  let r = await call('POST', '/operator/shift/close', { cashActual: e1.cash, qrisActual: e1.qris, snackCounts: {} }, op);
  assert.equal(r.status, 200);
  st = r.json.state;
  assert.deepEqual([st.closeExpect.cash, st.closeExpect.qris, st.closeExpect.payments], [200000, 0, 0]);   // only the float left
  /* one cash sale, then a closing that is Rp 2.000 short */
  const sn = st.snackStock.find((s) => s.qty > 0);
  r = await call('POST', '/operator/counter-orders', { method: 'Cash', items: [{ id: sn.id, qty: 1 }] }, op);
  assert.equal(r.json.state.closeExpect.cash, 200000 + sn.price);
  r = await call('POST', '/operator/shift/close', { cashActual: 200000 + sn.price - 2000, qrisActual: 0, snackCounts: {} }, op);
  const shifts = (await call('GET', '/state', undefined, owner)).json.state.ownerShifts;
  const [last, prev] = shifts;
  assert.equal(last.disc, -2000);
  assert.equal(last.total, sn.price);          // money taken this period — not the whole day, not the float
  assert.equal(last.float, 200000);
  assert.equal(last.resolved, false);
  assert.equal(prev.resolved, true);           // a matching count needs nothing
  assert.equal((await call('POST', '/owner/shifts/' + last.id + '/resolve', { note: '' }, owner)).status, 400);
  r = await call('POST', '/owner/shifts/' + last.id + '/resolve', { note: 'Qori paid it back' }, owner);
  const res = r.json.state.ownerShifts[0];
  assert.equal(res.resolved, true);
  assert.equal(res.resolvedNote, 'Qori paid it back');
});

test('no-show after 5 minutes for unpaid bookings', async () => {
  const dates = bookingDates();
  const r = await call('POST', '/public/bookings', { boxId: 'billing-vip', date: dates[2], startIdx: 5, endIdx: 5, name: 'Telat', wa: '0812-7000-0002', method: 'QRIS' });
  const code = r.json.data.code;
  await db.run('UPDATE bookings SET slot_ts=? WHERE code=?', Date.now() - 4 * 60000, code);
  assert.equal((await call('GET', '/public/bookings/' + code)).json.data.status, 'pending');   // 4 min: still held
  await db.run('UPDATE bookings SET slot_ts=? WHERE code=?', Date.now() - 6 * 60000, code);
  assert.equal((await call('GET', '/public/bookings/' + code)).json.data.status, 'expired');   // 6 min: released
});

test('prepaid QRIS: counted when confirmed, never charged twice at checkout', async () => {
  const op = await login('operator', 'Mutya', 'Mutya');
  let st = (await call('GET', '/state', undefined, op)).json.state;
  const free = st.slotsTaken['billing-tv1'];
  const idx = [...Array(st.bookingRules.slotCount).keys()].reverse().find((i) => free.indexOf(i) === -1);
  if (idx === undefined) return;   // nothing bookable left today
  const b = await call('POST', '/public/bookings', { boxId: 'billing-tv1', startIdx: idx, endIdx: idx, name: 'Prepay', wa: '0812-7000-0003', method: 'QRIS' });
  assert.equal(b.status, 200, JSON.stringify(b.json));
  st = (await call('GET', '/state', undefined, op)).json.state;
  const qrisBefore = st.closeExpect.qris;
  const bk = st.todayBookings.find((x) => x.code === b.json.data.code);
  let r = await call('POST', '/operator/bookings/' + bk.dbId + '/confirm-qris', undefined, op);
  assert.equal(r.status, 200);
  const pre = r.json.state.ownerReceipts.find((x) => x.kind === 'prepaid');
  assert.ok(pre && pre.total === bk.total && pre.method === 'QRIS');
  assert.equal(r.json.state.closeExpect.qris, qrisBefore + bk.total);   // in this shift's QRIS
  r = await call('POST', '/operator/sessions/from-booking', { bookingId: bk.dbId }, op);
  assert.equal(r.json.state.billingState['billing-tv1'].prepaid, bk.total);
  /* nothing extra: the bill is fully prepaid, no payment method needed */
  r = await call('POST', '/operator/sessions/billing-tv1/checkout', { reason: 'selesai' }, op);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.total, 0);
  assert.equal(r.json.data.prepaid, bk.total);
  assert.equal(r.json.data.prepaidRef, pre.id);
  assert.equal(r.json.state.closeExpect.qris, qrisBefore + bk.total);   // not counted twice
});
