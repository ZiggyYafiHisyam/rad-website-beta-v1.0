/* Shift closing — what the drawer and the QRIS merchant app should hold.
   A closing covers the money taken SINCE THE PREVIOUS CLOSING (by anyone), so
   two shifts on one day never count the same money twice:
     cash expected = starting cash (owner setting) + cash taken − cash refunds paid out
     QRIS expected = QRIS taken − QRIS refunds
   Prepaid QRIS bookings count when the operator confirmed the payment (that is
   when the money reached the merchant app). The gap (selisih) is counted −
   expected; the owner can mark it resolved with a note. */
import { bad, conflict, int, bizDate, fmtClock, atLabel, rupiah, RULES } from '../util.js';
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
      (seq,date,ts,by,cash_expected,cash_actual,qris_expected,qris_actual,disc,total,refunds,snack_gaps,snack_gap_value,since_ts,float,
       resolved_ts,resolved_by,resolved_note,cash_status,snack_status)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, seq, bizDate(now), now, op, f.cash, cashAct, f.qris, qrisAct,
    disc, f.total, f.refunds, JSON.stringify(gaps), gapValue, f.since || null, f.float,
    /* nothing to resolve when the count matches */
    disc === 0 ? now : null, disc === 0 ? 'System' : null, disc === 0 ? 'Count matched' : null,
    disc === 0 ? 'ok' : 'open', gaps.length ? 'open' : 'ok');
    return seq;
  });
}

/* Owner: settle one gap of a closing.
     part   'cash' (cash + QRIS count) or 'snack' (shelf count)
     status 'misinput' — a counting / typing error: nothing is owed, stock stays
            'kasbon'   — a real shortage the operator pays back: it goes on their
                         kasbon (debt) list, and for snacks the stock is corrected
                         to what was really on the shelf
   Kasbon only exists for a shortage; an overage can only be a misinput. */
export async function resolveGap(db, seqRaw, body) {
  const b = body || {};
  const seq = int(String(seqRaw).replace(/^SHIFT-/, ''), 'shift');
  const part = b.part === 'snack' ? 'snack' : 'cash';
  const status = b.status === 'kasbon' ? 'kasbon' : (b.status === 'misinput' ? 'misinput' : null);
  if (!status) throw bad('Choose misinput or kasbon.');
  const note = String(b.note || '').trim().slice(0, 300);
  return db.tx(async (db) => {
    const s = await db.get('SELECT * FROM shifts WHERE seq=?', seq);
    if (!s) throw bad('Shift closing not found');
    const cur = part === 'cash' ? s.cash_status : s.snack_status;
    if (cur === 'ok') throw bad('There is no ' + part + ' gap on this closing.');
    if (cur === 'misinput' || cur === 'kasbon') throw conflict('This ' + part + ' gap was already settled as ' + cur + '.');
    const gap = part === 'cash' ? s.disc : s.snack_gap_value;
    if (status === 'kasbon' && gap >= 0) throw bad('Kasbon is only for a shortage — an overage can only be a misinput.');
    const now = Date.now();
    await db.run('UPDATE shifts SET ' + part + '_status=?, ' + part + '_note=?, ' + part + '_ts=? WHERE seq=?', status, note || null, now, seq);
    if (part === 'cash') await db.run('UPDATE shifts SET resolved_ts=?, resolved_by=?, resolved_note=? WHERE seq=?', now, 'Owner', status + (note ? ' — ' + note : ''), seq);
    if (status === 'kasbon') {
      await db.run('INSERT INTO kasbon (shift_seq,operator,kind,amount,note,ts) VALUES (?,?,?,?,?,?)', seq, s.by, part, -gap, note || null, now);
      if (part === 'snack') {
        /* the missing snacks are really gone: bring stock down to the shelf count */
        for (const g of JSON.parse(s.snack_gaps || '[]')) {
          if (g.gap < 0) await db.run('UPDATE snacks SET qty=GREATEST(0, qty + ?) WHERE name=?', g.gap, g.name);
        }
      }
    }
    await audit(db, 'Owner', 'Closing — ' + part + ' gap of SHIFT-' + seq + ' (' + s.by + ', ' + s.date + ' ' + fmtClock(s.ts) + ', ' +
      (gap < 0 ? '−' : '+') + rupiah(Math.abs(gap)) + ') settled as ' + status + (note ? ': ' + note : ''),
    { action: status === 'kasbon' ? 'Kasbon' : 'Misinput', type: 'edit' });
  });
}

/* Owner: an operator paid a kasbon back */
export async function kasbonPaid(db, idRaw, body) {
  const id = int(idRaw, 'kasbon');
  const k = await db.get('SELECT * FROM kasbon WHERE id=?', id);
  if (!k) throw bad('Kasbon not found');
  if (k.paid_ts) throw conflict('Already marked as paid back.');
  const note = String((body && body.note) || '').trim().slice(0, 200);
  await db.run('UPDATE kasbon SET paid_ts=?, paid_note=? WHERE id=?', Date.now(), note || null, id);
  await audit(db, 'Owner', 'Kasbon — ' + k.operator + ' paid back ' + rupiah(k.amount) + ' (' + k.kind + ' gap, SHIFT-' + k.shift_seq + ')' + (note ? ' · ' + note : ''),
    { action: 'Kasbon paid', type: 'edit' });
}
