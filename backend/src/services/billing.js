/* Counter workflows: starting / pausing / charging / paying running sessions,
   counter snack orders and booking edits. Every export runs in one database
   transaction, so a failed step never leaves half a payment behind. */
import { sessionElapsed } from './snapshot.js';
import { fitRewardLines } from './redeem.js';
import {
  audit, liveTxn, sessionLog, memberAward, roomOrThrow, addonFits, addonFree, addonRelease
} from './core.js';
import {
  HttpError, bad, conflict, notFound, str, int, oneOf, arr, fmtClock, fmtDate, bizDate, rupiah, priceFor, todayStr,
  parseDateStr, zonedTs, billedHours, closeTs, minutesLabel, RULES, DAY_START_HOUR
} from '../util.js';

const METHODS = ['Cash', 'QRIS'];

/* every started hour is charged in full, minimum 1 jam (util.js billedHours) */
export const personalHours = (sec) => billedHours(sec);

function duration(sec) {
  sec = Math.max(0, Math.floor(sec));
  const p = (n) => (n < 10 ? '0' + n : '' + n);
  return p(Math.floor(sec / 3600)) + ':' + p(Math.floor((sec % 3600) / 60)) + ':' + p(sec % 60);
}

async function sessionOrThrow(db, boxId) {
  const s = (await db.get('SELECT * FROM sessions WHERE box_id=?', boxId));
  if (!s) throw notFound('No session is running on that unit');
  return s;
}

async function nextSeq(db, table, floor) {
  return Math.max(floor, (await db.get(`SELECT COALESCE(MAX(seq),0) m FROM ${table}`)).m) + 1;
}

async function chargesOf(db, boxId) {
  return (await db.all('SELECT id,kind,name,qty,price,member_id,pts FROM session_charges WHERE box_id=? ORDER BY id', boxId));
}

async function assertBillable(db, room) {
  if (room.maintenance) throw conflict(room.name + ' is set to maintenance — change it on the Inventory page first.');
  if ((await db.get('SELECT 1 FROM sessions WHERE box_id=?', room.id))) throw conflict(room.name + ' already has a session running.');
}

/* ---------- start ---------- */
export async function startSession(db, op, body) {
  return db.tx(async (db) => {
    const room = await roomOrThrow(db, str(body.boxId, 'boxId'));
    const customer = str(body.customer, 'Customer name', { max: 80 });
    const mode = oneOf(body.mode || 'fixed', 'mode', ['fixed', 'personal']);
    await assertBillable(db, room);
    const now = Date.now();
    if (mode === 'personal') {
      (await db.run(`INSERT INTO sessions (box_id,mode,customer,total_sec,rate,started_at,resumed_at,operator)
        VALUES (?,?,?,?,?,?,?,?)`, room.id, 'personal', customer, 0, room.rate, now, now, op));
      await sessionLog(db, room.id, 'Personal session started at the counter · stopwatch billing');
      await liveTxn(db, { room: room.name, cust: customer, detail: 'personal · stopwatch started', amt: 0, method: 'Running', by: op });
    } else {
      const hours = int(body.hours, 'Hours', { min: 1, max: 12 });
      /* the shop closes at RULES.closeMin (02:30 at the latest): no fixed session may run past it */
      const close = closeTs(todayStr());
      if (now + hours * 3600000 > close) {
        const left = Math.floor((close - now) / 3600000);
        throw conflict('The shop closes at ' + minutesLabel(RULES.closeMin).replace(':', '.') + ' — ' +
          (left >= 1 ? 'at most ' + left + ' jam can be started now.' : 'there is less than an hour left; use a personal (stopwatch) session.'));
      }
      (await db.run(`INSERT INTO sessions (box_id,mode,customer,total_sec,rate,started_at,operator)
        VALUES (?,?,?,?,?,?,?)`, room.id, 'fixed', customer, hours * 3600, room.rate, now, op));
      await sessionLog(db, room.id, 'Session started at the counter · ' + hours + ' jam');
      await liveTxn(db, { room: room.name, cust: customer, detail: hours + ' jam · billing started', amt: priceFor(room.rate, hours), method: 'Running', by: op });
    }
  });
}

