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
  assert.equal(last.cashStatus, 'open');
  assert.equal((await call('POST', '/owner/shifts/' + last.id + '/resolve', { part: 'cash' }, owner)).status, 400);   // no status
  /* a shortage settled as kasbon: on Qori's tab until paid back */
  r = await call('POST', '/owner/shifts/' + last.id + '/resolve', { part: 'cash', status: 'kasbon', note: 'Qori pays Friday' }, owner);
  assert.equal(r.status, 200);
  const res = r.json.state.ownerShifts[0];
  assert.equal(res.cashStatus, 'kasbon');
  assert.equal(res.resolved, true);
  const k = r.json.state.kasbon[0];
  assert.deepEqual([k.operator, k.kind, k.amount, k.paid], ['Qori', 'cash', 2000, false]);
  assert.equal((await call('POST', '/owner/shifts/' + last.id + '/resolve', { part: 'cash', status: 'misinput' }, owner)).status, 409);   // settled once
  r = await call('POST', '/owner/kasbon/' + k.id + '/paid', {}, owner);
  assert.equal(r.json.state.kasbon[0].paid, true);
  /* the monthly statistics list the gap and how it was settled */
  const stats = (await call('GET', '/owner/stats?months=1', undefined, owner)).json.data;
  const g = stats.gaps.find((x) => x.id === last.id);
  assert.deepEqual([g.cashStatus, g.kasbon, g.kasbonPaid], ['kasbon', 2000, 2000]);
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
  await db.run('UPDATE bookings SET slot_ts=? WHERE id=?', Date.now() - 60000, bk.dbId);   // its start time has come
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

test('snack gaps: misinput keeps stock, kasbon corrects stock to the shelf count; overage cannot be kasbon', async () => {
  const owner = await login('owner', 'owner', 'owner');
  const op = await login('operator', 'Zeke', 'Zeke');
  let st = (await call('GET', '/state', undefined, op)).json.state;
  const [a, b2] = st.snackStock.filter((s) => s.qty >= 3);
  const e = st.closeExpect;
  /* a: 2 missing; b2: 1 extra */
  await call('POST', '/operator/shift/close', { cashActual: e.cash + 1000, qrisActual: e.qris, snackCounts: { [a.id]: a.qty - 2, [b2.id]: b2.qty + 1 } }, op);
  st = (await call('GET', '/state', undefined, owner)).json.state;
  const sh = st.ownerShifts[0];
  assert.deepEqual([sh.cashStatus, sh.snackStatus], ['open', 'open']);
  assert.equal((await call('POST', '/owner/shifts/' + sh.id + '/resolve', { part: 'cash', status: 'kasbon' }, owner)).status, 400);   // +1.000 over
  assert.equal((await call('POST', '/owner/shifts/' + sh.id + '/resolve', { part: 'cash', status: 'misinput', note: 'typo' }, owner)).status, 200);
  const net = sh.snackGapValue;   // −2 × a.price + 1 × b2.price
  const r = await call('POST', '/owner/shifts/' + sh.id + '/resolve', { part: 'snack', status: net < 0 ? 'kasbon' : 'misinput' }, owner);
  assert.equal(r.status, 200);
  if (net < 0) {
    assert.equal(r.json.state.snackStock.find((s) => s.id === a.id).qty, a.qty - 2);   // stock follows the shelf
    assert.equal(r.json.state.kasbon.find((k) => k.shift === sh.id).amount, -net);
  }
  assert.equal(r.json.state.ownerShifts[0].snackStatus, net < 0 ? 'kasbon' : 'misinput');
});

