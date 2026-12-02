/* Shift closing. Expected figures are computed here from the day's receipts
   and approved refunds, then compared with what the operator counted. */
import { getSetting } from '../db.js';
import { bad, int, fmtDate, todayStr } from '../util.js';

export async function closeFigures(db) {
  const today = todayStr();
  const sum = async (method) => (await db.get(
    method === 'Cash'
      ? "SELECT COALESCE(SUM(total),0) s FROM receipts WHERE date=? AND method='Cash'"
      : "SELECT COALESCE(SUM(total),0) s FROM receipts WHERE date=? AND method!='Cash'", today)).s;
  const refunded = async (method) => (await db.get(
    "SELECT COALESCE(SUM(amount),0) s FROM refunds WHERE status='approved' AND date=? AND method=?", today, method)).s;
  const rc = await refunded('Cash'), rq = await refunded('QRIS');
  const cash = +(await getSetting(db, 'close_seed_cash')) + (await sum('Cash')) - rc;
  const qris = +(await getSetting(db, 'close_seed_qris')) + (await sum('QRIS')) - rq;
  return { cash, qris, total: cash + qris, refundCash: rc, refundQris: rq, refunds: rc + rq };
}

export async function closeShift(db, op, body) {
  return db.tx(async (db) => {
    const f = await closeFigures(db);
    const cashAct = int(body.cashActual, 'Counted cash', { min: 0 });
    const qrisAct = int(body.qrisActual, 'QRIS total', { min: 0 });

    /* snackCounts: { "<snack id>": counted } — only snacks the operator actually counted */
    const counts = body.snackCounts && typeof body.snackCounts === 'object' ? body.snackCounts : {};
    const gaps = [];
    let gapValue = 0;
    for (const id of Object.keys(counts)) {
      if (counts[id] === '' || counts[id] === null || counts[id] === undefined) continue;
      const counted = int(counts[id], 'Snack count', { min: 0 });
      const sn = (await db.get('SELECT * FROM snacks WHERE id=?', +id));
      if (!sn) throw bad('Unknown snack in count');
      const gap = counted - sn.qty;
      if (gap !== 0) { gaps.push({ name: sn.name, gap, value: gap * sn.price }); gapValue += gap * sn.price; }
    }

    const seq = Math.max(200, (await db.get('SELECT COALESCE(MAX(seq),0) m FROM shifts')).m) + 1;
    const now = Date.now();
    (await db.run(`INSERT INTO shifts
      (seq,date,ts,by,cash_expected,cash_actual,qris_expected,qris_actual,disc,total,refunds,snack_gaps,snack_gap_value)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, seq, fmtDate(now), now, op, f.cash, cashAct, f.qris, qrisAct,
      (cashAct - f.cash) + (qrisAct - f.qris), f.total, f.refunds, JSON.stringify(gaps), gapValue));
    return seq;
  });
}