export async function startFromBooking(db, op, bookingId) {
  return db.tx(async (db) => {
    const b = (await db.get("SELECT * FROM bookings WHERE id=? AND status='pending'", int(bookingId, 'bookingId')));
    if (!b) throw notFound('Booking not found (maybe it was already started or released as a no-show)');
    if (b.date !== todayStr()) throw conflict('This booking is for ' + b.date + ' — it can only be started on that day.');
    /* a booking starts at its slot time, not before (17.00 booking → from 17.00) */
    if (b.slot_ts && Date.now() < b.slot_ts) throw conflict('This booking starts at ' + fmtClock(b.slot_ts).replace(':', '.') + ' — it can be started from then.');
    if (b.method === 'QRIS' && !b.paid_ts) throw conflict('Confirm the QRIS payment first: check the merchant app for ' + rupiah(b.total) + ', then press "Confirm QRIS".');
    const room = await roomOrThrow(db, b.box_id);
    await assertBillable(db, room);
    const now = Date.now();
    /* a confirmed QRIS booking carries its prepaid amount, so checkout only charges what is left */
    const prepaid = b.paid_ts ? b.total : 0;
    (await db.run(`INSERT INTO sessions (box_id,mode,customer,total_sec,rate,started_at,method,member_phone,operator,prepaid,prepaid_ref)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`, room.id, 'fixed', b.cust, b.hours * 3600, room.rate, now, b.method, b.member_phone, op, prepaid, prepaid ? b.prepaid_ref : null));
    await sessionLog(db, room.id, 'Session started from booking · ' + b.hours + ' jam · ' + b.method + ' booking' + (b.member_phone ? ' · member ' + b.cust : ''));
    if (b.paid_ts) await sessionLog(db, room.id, 'Paid in advance by QRIS · ' + rupiah(b.total) + ' · confirmed by ' + (b.paid_by || '—') + ' at ' + fmtClock(b.paid_ts));

    /* Add-ons the customer picked online go onto the bill (as many as are free now) */
    for (const line of JSON.parse(b.addons)) {
      const a = (await db.get('SELECT * FROM addons WHERE id=?', line.id));
      if (!a || !addonFits(a, room)) continue;
      const q = Math.min(line.qty, addonFree(a));
      if (q <= 0) continue;
      (await db.run('UPDATE addons SET booked=booked+? WHERE id=?', q, a.id));
      (await db.run('INSERT INTO session_charges (box_id,kind,name,qty,price) VALUES (?,?,?,?,?)', room.id, 'addon', a.name, q, a.price));
      await sessionLog(db, room.id, 'Booked add-on · ' + a.name + ' ×' + q);
    }

    (await db.run("UPDATE bookings SET status='started' WHERE id=?", b.id));
    await liveTxn(db, { room: b.room, cust: b.cust, detail: b.hours + ' jam · booking confirmed in progress', amt: priceFor(room.rate, b.hours), method: 'Running', by: op });
  });
}

/* ---------- personal stopwatch ---------- */
export async function togglePause(db, op, boxId) {
  return db.tx(async (db) => {
    const s = await sessionOrThrow(db, boxId);
    if (s.mode !== 'personal') throw bad('Only personal stopwatch sessions can be paused');
    const now = Date.now();
    const elapsed = sessionElapsed(s, now);
    const room = await roomOrThrow(db, boxId);
    if (s.paused) {
      (await db.run('UPDATE sessions SET paused=0, resumed_at=? WHERE box_id=?', now, boxId));
    } else {
      (await db.run('UPDATE sessions SET paused=1, elapsed_base=?, resumed_at=NULL WHERE box_id=?', Math.floor(elapsed), boxId));
    }
    const word = s.paused ? 'resumed' : 'paused';
    await sessionLog(db, boxId, 'Stopwatch ' + word + ' at ' + duration(elapsed));
    await audit(db, op, room.name + ' — personal stopwatch ' + word + ' for ' + s.customer + ' at ' + duration(elapsed));
  });
}