test('redeem: a reward is free play time on its own TVs / rooms; points are spent for good', async () => {
  const owner = await login('owner', 'owner', 'owner');
  const op = await login('operator', 'Zeke', 'Zeke');
  const tvs = ['billing-tv1', 'billing-tv2', 'billing-tv3', 'billing-tv4'];
  /* the editor wants rooms and hours */
  assert.equal((await call('PUT', '/owner/rewards', { rp: 5000, pts: 5, rows: [{ name: 'X', cost: 50, hours: 1, rooms: [] }] }, owner)).status, 400);
  let r = await call('PUT', '/owner/rewards', { rp: 5000, pts: 5, rows: [
    { name: 'Free Reguler PS5 · 1 jam', cost: 100, hours: 1, rooms: tvs },
    { name: 'Free Private Room · 2 jam', cost: 150, hours: 2, rooms: ['billing-private'] }] }, owner);
  assert.equal(r.status, 200);
  const [reg, priv] = r.json.state.rewardCatalog;
  assert.deepEqual(reg.rooms, tvs);
  const st = (await call('GET', '/state', undefined, op)).json.state;
  const m = st.ownerMembers.find((x) => x.points >= 250);
  const pts = () => call('GET', '/state', undefined, op).then((x) => x.json.state.ownerMembers.find((y) => y.id === m.id).points);
  const rate = (id) => st.LIVE_ROOMS.find((x) => x.id === id).rate;
  /* needs a running bill, and the right one */
  assert.equal((await call('POST', '/operator/redeem', { memberId: m.id, rewardId: reg.id }, op)).status, 400);
  assert.equal((await call('POST', '/operator/redeem', { memberId: m.id, rewardId: reg.id, boxId: 'billing-tv1' }, op)).status, 409);
  await call('POST', '/operator/sessions', { boxId: 'billing-tv1', customer: m.name, mode: 'personal' }, op);
  await call('POST', '/operator/sessions', { boxId: 'billing-private', customer: m.name, mode: 'personal' }, op);
  assert.equal((await call('POST', '/operator/redeem', { memberId: m.id, rewardId: priv.id, boxId: 'billing-tv1' }, op)).status, 409);
  const poor = st.ownerMembers.find((x) => x.points < 100);
  if (poor) assert.equal((await call('POST', '/operator/redeem', { memberId: poor.id, rewardId: reg.id, boxId: 'billing-tv1' }, op)).status, 409);
  /* free 1 jam on TV 1 → exactly one hour of TV 1 off */
  r = await call('POST', '/operator/redeem', { memberId: m.id, rewardId: reg.id, boxId: 'billing-tv1' }, op);
  assert.equal(r.status, 200);
  const line = r.json.state.sessionCharges['billing-tv1'].find((c) => c.kind === 'reward');
  assert.deepEqual([line.price, line.pts], [-rate('billing-tv1'), 100]);
  assert.equal(await pts(), m.points - 100);
  /* operator takes it off by mistake → points back; then puts it on again */
  await call('DELETE', '/operator/sessions/billing-tv1/rewards/' + line.id, undefined, op);
  assert.equal(await pts(), m.points);
  await call('POST', '/operator/redeem', { memberId: m.id, rewardId: reg.id, boxId: 'billing-tv1' }, op);
  /* played 1:59 → 2 jam, minus one free hour */
  await db.run('UPDATE sessions SET started_at=started_at-7140000, resumed_at=resumed_at-7140000 WHERE box_id=?', 'billing-tv1');
  r = await call('POST', '/operator/sessions/billing-tv1/checkout', { method: 'Cash' }, op);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.hours, 2);
  assert.equal(r.json.data.total, r.json.data.roomAmt - rate('billing-tv1'));
  /* free 2 jam on a 1-jam personal bill: the room is free, nothing comes back, snacks are still paid */
  r = await call('POST', '/operator/redeem', { memberId: m.id, rewardId: priv.id, boxId: 'billing-private' }, op);
  assert.equal(r.status, 200);
  const before = await pts();
  r = await call('POST', '/operator/sessions/billing-private/checkout', { method: 'Cash' }, op);
  assert.equal(r.json.data.total, 0);
  assert.equal(r.json.data.charges.find((c) => c.kind === 'reward').price, -r.json.data.roomAmt);
  assert.equal(await pts(), before);
});

test('owner sets a TV / room photo; customers get it in the room list', async () => {
  const owner = await login('owner', 'owner', 'owner');
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  let r = await call('PUT', '/owner/rooms/billing-vip/photo', { image: 'data:image/png;base64,' + png }, owner);
  assert.equal(r.status, 200);
  const url = (await call('GET', '/state')).json.state.LIVE_ROOMS.find((x) => x.id === 'billing-vip').photo;
  assert.match(url, /^\/api\/room-photo\/billing-vip\?v=\d+$/);
  assert.equal((await call('GET', url.replace('/api', ''))).status, 200);
  assert.equal((await call('PUT', '/owner/rooms/billing-nope/photo', { image: 'data:image/png;base64,' + png }, owner)).status, 404);
  r = await call('DELETE', '/owner/rooms/billing-vip/photo', undefined, owner);
  assert.equal(r.json.state.LIVE_ROOMS.find((x) => x.id === 'billing-vip').photo, null);
});

test('rewards saved before TVs / rooms existed get linked from their names', async () => {
  await db.run('DELETE FROM rewards');
  await db.run("INSERT INTO rewards (name,cost) VALUES ('Free reguler ps5 - 1 jam',100),('Free 2 jam VIP Room',200),('Lanyard',20)");
  const { prepareForTest } = await import('../src/db.js').then((m) => ({ prepareForTest: m.guessRewardRooms }));
  const rooms = await db.all('SELECT id,name,type,console FROM rooms ORDER BY sort');
  assert.deepEqual(prepareForTest('Free reguler ps5 - 1 jam', rooms).rooms, ['billing-tv1', 'billing-tv2', 'billing-tv3', 'billing-tv4']);
  assert.deepEqual(prepareForTest('Free 2 jam VIP Room', rooms), { rooms: ['billing-vip'], hours: 2 });
  assert.deepEqual(prepareForTest('Lanyard', rooms).rooms, []);
});
