/* Real aggregates over the stored receipts, refunds and shift closings —
   the owner's Statistics screens, the monthly report and the accounting
   export all read from here. Nothing on those screens is estimated. */
import { fmtDate, parts, zonedTs, bizParts, todayStr, DAY_START_HOUR } from '../util.js';

const clampDays = (d) => Math.min(366, Math.max(1, parseInt(d, 10) || 30));

export async function summary(db, days) {
  const since = Date.now() - clampDays(days) * 86400000;
  const group = async (col) => (await db.all(
    `SELECT ${col} AS key, COUNT(*) AS count, SUM(total) AS total FROM receipts WHERE ts>=? GROUP BY ${col} ORDER BY total DESC`, since));
  const byDay = (await db.all(
    `SELECT date, COUNT(*) AS count, SUM(total) AS total,
       SUM(CASE WHEN method='Cash' THEN total ELSE 0 END) AS cash,
       SUM(CASE WHEN method!='Cash' THEN total ELSE 0 END) AS qris
     FROM receipts WHERE ts>=? GROUP BY date ORDER BY MIN(ts) DESC`, since));
  const refunded = (await db.get("SELECT COALESCE(SUM(amount),0) s, COUNT(*) c FROM refunds WHERE status='approved' AND ts>=?", since));
  const gross = byDay.reduce((t, d) => t + d.total, 0);
  return {
    days: clampDays(days), gross, refunded: refunded.s, refundCount: refunded.c, net: gross - refunded.s,
    byDay, byMethod: await group('method'), byRoom: await group('room'), byOperator: await group('by'),
    generatedFor: fmtDate(Date.now())
  };
}

