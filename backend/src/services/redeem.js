/* Points redemption at the counter: points become money off a running TV or
   room bill. Every block of REDEEM_PTS points (default 50) takes REDEEM_RP
   (default Rp 5.000) off that bill. The points come off the member at once and
   sit on the bill as a negative "reward" line; the line can be taken off again
   before checkout, which gives the points back. At checkout any block the bill
   no longer needs (the discount came out bigger than what is left to pay) goes
   back to the member automatically. */
import { audit, liveTxn, sessionLog, roomOrThrow } from './core.js';
import { bad, conflict, notFound, int, rupiah, MEMBER_POINT_CAP } from '../util.js';

export const REDEEM_DEFAULTS = { redeem_pts: 50, redeem_rp: 5000 };

export async function redeemRate(db) {
  const rows = await db.all("SELECT key,value FROM settings WHERE key IN ('redeem_pts','redeem_rp')");
  const set = { ...REDEEM_DEFAULTS };
  rows.forEach((r) => { const n = parseInt(r.value, 10); if (n > 0) set[r.key] = n; });
  return { pts: set.redeem_pts, rp: set.redeem_rp };
}

export async function redeem(db, op, body) {
  return db.tx(async (db) => {
    const b = body || {};
    const rate = await redeemRate(db);
    const m = await db.get('SELECT * FROM members WHERE id=?', int(b.memberId, 'member'));
    if (!m) throw notFound('Member not found');
    if (!b.boxId) throw bad('Pick the running bill the points go on.');
    const room = await roomOrThrow(db, String(b.boxId));
    if (!(await db.get('SELECT 1 AS x FROM sessions WHERE box_id=?', room.id))) throw conflict(room.name + ' has no running bill to take the points off.');
    const pts = int(b.pts, 'Points', { min: rate.pts, max: MEMBER_POINT_CAP });
    if (pts % rate.pts) throw bad('Points are redeemed in steps of ' + rate.pts + '.');
    if (m.points < pts) throw conflict(m.name + ' has ' + m.points + ' points — not enough for ' + pts + '.');
    const off = (pts / rate.pts) * rate.rp;
    const now = Date.now();
    await db.run('UPDATE members SET points=points-? WHERE id=?', pts, m.id);
    await db.run('INSERT INTO member_ledger (member_id,ts,source,pts,dropped) VALUES (?,?,?,?,0)',
      m.id, now, 'Redeemed · −' + rupiah(off) + ' on ' + room.name + ' bill', -pts);
    const label = 'Points · ' + m.name;
    await db.run('INSERT INTO session_charges (box_id,kind,name,qty,price,member_id,pts) VALUES (?,?,?,?,?,?,?)',
      room.id, 'reward', label, 1, -off, m.id, pts);
    await sessionLog(db, room.id, 'Points redeemed · ' + m.name + ' · ' + pts + ' pts · −' + rupiah(off));
    await liveTxn(db, { room: room.name, cust: m.name, detail: 'redeemed ' + pts + ' pts', amt: -off, method: 'Points', by: op });
    await audit(db, op, room.name + ' — ' + m.name + ' redeemed ' + pts + ' pts for ' + rupiah(off) + ' off the bill (now ' + (m.points - pts) + '/' + MEMBER_POINT_CAP + ')',
      { action: 'Points redeemed', type: 'edit', cust: m.name, phone: m.phone });
    return { member: m.name, pts, off, balance: m.points - pts, onBill: room.name };
  });
}

async function givePointsBack(db, memberId, pts, source) {
  await db.run('UPDATE members SET points=points+? WHERE id=?', pts, memberId);
  await db.run('INSERT INTO member_ledger (member_id,ts,source,pts,dropped) VALUES (?,?,?,?,0)', memberId, Date.now(), source, pts);
}

/* Take a points line off a running bill again: the points go back to the member */
export async function removeRewardLine(db, op, boxId, chargeId) {
  return db.tx(async (db) => {
    const c = await db.get("SELECT * FROM session_charges WHERE id=? AND box_id=? AND kind='reward'", int(chargeId, 'line'), String(boxId));
    if (!c) throw notFound('That redeem is not on this bill');
    await db.run('DELETE FROM session_charges WHERE id=?', c.id);
    if (c.member_id && c.pts) await givePointsBack(db, c.member_id, c.pts, 'Redeem cancelled · ' + rupiah(-c.price));
    await sessionLog(db, c.box_id, 'Redeem removed · ' + c.name + (c.pts ? ' · ' + c.pts + ' pts back' : ''));
    await audit(db, op, 'Redeem removed from bill — ' + c.name + (c.pts ? ' (' + c.pts + ' pts returned)' : ''), { action: 'Redeem cancelled', type: 'edit' });
  });
}

/* Checkout: fit the points lines to what is actually left to pay. Blocks the
   bill does not need at all go back to their member; the last block used may
   cover only part of its value (the bill then comes to exactly zero). Returns
   the charges with the points lines trimmed (dropped lines left out). */
export async function fitRewardLines(db, charges, payable, roomName) {
  const rewards = charges.filter((c) => c.kind === 'reward');
  let off = rewards.reduce((t, c) => t - c.qty * c.price, 0);
  if (off <= payable) return charges;
  const rate = await redeemRate(db);
  let left = payable;          // Rp the points still need to cover
  const keep = new Map();
  for (const c of rewards) {
    const value = -c.qty * c.price;
    const blocks = c.pts && c.pts % rate.pts === 0 ? c.pts / rate.pts : 1;
    const blockRp = value / blocks;
    const used = left <= 0 ? 0 : Math.min(blocks, Math.ceil(left / blockRp));
    const usedRp = Math.min(left, used * blockRp);
    left -= usedRp;
    const back = c.pts ? c.pts - Math.round(c.pts * used / blocks) : 0;
    if (back && c.member_id) await givePointsBack(db, c.member_id, back, 'Unused points returned · ' + roomName + ' bill');
    if (used) keep.set(c, { ...c, qty: 1, price: -usedRp, pts: c.pts - back });
  }
  return charges.flatMap((c) => c.kind !== 'reward' ? [c] : keep.has(c) ? [keep.get(c)] : []);
}
