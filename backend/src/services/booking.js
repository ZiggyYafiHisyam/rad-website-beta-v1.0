/* Customer-facing booking + member lookup. Prices are computed here, never
   trusted from the browser. */
import { takenSlots, bookingHour } from './snapshot.js';
import { releaseNoShows } from './noshow.js';
import { roomOrThrow, addonFits, addonFree, memberByPhone, pointsFor } from './core.js';
import {
  MEMBER_POINT_CAP, MAX_PENDING_PER_PHONE, RULES, slotCount, hourLabel,
  atLabel, bad, conflict, notFound, str, int, oneOf, arr, digits, fmtClock, fmtCompact,
  todayStr, bookingDates, slotTs, priceFor, shortIdLabel
} from '../util.js';

/* Kept for callers that still say quote(): same rule as priceFor */
export const quote = priceFor;

export async function lookupMember(db, phone) {
  const m = await memberByPhone(db, phone);
  if (!m) throw notFound('Nomor ini belum terdaftar sebagai member.');
  const ledger = (await db.all('SELECT ts,source,pts,dropped FROM member_ledger WHERE member_id=? ORDER BY id DESC LIMIT 6', m.id))
    .map((l) => ({ at: atLabel(l.ts), source: l.source, pts: l.pts, dropped: l.dropped }));
  return {
    name: m.name, phone: m.phone, points: m.points, joined: m.joined,
    headroom: Math.max(0, MEMBER_POINT_CAP - m.points), ledger
  };
}

/* How many bookings this WhatsApp number is still holding (pending) */
export async function pendingForPhone(db, phone) {
  const d = digits(phone);
  if (!d) return 0;
  const r = await db.get(`SELECT COUNT(*) AS c FROM bookings WHERE status='pending' AND
    (regexp_replace(COALESCE(phone,''), '[^0-9]', '', 'g') = ? OR regexp_replace(COALESCE(member_phone,''), '[^0-9]', '', 'g') = ?)`, d, d);
  return r.c;
}

export async function createBooking(db, body) {
  await releaseNoShows(db);
  return db.tx(async (db) => {
    const room = await roomOrThrow(db, str(body.boxId, 'Room'));
    if (room.maintenance) throw conflict(room.name + ' is under maintenance right now.');

    /* date: today up to BOOKING_DAYS_AHEAD days ahead (default today) */
    const dates = bookingDates();
    const date = body.date ? str(body.date, 'Tanggal', { max: 20 }) : dates[0];
    if (dates.indexOf(date) === -1) throw bad('Tanggal booking harus antara hari ini dan ' + dates[dates.length - 1] + '.');

    const startIdx = int(body.startIdx, 'Start time', { min: 0, max: slotCount() - 1 });
    const endIdx = int(body.endIdx, 'End time', { min: startIdx, max: slotCount() - 1 });
    const hours = endIdx - startIdx + 1;
    const taken = new Set((await takenSlots(db, date))[room.id] || []);
    for (let i = startIdx; i <= endIdx; i++) {
      if (taken.has(i)) throw conflict('Jam ' + hourLabel(RULES.openHour + i) + ' sudah tidak tersedia — pilih jam lain.');
    }

    const method = oneOf(body.method, 'Payment method', ['Cash di Lokasi', 'QRIS']);
    let name = str(body.name, 'Nama', { max: 80 });
    let wa = str(body.wa, 'Nomor WA', { max: 30 });
    const note = str(body.note, 'Note', { required: false, max: 300 });

    let member = null;
    if (body.memberPhone) {
      member = await memberByPhone(db, body.memberPhone);
      if (!member) throw bad('Nomor member tidak ditemukan.');
      name = member.name; wa = member.phone;
    }
    const waDigits = digits(wa);
    if (waDigits.length < 9 || waDigits.length > 15) throw bad('Nomor WhatsApp tidak valid.');

    /* abuse control: one number can only hold a couple of unpaid bookings */
    if ((await pendingForPhone(db, wa)) >= MAX_PENDING_PER_PHONE) {
      throw conflict('Nomor ini sudah punya ' + MAX_PENDING_PER_PHONE + ' booking aktif. Selesaikan atau batalkan dulu lewat operator.');
    }

    /* add-ons: validated against fit + free units, held on the booking until it starts */
    const lines = [];
    let addonTotal = 0;
    for (const l of arr(body.addons || [], 'add-ons', { max: 20 })) {
      const q = int(l.qty, 'Add-on quantity', { min: 0, max: 20 });
      if (!q) continue;
      const a = await db.get('SELECT * FROM addons WHERE id=?', int(l.id, 'add-on'));
      if (!a) throw notFound('Unknown add-on');
      if (!addonFits(a, room)) throw conflict(a.name + ' tidak tersedia untuk ' + room.name);
      if (q > addonFree(a)) throw conflict('Stok ' + a.name + ' tinggal ' + addonFree(a));
      lines.push({ id: a.id, name: a.name, qty: q, price: a.price });
      addonTotal += q * a.price;
    }

    const roomAmt = priceFor(room.rate, hours);
    const total = roomAmt + addonTotal;
    const now = Date.now();
    const startHour = RULES.openHour + startIdx;            // 24 = 00.00 that night
    const start = slotTs(date, startHour);
    /* booking code carries the PLAY date; the daily number counts that date's bookings */
    const seq = (await db.get('SELECT COUNT(*) AS c FROM bookings WHERE date=?', date)).c + 1;
    const roomNo = String(room.sort + 1).padStart(2, '0');
    const code = (method === 'QRIS' ? 'QRIS' : 'CASH') + roomNo + '-' + fmtCompact(slotTs(date, 12)) + '-' + String(seq).padStart(3, '0');
    const time = hourLabel(startHour).replace('.', ':');      // '00:00' for a midnight slot

    const row = await db.get(`INSERT INTO bookings
      (code,box_id,room,cust,phone,time,hours,method,member_phone,note,addons,total,date,status,ts,slot_ts)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?, 'pending', ?, ?) RETURNING *`,
    code, room.id, room.name, name, wa, time, hours, method === 'QRIS' ? 'QRIS' : 'Cash',
      member ? member.phone : null, note, JSON.stringify(lines), total, date, now, start);

    const would = member ? await pointsFor(db, roomAmt) : 0;
    const earn = member ? Math.min(would, Math.max(0, MEMBER_POINT_CAP - member.points)) : 0;
    return {
      ...bookingOut(row),
      wa,   // the customer who just typed it sees it in full; reloads get it masked
      member: member ? member.name + ' · ' + (earn ? '+' + earn + ' poin (pending)' : 'poin penuh') : null
    };
  });
}

