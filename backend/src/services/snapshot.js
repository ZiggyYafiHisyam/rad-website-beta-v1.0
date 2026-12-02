/* Builds the JSON the React store hydrates from. Field names match the
   frontend's state object (S) one-to-one, so pages keep reading S.* as before.
   What a caller gets depends on their role:
     public   – rooms, rates, add-ons, rewards, which slots are taken
     operator – + billing, stock, members, today's receipts, refunds, notices
     owner    – + full history, audit log, live feed, feedback, shifts */
import {
  atLabel, fmtClock, fmtDate, fmtDay, lastDates, parts, todayStr, bookingDates, shortIdLabel,
  OPEN_HOUR, SLOT_COUNT, BOOKING_DAYS_AHEAD, NO_SHOW_GRACE_MIN, TZ
} from '../util.js';
import { addonFree } from './core.js';
import { releaseNoShows } from './noshow.js';
import { qrisUrl } from './files.js';
import { profileOut, avatarUrl } from './profile.js';
import { onShift, myShift } from './shift.js';

const HISTORY_DAYS = 45;

/* ---------- running sessions ---------- */
export function sessionView(s, logRows, now = Date.now()) {
  const log = (logRows || []).map((l) => ({ t: fmtClock(l.ts), text: l.text }));
  const base = {
    running: true, mode: s.mode, customer: s.customer, rate: s.rate,
    startedAt: new Date(s.started_at).toISOString(), method: s.method || undefined,
    memberPhone: s.member_phone || undefined, log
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
const room = (r) => ({ id: r.id, name: r.name, rate: r.rate, type: r.type, console: r.console, amen: r.amenities });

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
  ptsBalance: r.pts_balance, ptsDropped: r.pts_dropped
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
  snackGaps: JSON.parse(s.snack_gaps), snackGapValue: s.snack_gap_value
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
  releaseAt: b.slot_ts && !b.paid_ts ? fmtClock(b.slot_ts + NO_SHOW_GRACE_MIN * 60000) : '',
  paid: !!b.paid_ts, paidBy: b.paid_by || '', paidAt: b.paid_ts ? atLabel(b.paid_ts) : '',
  status: b.status, bookedAt: atLabel(b.ts)
});

/* ---------- which one-hour slots (10.00 … 23.00) are taken on a date ----------
   Today also blocks hours already gone and units with a running session.
   `pre` lets a caller that already loaded rooms / bookings / sessions skip the queries. */
