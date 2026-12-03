/* Builds the JSON the React store hydrates from. Field names match the
   frontend's state object (S) one-to-one, so pages keep reading S.* as before.
   What a caller gets depends on their role:
     public   – rooms, rates, add-ons, rewards, which slots are taken
     operator – + billing, stock, members, today's receipts, refunds, notices
     owner    – + full history, audit log, live feed, feedback, shifts */
import {
  atLabel, fmtClock, fmtDate, fmtDay, lastDates, todayStr, bookingDates, shortIdLabel,
  bizHour, bizMinutes, hourLabel, minutesLabel, slotCount, RULES, DAY_START_HOUR, BOOKING_DAYS_AHEAD, TZ
} from '../util.js';
import { addonFree } from './core.js';
import { releaseNoShows } from './noshow.js';
import { qrisUrl } from './files.js';
import { profileOut, avatarUrl } from './profile.js';
import { onShift, myShift } from './shift.js';
import { closeFigures } from './closing.js';

const HISTORY_DAYS = 45;

/* ---------- running sessions ---------- */
export function sessionView(s, logRows, now = Date.now()) {
  const log = (logRows || []).map((l) => ({ t: fmtClock(l.ts), text: l.text }));
  const base = {
    running: true, mode: s.mode, customer: s.customer, rate: s.rate,
    startedAt: new Date(s.started_at).toISOString(), method: s.method || undefined,
    memberPhone: s.member_phone || undefined, log,
    prepaid: s.prepaid || 0, prepaidRef: s.prepaid_ref || ''
  };
  if (s.mode === 'personal') {
    const elapsed = s.elapsed_base + (s.paused || !s.resumed_at ? 0 : (now - s.resumed_at) / 1000);
    return { ...base, paused: !!s.paused, elapsedSec: Math.floor(elapsed), remainingSec: 0, totalSec: 0 };
  }
  const used = (now - s.started_at) / 1000;
  return { ...base, totalSec: s.total_sec, remainingSec: Math.max(0, Math.ceil(s.total_sec - used)) };
}

export function sessionElapsed(s, now = Date.now()) {
  if (s.mode === 'personal') return s.elapsed_base + (s.paused || !s.resumed_at ? 0 : (now - s.resumed_at) / 1000);
  return Math.min(s.total_sec, (now - s.started_at) / 1000);
}

const groupBy = (rows, key) => {
  const out = {};
  rows.forEach((r) => { (out[r[key]] = out[r[key]] || []).push(r); });
  return out;
};

/* ---------- row -> frontend shape ---------- */
const room = (r) => ({ id: r.id, name: r.name, rate: r.rate, type: r.type, console: r.console, amen: r.amenities,
  photo: r.photo_v ? '/api/room-photo/' + encodeURIComponent(r.id) + '?v=' + r.photo_v : null });

const addon = (a) => ({
  id: a.id, name: a.name, price: a.price, scope: a.scope, units: a.units, booked: a.booked,
  free: addonFree(a), ...(a.upgrades_to ? { upgradesTo: a.upgrades_to } : {})
});

const receipt = (r) => ({
  id: 'RCP-' + r.seq, date: r.date, ...(r.kind ? { kind: r.kind } : {}),
  room: r.room, cust: r.cust, hours: r.hours, roomAmt: r.room_amt,
  charges: JSON.parse(r.charges), total: r.total, method: r.method, by: r.by,
  at: atLabel(r.ts), note: r.note, reason: r.reason,
  memberName: r.member_name, memberPhone: r.member_phone, pts: r.pts,
  ptsBalance: r.pts_balance, ptsDropped: r.pts_dropped,
  prepaid: r.prepaid || 0, prepaidRef: r.prepaid_ref || ''
});

