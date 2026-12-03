/* Refunds: operator requests, owner decides. Nothing touches revenue, the
   drawer or the statistics until the owner approves. */
import { audit, liveTxn, notice, memberDeduct } from './core.js';
import { bad, conflict, notFound, str, int, rupiah, fmtDate, bizDate } from '../util.js';

const seqOf = (id) => {
  const n = parseInt(String(id).replace(/^RFD-/, ''), 10);
  if (!Number.isInteger(n)) throw bad('Bad refund id');
  return n;
};

export async function requestRefund(db, op, body) {
  return db.tx(async (db) => {
    const recSeq = parseInt(String(body.recId || '').replace(/^RCP-/, ''), 10);
    const rec = (await db.get('SELECT * FROM receipts WHERE seq=?', recSeq));
    if (!rec) throw notFound('Receipt not found');
    if ((await db.get("SELECT 1 FROM refunds WHERE rec_id=? AND status!='rejected'", 'RCP-' + rec.seq))) {
      throw conflict('This payment already has a refund on it.');
    }
    const amount = int(body.amount, 'Refund amount', { min: 1 });
    if (amount > rec.total) throw bad('A refund cannot be larger than the ' + rupiah(rec.total) + ' that was paid.');
    const reason = str(body.reason, 'Reason', { max: 300 });
    const seq = Math.max(301, (await db.get('SELECT COALESCE(MAX(seq),0) m FROM refunds')).m) + 1;
    const now = Date.now();
    (await db.run(`INSERT INTO refunds
      (seq,rec_id,date,ts,room,cust,paid,amount,method,pts,member_phone,member_name,reason,by,status)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?, 'pending')`, seq, 'RCP-' + rec.seq, bizDate(now), now, rec.room, rec.cust, rec.total, amount, rec.method,
      rec.pts || 0, rec.member_phone, rec.member_name, reason, op));
    await audit(db, op, rec.room + ' — refund requested for ' + rec.cust + ' (' + rupiah(amount) + (amount < rec.total ? ' partial' : ' full') + ') · ' + reason);
    return 'RFD-' + seq;
  });
}

export async function approveRefund(db, id) {
  return db.tx(async (db) => {
    const r = (await db.get('SELECT * FROM refunds WHERE seq=?', seqOf(id)));
    if (!r) throw notFound('Refund not found');
    if (r.status !== 'pending') throw conflict('This refund was already ' + r.status + '.');
    (await db.run("UPDATE refunds SET status='approved', settled_ts=? WHERE seq=?", Date.now(), r.seq));
    if (r.member_phone && r.pts) await memberDeduct(db, r.member_phone, r.pts, 'Refund · ' + r.room);
    await notice(db, 'Refund approved — ' + r.room,
      rupiah(r.amount) + ' back to ' + r.cust + ' via ' + r.method + '. Hand it over and note it on the shift closing.', r.by);
    await audit(db, 'Owner', r.room + ' — refund approved by owner for ' + r.cust + ' (' + rupiah(r.amount) + ') · ' + r.reason);
    await liveTxn(db, { room: r.room, cust: r.cust, detail: 'refund approved · ' + r.reason, amt: -r.amount, method: r.method, by: 'Owner' });
  });
}

export async function rejectRefund(db, id, body) {
  return db.tx(async (db) => {
    const r = (await db.get('SELECT * FROM refunds WHERE seq=?', seqOf(id)));
    if (!r) throw notFound('Refund not found');
    if (r.status !== 'pending') throw conflict('This refund was already ' + r.status + '.');
    const note = str(body.note, 'Reason', { max: 300 });
    (await db.run("UPDATE refunds SET status='rejected', owner_note=?, settled_ts=? WHERE seq=?", note, Date.now(), r.seq));
    await notice(db, 'Refund rejected — ' + r.room, note + ' (' + rupiah(r.amount) + ' for ' + r.cust + ')', r.by);
    await audit(db, 'Owner', r.room + ' — refund rejected by owner for ' + r.cust + ' · ' + note);
  });
}
