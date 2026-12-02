/* Owner-only management: accounts, members, rewards, stock, prices, feedback. */
import { hashPassword, verifyPassword } from '../auth.js';
import { setSettingValue } from '../db.js';
import { audit, notice, memberByPhone } from './core.js';
import {
  MEMBER_POINT_CAP, bad, conflict, notFound, str, int, oneOf, arr, digits, rupiah, fmtDate
} from '../util.js';

const PLACEHOLDER = '••••••';

/* ---------- operator accounts ---------- */
export async function saveOperators(db, rows) {
  return db.tx(async (db) => {
    arr(rows, 'operators', { max: 30 });
    const clean = rows.filter((r) => r && String(r.name || '').trim());
    if (!clean.length) throw bad('Keep at least one operator account.');
    const names = clean.map((r) => String(r.name).trim().toLowerCase());
    if (new Set(names).size !== names.length) throw bad('Operator names must be unique.');

    const keep = [];
    for (const r of clean) {
      const name = str(r.name, 'Operator name', { max: 40 });
      const pass = typeof r.pass === 'string' && r.pass !== PLACEHOLDER ? r.pass : '';
      if (pass && pass.length < 4) throw bad('Passwords need at least 4 characters (' + name + ').');
      const existing = r.id ? (await db.get("SELECT id FROM users WHERE id=? AND role='operator'", +r.id)) : null;
      if (existing) {
        (await db.run('UPDATE users SET name=? WHERE id=?', name, existing.id));
        if (pass) (await db.run('UPDATE users SET pass_hash=? WHERE id=?', hashPassword(pass), existing.id));
        keep.push(existing.id);
      } else {
        if (!pass) throw bad('Set a password for the new operator ' + name + '.');
        keep.push((await db.get("INSERT INTO users (role,name,pass_hash) VALUES ('operator',?,?) RETURNING id", name, hashPassword(pass))).id);
      }
    }
    await db.run("DELETE FROM users WHERE role='operator' AND NOT (id = ANY(?::int[]))", keep);
  });
}

export async function changeOwnerPassword(db, ownerId, current, next) {
  const u = (await db.get("SELECT * FROM users WHERE id=? AND role='owner'", ownerId));
  if (!u || !verifyPassword(current, u.pass_hash)) throw bad('Current password is wrong');
  if (String(next || '').length < 4) throw bad('New password needs at least 4 characters');
  (await db.run('UPDATE users SET pass_hash=? WHERE id=?', hashPassword(next), u.id));
}

/* ---------- members ---------- */
export async function updateMember(db, id, body) {
  return db.tx(async (db) => {
    const m = (await db.get('SELECT * FROM members WHERE id=?', int(id, 'id')));
    if (!m) throw notFound('Member not found');
    const name = str(body.name, 'Name', { max: 80 });
    const phone = str(body.phone, 'Number', { max: 30 });
    const points = int(body.points, 'Points', { min: 0 });
    if (points > MEMBER_POINT_CAP) throw bad('Points cap at ' + MEMBER_POINT_CAP + '.');
    const clash = await memberByPhone(db, phone);
    if (clash && clash.id !== m.id) throw conflict('Another member already uses that number.');
    (await db.run('UPDATE members SET name=?, phone=?, points=? WHERE id=?', name, phone, points, m.id));
    if (points !== m.points) {
      (await db.run('INSERT INTO member_ledger (member_id,ts,source,pts,dropped) VALUES (?,?,?,?,0)', m.id, Date.now(), 'Adjusted by owner', points - m.points));
    }
  });
}

export async function deleteMember(db, id) {
  const r = (await db.run('DELETE FROM members WHERE id=?', int(id, 'id')));
  if (!r.changes) throw notFound('Member not found');
}

export async function requestMember(db, op, body) {
  const name = str(body.name, 'Customer name', { max: 80 });
  const phone = str(body.phone, 'Phone number', { max: 30 });
  if (digits(phone).length < 8) throw bad('Enter a valid phone number');
  if (await memberByPhone(db, phone)) throw conflict('That number is already a member.');
  if ((await db.get('SELECT COUNT(*) c FROM member_requests')).c >= 200) throw conflict('Too many pending requests');
  (await db.run('INSERT INTO member_requests (name,phone,by,ts) VALUES (?,?,?,?)', name, phone, op, Date.now()));
}

export async function approveRequest(db, id) {
  return db.tx(async (db) => {
    const r = (await db.get('SELECT * FROM member_requests WHERE id=?', int(id, 'id')));
    if (!r) throw notFound('Request not found');
    if (await memberByPhone(db, r.phone)) throw conflict('That number is already a member.');
    (await db.run('INSERT INTO members (name,phone,points,joined) VALUES (?,?,0,?)', r.name, r.phone, fmtDate(Date.now())));
    (await db.run('DELETE FROM member_requests WHERE id=?', r.id));
  });
}

export async function rejectRequest(db, id, body) {
  return db.tx(async (db) => {
    const r = (await db.get('SELECT * FROM member_requests WHERE id=?', int(id, 'id')));
    if (!r) throw notFound('Request not found');
    const reason = str(body.reason, 'Reason', { max: 300 });
    (await db.run('DELETE FROM member_requests WHERE id=?', r.id));
    await notice(db, 'Membership rejected — ' + r.name, reason, r.by);
  });
}

