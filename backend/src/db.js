/* Postgres (Neon) schema, connection and first-run seed.

   Connection: DATABASE_URL (Neon's pooled connection string), or POSTGRES_URL
   as Vercel's Neon integration names it.

   The first request after a cold start creates any missing tables and, on an
   empty database, seeds the shop: settings, the staff accounts and the eight
   TVs / rooms. Everything else (members, bookings, receipts, snacks, add-ons,
   rewards, feedback…) starts empty and is entered through the app.
   SEED_DEMO=1 also seeds sample history — the automated tests use it.

   Every write transaction takes one shared advisory lock, so writes run one
   at a time: two people can never book the same
   slot or be handed the same receipt number, however many serverless
   instances are running. */
import pg from 'pg';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hashPassword, setSecret } from './auth.js';
import { fmtDate, fmtCompact, parts, slotTs, RULE_DEFAULTS, setRules, bizDate, todayStr } from './util.js';

/* BIGINT (timestamps, COUNT) and NUMERIC (SUM) arrive as strings by default */
pg.types.setTypeParser(20, (v) => parseInt(v, 10));
pg.types.setTypeParser(1700, (v) => parseFloat(v));

const WRITE_LOCK = 72627;   // any constant; one lock for all writes

export function databaseUrl() {
  return process.env.DATABASE_URL || process.env.POSTGRES_URL || '';
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('operator','owner')),
  name TEXT NOT NULL,
  pass_hash TEXT NOT NULL,
  UNIQUE (role, name)
);

