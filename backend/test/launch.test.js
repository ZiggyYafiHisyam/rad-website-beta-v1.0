/* Pre-launch rules: future-date booking, per-phone cap, no-show release,
   captcha, single pricing rule, real statistics, migrations, production guards. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { createDb } from '../src/db.js';
import { createApp } from '../src/server.js';
import { priceFor, bookingDates, BOOKING_DAYS_AHEAD } from '../src/util.js';

const here = path.dirname(fileURLToPath(import.meta.url));
let server, base;
const db = createDb(':memory:');

test.before(async () => {
  await new Promise((ok) => { server = createApp(db).listen(0, ok); });
  base = 'http://localhost:' + server.address().port + '/api';
});
test.after(() => server.close());

async function call(method, p, body, token) {
  const res = await fetch(base + p, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch (e) { json = text; }
  return { status: res.status, json };
}
const login = async (role, name, password) => (await call('POST', '/auth/login', { role, name, password })).json.token;
const book = (o) => call('POST', '/public/bookings', { boxId: 'billing-tv2', startIdx: 3, endIdx: 4, name: 'Budi Santoso', wa: '0813-1111-0001', method: 'Cash di Lokasi', ...o });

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

  const op = await login('operator', 'Qori', 'rad1234');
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
  assert.equal((await book({ boxId: 'billing-tv5', wa: '12' })).status, 400);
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
  assert.equal(g.json.data.validUntil, '13.15');    // 13.00 slot + 15 min grace
});

test('no-show release frees the slot, logs it, and the booking reads as expired', async () => {
  const dates = bookingDates();
  const r = await book({ date: dates[6], boxId: 'billing-lounge', wa: '0899-0000-4444' });
  assert.equal(r.status, 200);
  const code = r.json.data.code;
  /* pretend the slot started 16 minutes ago */
  db.prepare('UPDATE bookings SET slot_ts=? WHERE code=?').run(Date.now() - 16 * 60000, code);
  const st = (await call('GET', '/state')).json.state;
  assert.ok(!st.slotsByDate[dates[6]]['billing-lounge'].includes(3));
  assert.equal((await call('GET', '/public/bookings/' + code)).json.data.status, 'expired');
  const owner = await login('owner', 'owner', 'owner1234');
  const audit = (await call('GET', '/state', undefined, owner)).json.state.auditLog;
  assert.ok(audit.some((a) => a.action === 'No-show release' && a.reason.indexOf(code) !== -1));
  /* the phone is free to book again */
  assert.equal((await book({ date: dates[6], boxId: 'billing-lounge', wa: '0899-0000-4444' })).status, 200);
});

test('captcha is enforced once TURNSTILE_SECRET_KEY is set', async () => {
  db.prepare("DELETE FROM rate_hits WHERE bucket='booking'").run();   // earlier tests used up this IP's allowance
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
  db.prepare("DELETE FROM rate_hits WHERE bucket='booking'").run();
  await book({ boxId: 'nope' });   // counted like any attempt
  const { key } = db.prepare("SELECT key FROM rate_hits WHERE bucket='booking'").get();
  const add = db.prepare("INSERT INTO rate_hits (bucket,key,ts) VALUES ('booking',?,?)");
  for (let i = 0; i < 9; i++) add.run(key, Date.now());
  const r = await book({ boxId: 'billing-private', wa: '0811-7777-9999' });
  assert.equal(r.status, 429);
  db.prepare("DELETE FROM rate_hits WHERE bucket='booking'").run();
});

test('statistics come from real receipts, refunds and shifts', async () => {
  const owner = await login('owner', 'owner', 'owner1234');
  const op = await login('operator', 'Zeke', 'rad1234');
  assert.equal((await call('GET', '/owner/stats', undefined, op)).status, 403);
  const s = (await call('GET', '/owner/stats?months=3', undefined, owner)).json.data;
  assert.equal(s.months.length, 3);
  assert.equal(s.months[0].key, s.today.slice(0, 7));
  const gross = s.days.reduce((t, d) => t + d.total, 0);
  const receipts = db.prepare('SELECT COALESCE(SUM(total),0) s FROM receipts').get().s;
  assert.equal(gross, receipts);
  const day = s.days[s.days.length - 1];
  assert.equal(day.rent + day.fnb, day.total);
  assert.equal(day.cash + day.qris, day.total);
  assert.ok(s.rooms.length && s.operators.length && s.hours.length);
  assert.ok(s.snacks.some((x) => x.name === 'Pucuk' || x.name === 'Cimory'));
});

test('migration: an older database loses weekend rates and gains the new booking columns', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'rad-')), 'old.sqlite');
  const old = new Database(file);
  old.exec(`CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, role TEXT NOT NULL, name TEXT NOT NULL, pass_hash TEXT NOT NULL, UNIQUE (role, name));
    INSERT INTO users (role,name,pass_hash) VALUES ('owner','owner','x:y');
    CREATE TABLE rooms (id TEXT PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL, console TEXT NOT NULL,
      amenities TEXT NOT NULL, rate INTEGER NOT NULL, weekend INTEGER NOT NULL, maintenance INTEGER NOT NULL DEFAULT 0, sort INTEGER NOT NULL);
    INSERT INTO rooms VALUES ('billing-tv1','TV 1','tv','ps5','Reguler · PS 5',50000,55000,0,0);
    CREATE TABLE bookings (
      id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL UNIQUE, box_id TEXT NOT NULL,
      room TEXT NOT NULL, cust TEXT NOT NULL, phone TEXT, time TEXT NOT NULL, hours INTEGER NOT NULL,
      method TEXT NOT NULL, member_phone TEXT, note TEXT, addons TEXT NOT NULL DEFAULT '[]',
      total INTEGER NOT NULL DEFAULT 0, date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','started','deleted')),
      ts INTEGER NOT NULL);
    INSERT INTO bookings (code,box_id,room,cust,time,hours,method,date,ts) VALUES ('CASH01-01012026-001','billing-tv1','TV 1','A','19:00',1,'Cash','01 Jan 2026',1);`);
  old.close();
  const m = createDb(file);
  const cols = m.prepare('PRAGMA table_info(rooms)').all().map((c) => c.name);
  assert.ok(!cols.includes('weekend'));
  const b = m.prepare('SELECT * FROM bookings').get();
  assert.ok(b.slot_ts > 0);
  m.prepare("UPDATE bookings SET status='expired'").run();   // the new status is allowed
  m.close();
});

test('production refuses to start without AUTH_SECRET or with demo passwords', () => {
  const run = (env) => spawnSync(process.execPath, ['-e', "import('./src/db.js').then(m=>{m.createDb(':memory:');console.log('STARTED')}).catch(e=>{console.log('REFUSED '+e.message)})"],
    { cwd: path.join(here, '..'), env: { PATH: process.env.PATH, NODE_ENV: 'production', ...env }, encoding: 'utf8' }).stdout;
  assert.match(run({}), /REFUSED .*SEED_OPERATOR_PASSWORD/);
  assert.match(run({ SEED_OPERATOR_PASSWORD: 'longenough1', SEED_OWNER_PASSWORD: 'longenough2' }), /REFUSED .*AUTH_SECRET/);
  assert.match(run({ SEED_OPERATOR_PASSWORD: 'longenough1', SEED_OWNER_PASSWORD: 'longenough2', AUTH_SECRET: 'x'.repeat(40) }), /STARTED/);
});