/* ---------- reward catalog + points rate ---------- */
export async function saveRewards(db, body) {
  return db.tx(async (db) => {
    const rp = int(body.rp, 'Rp per block', { min: 1000 });
    const pts = int(body.pts, 'Points per block', { min: 1 });
    const out = [];
    arr(body.rows, 'rewards').forEach((rw) => {
      const name = String(rw.name || '').trim();
      if (!name) return;
      const cost = int(rw.cost, 'Point cost for "' + name + '"', { min: 0 });
      if (cost > MEMBER_POINT_CAP) throw bad('"' + name + '" costs more than the ' + MEMBER_POINT_CAP + '-point cap.');
      out.push({ name: name.slice(0, 120), cost });
    });
    await setSettingValue(db, 'point_block_rp', rp);
    await setSettingValue(db, 'point_block_pts', pts);
    (await db.run('DELETE FROM rewards'));
    for (const r of out) await db.run('INSERT INTO rewards (name,cost) VALUES (?,?)', r.name, r.cost);
  });
}

/* ---------- snacks ---------- */
export async function saveSnacks(db, rows) {
  return db.tx(async (db) => {
    const keep = [];
    for (const [i, s] of arr(rows, 'snacks').entries()) {
      const name = String(s.name || '').trim();
      if (!name) continue;
      const qty = int(s.qty, 'Qty for "' + name + '"', { min: 0 });
      const price = int(s.price, 'Selling price for "' + name + '"', { min: 0 });
      const cost = int(s.cost, 'Cost for "' + name + '"', { min: 0, required: false }) || 0;
      const low = int(s.low, 'Low-stock level', { min: 0, required: false }) ?? 5;
      const code = String(s.code || 'B-' + (keep.length + 1)).slice(0, 12);
      const ex = s.id ? (await db.get('SELECT id FROM snacks WHERE id=?', +s.id)) : null;
      if (ex) {
        (await db.run('UPDATE snacks SET name=?,qty=?,cost=?,price=?,low=?,code=?,sort=? WHERE id=?', name, qty, cost, price, low, code, i, ex.id));
        keep.push(ex.id);
      } else {
        keep.push((await db.get('INSERT INTO snacks (name,qty,cost,price,low,code,sort) VALUES (?,?,?,?,?,?,?) RETURNING id', name, qty, cost, price, low, code, i)).id);
      }
    }
    await db.run('DELETE FROM snacks WHERE NOT (id = ANY(?::int[]))', keep);
  });
}

/* ---------- rental add-ons ---------- */
export async function saveAddons(db, rows) {
  return db.tx(async (db) => {
    const keep = [];
    for (const [i, a] of arr(rows, 'add-ons').entries()) {
      const name = String(a.name || '').trim();
      if (!name) continue;
      const price = int(a.price, 'Price for "' + name + '"', { min: 0, required: false }) || 0;
      const units = int(a.units, 'Units for "' + name + '"', { min: 0, required: false }) || 0;
      const scope = oneOf(a.scope || 'all', 'Scope', ['all', 'ps4', 'ps5', 'room']);
      const upgrades = a.upgradesTo ? oneOf(a.upgradesTo, 'upgradesTo', ['ps4', 'ps5']) : null;
      const ex = a.id ? (await db.get('SELECT * FROM addons WHERE id=?', +a.id)) : null;
      if (ex) {
        (await db.run('UPDATE addons SET name=?,price=?,scope=?,units=?,booked=?,upgrades_to=?,sort=? WHERE id=?', name, price, scope, units, Math.min(ex.booked, units), upgrades, i, ex.id));
        keep.push(ex.id);
      } else {
        keep.push((await db.get('INSERT INTO addons (name,price,scope,units,booked,upgrades_to,sort) VALUES (?,?,?,?,0,?,?) RETURNING id', name, price, scope, units, upgrades, i)).id);
      }
    }
    await db.run('DELETE FROM addons WHERE NOT (id = ANY(?::int[]))', keep);
  });
}

/* ---------- TV / room rates ---------- */
export async function saveRates(db, rows) {
  return db.tx(async (db) => {
    const changes = [];
    for (const d of arr(rows, 'rates')) {
      const room = (await db.get('SELECT * FROM rooms WHERE id=?', String(d.id)));
      if (!room) throw notFound('Unknown room ' + d.id);
      const rate = int(d.rate, 'Rate for ' + room.name, { min: 1000, max: 10000000 });
      if (room.rate !== rate) changes.push(room.name + ': ' + rupiah(room.rate) + ' → ' + rupiah(rate) + ' / jam');
      (await db.run('UPDATE rooms SET rate=? WHERE id=?', rate, room.id));
    }
    if (changes.length) {
      await notice(db, 'Price update — ' + (changes.length === 1 ? changes[0].split(':')[0] : changes.length + ' units'),
        changes.join(' · ') + '. Quote the new rate at the counter.', 'All operators');
      await audit(db, 'Owner', 'Pricing — owner updated ' + changes.length + ' rate' + (changes.length > 1 ? 's' : '') + ' · ' + changes.join(' · '));
    }
    return changes;
  });
}

/* ---------- feedback ---------- */
export async function addFeedback(db, text) {
  (await db.run('INSERT INTO feedbacks (ts,text) VALUES (?,?)', Date.now(), str(text, 'Feedback', { max: 1000 })));
}
export async function pinFeedback(db, id) {
  (await db.run('UPDATE feedbacks SET pinned=1 WHERE id=?', int(id, 'id')));
}
export async function feedbackDone(db, id) {
  (await db.run('UPDATE feedbacks SET done=1 WHERE id=?', int(id, 'id')));
}
export async function feedbackMarkRead(db) {
  (await db.run('UPDATE feedbacks SET done=1 WHERE pinned=0 AND done=0'));
}