const refund = (r) => ({
  id: 'RFD-' + r.seq, recId: r.rec_id, date: r.date, room: r.room, cust: r.cust,
  paid: r.paid, amount: r.amount, partial: r.amount < r.paid, method: r.method, pts: r.pts,
  memberPhone: r.member_phone, memberName: r.member_name, reason: r.reason, by: r.by,
  at: atLabel(r.ts), status: r.status, ownerNote: r.owner_note,
  ...(r.settled_ts ? { settledAt: atLabel(r.settled_ts) } : {})
});

const shift = (s) => ({
  id: 'SHIFT-' + s.seq, date: s.date, by: s.by, at: s.date + ' · ' + fmtClock(s.ts),
  cashExpected: s.cash_expected, cashActual: s.cash_actual,
  qrisExpected: s.qris_expected, qrisActual: s.qris_actual,
  disc: s.disc, total: s.total, refunds: s.refunds,
  snackGaps: JSON.parse(s.snack_gaps), snackGapValue: s.snack_gap_value,
  float: s.float || 0, since: s.since_ts ? atLabel(s.since_ts) : '',
  resolved: !!s.resolved_ts, resolvedBy: s.resolved_by || '', resolvedNote: s.resolved_note || '',
  resolvedAt: s.resolved_ts ? atLabel(s.resolved_ts) : '',
  /* each gap's settlement: ok · open · misinput · kasbon */
  cashStatus: s.cash_status || (s.disc === 0 ? 'ok' : 'open'), cashNote: s.cash_note || '',
  snackStatus: s.snack_status || (s.snack_gap_value === 0 ? 'ok' : 'open'), snackNote: s.snack_note || ''
});
const kasbonRow = (k) => ({
  id: k.id, shift: 'SHIFT-' + k.shift_seq, operator: k.operator, kind: k.kind, amount: k.amount, note: k.note || '',
  at: atLabel(k.ts), paid: !!k.paid_ts, paidAt: k.paid_ts ? atLabel(k.paid_ts) : '', paidNote: k.paid_note || ''
});

const auditRow = (a) => ({
  id: a.ref, date: a.date, room: a.room, admin: a.admin, action: a.action, type: a.type,
  reason: a.reason, booked: a.booked, started: a.started, runEdit: a.run_edit,
  snacks: a.snacks, cust: a.cust, phone: a.phone
});

const booking = (b) => ({
  id: 'bk' + b.id, dbId: b.id, code: b.code, boxId: b.box_id, room: b.room, cust: b.cust,
  date: b.date, dateLabel: shortIdLabel(b.date),
  time: b.time, hours: b.hours, method: b.method, ...(b.member_phone ? { memberPhone: b.member_phone } : {}),
  addons: JSON.parse(b.addons), note: b.note || '', total: b.total, phone: b.phone || '',
  releaseAt: b.slot_ts && !b.paid_ts ? fmtClock(b.slot_ts + RULES.graceMin * 60000) : '',
  prepaidRef: b.prepaid_ref || '',
  startsAt: b.slot_ts || 0,                 // ms: Start session unlocks at this moment
  paid: !!b.paid_ts, paidBy: b.paid_by || '', paidAt: b.paid_ts ? atLabel(b.paid_ts) : '',
  status: b.status, bookedAt: atLabel(b.ts)
});

/* A booking's start hour on the business clock (00.00 that night = 24) */
export const bookingHour = (b) => (b.slot_ts ? bizHour(b.slot_ts) : +String(b.time).split(':')[0]);

/* ---------- which one-hour slots (openHour … lastStartHour) are taken on a date ----------
   Today also blocks hours already gone and units with a running session.
   `pre` lets a caller that already loaded rooms / bookings / sessions skip the queries. */
