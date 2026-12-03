/* Cross-cutting bits every workflow uses: the audit trail, the owner's live
   feed, notices to operators and the member points engine. Everything takes
   the db handle so callers can run inside their own transaction. */
import { getSetting, setSettingValue } from '../db.js';
import { MEMBER_POINT_CAP, digits, fmtDate, bizDate, fmtClock, notFound } from '../util.js';

/* ---------- audit trail (the frontend's adminOverride) ---------- */
export async function audit(db, operator, label, extra = {}) {
  const seq = +(await getSetting(db, 'audit_seq')) + 1;
  await setSettingValue(db, 'audit_seq', seq);
  const now = Date.now();
  const parts = label.split(' — ');
  const override = extra.type ? extra.type === 'override' : /deleted|stopped/i.test(label);
  const stamp = 'Today · ' + fmtClock(now);
  await db.run(`INSERT INTO audit_log
    (ref,date,ts,room,admin,action,type,reason,booked,started,run_edit,snacks,cust,phone)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  'LIVE-' + seq, bizDate(now), now, parts[0] || 'Counter', operator,
  extra.action || (override ? 'Override' : 'Time edit'), override ? 'override' : 'edit',
  parts.slice(1).join(' — ') || label, stamp, stamp, extra.runEdit || '',
  extra.snacks || '—', extra.cust || '—', extra.phone || '—');
}

/* ---------- live transaction feed ---------- */
export async function liveTxn(db, o) {
  const now = Date.now();
  await db.run('INSERT INTO live_txns (date,ts,room,cust,detail,amt,method,by) VALUES (?,?,?,?,?,?,?,?)',
    bizDate(now), now, o.room, o.cust, o.detail, o.amt, o.method, o.by);
}

/* ---------- owner -> operator notices ---------- */
export async function notice(db, title, body, to) {
  await db.run('INSERT INTO notices (title,body,to_who,ts,unread) VALUES (?,?,?,?,1)',
    title, body, to || 'All operators', Date.now());
}

/* ---------- session log ---------- */
export async function sessionLog(db, boxId, text) {
  await db.run('INSERT INTO session_log (box_id,ts,text) VALUES (?,?,?)', boxId, Date.now(), text);
}

/* ---------- member points ---------- */
export async function pointBlock(db) {
  return { pts: +(await getSetting(db, 'point_block_pts')), rp: +(await getSetting(db, 'point_block_rp')) };
}

export async function pointsFor(db, amount) {
  if (!amount || amount < 0) return 0;
  const b = await pointBlock(db);
  return Math.floor(amount / b.rp) * b.pts;
}

/* Phone numbers are matched on their digits only ("0812-3456" = "08123456") */
export async function memberByPhone(db, phone) {
  const d = digits(phone);
  if (d.length < 6) return null;
  return (await db.get("SELECT * FROM members WHERE regexp_replace(phone, '[^0-9]', '', 'g') = ? ORDER BY id LIMIT 1", d)) || null;
}

export async function memberOrThrow(db, id) {
  const m = await db.get('SELECT * FROM members WHERE id=?', id);
  if (!m) throw notFound('Member not found');
  return m;
}

/* Time-based rent only earns points; stops at the cap. Returns null for non-members. */
export async function memberAward(db, phone, roomAmt, source) {
  const m = await memberByPhone(db, phone);
  if (!m) return null;
  const would = await pointsFor(db, roomAmt);
  const earned = Math.min(would, Math.max(0, MEMBER_POINT_CAP - m.points));
  const balance = m.points + earned;
  await db.run('UPDATE members SET points=? WHERE id=?', balance, m.id);
  await db.run('INSERT INTO member_ledger (member_id,ts,source,pts,dropped) VALUES (?,?,?,?,?)',
    m.id, Date.now(), source, earned, would - earned);
  return { member: m, earned, would, balance };
}

/* A refund pulls its points back — never below zero */
export async function memberDeduct(db, phone, pts, source) {
  const m = await memberByPhone(db, phone);
  if (!m || !pts) return null;
  const taken = Math.min(pts, m.points);
  await db.run('UPDATE members SET points=? WHERE id=?', m.points - taken, m.id);
  await db.run('INSERT INTO member_ledger (member_id,ts,source,pts,dropped) VALUES (?,?,?,?,0)',
    m.id, Date.now(), source, -taken);
  return { member: m, taken, balance: m.points - taken };
}

/* ---------- rooms & rentable add-ons ---------- */
export async function roomOrThrow(db, id) {
  const r = await db.get('SELECT * FROM rooms WHERE id=?', id);
  if (!r) throw notFound('Unknown room');
  return r;
}

export function addonFits(a, room) {
  if (!a.scope || a.scope === 'all') return true;
  if (a.scope === 'room') return room.type === 'room';
  return a.scope === room.console;
}

export function addonFree(a) { return Math.max(0, (a.units || 0) - (a.booked || 0)); }

/* Booked add-on units come back to stock once the bill is paid */
export async function addonRelease(db, charges) {
  for (const c of charges || []) {
    if (c.kind !== 'addon') continue;
    const a = await db.get('SELECT id,booked FROM addons WHERE name=?', c.name);
    if (a) await db.run('UPDATE addons SET booked=? WHERE id=?', Math.max(0, a.booked - c.qty), a.id);
  }
}
