/* Points redemption at the counter. The operator picks a member and a reward
   from the owner's catalog; the points come off at once. The reward can sit on
   a running timer bill as a discount line (worth the reward's value in Rp) or
   be handed over on its own (merch, a drink…). A reward line on a bill can be
   taken off again before checkout, which gives the points back. */
import { audit, liveTxn, sessionLog, roomOrThrow } from './core.js';
import { bad, conflict, notFound, int, rupiah, MEMBER_POINT_CAP } from '../util.js';

export async function redeem(db, op, body) {
  return db.tx(async (db) => {
    const b = body || {};
    const m = await db.get('SELECT * FROM members WHERE id=?', int(b.memberId, 'member'));
    if (!m) throw notFound('Member not found');
    const r = await db.get('SELECT * FROM rewards WHERE id=?', int(b.rewardId, 'reward'));
    if (!r) throw notFound('That reward is no longer in the catalog');
    if (m.points < r.cost) throw conflict(m.name + ' has ' + m.points + ' points — "' + r.name + '" needs ' + r.cost + '.');
    let room = null;
    if (b.boxId) {
      room = await roomOrThrow(db, String(b.boxId));
      if (!(await db.get('SELECT 1 AS x FROM sessions WHERE box_id=?', room.id))) throw conflict(room.name + ' has no running bill to add the reward to.');
    }
    const now = Date.now();
    await db.run('UPDATE members SET points=points-? WHERE id=?', r.cost, m.id);
    await db.run('INSERT INTO member_ledger (member_id,ts,source,pts,dropped) VALUES (?,?,?,?,0)',
      m.id, now, 'Redeemed · ' + r.name + (room ? ' (on ' + room.name + ' bill)' : ''), -r.cost);
    const label = r.name + ' · ' + m.name;
    if (room) {
      await db.run('INSERT INTO session_charges (box_id,kind,name,qty,price,member_id,pts) VALUES (?,?,?,?,?,?,?)',
        room.id, 'reward', label, 1, -(r.value || 0), m.id, r.cost);
      await sessionLog(db, room.id, 'Reward redeemed · ' + label + ' · ' + r.cost + ' pts' + (r.value ? ' · −' + rupiah(r.value) : ''));
    }
    await liveTxn(db, { room: room ? room.name : 'Counter', cust: m.name, detail: 'redeemed ' + r.name + ' · ' + r.cost + ' pts', amt: room ? -(r.value || 0) : 0, method: room ? 'On bill' : 'Points', by: op });
    await audit(db, op, (room ? room.name : 'Counter') + ' — ' + m.name + ' redeemed "' + r.name + '" for ' + r.cost + ' pts (now ' + (m.points - r.cost) + '/' + MEMBER_POINT_CAP + ')' + (r.value ? ' · worth ' + rupiah(r.value) : ''),
      { action: 'Points redeemed', type: 'edit', cust: m.name, phone: m.phone });
    return { member: m.name, reward: r.name, pts: r.cost, balance: m.points - r.cost, onBill: room ? room.name : null };
  });
}

/* Take a reward off a running bill again: the points go back to the member */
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