CREATE TABLE IF NOT EXISTS rooms (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL, console TEXT NOT NULL,
  amenities TEXT NOT NULL, rate INTEGER NOT NULL,
  maintenance INTEGER NOT NULL DEFAULT 0, sort INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS snacks (
  id SERIAL PRIMARY KEY, code TEXT, name TEXT NOT NULL,
  qty INTEGER NOT NULL, cost INTEGER NOT NULL DEFAULT 0, price INTEGER NOT NULL,
  low INTEGER NOT NULL DEFAULT 5, sort INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS addons (
  id SERIAL PRIMARY KEY, name TEXT NOT NULL, price INTEGER NOT NULL,
  scope TEXT NOT NULL DEFAULT 'all', units INTEGER NOT NULL DEFAULT 0,
  booked INTEGER NOT NULL DEFAULT 0, upgrades_to TEXT, sort INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS rewards (
  id SERIAL PRIMARY KEY, name TEXT NOT NULL, cost INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS members (
  id SERIAL PRIMARY KEY, name TEXT NOT NULL, phone TEXT NOT NULL UNIQUE,
  points INTEGER NOT NULL DEFAULT 0, joined TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS member_ledger (
  id SERIAL PRIMARY KEY,
  member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  ts BIGINT NOT NULL, source TEXT NOT NULL, pts INTEGER NOT NULL, dropped INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS member_requests (
  id SERIAL PRIMARY KEY, name TEXT NOT NULL, phone TEXT NOT NULL,
  by TEXT NOT NULL, ts BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS notices (
  id SERIAL PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL,
  to_who TEXT NOT NULL, ts BIGINT NOT NULL, unread INTEGER NOT NULL DEFAULT 1
);

/* status: pending (waiting) · started (became a session) · deleted (operator
   removed it) · expired (no-show, released automatically).
   slot_ts: when the first booked hour begins — drives the no-show release. */
CREATE TABLE IF NOT EXISTS bookings (
  id SERIAL PRIMARY KEY, code TEXT NOT NULL UNIQUE, box_id TEXT NOT NULL,
  room TEXT NOT NULL, cust TEXT NOT NULL, phone TEXT, time TEXT NOT NULL, hours INTEGER NOT NULL,
  method TEXT NOT NULL, member_phone TEXT, note TEXT, addons TEXT NOT NULL DEFAULT '[]',
  total INTEGER NOT NULL DEFAULT 0, date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','started','deleted','expired')),
  ts BIGINT NOT NULL, slot_ts BIGINT
);
CREATE INDEX IF NOT EXISTS bookings_pending ON bookings(status, slot_ts);
CREATE INDEX IF NOT EXISTS bookings_date ON bookings(date);

CREATE TABLE IF NOT EXISTS sessions (
  box_id TEXT PRIMARY KEY, mode TEXT NOT NULL CHECK (mode IN ('fixed','personal')),
  customer TEXT NOT NULL, total_sec INTEGER NOT NULL DEFAULT 0, rate INTEGER NOT NULL,
  started_at BIGINT NOT NULL, paused INTEGER NOT NULL DEFAULT 0,
  elapsed_base INTEGER NOT NULL DEFAULT 0, resumed_at BIGINT,
  method TEXT, member_phone TEXT, operator TEXT
);
CREATE TABLE IF NOT EXISTS session_log (
  id SERIAL PRIMARY KEY, box_id TEXT NOT NULL, ts BIGINT NOT NULL, text TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS session_charges (
  id SERIAL PRIMARY KEY, box_id TEXT NOT NULL, kind TEXT NOT NULL,
  name TEXT NOT NULL, qty INTEGER NOT NULL, price INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS receipts (
  seq INTEGER PRIMARY KEY, date TEXT NOT NULL, ts BIGINT NOT NULL, kind TEXT,
  room TEXT NOT NULL, cust TEXT NOT NULL, hours DOUBLE PRECISION NOT NULL DEFAULT 0,
  room_amt INTEGER NOT NULL DEFAULT 0, charges TEXT NOT NULL DEFAULT '[]', total INTEGER NOT NULL,
  method TEXT NOT NULL, by TEXT NOT NULL, note TEXT, reason TEXT,
  member_name TEXT, member_phone TEXT, pts INTEGER NOT NULL DEFAULT 0,
  pts_balance INTEGER, pts_dropped INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS receipts_date ON receipts(date);
CREATE INDEX IF NOT EXISTS receipts_ts ON receipts(ts);

CREATE TABLE IF NOT EXISTS refunds (
  seq INTEGER PRIMARY KEY, rec_id TEXT NOT NULL, date TEXT NOT NULL, ts BIGINT NOT NULL,
  room TEXT NOT NULL, cust TEXT NOT NULL, paid INTEGER NOT NULL, amount INTEGER NOT NULL,
  method TEXT NOT NULL, pts INTEGER NOT NULL DEFAULT 0, member_phone TEXT, member_name TEXT,
  reason TEXT NOT NULL, by TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  owner_note TEXT NOT NULL DEFAULT '', settled_ts BIGINT
);

CREATE TABLE IF NOT EXISTS shifts (
  seq INTEGER PRIMARY KEY, date TEXT NOT NULL, ts BIGINT NOT NULL, by TEXT NOT NULL,
  cash_expected INTEGER NOT NULL, cash_actual INTEGER NOT NULL,
  qris_expected INTEGER NOT NULL, qris_actual INTEGER NOT NULL,
  disc INTEGER NOT NULL, total INTEGER NOT NULL, refunds INTEGER NOT NULL DEFAULT 0,
  snack_gaps TEXT NOT NULL DEFAULT '[]', snack_gap_value INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS audit_log (
  id SERIAL PRIMARY KEY, ref TEXT NOT NULL, date TEXT NOT NULL, ts BIGINT NOT NULL,
  room TEXT NOT NULL, admin TEXT NOT NULL, action TEXT NOT NULL, type TEXT NOT NULL,
  reason TEXT NOT NULL, booked TEXT, started TEXT, run_edit TEXT, snacks TEXT,
  cust TEXT, phone TEXT
);
CREATE INDEX IF NOT EXISTS audit_ts ON audit_log(ts);

CREATE TABLE IF NOT EXISTS live_txns (
  id SERIAL PRIMARY KEY, date TEXT NOT NULL, ts BIGINT NOT NULL,
  room TEXT NOT NULL, cust TEXT NOT NULL, detail TEXT NOT NULL, amt INTEGER NOT NULL,
  method TEXT NOT NULL, by TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS feedbacks (
  id SERIAL PRIMARY KEY, ts BIGINT NOT NULL, text TEXT NOT NULL,
  pinned INTEGER NOT NULL DEFAULT 0, done INTEGER NOT NULL DEFAULT 0
);

/* profile picture: avatar_v is the upload time (the image itself is in files) */
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='avatar_v') THEN
    ALTER TABLE users ADD COLUMN avatar_v BIGINT;
  END IF;
  /* shift_since: when the operator pressed "Start shift" (NULL = not on shift) */
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='shift_since') THEN
    ALTER TABLE users ADD COLUMN shift_since BIGINT;
  END IF;
  /* QRIS bookings: paid_ts / paid_by are set when an operator confirms the money arrived */
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='bookings' AND column_name='paid_ts') THEN
    ALTER TABLE bookings ADD COLUMN paid_ts BIGINT;
    ALTER TABLE bookings ADD COLUMN paid_by TEXT;
  END IF;
  /* prepaid QRIS: the receipt written when the payment was confirmed, carried
     onto the session so checkout only charges what is left */
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='bookings' AND column_name='prepaid_ref') THEN
    ALTER TABLE bookings ADD COLUMN prepaid_ref TEXT;
    ALTER TABLE sessions ADD COLUMN prepaid INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE sessions ADD COLUMN prepaid_ref TEXT;
    ALTER TABLE receipts ADD COLUMN prepaid INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE receipts ADD COLUMN prepaid_ref TEXT;
  END IF;
  /* shift closings: what the count covered (since the previous closing, plus
     the float) and how the owner resolved a gap */
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='shifts' AND column_name='since_ts') THEN
    ALTER TABLE shifts ADD COLUMN since_ts BIGINT;
    ALTER TABLE shifts ADD COLUMN float INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE shifts ADD COLUMN resolved_ts BIGINT;
    ALTER TABLE shifts ADD COLUMN resolved_by TEXT;
    ALTER TABLE shifts ADD COLUMN resolved_note TEXT;
  END IF;
  /* point redemption: a reward's money value, and who/how many points sit on a bill line */
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='rewards' AND column_name='value') THEN
    ALTER TABLE rewards ADD COLUMN value INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE session_charges ADD COLUMN member_id INTEGER;
    ALTER TABLE session_charges ADD COLUMN pts INTEGER;
  END IF;
  /* a reward is "free N jam" on chosen TVs / rooms (room ids, comma separated) */
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='rewards' AND column_name='rooms') THEN
    ALTER TABLE rewards ADD COLUMN hours INTEGER NOT NULL DEFAULT 1;
    ALTER TABLE rewards ADD COLUMN rooms TEXT NOT NULL DEFAULT '';
  END IF;
  /* TV / room photo set by the owner (the image is in files as room:<id>) */
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='rooms' AND column_name='photo_v') THEN
    ALTER TABLE rooms ADD COLUMN photo_v BIGINT;
  END IF;
  /* shift gaps: the cash gap and the snack gap are each settled as
     ok (none) · open · misinput (counting error) · kasbon (operator owes it) */
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='shifts' AND column_name='cash_status') THEN
    ALTER TABLE shifts ADD COLUMN cash_status TEXT;
    ALTER TABLE shifts ADD COLUMN cash_note TEXT;
    ALTER TABLE shifts ADD COLUMN cash_ts BIGINT;
    ALTER TABLE shifts ADD COLUMN snack_status TEXT;
    ALTER TABLE shifts ADD COLUMN snack_note TEXT;
    ALTER TABLE shifts ADD COLUMN snack_ts BIGINT;
    UPDATE shifts SET cash_status = CASE WHEN disc = 0 THEN 'ok' WHEN resolved_ts IS NOT NULL THEN 'misinput' ELSE 'open' END,
      cash_note = CASE WHEN disc <> 0 AND resolved_ts IS NOT NULL THEN resolved_note END, cash_ts = resolved_ts;
    UPDATE shifts SET snack_status = CASE WHEN snack_gap_value = 0 AND snack_gaps IN ('[]', '') THEN 'ok' ELSE 'open' END;
  END IF;
END $$;

/* Uploaded images (the shop's QRIS, profile pictures). Small, so they live in the database */
CREATE TABLE IF NOT EXISTS files (
  name TEXT PRIMARY KEY, mime TEXT NOT NULL, data BYTEA NOT NULL, updated BIGINT NOT NULL
);

/* Kasbon: money an operator owes after a shift gap the owner put on their tab */
CREATE TABLE IF NOT EXISTS kasbon (
  id SERIAL PRIMARY KEY, shift_seq INTEGER NOT NULL, operator TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('cash','snack')), amount INTEGER NOT NULL,
  note TEXT, ts BIGINT NOT NULL, paid_ts BIGINT, paid_note TEXT
);

/* Request counters for rate limits — kept in the database so a cold start or a
   redeploy does not hand an abuser a fresh allowance */
CREATE TABLE IF NOT EXISTS rate_hits (
  bucket TEXT NOT NULL, key TEXT NOT NULL, ts BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS rate_hits_lookup ON rate_hits(bucket, key, ts);
`;

export const TABLES = ['settings', 'users', 'rooms', 'snacks', 'addons', 'rewards', 'member_ledger', 'members',
  'member_requests', 'notices', 'bookings', 'sessions', 'session_log', 'session_charges', 'receipts',
  'refunds', 'shifts', 'audit_log', 'live_txns', 'feedbacks', 'rate_hits', 'files', 'kasbon'];

/* 'SELECT … WHERE a=? AND b=?' -> 'SELECT … WHERE a=$1 AND b=$2' (skips quoted text) */
function numbered(sql) {
  let n = 0, out = '', quote = null;
  for (const ch of sql) {
    if (quote) { if (ch === quote) quote = null; out += ch; continue; }
    if (ch === "'" || ch === '"') { quote = ch; out += ch; continue; }
    out += ch === '?' ? '$' + (++n) : ch;
  }
  return out;
}

/* get / all / run over one pg client or the pool; tx() runs fn(db) in a
   transaction (a tx inside a tx simply joins the outer one). */
class Db {
  constructor(runner, inTx) {
    this.runner = runner;
    this.inTx = inTx;
  }
  async query(sql, params) { return this.runner.query(numbered(sql), params); }
  async all(sql, ...params) { return (await this.query(sql, params)).rows; }
  async get(sql, ...params) { return (await this.query(sql, params)).rows[0]; }
  async run(sql, ...params) {
    const r = await this.query(sql, params);
    return { changes: r.rowCount, rows: r.rows };
  }
  async tx(fn) {
    if (this.inTx) return fn(this);
    const client = await this.runner.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(' + WRITE_LOCK + ')');
      const out = await fn(new Db(client, true));
      await client.query('COMMIT');
      return out;
    } catch (e) {
      try { await client.query('ROLLBACK'); } catch (e2) { /* connection already gone */ }
      throw e;
    } finally {
      client.release();
    }
  }
}

/* ts for "N days ago at HH:MM" in the shop's timezone */
function when(daysAgo, hhmm) {
  const [H, M] = hhmm.split(':').map(Number);
  const t = Date.now() - daysAgo * 86400000;
  const q = parts(t);
  return t + ((H * 60 + M) - (q.h * 60 + q.min)) * 60000;
}

/* Staff accounts. For prototype testing every password equals its name
   (Zeke/Zeke, Qori/Qori, Mutya/Mutya, owner/owner) unless SEED_OPERATOR_PASSWORD /
   SEED_OWNER_PASSWORD say otherwise. Change them in the app before real use. */
export const SEED_OPERATORS = ['Zeke', 'Qori', 'Mutya'];
export const SEED_OWNER = 'owner';

const wantDemo = () => process.env.SEED_DEMO === '1';

async function seed(db, { demo = wantDemo() } = {}) {
  const setSetting = (k, v) => db.run('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value', k, String(v));
  await setSetting('point_block_pts', '5');
  await setSetting('point_block_rp', '5000');
  /* float carried into the drawer at the first shift (demo uses the sample numbers) */
  await setSetting('close_seed_cash', demo ? '250000' : (process.env.SEED_OPENING_CASH || '0'));
  await setSetting('close_seed_qris', demo ? '170000' : '0');
  await setSetting('audit_seq', '1000');

  /* accounts */
  for (const n of SEED_OPERATORS) {
    await db.run('INSERT INTO users (role,name,pass_hash) VALUES (?,?,?)', 'operator', n, hashPassword(process.env.SEED_OPERATOR_PASSWORD || n));
  }
  await db.run('INSERT INTO users (role,name,pass_hash) VALUES (?,?,?)', 'owner', SEED_OWNER, hashPassword(process.env.SEED_OWNER_PASSWORD || SEED_OWNER));

  /* the shop's eight units (there is no screen to add one; rates are editable) */
  const rooms = [
    ['billing-tv1', 'TV 1', 'tv', 'ps5', 'Reguler · PS 5', 50000],
    ['billing-tv2', 'TV 2', 'tv', 'ps5', 'Reguler · PS 5', 50000],
    ['billing-tv3', 'TV 3', 'tv', 'ps5', 'Reguler · PS 5', 50000],
    ['billing-tv4', 'TV 4', 'tv', 'ps5', 'Reguler · PS 5', 50000],
    ['billing-tv5', 'TV 5', 'tv', 'ps4', 'Reguler · PS 4', 45000],
    ['billing-private', 'Private Room', 'room', 'ps4', 'Max 2 · PS 4, Netflix', 70000],
    ['billing-vip', 'VIP Room', 'room', 'ps4', 'Max 4 · PS 4, Netflix, Karaoke', 90000],
    ['billing-lounge', 'Lounge Room', 'room', 'ps4', 'Max 10 · PS 4, Netflix, Board Game, Meeting Table', 120000]
  ];
  for (let i = 0; i < rooms.length; i++) {
    await db.run('INSERT INTO rooms (id,name,type,console,amenities,rate,sort) VALUES (?,?,?,?,?,?,?)', ...rooms[i], i);
  }
  if (demo) await seedDemo(db);
}

/* Sample catalog + history for the automated tests (SEED_DEMO=1) — never on the real site */
async function seedDemo(db) {
  const snacks = [
    ['B-1', 'Mineral water', 4, 1500, 5000], ['B-2', 'Pucuk', 41, 3500, 6000],
    ['B-3', 'Pop Mie', 8, 5000, 8000], ['B-4', "Trick's", 2, 4200, 7000],
    ['B-5', 'Kacang Garuda', 48, 3000, 5000], ['B-6', 'Cimory', 18, 5900, 9000]
  ];
  for (let i = 0; i < snacks.length; i++) {
    await db.run('INSERT INTO snacks (code,name,qty,cost,price,low,sort) VALUES (?,?,?,?,?,?,?)', ...snacks[i], 5, i);
  }
  await db.run('INSERT INTO addons (name,price,scope,units,booked,upgrades_to,sort) VALUES (?,?,?,?,?,?,?)', 'Extra controller (PS 4)', 5000, 'ps4', 4, 0, null, 0);
  await db.run('INSERT INTO addons (name,price,scope,units,booked,upgrades_to,sort) VALUES (?,?,?,?,?,?,?)', 'Extra controller (PS 5)', 10000, 'ps5', 3, 0, null, 1);
  await db.run('INSERT INTO addons (name,price,scope,units,booked,upgrades_to,sort) VALUES (?,?,?,?,?,?,?)', 'PS 5 for Room', 15000, 'room', 2, 0, 'ps5', 2);
  for (const r of [['Free Reguler PS5 · 1 jam', 110, 1, 'billing-tv1,billing-tv2,billing-tv3,billing-tv4'],
    ['Free Private Room · 1 jam', 180, 1, 'billing-private'], ['Free VIP Room · 2 jam', 280, 2, 'billing-vip']]) {
    await db.run('INSERT INTO rewards (name,cost,hours,rooms) VALUES (?,?,?,?)', ...r);
  }

  /* members */
  const mem = async (name, phone, pts, joined, ledger) => {
    const { id } = await db.get('INSERT INTO members (name,phone,points,joined) VALUES (?,?,?,?) RETURNING id', name, phone, pts, joined);
    for (const l of ledger || []) {
      await db.run('INSERT INTO member_ledger (member_id,ts,source,pts,dropped) VALUES (?,?,?,?,?)', id, when(l[0], l[1]), l[2], l[3], l[4]);
    }
  };
  await mem('Andi Saputra', '0812-3456-7890', 180, '12 Jul 2026', [[2, '20:10', 'TV 2 · 2 jam', 95, 0], [4, '19:05', 'Lounge Room · 1 jam', 85, 0]]);
  await mem('Sinta Maharani', '0813-2244-1180', 275, '28 Jul 2026', [[1, '18:30', 'VIP Room · 2 jam', 190, 0]]);
  await mem('Dedi Kurniawan', '0852-9087-6611', 290, '03 Jun 2026', [[0, '21:00', 'TV 4 · 1 jam', 50, 15]]);
  await mem('Rizky Pratama', '0857-1122-3344', 120, '19 Aug 2026');
  await mem('Nabila Azzahra', '0896-7788-2210', 60, '02 Sep 2026');
  await mem('Fajar Ramadhan', '0821-5566-7788', 240, '15 Jun 2026');

  await db.run('INSERT INTO member_requests (name,phone,by,ts) VALUES (?,?,?,?)', 'Bayu Anggara', '0812-7788-1122', 'Zeke', when(0, '18:12'));
  await db.run('INSERT INTO member_requests (name,phone,by,ts) VALUES (?,?,?,?)', 'Laras Wulandari', '0857-3321-9087', 'Mutya', when(0, '16:40'));
  await db.run('INSERT INTO notices (title,body,to_who,ts,unread) VALUES (?,?,?,?,1)',
    'Price update — Lounge Room', 'Lounge Room is Rp 120.000 / jam. Quote the new rate at the counter.', 'All operators', when(1, '09:20'));

  /* today's bookings */
  const today = todayStr(), compact = fmtCompact(Date.now());
  const bk = (code, box, room, cust, phone, hour, hours, method, member, total, at) => db.run(`INSERT INTO bookings
    (code,box_id,room,cust,phone,time,hours,method,member_phone,total,date,status,ts,slot_ts)
    VALUES (?,?,?,?,?,?,?,?,?,?,?, 'pending', ?, ?)`, code, box, room, cust, phone, hour + ':00', hours, method, member, total, today, at, slotTs(today, hour));
  await bk('CASH08-' + compact + '-001', 'billing-lounge', 'Lounge Room', 'Andi Saputra', '0812-3456-7890', 17, 2, 'Cash', '0812-3456-7890', 230000, when(0, '09:00'));
  await bk('QRIS01-' + compact + '-002', 'billing-tv1', 'TV 1', 'Sinta Maharani', '0813-2244-1180', 18, 1, 'QRIS', '0813-2244-1180', 50000, when(0, '09:30'));
  await bk('QRIS04-' + compact + '-003', 'billing-tv4', 'TV 4', 'Fahmi', null, 19, 3, 'QRIS', null, 140000, when(0, '10:00'));

  /* receipts */
  const rec = (seq, day, hhmm, room, cust, hours, roomAmt, charges, total, method, by, note, reason) => {
    const ts = when(day, hhmm);
    return db.run(`INSERT INTO receipts (seq,date,ts,room,cust,hours,room_amt,charges,total,method,by,note,reason)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, seq, bizDate(ts), ts, room, cust, hours, roomAmt, JSON.stringify(charges), total, method, by, note, reason);
  };
  await rec(1039, 0, '19:55', 'TV 2', 'Rizky', 2, 95000, [{ name: 'Pucuk', qty: 1, price: 6000, kind: 'snack' }], 101000, 'Cash', 'Qori', 'selesai · 2 jam penuh', null);
  await rec(1040, 0, '18:20', 'TV 5', 'Nabila', 1, 45000, [{ name: 'Extra controller (PS 4)', qty: 1, price: 5000, kind: 'addon' }], 50000, 'QRIS', 'Qori', 'selesai · 1 jam penuh', null);
  await rec(1034, 1, '21:10', 'Lounge Room', 'Andi', 2, 240000, [{ name: 'Cimory', qty: 4, price: 9000, kind: 'snack' }], 276000, 'QRIS', 'Mutya', 'selesai · 2 jam penuh', null);
  await rec(1033, 1, '19:05', 'TV 3', 'Bayu', 1.5, 75000, [], 75000, 'Cash', 'Mutya', 'stop lebih awal · 01:30:00 terpakai', 'customer selesai lebih awal');

  const rts = when(0, '18:34');
  await db.run(`INSERT INTO refunds (seq,rec_id,date,ts,room,cust,paid,amount,method,reason,by,status)
    VALUES (302,'RCP-1040',?,?, 'TV 5','Nabila',50000,50000,'QRIS',?,?, 'pending')`, bizDate(rts), rts, 'Stick PS 4 rusak 20 menit, customer batal main', 'Qori');
  const sts = when(1, '23:40');
  await db.run(`INSERT INTO shifts (seq,date,ts,by,cash_expected,cash_actual,qris_expected,qris_actual,disc,total)
    VALUES (200,?,?, 'Mutya',310000,310000,276000,276000,0,586000)`, bizDate(sts), sts);

  const aud = (prefix, seq, day, room, admin, action, type, reason, booked, started, runEdit, snacks, cust, phone) => {
    const ts = when(day, booked);
    const d = bizDate(ts);
    return db.run(`INSERT INTO audit_log (ref,date,ts,room,admin,action,type,reason,booked,started,run_edit,snacks,cust,phone)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, prefix + '-' + fmtCompact(ts) + '-' + seq, d, ts, room, admin, action, type, reason,
    d + ' · ' + booked, started ? d + ' · ' + started : '', runEdit, snacks, cust, phone);
  };
  await aud('CASH03', '014', 0, 'TV 3', 'Zeke', 'Time edit', 'edit', 'Requested later slot', '14:00', '14:06', '2 jam → 3 jam (+1 jam)', 'Pop Mie ×2, Pucuk ×1 — Rp 22.000', 'Rizky Pratama', '0857-1122-3344');
  await aud('QRIS05', '011', 0, 'VIP Room', 'Qori', 'Override cancel', 'override', 'No-show 20 min', '19:00', '', '', 'none', 'Sinta Maharani', '0813-2244-1180');

  for (const t of [['19:30', 'Lounge Room', 'Andi', 'booking confirmed for 21:00', 120000, 'QRIS', 'Mutya'],
    ['19:55', 'TV 2', 'Rizky', '2 jam · paid', 95000, 'Cash', 'Qori']]) {
    const ts = when(0, t[0]);
    await db.run('INSERT INTO live_txns (date,ts,room,cust,detail,amt,method,by) VALUES (?,?,?,?,?,?,?,?)', bizDate(ts), ts, ...t.slice(1));
  }
  for (const f of [[3, 'Lounge Room AC kurang dingin pas rame'], [2, 'Would love more snack options'], [1, 'Table 3 controller drifts a bit']]) {
    await db.run('INSERT INTO feedbacks (ts,text) VALUES (?,?)', when(f[0], '15:00'), f[1]);
  }
}

/* ---------- shop rules (Owner → Settings → Shop hours & money) ---------- */
const RULE_KEYS = { openHour: 'open_hour', lastStartHour: 'last_start_hour', closeMin: 'close_min', graceMin: 'noshow_grace_min', drawerFloat: 'drawer_float' };

/* Read the owner's settings into util.RULES (one small query; every request) */
export async function loadShopRules(db) {
  const rows = await db.all('SELECT key,value FROM settings WHERE key = ANY(?)', Object.values(RULE_KEYS));
  const got = {};
  rows.forEach((r) => { got[r.key] = r.value; });
  const out = {};
  for (const [k, key] of Object.entries(RULE_KEYS)) {
    const n = parseInt(got[key], 10);
    out[k] = Number.isInteger(n) ? n : RULE_DEFAULTS[k];
  }
  setRules(out);
  return out;
}

export async function getSetting(db, key) {
  const r = await db.get('SELECT value FROM settings WHERE key=?', key);
  return r ? r.value : null;
}
export async function setSettingValue(db, key, value) {
  await db.run('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value', key, String(value));
}

/* Rewards saved before rewards had TVs / rooms: link them from their names
   ("Free Reguler PS5 · 1 jam" → the PS 5 TVs, "Free Private Room 1 jam" →
   Private Room, "2 jam" → 2 hours). Ones that name nothing stay unlinked and
   the owner ticks them in Edit rewards. */
export function guessRewardRooms(name, rooms) {
  const n = String(name || '').toLowerCase();
  const tvs = rooms.filter((r) => r.type === 'tv');
  let hit = rooms.filter((r) => r.type === 'room' && n.indexOf(r.name.toLowerCase().replace(/\s*room$/, '')) > -1);
  const tvNo = rooms.filter((r) => r.type === 'tv' && new RegExp('\\b' + r.name.toLowerCase().replace(/\s+/g, '\\s*') + '\\b').test(n));
  if (tvNo.length) hit = hit.concat(tvNo);
  else if (/ps\s*5/.test(n) && !hit.length) hit = tvs.filter((r) => r.console === 'ps5');
  else if (/ps\s*4/.test(n) && !hit.length) hit = tvs.filter((r) => r.console === 'ps4');
  else if (/\b(tv|reguler|regular)\b/.test(n) && !hit.length) hit = tvs;
  const h = /(\d+)\s*(jam|hour|hr)/.exec(n);
  return { rooms: hit.map((r) => r.id), hours: h ? Math.min(12, Math.max(1, +h[1])) : 1 };
}
async function linkOldRewards(db) {
  const old = await db.all("SELECT id,name FROM rewards WHERE rooms=''");
  if (!old.length) return;
  const rooms = await db.all('SELECT id,name,type,console FROM rooms ORDER BY sort');
  for (const r of old) {
    const g = guessRewardRooms(r.name, rooms);
    if (g.rooms.length) await db.run('UPDATE rewards SET rooms=?, hours=? WHERE id=?', g.rooms.join(','), g.hours, r.id);
  }
}

/* Create tables, seed an empty database, load the token secret. Safe to run
   from several cold starts at once: it runs under the write lock. */
async function prepare(db, { reset = false, demo } = {}) {
  await db.tx(async (t) => {
    if (reset) await t.query('DROP TABLE IF EXISTS ' + TABLES.join(', ') + ' CASCADE');
    await t.query(SCHEMA);
    const n = await t.get('SELECT COUNT(*) AS c FROM users');
    if (!n.c) await seed(t, demo === undefined ? {} : { demo });
    /* shop rules any database is missing (older ones carry their opening cash over) */
    const oldFloat = await getSetting(t, 'close_seed_cash');
    const defaults = { ...RULE_DEFAULTS, drawerFloat: parseInt(oldFloat, 10) || RULE_DEFAULTS.drawerFloat };
    for (const [k, key] of Object.entries(RULE_KEYS)) {
      await t.run('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT (key) DO NOTHING', key, String(defaults[k]));
    }
    await linkOldRewards(t);
    await loadShopRules(t);
    /* Token signing secret: AUTH_SECRET if set, otherwise generated once and
       kept in the database so every instance signs with the same key */
    let secret = process.env.AUTH_SECRET || await getSetting(t, 'auth_secret');
    if (!secret) {
      secret = crypto.randomBytes(32).toString('hex');
      await setSettingValue(t, 'auth_secret', secret);
    }
    setSecret(secret);
  });
}

/* createDb(url) returns a handle at once; db.ready() resolves when the schema
   and seed are in place (the API awaits it before the first request). */
export function createDb(url = databaseUrl(), opts = {}) {
  if (!url) throw new Error('DATABASE_URL is not set — add your Neon connection string.');
  const pool = new pg.Pool({
    connectionString: url,
    max: +process.env.PG_POOL_MAX || 5,
    idleTimeoutMillis: 10000,
    connectionTimeoutMillis: 10000
  });
  pool.on('error', (e) => console.error('Postgres pool error:', e.message));
  const db = new Db(pool, false);
  let readyPromise = null;
  db.ready = () => {
    if (!readyPromise) readyPromise = prepare(db, opts).catch((e) => { readyPromise = null; throw e; });
    return readyPromise;
  };
  db.close = () => pool.end();
  return db;
}

/* `node src/db.js --reset` wipes the database and seeds it again from scratch */
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const db = createDb(databaseUrl(), { reset: process.argv.includes('--reset') });
  db.ready().then(() => { console.log('Database ready'); return db.close(); })
    .catch((e) => { console.error(e.message); process.exit(1); });
}
