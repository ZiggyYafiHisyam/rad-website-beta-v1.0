/* Pre-launch rules: future-date booking, per-phone cap, no-show release,
   captcha, single pricing rule, real statistics. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.js';
import { priceFor, billedHours, bookingDates, BOOKING_DAYS_AHEAD } from '../src/util.js';

let db, call, stop, loginJson;
test.before(async () => { ({ db, call, stop, login: loginJson } = await startServer()); });
test.after(() => stop());
const login = async (role, name, password) => (await loginJson(role, name, password)).token;
const book = (o) => call('POST', '/public/bookings', { boxId: 'billing-tv2', startIdx: 3, endIdx: 4, name: 'Budi Santoso', wa: '0813-1111-0001', method: 'Cash di Lokasi', ...o });

test('counter billing charges every started hour, minimum 1', () => {
  assert.deepEqual([0, 1, 20 * 60, 3600, 3601, 2 * 3600 + 59 * 60].map(billedHours), [1, 1, 1, 1, 2, 3]);
});

test('one pricing rule: 50k / 95k / 140k / 190k, part hours pro-rated', () => {
  assert.deepEqual([1, 2, 3, 4].map((h) => priceFor(50000, h)), [50000, 95000, 140000, 190000]);
  assert.equal(priceFor(50000, 0.5), 25000);
  assert.equal(priceFor(50000, 1.5), 72500);
  assert.equal(priceFor(50000, 0), 0);
});

test('booking window is today plus the configured days ahead', async () => {
  const st = (await call('GET', '/state')).json.state;
  assert.equal(st.bookingDates.length, BOOKING_DAYS_AHEAD + 1);
  assert.equal(st.bookingDates[0].date, st.today);
  assert.equal(Object.keys(st.slotsByDate).length, BOOKING_DAYS_AHEAD + 1);
  assert.equal(st.LIVE_ROOMS[0].weekend, undefined);
  const r = await book({ date: '01 Jan 2020' });
  assert.equal(r.status, 400);
});

test('future-date booking: blocks only its own date, code carries the play date, starts only on the day', async () => {
  const dates = bookingDates();
  const later = dates[3];
  const r = await book({ date: later, wa: '0813-1111-0002' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const d = r.json.data;
  assert.equal(d.date, later);
  assert.equal(d.total, 95000);
  const [dd, mon, yyyy] = later.split(' ');
  assert.ok(d.code.indexOf(dd) !== -1 && d.code.endsWith('-001') && d.code.indexOf(yyyy) !== -1, d.code + ' ' + mon);
  assert.deepEqual(r.json.state.slotsByDate[later]['billing-tv2'].filter((i) => i === 3 || i === 4), [3, 4]);
  assert.ok(!r.json.state.slotsByDate[dates[2]]['billing-tv2'].includes(3));
  assert.equal((await book({ date: later, wa: '0813-1111-0003' })).status, 409);

  const op = await login('operator', 'Qori', 'Qori');
  const st = (await call('GET', '/state', undefined, op)).json.state;
  const up = st.upcomingBookings.find((b) => b.code === d.code);
  assert.ok(up, 'operator sees the upcoming booking');
  assert.ok(!st.todayBookings.some((b) => b.code === d.code));
  assert.equal((await call('POST', '/operator/sessions/from-booking', { bookingId: up.dbId }, op)).status, 409);
});

test('a phone number can hold at most two pending bookings', async () => {
  const dates = bookingDates();
  const wa = '0857-2222-3333';
  assert.equal((await book({ date: dates[1], boxId: 'billing-tv5', wa })).status, 200);
  assert.equal((await book({ date: dates[2], boxId: 'billing-tv5', wa: '0857 2222 3333' })).status, 200);
  const third = await book({ date: dates[4], boxId: 'billing-tv5', wa: '+62857-2222-3333'.replace('+62', '0') });
  assert.equal(third.status, 409);
  assert.match(third.json.error, /2 booking aktif/);
  assert.equal((await book({ date: dates[3], boxId: 'billing-tv5', wa: '12' })).status, 400);
});

test('public booking lookup masks the phone number and shows the no-show rule', async () => {
  const dates = bookingDates();
  const r = await book({ date: dates[5], boxId: 'billing-vip', name: 'Sinta Maharani Putri', wa: '0813-9999-1234', method: 'QRIS' });
  assert.equal(r.status, 200);
  assert.equal(r.json.data.wa, '0813-9999-1234');   // the person who just booked sees it
  const g = await call('GET', '/public/bookings/' + r.json.data.code);
  assert.equal(g.json.data.wa, '0813-****-1234');
  assert.equal(g.json.data.name, 'Sinta M. P.');
  assert.equal(g.json.data.status, 'pending');
  assert.equal(g.json.data.validUntil, '13.05');    // 13.00 slot + 5 min grace (default)
});

test('no-show release frees the slot, logs it, and the booking reads as expired', async () => {
  const dates = bookingDates();
  const r = await book({ date: dates[6], boxId: 'billing-lounge', wa: '0899-0000-4444' });
  assert.equal(r.status, 200);
  const code = r.json.data.code;
  /* pretend the slot started 16 minutes ago */
  await db.run('UPDATE bookings SET slot_ts=? WHERE code=?', Date.now() - 16 * 60000, code);
  const st = (await call('GET', '/state')).json.state;
  assert.ok(!st.slotsByDate[dates[6]]['billing-lounge'].includes(3));
  assert.equal((await call('GET', '/public/bookings/' + code)).json.data.status, 'expired');
  const owner = await login('owner', 'owner', 'owner');
  const audit = (await call('GET', '/state', undefined, owner)).json.state.auditLog;
  assert.ok(audit.some((a) => a.action === 'No-show release' && a.reason.indexOf(code) !== -1));
  /* the phone is free to book again */
  assert.equal((await book({ date: dates[6], boxId: 'billing-lounge', wa: '0899-0000-4444' })).status, 200);
});