export async function takenSlots(db, date = todayStr(), pre = null) {
  const rooms = pre ? pre.rooms : await db.all('SELECT id FROM rooms');
  const bookings = pre ? pre.bookings.filter((b) => b.date === date)
    : await db.all("SELECT box_id,time,hours,date,slot_ts FROM bookings WHERE date=? AND status='pending'", date);
  const isToday = date === todayStr();
  const sessions = !isToday ? [] : (pre ? pre.sessions : await db.all('SELECT * FROM sessions'));

  const out = {};
  rooms.forEach((r) => { out[r.id] = new Set(); });
  const open = RULES.openHour, lastHour = RULES.lastStartHour;
  const mark = (id, fromHour, toHourExclusive) => {
    for (let h = fromHour; h < toHourExclusive; h++) if (h >= open && h <= lastHour && out[id]) out[id].add(h - open);
  };
  if (isToday) {
    /* hours already gone — and the current hour once its no-show grace is over,
       since a booking for it would be released the moment it was made */
    const nowMin = bizMinutes(Date.now());
    const h = Math.floor(nowMin / 60), min = nowMin % 60;
    rooms.forEach((r) => mark(r.id, open, min >= RULES.graceMin ? h + 1 : h));
  }
  bookings.forEach((b) => { const h = bookingHour(b); mark(b.box_id, h, h + b.hours); });
  sessions.forEach((s) => {
    const startH = bizHour(s.started_at);
    const endTs = s.mode === 'fixed' ? s.started_at + s.total_sec * 1000 : Date.now();
    const endMin = bizMinutes(endTs);
    const endH = Math.floor(endMin / 60) + (endMin % 60 > 0 ? 1 : 0);
    mark(s.box_id, startH, Math.max(endH, startH + 1));
  });
  const res = {};
  Object.keys(out).forEach((k) => { res[k] = [...out[k]].sort((a, b) => a - b); });
  return res;
}

/* ---------- what the customer home shows per unit, right now ----------
   maintenance · inuse (session running) · booked (a booking holds this hour)
   · available; `next` is the next booked start time today, if any. */
function roomStatus(rooms, sessions, pending) {
  const hourNow = bizHour(Date.now());
  const running = new Set(sessions.map((r) => r.box_id));
  const today = pending.filter((b) => b.date === todayStr()).sort((a, b) => a.slot_ts - b.slot_ts);
  const out = {};
  rooms.forEach((r) => {
    const mine = today.filter((b) => b.box_id === r.id);
    const holding = mine.some((b) => { const h = bookingHour(b); return hourNow >= h && hourNow < h + b.hours; });
    const later = mine.find((b) => bookingHour(b) > hourNow);
    out[r.id] = {
      status: r.maintenance ? 'maintenance' : (running.has(r.id) ? 'inuse' : (holding ? 'booked' : 'available')),
      next: later ? hourLabel(bookingHour(later)) : ''
    };
  });
  return out;
}

/* ---------- public ---------- */
export async function publicState(db, pre = null) {
  await releaseNoShows(db);
  const dates = bookingDates();
  const [rooms, sessions, pending, addons, rewards, operators, settings, qrisImage, shiftNow] = await Promise.all([
    db.all('SELECT * FROM rooms ORDER BY sort'),
    pre ? pre.sessions : db.all('SELECT * FROM sessions'),
    db.all("SELECT box_id,time,hours,date,slot_ts FROM bookings WHERE status='pending' AND date = ANY(?)", dates),
    db.all('SELECT * FROM addons ORDER BY sort,id'),
    db.all('SELECT id,name,cost,hours,rooms FROM rewards ORDER BY cost,id'),
    db.all("SELECT name FROM users WHERE role='operator' ORDER BY id"),
    db.all("SELECT key,value FROM settings WHERE key IN ('point_block_pts','point_block_rp')"),
    qrisUrl(db),
    onShift(db)
  ]);
  const set = {};
  settings.forEach((r) => { set[r.key] = r.value; });
  const slotsByDate = {};
  for (const d of dates) slotsByDate[d] = await takenSlots(db, d, { rooms, bookings: pending, sessions });
  const maintenance = {};
  rooms.forEach((r) => { maintenance[r.id] = !!r.maintenance; });
  return {
    today: todayStr(),
    HIST_DATES: lastDates(5),
    POINT_BLOCK_PTS: +set.point_block_pts,
    POINT_BLOCK_RP: +set.point_block_rp,
    LIVE_ROOMS: rooms.map(room),
    addOns: addons.map(addon),
    rewardCatalog: rewards.map((r) => ({ id: r.id, name: r.name, cost: r.cost, hours: r.hours, rooms: r.rooms ? r.rooms.split(',') : [] })),
    roomMaintenance: maintenance,
    roomStatus: roomStatus(rooms, sessions, pending),
    slotsTaken: slotsByDate[dates[0]],
    slotsByDate,
    bookingDates: dates.map((d, i) => ({ date: d, label: i === 0 ? 'Hari ini' : (i === 1 ? 'Besok' : shortIdLabel(d)) })),
    bookingRules: {
      daysAhead: BOOKING_DAYS_AHEAD, graceMin: RULES.graceMin, openHour: RULES.openHour, slotCount: slotCount(),
      lastStartHour: RULES.lastStartHour, closeMin: RULES.closeMin, closeLabel: minutesLabel(RULES.closeMin).replace(':', '.'),
      dayStartHour: DAY_START_HOUR, tz: TZ
    },
    operatorNames: operators.map((u) => u.name),
    qrisImage,
    onShift: shiftNow
  };
}