export async function takenSlots(db, date = todayStr(), pre = null) {
  const rooms = pre ? pre.rooms : await db.all('SELECT id FROM rooms');
  const bookings = pre ? pre.bookings.filter((b) => b.date === date)
    : await db.all("SELECT box_id,time,hours,date FROM bookings WHERE date=? AND status='pending'", date);
  const isToday = date === todayStr();
  const sessions = !isToday ? [] : (pre ? pre.sessions : await db.all('SELECT * FROM sessions'));

  const out = {};
  rooms.forEach((r) => { out[r.id] = new Set(); });
  const lastHour = OPEN_HOUR + SLOT_COUNT - 1;
  const mark = (id, fromHour, toHourExclusive) => {
    for (let h = fromHour; h < toHourExclusive; h++) if (h >= OPEN_HOUR && h <= lastHour && out[id]) out[id].add(h - OPEN_HOUR);
  };
  if (isToday) {
    /* hours already gone — and the current hour once its no-show grace is over,
       since a booking for it would be released the moment it was made */
    const q = parts(Date.now());
    const lastOpen = q.min >= NO_SHOW_GRACE_MIN ? q.h + 1 : q.h;
    rooms.forEach((r) => mark(r.id, OPEN_HOUR, lastOpen));
  }
  bookings.forEach((b) => { const h = +b.time.split(':')[0]; mark(b.box_id, h, h + b.hours); });
  sessions.forEach((s) => {
    const startH = parts(s.started_at).h;
    const endTs = s.mode === 'fixed' ? s.started_at + s.total_sec * 1000 : Date.now();
    const q = parts(endTs);
    const endH = q.h + (q.min > 0 ? 1 : 0);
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
  const now = Date.now();
  const hourNow = +fmtClock(now).slice(0, 2);
  const running = new Set(sessions.map((r) => r.box_id));
  const today = pending.filter((b) => b.date === todayStr()).sort((a, b) => a.slot_ts - b.slot_ts);
  const out = {};
  rooms.forEach((r) => {
    const mine = today.filter((b) => b.box_id === r.id);
    const holding = mine.some((b) => { const h = +b.time.split(':')[0]; return hourNow >= h && hourNow < h + b.hours; });
    const later = mine.find((b) => +b.time.split(':')[0] > hourNow);
    out[r.id] = {
      status: r.maintenance ? 'maintenance' : (running.has(r.id) ? 'inuse' : (holding ? 'booked' : 'available')),
      next: later ? later.time.split(':')[0] + '.00' : ''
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
    db.all('SELECT name,cost FROM rewards ORDER BY cost,id'),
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
    rewardCatalog: rewards,
    roomMaintenance: maintenance,
    roomStatus: roomStatus(rooms, sessions, pending),
    slotsTaken: slotsByDate[dates[0]],
    slotsByDate,
    bookingDates: dates.map((d, i) => ({ date: d, label: i === 0 ? 'Hari ini' : (i === 1 ? 'Besok' : shortIdLabel(d)) })),
    bookingRules: { daysAhead: BOOKING_DAYS_AHEAD, graceMin: NO_SHOW_GRACE_MIN, openHour: OPEN_HOUR, slotCount: SLOT_COUNT, tz: TZ },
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
    db.all('SELECT box_id,kind,name,qty,price FROM session_charges WHERE box_id IN (SELECT box_id FROM sessions) ORDER BY id'),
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
    db.all("SELECT key,value FROM settings WHERE key IN ('close_seed_cash','close_seed_qris')"),
    db.get('SELECT id,role,name,avatar_v FROM users WHERE id=?', user.id),
    user.role === 'operator' ? myShift(db, user) : null
  ]);
  const [pub, logs, chargeRows, memberRows, ledgerRows, ops, snacks, todayB, upcoming, reqs, notices, receipts, refundRows, seeds, meRow, shiftMine] = q;

  const logBy = groupBy(logs, 'box_id'), chargeBy = groupBy(chargeRows, 'box_id'), ledgerBy = groupBy(ledgerRows, 'member_id');
  const billing = {}, charges = {};
  sessions.forEach((s) => {
    billing[s.box_id] = sessionView(s, logBy[s.box_id], now);
    charges[s.box_id] = (chargeBy[s.box_id] || []).map((c) => ({ kind: c.kind, name: c.name, qty: c.qty, price: c.price }));
  });
  const seed = {};
  seeds.forEach((r) => { seed[r.key] = r.value; });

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
    closeSeed: { cash: +(seed.close_seed_cash || 0), qris: +(seed.close_seed_qris || 0) }
  };

  if (owner) {
    const [shifts, audits, txns, recSum, refSum, feedbacks, pastBookings] = await Promise.all([
      db.all('SELECT * FROM shifts WHERE ts >= ? ORDER BY seq DESC', since),
      db.all('SELECT * FROM audit_log WHERE ts >= ? ORDER BY id DESC LIMIT 1000', since),
      db.all('SELECT * FROM live_txns WHERE date=? ORDER BY id DESC LIMIT 200', today),
      db.get('SELECT COALESCE(SUM(total),0) AS s FROM receipts WHERE date=?', today),
      db.get("SELECT COALESCE(SUM(amount),0) AS s FROM refunds WHERE status='approved' AND date=?", today),
      db.all('SELECT * FROM feedbacks WHERE done=0 ORDER BY id DESC'),
      /* every booking slip of the last HISTORY_DAYS days, whatever became of it */
      db.all('SELECT * FROM bookings WHERE ts >= ? ORDER BY slot_ts DESC, id DESC LIMIT 500', since)
    ]);
    state.ownerShifts = shifts.map(shift);
    state.auditLog = audits.map(auditRow);
    state.liveTxns = txns.map((t) => ({ t: fmtClock(t.ts), room: t.room, cust: t.cust, detail: t.detail, amt: t.amt, method: t.method, by: t.by }));
    state.liveCollectedToday = recSum.s - refSum.s;
    state.bookingHistory = pastBookings.map(booking);
    state.ownerFeedbacks = feedbacks.map((f) => ({ id: f.id, date: fmtDay(f.ts), text: f.text, pinned: !!f.pinned }));
  }
  return state;
}

export function stateFor(db, user) {
  return user ? staffState(db, user) : publicState(db);
}

export { fmtDate };