/* 0812-3456-7890 -> 0812-****-7890: booking codes are guessable, so the public
   lookup never hands out a full phone number */
export function maskPhone(p) {
  const d = digits(p);
  if (d.length < 7) return p ? '****' : '';
  return d.slice(0, 4) + '-****-' + d.slice(-4);
}

/* first name + initials: "Sinta M." */
function maskName(n) {
  const words = String(n || '').trim().split(/\s+/).filter(Boolean);
  if (words.length <= 1) return words[0] || '';
  return words[0] + ' ' + words.slice(1).map((w) => w[0].toUpperCase() + '.').join(' ');
}

function bookingOut(b) {
  const lines = JSON.parse(b.addons);
  const startHour = bookingHour(b);
  return {
    code: b.code, room: b.room, name: maskName(b.cust), wa: maskPhone(b.phone), note: b.note || '',
    hours: b.hours, total: b.total,
    addons: lines.length ? lines.map((x) => x.name + (x.qty > 1 ? ' ×' + x.qty : '')).join(', ') : '—',
    method: b.method === 'QRIS' ? 'QRIS' : 'Cash di Lokasi',
    status: b.status,              // pending · started · expired · deleted
    paid: !!b.paid_ts,             // QRIS: the operator confirmed the money arrived
    paidAt: b.paid_ts ? fmtClock(b.paid_ts).replace(':', '.') : '',
    date: b.date, dateLabel: shortIdLabel(b.date), today: b.date === todayStr(),
    start: hourLabel(startHour), end: hourLabel(startHour + b.hours),
    afterMidnight: startHour >= 24,   // a slot at 00.00+ belongs to the night of `date`
    /* the no-show rule, as a clock time the customer can read */
    validUntil: b.slot_ts && !b.paid_ts ? fmtClock(b.slot_ts + RULES.graceMin * 60000).replace(':', '.') : '',
    graceMin: RULES.graceMin
  };
}

/* "My bookings": everything booked with this WhatsApp / member number.
   active  – still waiting (any date), newest play date first
   history – started, released (no-show) or cancelled, last 90 days
   Names and numbers stay masked like the single-booking lookup. */
export async function bookingsForPhone(db, phone, which) {
  await releaseNoShows(db);
  const d = digits(phone);
  if (d.length < 9 || d.length > 15) throw bad('Masukkan nomor WhatsApp yang dipakai saat booking.');
  const match = `(regexp_replace(COALESCE(phone,''), '[^0-9]', '', 'g') = ? OR regexp_replace(COALESCE(member_phone,''), '[^0-9]', '', 'g') = ?)`;
  const rows = which === 'history'
    ? await db.all(`SELECT * FROM bookings WHERE ${match} AND status<>'pending' AND ts >= ? ORDER BY slot_ts DESC, id DESC LIMIT 50`, d, d, Date.now() - 90 * 86400000)
    : await db.all(`SELECT * FROM bookings WHERE ${match} AND status='pending' ORDER BY slot_ts, id LIMIT 20`, d, d);
  return rows.map(bookingOut);
}

export async function getBooking(db, code) {
  await releaseNoShows(db);
  const b = await db.get('SELECT * FROM bookings WHERE code=?', String(code));
  if (!b) throw notFound('Booking not found');
  return bookingOut(b);
}
