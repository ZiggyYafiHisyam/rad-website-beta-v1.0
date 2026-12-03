/* Shift closing — what the drawer and the QRIS merchant app should hold.
   A closing covers the money taken SINCE THE PREVIOUS CLOSING (by anyone), so
   two shifts on one day never count the same money twice:
     cash expected = starting cash (owner setting) + cash taken − cash refunds paid out
     QRIS expected = QRIS taken − QRIS refunds
   Prepaid QRIS bookings count when the operator confirmed the payment (that is
   when the money reached the merchant app). The gap (selisih) is counted −
   expected; the owner can mark it resolved with a note. */
import { bad, int, bizDate, fmtClock, atLabel, RULES } from '../util.js';
import { audit } from './core.js';

export async function closeFigures(db) {
  const last = await db.get('SELECT MAX(ts) AS ts FROM shifts');
  const since = (last && last.ts) || 0;
  const sumR = async (cash) => (await db.get(
    `SELECT COALESCE(SUM(total),0) AS s, COUNT(*) AS c FROM receipts WHERE ts > ? AND ${cash ? "method='Cash'" : "method<>'Cash'"}`, since));
  const sumF = async (method) => (await db.get(
    "SELECT COALESCE(SUM(amount),0) AS s FROM refunds WHERE status='approved' AND COALESCE(settled_ts, ts) > ? AND method=?", since, method)).s;
  const [cashIn, qrisIn, rc, rq] = [await sumR(true), await sumR(false), await sumF('Cash'), await sumF('QRIS')];
  const float = RULES.drawerFloat;
  const cash = float + cashIn.s - rc;
  const qris = qrisIn.s - rq;
  return {
    since, sinceLabel: since ? atLabel(since) : '', float,
    cashIn: cashIn.s, qrisIn: qrisIn.s, payments: cashIn.c + qrisIn.c,
    cash, qris,
    /* money actually taken in this period (the float is not revenue) */
    total: cashIn.s + qrisIn.s - rc - rq,
    refundCash: rc, refundQris: rq, refunds: rc + rq
  };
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
      const sn = await db.get('SELECT * FROM snacks WHERE id=?', +id);
      if (!sn) throw bad('Unknown snack in count');
      const gap = counted - sn.qty;
      if (gap !== 0) { gaps.push({ name: sn.name, gap, value: gap * sn.price }); gapValue += gap * sn.price; }
    }

    const seq = Math.max(200, (await db.get('SELECT COALESCE(MAX(seq),0) AS m FROM shifts')).m) + 1;
    const now = Date.now();
    const disc = (cashAct - f.cash) + (qrisAct - f.qris);
    await db.run(`INSERT INTO shifts
      (seq,date,ts,by,cash_expected,cash_actual,qris_expected,qris_actual,disc,total,refunds,snack_gaps,snack_gap_value,since_ts,float,resolved_ts,resolved_by,resolved_note)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, seq, bizDate(now), now, op, f.cash, cashAct, f.qris, qrisAct,
    disc, f.total, f.refunds, JSON.stringify(gaps), gapValue, f.since || null, f.float,
    /* nothing to resolve when the count matches */
    disc === 0 ? now : null, disc === 0 ? 'System' : null, disc === 0 ? 'Count matched' : null);
    return seq;
  });
}

/* Owner: settle a closing's gap (selisih) with a note, e.g. "Rp 5.000 short — Qori pays it back" */
export async function resolveGap(db, seqRaw, body) {
  const seq = int(String(seqRaw).replace(/^SHIFT-/, ''), 'shift');
  const s = await db.get('SELECT * FROM shifts WHERE seq=?', seq);
  if (!s) throw bad('Shift closing not found');
  const note = String((body && body.note) || '').trim().slice(0, 300);
  if (!note) throw bad('Write how the gap was settled.');
  await db.run('UPDATE shifts SET resolved_ts=?, resolved_by=?, resolved_note=? WHERE seq=?', Date.now(), 'Owner', note, seq);
  await audit(db, 'Owner', 'Closing — gap of SHIFT-' + seq + ' (' + s.by + ', ' + s.date + ' ' + fmtClock(s.ts) + ') resolved: ' + note,
    { action: 'Gap resolved', type: 'edit' });
}