test('captcha is enforced once TURNSTILE_SECRET_KEY is set', async () => {
  await db.run("DELETE FROM rate_hits WHERE bucket='booking'");   // earlier tests used up this IP's allowance
  process.env.TURNSTILE_SECRET_KEY = 'test-secret';
  try {
    const r = await book({ boxId: 'billing-private', wa: '0811-7777-8888' });
    assert.equal(r.status, 400);
    assert.match(r.json.error, /captcha/i);
    assert.equal((await call('GET', '/health')).json.captcha, true);
  } finally {
    delete process.env.TURNSTILE_SECRET_KEY;
  }
});

test('booking rate limit is persistent and per IP', async () => {
  await db.run("DELETE FROM rate_hits WHERE bucket='booking'");
  await book({ boxId: 'nope' });   // counted like any attempt
  const { key } = await db.get("SELECT key FROM rate_hits WHERE bucket='booking'");
  for (let i = 0; i < 9; i++) await db.run("INSERT INTO rate_hits (bucket,key,ts) VALUES ('booking',?,?)", key, Date.now());
  const r = await book({ boxId: 'billing-private', wa: '0811-7777-9999' });
  assert.equal(r.status, 429);
  await db.run("DELETE FROM rate_hits WHERE bucket='booking'");
});

test('statistics come from real receipts, refunds and shifts', async () => {
  const owner = await login('owner', 'owner', 'owner');
  const op = await login('operator', 'Zeke', 'Zeke');
  assert.equal((await call('GET', '/owner/stats', undefined, op)).status, 403);
  const s = (await call('GET', '/owner/stats?months=3', undefined, owner)).json.data;
  assert.equal(s.months.length, 3);
  assert.equal(s.months[0].key, s.today.slice(0, 7));
  const gross = s.days.reduce((t, d) => t + d.total, 0);
  const receipts = (await db.get('SELECT COALESCE(SUM(total),0) AS s FROM receipts')).s;
  assert.equal(gross, receipts);
  const day = s.days[s.days.length - 1];
  assert.equal(day.rent + day.fnb, day.total);
  assert.equal(day.cash + day.qris, day.total);
  assert.ok(s.rooms.length && s.operators.length && s.hours.length);
  assert.ok(s.snacks.some((x) => x.name === 'Pucuk' || x.name === 'Cimory'));
});

test('my bookings by WhatsApp number: active list, history, masked; paid QRIS is never auto-released', async () => {
  const dates = bookingDates();
  const wa = '0877-1234-5678';
  const a = await book({ date: dates[1], boxId: 'billing-private', wa, name: 'Rani Putri', method: 'QRIS' });
  assert.equal(a.status, 200);
  const b = await book({ date: dates[2], boxId: 'billing-private', wa });
  assert.equal(b.status, 200);
  let r = await call('POST', '/public/my-bookings', { phone: '087712345678' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.data.map((x) => x.code), [a.json.data.code, b.json.data.code]);
  assert.equal(r.json.data[0].wa, '0877-****-5678');
  assert.equal(r.json.data[0].name, 'Rani P.');
  assert.equal((await call('POST', '/public/my-bookings', { phone: '12' })).status, 400);
  assert.deepEqual((await call('POST', '/public/my-bookings', { phone: wa, history: true })).json.data, []);

  /* operator confirms the QRIS one; both slots then "start" 16 minutes ago */
  const op = await login('operator', 'Zeke', 'Zeke');
  const st = (await call('GET', '/state', undefined, op)).json.state;
  const qb = st.upcomingBookings.find((x) => x.code === a.json.data.code);
  assert.equal((await call('POST', '/operator/bookings/' + qb.dbId + '/confirm-qris', undefined, op)).status, 200);
  await db.run('UPDATE bookings SET slot_ts=? WHERE code = ANY(?)', Date.now() - 16 * 60000, [a.json.data.code, b.json.data.code]);
  r = await call('POST', '/public/my-bookings', { phone: wa });
  assert.deepEqual(r.json.data.map((x) => x.code), [a.json.data.code]);          // paid QRIS kept
  assert.equal(r.json.data[0].paid, true);
  const h = (await call('POST', '/public/my-bookings', { phone: wa, history: true })).json.data;
  assert.deepEqual(h.map((x) => [x.code, x.status]), [[b.json.data.code, 'expired']]);
});
