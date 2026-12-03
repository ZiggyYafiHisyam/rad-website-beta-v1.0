/* Points redemption at the counter. A reward from the owner's catalog is free
   play time — "Free Reguler PS5 · 1 jam" — that only fits the TVs / rooms it is
   for. Redeemed on a running bill it takes exactly that time's price off (the
   session's own hourly rate), and the points are spent for good. The operator
   can still take a reward line off before checkout to correct a mistake, which
   gives those points back. */
import { audit, liveTxn, sessionLog, roomOrThrow } from './core.js';
import { bad, conflict, notFound, int, rupiah, priceFor, MEMBER_POINT_CAP } from '../util.js';

export async function redeem(db, op, body) {
  return db.tx(async (db) => {
    const b = body || {};
    const m = await db.get('SELECT * FROM members WHERE id=?', int(b.memberId, 'member'));
    if (!m) throw notFound('Member not found');
    const r = await db.get('SELECT * FROM rewards WHERE id=?', int(b.rewardId, 'reward'));
    if (!r) throw notFound('That reward is no longer in the catalog');
    if (!b.boxId) throw bad('Pick the running bill the reward goes on.');
    const room = await roomOrThrow(db, String(b.boxId));
    const s = await db.get('SELECT * FROM sessions WHERE box_id=?', room.id);
    if (!s) throw conflict(room.name + ' has no running bill to put the reward on.');
    if ((r.rooms || '').split(',').indexOf(room.id) === -1) throw conflict('"' + r.name + '" can’t be used on ' + room.name + '.');
    if (s.prepaid > 0) throw conflict(room.name + ' was already paid by QRIS when it was booked — there is no room time left to make free.');
    if (m.points < r.cost) throw conflict(m.name + ' has ' + m.points + ' points — "' + r.name + '" needs ' + r.cost + '.');
    const off = priceFor(s.rate || room.rate, r.hours || 1);
    const now = Date.now();
    await db.run('UPDATE members SET points=points-? WHERE id=?', r.cost, m.id);
    await db.run('INSERT INTO member_ledger (member_id,ts,source,pts,dropped) VALUES (?,?,?,?,0)',
      m.id, now, 'Redeemed · ' + r.name + ' (' + room.name + ')', -r.cost);
    const label = r.name + ' · ' + m.name;
    await db.run('INSERT INTO session_charges (box_id,kind,name,qty,price,member_id,pts) VALUES (?,?,?,?,?,?,?)',
      room.id, 'reward', label, 1, -off, m.id, r.cost);
    await sessionLog(db, room.id, 'Reward redeemed · ' + label + ' · ' + r.cost + ' pts · −' + rupiah(off));
    await liveTxn(db, { room: room.name, cust: m.name, detail: 'redeemed ' + r.name + ' · ' + r.cost + ' pts', amt: -off, method: 'Points', by: op });
    await audit(db, op, room.name + ' — ' + m.name + ' redeemed "' + r.name + '" for ' + r.cost + ' pts · −' + rupiah(off) + ' (now ' + (m.points - r.cost) + '/' + MEMBER_POINT_CAP + ')',
      { action: 'Points redeemed', type: 'edit', cust: m.name, phone: m.phone });
    return { member: m.name, reward: r.name, pts: r.cost, off, balance: m.points - r.cost, onBill: room.name };
  });
}

/* Take a reward off a running bill again (operator correction): points go back */
export async function removeRewardLine(db, op, boxId, chargeId) {
  return db.tx(async (db) => {
    const c = await db.get("SELECT * FROM session_charges WHERE id=? AND box_id=? AND kind='reward'", int(chargeId, 'line'), String(boxId));
    if (!c) throw notFound('That reward is not on this bill');
    await db.run('DELETE FROM session_charges WHERE id=?', c.id);
    if (c.member_id && c.pts) {
      await db.run('UPDATE members SET points=points+? WHERE id=?', c.pts, c.member_id);
      await db.run('INSERT INTO member_ledger (member_id,ts,source,pts,dropped) VALUES (?,?,?,?,0)', c.member_id, Date.now(), 'Redeem cancelled · ' + c.name, c.pts);
    }
    await sessionLog(db, c.box_id, 'Reward removed · ' + c.name + (c.pts ? ' · ' + c.pts + ' pts back' : ''));
    await audit(db, op, 'Reward removed from bill — ' + c.name + (c.pts ? ' (' + c.pts + ' pts returned)' : ''), { action: 'Redeem cancelled', type: 'edit' });
  });
}

/* Checkout: rewards only ever make room time free, so together they never take
   off more than the room part of the bill (a 2-jam reward on a 1-jam bill makes
   the room free; it does not pay for snacks). Nothing is given back. */
export function capRewardLines(charges, roomAmt) {
  let left = roomAmt;
  return charges.map((c) => {
    if (c.kind !== 'reward') return c;
    const off = Math.min(left, -c.qty * c.price);
    left -= off;
    return { ...c, qty: 1, price: -off };
  });
}