/* ---------- charges added mid-session ---------- */
export async function addCharges(db, op, boxId, body) {
  return db.tx(async (db) => {
    const s = await sessionOrThrow(db, boxId);
    const room = await roomOrThrow(db, boxId);
    const added = [];
    let sum = 0;
    for (const line of arr(body.snacks || [], 'snacks')) {
      const q = int(line.qty, 'Quantity', { min: 0, max: 999 });
      if (!q) continue;
      const sn = (await db.get('SELECT * FROM snacks WHERE id=?', int(line.id, 'snack id')));
      if (!sn) throw notFound('Unknown snack');
      if (q > sn.qty) throw conflict('Only ' + sn.qty + ' × ' + sn.name + ' left in stock');
      (await db.run('UPDATE snacks SET qty=qty-? WHERE id=?', q, sn.id));
      (await db.run('INSERT INTO session_charges (box_id,kind,name,qty,price) VALUES (?,?,?,?,?)', boxId, 'snack', sn.name, q, sn.price));
      added.push(sn.name + ' ×' + q); sum += q * sn.price;
    }
    for (const line of arr(body.addons || [], 'addons')) {
      const q = int(line.qty, 'Quantity', { min: 0, max: 99 });
      if (!q) continue;
      const a = (await db.get('SELECT * FROM addons WHERE id=?', int(line.id, 'add-on id')));
      if (!a) throw notFound('Unknown add-on');
      if (!addonFits(a, room)) throw conflict(a.name + ' does not fit ' + room.name);
      if (q > addonFree(a)) throw conflict('Only ' + addonFree(a) + ' × ' + a.name + ' free');
      (await db.run('UPDATE addons SET booked=booked+? WHERE id=?', q, a.id));
      (await db.run('INSERT INTO session_charges (box_id,kind,name,qty,price) VALUES (?,?,?,?,?)', boxId, 'addon', a.name, q, a.price));
      added.push(a.name + ' ×' + q); sum += q * a.price;
    }
    if (!added.length) return;
    await sessionLog(db, boxId, 'Added mid-session · ' + added.join(', ') + ' · ' + rupiah(sum));
    await liveTxn(db, { room: room.name, cust: s.customer, detail: 'mid-session · ' + added.join(', '), amt: sum, method: 'On bill', by: op });
    await audit(db, op, room.name + ' — ' + added.join(', ') + ' added mid-session (' + rupiah(sum) + ')');
  });
}