const csvCell = (v) => {
  const s = v === null || v === undefined ? '' : String(v);
  /* neutralise spreadsheet formulas in user-typed text */
  const safe = /^[=+\-@\t\r]/.test(s) ? "'" + s : s;
  return /[",\n]/.test(safe) ? '"' + safe.replace(/"/g, '""') + '"' : safe;
};

export async function receiptsCsv(db, days) {
  const since = Date.now() - clampDays(days) * 86400000;
  const rows = (await db.all('SELECT * FROM receipts WHERE ts>=? ORDER BY seq', since));
  const head = ['id', 'date', 'room', 'customer', 'hours', 'room_amount', 'total', 'method', 'operator', 'member', 'points', 'note', 'reason'];
  const lines = [head.join(',')];
  rows.forEach((r) => lines.push([
    'RCP-' + r.seq, r.date, r.room, r.cust, r.hours, r.room_amt, r.total, r.method, r.by,
    r.member_name, r.pts, r.note, r.reason].map(csvCell).join(',')));
  return lines.join('\n');
}

/* ---------- Statistics + monthly report data ----------
   One call returns everything the owner's Statistics screens and the monthly
   report need for the last N months, bucketed per day in the shop's timezone:
     days       revenue, transactions, cash/QRIS, rental vs F&B, refunds, drawer gaps
     hours      revenue per hour of day (single-day trend, busy-hours chart)
     rooms      revenue + hours played per unit per day (occupancy)
     operators  revenue taken + drawer gap per operator per day
     snacks     units and rupiah sold per item per month (F&B ledger)
   The browser filters by month / week / date and sums; amounts are rupiah. */
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const pad = (n) => (n < 10 ? '0' + n : '' + n);
const daysIn = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();

export async function stats(db, monthsBack) {
  const n = Math.min(12, Math.max(1, parseInt(monthsBack, 10) || 6));
  const now = bizParts(Date.now());          // business day: rolls over at 03:00
  const months = [];
  let y = now.y, m = now.m;
  for (let i = 0; i < n; i++) {
    months.push({ key: y + '-' + pad(m), y, m, label: MONTH_NAMES[m - 1] + ' ' + y, days: daysIn(y, m) });
    m -= 1;
    if (!m) { m = 12; y -= 1; }
  }
  const oldest = months[months.length - 1];
  const since = zonedTs(oldest.y, oldest.m, 1, DAY_START_HOUR, 0);

  const days = {}, hours = {}, rooms = {}, ops = {}, snacks = {};
  /* sales after midnight (up to 03:00) belong to the business day before;
     `h` stays the real clock hour for the by-hour charts */
  const dayOf = (ts) => {
    const q = { ...bizParts(ts), h: parts(ts).h };
    const key = q.y + '-' + pad(q.m) + '-' + pad(q.d);
    if (!days[key]) {
      days[key] = {
        key, y: q.y, m: q.m, d: q.d, wd: WEEKDAYS.indexOf(q.weekday),
        total: 0, tx: 0, cash: 0, qris: 0, rent: 0, fnb: 0,
        refunds: 0, refundCount: 0, disc: 0, shifts: 0, bookings: 0, ops: []
      };
    }
    return { D: days[key], q };
  };
  const bump = (map, key, init, fn) => { if (!map[key]) map[key] = init(); fn(map[key]); };

  (await db.all('SELECT * FROM receipts WHERE ts>=? ORDER BY ts', since)).forEach((r) => {
    const { D, q } = dayOf(r.ts);
    const charges = JSON.parse(r.charges || '[]');
    const snackAmt = Math.min(r.total, charges.filter((c) => c.kind === 'snack').reduce((t, c) => t + c.qty * c.price, 0));
    D.total += r.total; D.tx += 1;
    if (r.method === 'Cash') D.cash += r.total; else D.qris += r.total;
    D.fnb += snackAmt; D.rent += r.total - snackAmt;
    if (r.kind !== 'counter' && r.kind !== 'prepaid') D.bookings += 1;   // a prepaid booking is counted at its checkout
    if (D.ops.indexOf(r.by) === -1) D.ops.push(r.by);
    bump(hours, D.key + '|' + q.h, () => ({ key: D.key, h: q.h, total: 0, tx: 0 }), (o) => { o.total += r.total; o.tx += 1; });
    if (r.kind !== 'counter') {
      bump(rooms, D.key + '|' + r.room, () => ({ key: D.key, room: r.room, total: 0, hours: 0 }),
        (o) => { o.total += r.total - snackAmt; o.hours += r.hours || 0; });
    }
    bump(ops, D.key + '|' + r.by, () => ({ key: D.key, by: r.by, total: 0, disc: 0 }), (o) => { o.total += r.total; });
    charges.filter((c) => c.kind === 'snack').forEach((c) => {
      bump(snacks, q.y + '-' + pad(q.m) + '|' + c.name, () => ({ month: q.y + '-' + pad(q.m), name: c.name, qty: 0, amount: 0 }),
        (o) => { o.qty += c.qty; o.amount += c.qty * c.price; });
    });
  });

  /* approved refunds count on the day the owner settled them */
  (await db.all("SELECT * FROM refunds WHERE status='approved' AND COALESCE(settled_ts, ts)>=?", since)).forEach((r) => {
    const { D } = dayOf(r.settled_ts || r.ts);
    D.refunds += r.amount; D.refundCount += 1;
  });

  const gaps = [];
  const kasRows = await db.all('SELECT * FROM kasbon WHERE ts>=?', since);
  (await db.all('SELECT * FROM shifts WHERE ts>=?', since)).forEach((s) => {
    const { D } = dayOf(s.ts);
    const cashStatus = s.cash_status || (s.disc === 0 ? 'ok' : 'open');
    const snackStatus = s.snack_status || (s.snack_gap_value === 0 ? 'ok' : 'open');
    if (cashStatus !== 'ok' || snackStatus !== 'ok') {
      const k = kasRows.filter((x) => x.shift_seq === s.seq);
      gaps.push({
        month: D.key.slice(0, 7), key: D.key, id: 'SHIFT-' + s.seq, by: s.by, date: s.date,
        cash: s.disc, cashStatus, cashNote: s.cash_note || '',
        snack: s.snack_gap_value, snackStatus, snackNote: s.snack_note || '',
        kasbon: k.reduce((t, x) => t + x.amount, 0), kasbonPaid: k.filter((x) => x.paid_ts).reduce((t, x) => t + x.amount, 0)
      });
    }
    D.disc += s.disc; D.shifts += 1;
    if (D.ops.indexOf(s.by) === -1) D.ops.push(s.by);
    bump(ops, D.key + '|' + s.by, () => ({ key: D.key, by: s.by, total: 0, disc: 0 }), (o) => { o.disc += s.disc; });
  });

  const byKey = (a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  return {
    generatedFor: todayStr(),
    today: now.y + '-' + pad(now.m) + '-' + pad(now.d),
    months,
    days: Object.values(days).sort(byKey),
    hours: Object.values(hours).sort(byKey),
    rooms: Object.values(rooms).sort(byKey),
    operators: Object.values(ops).sort(byKey),
    snacks: Object.values(snacks),
    gaps
  };
}