/* ---------- staff ---------- */
async function staffState(db, user) {
  const today = todayStr();
  const now = Date.now();
  const since = now - HISTORY_DAYS * 86400000;
  const owner = user.role === 'owner';
  const dateFilter = owner ? 'ts >= ?' : 'date = ?';
  const dateArg = owner ? since : today;

  const sessions = await db.all('SELECT * FROM sessions');
  const q = await Promise.all([
    publicState(db, { sessions }),
    db.all('SELECT box_id,ts,text FROM session_log WHERE box_id IN (SELECT box_id FROM sessions) ORDER BY id'),
    db.all('SELECT id,box_id,kind,name,qty,price,pts FROM session_charges WHERE box_id IN (SELECT box_id FROM sessions) ORDER BY id'),
    db.all('SELECT * FROM members ORDER BY id'),
    db.all('SELECT member_id,ts,source,pts,dropped FROM member_ledger ORDER BY id DESC'),
    db.all("SELECT id,name,avatar_v FROM users WHERE role='operator' ORDER BY id"),
    db.all('SELECT * FROM snacks ORDER BY sort,id'),
    db.all("SELECT * FROM bookings WHERE date=? AND status='pending' ORDER BY slot_ts,id", today),
    db.all("SELECT * FROM bookings WHERE status='pending' AND date<>? AND slot_ts>? ORDER BY slot_ts,id LIMIT 200", today, now),
    db.all('SELECT * FROM member_requests ORDER BY id'),
    db.all('SELECT * FROM notices ORDER BY id DESC LIMIT 50'),
    db.all(`SELECT * FROM receipts WHERE ${dateFilter} ORDER BY seq DESC`, dateArg),
    db.all(`SELECT * FROM refunds WHERE ${dateFilter} OR status='pending' ORDER BY seq DESC`, dateArg),
    closeFigures(db),
    db.get('SELECT id,role,name,avatar_v FROM users WHERE id=?', user.id),
    user.role === 'operator' ? myShift(db, user) : null
  ]);
  const [pub, logs, chargeRows, memberRows, ledgerRows, ops, snacks, todayB, upcoming, reqs, notices, receipts, refundRows, closeExp, meRow, shiftMine] = q;

  const logBy = groupBy(logs, 'box_id'), chargeBy = groupBy(chargeRows, 'box_id'), ledgerBy = groupBy(ledgerRows, 'member_id');
  const billing = {}, charges = {};
  sessions.forEach((s) => {
    billing[s.box_id] = sessionView(s, logBy[s.box_id], now);
    charges[s.box_id] = (chargeBy[s.box_id] || []).map((c) => ({ id: c.id, kind: c.kind, name: c.name, qty: c.qty, price: c.price, ...(c.pts ? { pts: c.pts } : {}) }));
  });

  const state = {
    ...pub,
    activeOperator: user.name,
    role: user.role,
    me: meRow ? profileOut(meRow) : { id: user.id, role: user.role, name: user.name, avatar: null },
    myShift: shiftMine,
    ownerOperators: ops.map((u) => ({ id: u.id, name: u.name, pass: '••••••', avatar: avatarUrl(u) })),
    snackStock: snacks.map((s) => ({ id: s.id, name: s.name, qty: s.qty, cost: s.cost, price: s.price, low: s.low, code: s.code })),
    billingState: billing,
    sessionCharges: charges,
    todayBookings: todayB.map(booking),
    /* booked for a later day: visible so the counter can plan, startable only on the day */
    upcomingBookings: upcoming.map(booking),
    ownerMembers: memberRows.map((m) => ({
      id: m.id, name: m.name, phone: m.phone, points: m.points, joined: m.joined,
      ledger: (ledgerBy[m.id] || []).map((l) => ({ at: atLabel(l.ts), source: l.source, pts: l.pts, dropped: l.dropped }))
    })),
    memberRequests: reqs.map((r) => ({ id: r.id, name: r.name, phone: r.phone, by: r.by, at: atLabel(r.ts, ' ') })),
    ownerNotices: notices.map((n) => ({ id: n.id, title: n.title, body: n.body, to: n.to_who, at: atLabel(n.ts), unread: !!n.unread })),
    ownerReceipts: receipts.map(receipt),
    refunds: refundRows.map(refund),
    /* what the drawer / QRIS app should hold at the next closing (operator) */
    closeExpect: closeExp
  };

  if (owner) {
    const [shifts, audits, txns, recSum, refSum, feedbacks, pastBookings, kas] = await Promise.all([
      db.all("SELECT * FROM shifts WHERE ts >= ? OR cash_status='open' OR snack_status='open' ORDER BY seq DESC", since),
      db.all('SELECT * FROM audit_log WHERE ts >= ? ORDER BY id DESC LIMIT 1000', since),
      db.all('SELECT * FROM live_txns WHERE date=? ORDER BY id DESC LIMIT 200', today),
      db.get('SELECT COALESCE(SUM(total),0) AS s FROM receipts WHERE date=?', today),
      db.get("SELECT COALESCE(SUM(amount),0) AS s FROM refunds WHERE status='approved' AND date=?", today),
      db.all('SELECT * FROM feedbacks WHERE done=0 ORDER BY id DESC'),
      /* every booking slip of the last HISTORY_DAYS days, whatever became of it */
      db.all('SELECT * FROM bookings WHERE ts >= ? ORDER BY slot_ts DESC, id DESC LIMIT 500', since),
      /* every unpaid kasbon, plus the recently paid ones */
      db.all('SELECT * FROM kasbon WHERE paid_ts IS NULL OR ts >= ? ORDER BY id DESC', since)
    ]);
    state.ownerShifts = shifts.map(shift);
    state.auditLog = audits.map(auditRow);
    state.liveTxns = txns.map((t) => ({ t: fmtClock(t.ts), room: t.room, cust: t.cust, detail: t.detail, amt: t.amt, method: t.method, by: t.by }));
    state.liveCollectedToday = recSum.s - refSum.s;
    state.bookingHistory = pastBookings.map(booking);
    state.kasbon = kas.map(kasbonRow);
    state.drawerFloat = RULES.drawerFloat;   // starting cash (owner setting; not public)
    state.ownerFeedbacks = feedbacks.map((f) => ({ id: f.id, date: fmtDay(f.ts), text: f.text, pinned: !!f.pinned }));
  }
  return state;
}

export function stateFor(db, user) {
  return user ? staffState(db, user) : publicState(db);
}

export { fmtDate };