/* ---------- receipts ---------- */
async function insertReceipt(db, r) {
  const seq = await nextSeq(db, 'receipts', 1040);
  const now = Date.now();
  (await db.run(`INSERT INTO receipts
    (seq,date,ts,kind,room,cust,hours,room_amt,charges,total,method,by,note,reason,member_name,member_phone,pts,pts_balance,pts_dropped,prepaid,prepaid_ref)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, seq, bizDate(now), now, r.kind || null, r.room, r.cust, r.hours, r.roomAmt, JSON.stringify(r.charges), r.total,
    r.method, r.by, r.note, r.reason || null, r.memberName || null, r.memberPhone || null,
    r.pts || 0, r.ptsBalance ?? null, r.ptsDropped || 0, r.prepaid || 0, r.prepaidRef || null));
  return seq;
}

async function receiptOut(db, seq) {
  const r = (await db.get('SELECT * FROM receipts WHERE seq=?', seq));
  return {
    id: 'RCP-' + r.seq, date: r.date, room: r.room, cust: r.cust, hours: r.hours, roomAmt: r.room_amt,
    charges: JSON.parse(r.charges), total: r.total, method: r.method, by: r.by,
    at: 'Today · ' + fmtClock(r.ts), note: r.note, reason: r.reason,
    memberName: r.member_name, memberPhone: r.member_phone, pts: r.pts, ptsBalance: r.pts_balance, ptsDropped: r.pts_dropped,
    kind: r.kind || undefined, prepaid: r.prepaid || 0, prepaidRef: r.prepaid_ref || ''
  };
}

/* ---------- pay & close a session ----------
   The server works out hours and amounts itself from the stored timer, so a
   tampered client cannot change what a session costs. */
export async function checkout(db, op, boxId, body) {
  return db.tx(async (db) => {
    const s = await sessionOrThrow(db, boxId);
    const room = await roomOrThrow(db, boxId);
    const now = Date.now();
    const elapsed = sessionElapsed(s, now);
    let hours, note, reason = null;
    if (s.mode === 'personal') {
      hours = personalHours(elapsed);
      note = 'personal · ' + duration(elapsed) + ' terpakai';
    } else if (s.total_sec - elapsed > 30) {
      reason = str(body.reason, 'Reason for stopping early', { max: 200 });
      hours = billedHours(elapsed);
      note = 'stop lebih awal · ' + duration(elapsed) + ' terpakai';
    } else {
      hours = Math.max(1, Math.round(s.total_sec / 3600));
      note = 'selesai · ' + hours + ' jam penuh';
    }
    const roomAmt = priceFor(s.rate, hours);   // same tiered rule the booking page quotes
    /* points lines are negative (redeemed points). They only ever cover what is
       still to pay (after a QRIS prepayment); unneeded blocks go back first. */
    const lines = await chargesOf(db, boxId);
    const subtotal = roomAmt + lines.filter((c) => c.kind !== 'reward').reduce((t, c) => t + c.qty * c.price, 0);
    const charges = await fitRewardLines(db, lines, Math.max(0, subtotal - Math.min(s.prepaid || 0, subtotal)), room.name);
    const total = Math.max(0, roomAmt + charges.reduce((t, c) => t + c.qty * c.price, 0));
    const rewardOff = -charges.filter((c) => c.kind === 'reward').reduce((t, c) => t + c.qty * c.price, 0);
    /* prepaid QRIS (confirmed booking): only the rest is collected now; the
       prepaid money was recorded on its own receipt when it was confirmed */
    const prepaid = Math.min(s.prepaid || 0, total);
    const due = total - prepaid;
    const method = due > 0 ? oneOf(body.method, 'Payment method', METHODS) : (METHODS.indexOf(body.method) !== -1 ? body.method : 'QRIS');
    if (prepaid) note += ' · prepaid ' + rupiah(prepaid) + ' QRIS (' + (s.prepaid_ref || 'booking') + ')';

    const phone = body.memberPhone || s.member_phone || null;
    /* points come from room time actually paid for (not time covered by a redeemed reward) */
    const award = phone ? await memberAward(db, phone, Math.max(0, roomAmt - rewardOff), room.name + ' · ' + hours + ' jam') : null;

    const seq = await insertReceipt(db, {
      room: room.name, cust: s.customer, hours, roomAmt, total: due,
      charges: charges.map((c) => c.kind === 'reward' ? { kind: c.kind, name: c.name + ' (' + c.pts + ' pts)', qty: c.qty, price: c.price } : { kind: c.kind, name: c.name, qty: c.qty, price: c.price }), method, by: op, note, reason,
      prepaid, prepaidRef: s.prepaid_ref,
      memberName: award && award.member.name, memberPhone: award && award.member.phone,
      pts: award ? award.earned : 0, ptsBalance: award ? award.balance : null,
      ptsDropped: award ? award.would - award.earned : 0
    });

    await addonRelease(db, charges);
    (await db.run('DELETE FROM sessions WHERE box_id=?', boxId));
    (await db.run('DELETE FROM session_charges WHERE box_id=?', boxId));
    (await db.run('DELETE FROM session_log WHERE box_id=?', boxId));

    await liveTxn(db, { room: room.name, cust: s.customer, detail: hours + ' jam · paid at cashier' + (prepaid ? ' · ' + rupiah(prepaid) + ' prepaid' : '') + (reason ? ' · ' + reason : ''), amt: due, method, by: op });
    if (reason) await audit(db, op, room.name + ' — billing stopped early for ' + s.customer + ' (' + reason + ')');
    if (award) {
      const dropped = award.would - award.earned;
      await audit(db, op, room.name + ' — ' + award.earned + ' poin credited to ' + award.member.name + ' (member · now ' + award.balance + '/300)' + (dropped ? ' · ' + dropped + ' dropped at cap' : ''));
    }
    return await receiptOut(db, seq);
  });
}

/* ---------- counter snack order ---------- */
export async function counterOrder(db, op, body) {
  return db.tx(async (db) => {
    const method = oneOf(body.method, 'Payment method', METHODS);
    const cust = str(body.customer, 'Customer', { required: false, max: 80 }) || 'Walk-in';
    const items = [];
    for (const line of arr(body.items, 'items')) {
      const q = int(line.qty, 'Quantity', { min: 0, max: 999 });
      if (!q) continue;
      const sn = (await db.get('SELECT * FROM snacks WHERE id=?', int(line.id, 'snack id')));
      if (!sn) throw notFound('Unknown snack');
      if (q > sn.qty) throw conflict('Only ' + sn.qty + ' × ' + sn.name + ' left in stock');
      (await db.run('UPDATE snacks SET qty=qty-? WHERE id=?', q, sn.id));
      items.push({ kind: 'snack', name: sn.name, qty: q, price: sn.price });
    }
    if (!items.length) throw bad('Pick at least one snack.');
    const total = items.reduce((t, i) => t + i.qty * i.price, 0);
    const seq = await insertReceipt(db, {
      kind: 'counter', room: 'Counter', cust, hours: 0, roomAmt: 0, charges: items, total,
      method, by: op, note: 'counter order'
    });
    await liveTxn(db, { room: 'Counter', cust, detail: items.map((i) => i.name + ' ×' + i.qty).join(', '), amt: total, method, by: op });
    return await receiptOut(db, seq);
  });
}

/* ---------- edit / delete a pending booking ---------- */
export async function editBooking(db, op, id, body) {
  return db.tx(async (db) => {
    const b = (await db.get("SELECT * FROM bookings WHERE id=? AND status='pending'", int(id, 'id')));
    if (!b) throw notFound('Booking not found');
    const name = str(body.name, 'Name', { max: 80 });
    const time = str(body.time, 'Time', { max: 5 });
    if (!/^([01]?\d|2[0-3]):[0-5]\d$/.test(time)) throw bad('Time must look like 17:00');
    const method = oneOf(body.method, 'Payment method', METHODS);
    const note = str(body.methodNote, 'Note', { required: false, max: 200 });
    /* a new start time moves the no-show deadline with it */
    const [hh, mm] = time.split(':').map(Number);
    const d = parseDateStr(b.date);
    /* 00:00–02:59 belongs to the same night as the booking's date (business day) */
    const slot = d ? zonedTs(d.y, d.m, d.d, hh < DAY_START_HOUR ? hh + 24 : hh, mm) : b.slot_ts;
    (await db.run('UPDATE bookings SET cust=?, time=?, method=?, slot_ts=? WHERE id=?', name, time, method, slot, b.id));
    let msg = b.room + ' — updated (' + name + ', ' + time + ', ' + method + ')';
    if (method !== b.method) msg += ' — method changed: ' + (note || 'no note provided');
    await audit(db, op, msg, { cust: name, phone: b.phone || '—' });
  });
}

/* QRIS bookings: the operator checks the merchant app, then confirms the money arrived */
export async function confirmQris(db, op, id) {
  return db.tx(async (db) => {
    const b = await db.get("SELECT * FROM bookings WHERE id=? AND status='pending'", int(id, 'id'));
    if (!b) throw notFound('Booking not found (maybe it was already started or released as a no-show)');
    if (b.method !== 'QRIS') throw bad('Only QRIS bookings need a payment confirmation.');
    if (b.paid_ts) throw conflict('This QRIS payment was already confirmed by ' + (b.paid_by || 'an operator') + '.');
    const now = Date.now();
    /* the money reached the merchant app now: record it now, so it counts in
       this shift's QRIS closing and today's revenue */
    const lines = JSON.parse(b.addons || '[]').map((l) => ({ kind: 'addon', name: l.name, qty: l.qty, price: l.price }));
    const addonAmt = lines.reduce((t, l) => t + l.qty * l.price, 0);
    const seq = await insertReceipt(db, {
      kind: 'prepaid', room: b.room, cust: b.cust, hours: 0, roomAmt: b.total - addonAmt, charges: lines, total: b.total,
      method: 'QRIS', by: op, note: 'QRIS prepaid · booking ' + b.code + ' · ' + b.date + ' ' + b.time
    });
    await db.run('UPDATE bookings SET paid_ts=?, paid_by=?, prepaid_ref=? WHERE id=?', now, op, 'RCP-' + seq, b.id);
    await liveTxn(db, { room: b.room, cust: b.cust, detail: 'QRIS prepaid · booking ' + b.code, amt: b.total, method: 'QRIS', by: op });
    await audit(db, op, b.room + ' — QRIS payment confirmed for booking ' + b.code + ' (' + rupiah(b.total) + ')',
      { action: 'QRIS confirmed', type: 'edit', cust: b.cust, phone: b.phone || '—' });
  });
}

export async function deleteBooking(db, op, id, body) {
  return db.tx(async (db) => {
    const b = (await db.get("SELECT * FROM bookings WHERE id=? AND status='pending'", int(id, 'id')));
    if (!b) throw notFound('Booking not found');
    const reason = str(body.reason, 'Reason for deletion', { max: 200 });
    (await db.run("UPDATE bookings SET status='deleted' WHERE id=?", b.id));
    await audit(db, op, b.room + ' — booking deleted (' + reason + ')', { cust: b.cust, phone: b.phone || '—' });
  });
}

export async function setMaintenance(db, roomId, on) {
  const room = await roomOrThrow(db, roomId);
  (await db.run('UPDATE rooms SET maintenance=? WHERE id=?', on ? 1 : 0, room.id));
}

export { HttpError };
