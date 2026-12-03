/* Small shared helpers: time formatting in the shop's timezone, input
   validation and the HTTP error type every route throws. */

export const TZ = process.env.SHOP_TZ || 'Asia/Jakarta';
export const MEMBER_POINT_CAP = 300;

/* ---------- business day, opening hours & booking rules ----------
   The shop is open past midnight, so a business day runs 03:00 → 03:00:
   a sale at 01:30 on 4 Dec belongs to 3 Dec (its revenue, closing, stats).
   Hours are written on the business clock: 24 = 00:00, 26.5 = 02:30 that night. */
export const DAY_START_HOUR = 3;
export const MAX_CLOSE_MIN = 26 * 60 + 30;       // the latest closing allowed: 02:30

/* Owner-editable (Owner → Settings → Shop hours & money), stored in settings
   and loaded at the start of every request by loadShopRules() (db.js). */
export const RULE_DEFAULTS = {
  openHour: 10,              // first bookable slot 10.00
  lastStartHour: 24,         // last bookable slot starts 00.00 (and ends 01.00)
  closeMin: MAX_CLOSE_MIN,   // counter sessions must end by 02.30
  graceMin: 5,               // unpaid bookings are released this long after their start
  drawerFloat: 0             // cash a shift starts with in the drawer
};
export const RULES = { ...RULE_DEFAULTS };
export function setRules(r) { Object.assign(RULES, r); }
/* hourly slots: openHour … lastStartHour */
export const slotCount = () => RULES.lastStartHour - RULES.openHour + 1;
/* Customers can book today and up to this many days ahead */
export const BOOKING_DAYS_AHEAD = Math.max(0, Math.min(30, parseInt(process.env.BOOKING_DAYS_AHEAD || '7', 10) || 0));
/* Max bookings one WhatsApp number may hold at once (pending, not yet started) */
export const MAX_PENDING_PER_PHONE = Math.max(1, parseInt(process.env.MAX_PENDING_PER_PHONE || '2', 10) || 2);

/* ---------- pricing ----------
   One rule everywhere (booking quote, counter checkout, operator preview):
   the hourly rate, minus Rp 5.000 for each hour after the first, capped at
   two discounted hours. 1 jam 50k · 2 jam 95k · 3 jam 140k · 4 jam 190k.
   Time played at the counter is billed in whole hours (billedHours below), so
   part hours never reach it. The frontend copy of both functions lives in
   frontend/src/store/format.js — keep them identical. */
export const HOUR_DISCOUNT = 5000;
export const MAX_DISCOUNTED_HOURS = 2;
export function priceFor(rate, hours) {
  if (!(hours > 0)) return 0;
  return Math.round(rate * hours - Math.min(Math.max(hours - 1, 0), MAX_DISCOUNTED_HOURS) * HOUR_DISCOUNT);
}

/* Counter billing (stopwatch, or a fixed session stopped early): every started
   hour is charged in full, minimum 1 jam. 0:20 → 1 jam · 1:00 → 1 · 1:01 → 2 */
export function billedHours(sec) {
  return Math.max(1, Math.ceil(Math.max(0, sec || 0) / 3600));
}

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
export const bad = (msg) => new HttpError(400, msg);
export const notFound = (msg) => new HttpError(404, msg || 'Not found');
export const conflict = (msg) => new HttpError(409, msg);

/* ---------- time ---------- */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const partsFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: TZ, year: 'numeric', month: 'numeric', day: 'numeric',
  hour: 'numeric', minute: 'numeric', hour12: false, weekday: 'short'
});

export function parts(ts) {
  const o = {};
  partsFmt.formatToParts(new Date(ts)).forEach((p) => { o[p.type] = p.value; });
  return {
    y: +o.year, m: +o.month, d: +o.day,
    h: +o.hour % 24, min: +o.minute, weekday: o.weekday
  };
}
const p2 = (n) => (n < 10 ? '0' + n : '' + n);

/* '16 Sep 2026' — the format every date column and date picker uses */
export function fmtDate(ts) {
  const q = parts(ts);
  return p2(q.d) + ' ' + MONTHS[q.m - 1] + ' ' + q.y;
}
/* '16 Sep' — feedback list */
export function fmtDay(ts) {
  const q = parts(ts);
  return p2(q.d) + ' ' + MONTHS[q.m - 1];
}
export function fmtClock(ts) {
  const q = parts(ts);
  return p2(q.h) + ':' + p2(q.min);
}
/* '16092026' — used inside booking codes */
export function fmtCompact(ts) {
  const q = parts(ts);
  return p2(q.d) + p2(q.m) + q.y;
}
/* ---------- business day (03:00 → 03:00) ---------- */
const bizShift = (ts) => ts - DAY_START_HOUR * 3600000;
/* the business date a moment belongs to: 01:30 on 4 Dec -> '03 Dec 2026' */
export const bizDate = (ts) => fmtDate(bizShift(ts));
/* y / m / d / weekday of the business day a moment belongs to */
export const bizParts = (ts) => parts(bizShift(ts));
export const todayStr = () => bizDate(Date.now());
/* hour on the business clock: 10 … 23, then 24 = 00, 25 = 01, 26 = 02 */
export function bizHour(ts) { return parts(bizShift(ts)).h + DAY_START_HOUR; }
/* minutes since midnight on the business clock (00:30 -> 1470) */
export function bizMinutes(ts) { const q = parts(bizShift(ts)); return (q.h + DAY_START_HOUR) * 60 + q.min; }
/* '24' -> '00.00' */
export const hourLabel = (h) => p2(h % 24) + '.00';
/* 1590 -> '02:30' */
export const minutesLabel = (m) => p2(Math.floor(m / 60) % 24) + ':' + p2(m % 60);
/* epoch ms when the shop closes on a business date */
export function closeTs(dateStr) {
  const p = parseDateStr(dateStr);
  return p ? zonedTs(p.y, p.m, p.d, 0, RULES.closeMin) : null;
}

/* Epoch ms for a wall-clock time in the shop's timezone */
export function zonedTs(y, m, d, h = 0, min = 0) {
  const guess = Date.UTC(y, m - 1, d, h, min);
  const q = parts(guess);
  const offset = Date.UTC(q.y, q.m - 1, q.d, q.h, q.min) - guess;
  return guess - offset;
}

/* '16 Sep 2026' -> { y, m, d } (null if it is not one of ours) */
export function parseDateStr(s) {
  const mm = /^(\d{1,2}) ([A-Z][a-z]{2}) (\d{4})$/.exec(String(s || '').trim());
  if (!mm) return null;
  const m = MONTHS.indexOf(mm[2]) + 1;
  if (!m) return null;
  return { y: +mm[3], m, d: +mm[1] };
}

/* Start of a booking slot: '16 Sep 2026' + hour 19 -> epoch ms */
export function slotTs(dateStr, hour) {
  const p = parseDateStr(dateStr);
  if (!p) return null;
  return zonedTs(p.y, p.m, p.d, hour, 0);
}

/* The dates a customer may book, today first: ['24 Oct 2026', '25 Oct 2026', ...] */
export function bookingDates() {
  const now = parts(bizShift(Date.now()));
  const out = [];
  for (let i = 0; i <= BOOKING_DAYS_AHEAD; i++) {
    /* noon avoids any edge of the day when stepping forward */
    out.push(fmtDate(zonedTs(now.y, now.m, now.d, 12) + i * 86400000));
  }
  return out;
}

/* 'Sab, 25 Okt' — short Indonesian label for date pickers */
const HARI = { Sun: 'Min', Mon: 'Sen', Tue: 'Sel', Wed: 'Rab', Thu: 'Kam', Fri: 'Jum', Sat: 'Sab' };
const BULAN = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
export function shortIdLabel(dateStr) {
  const p = parseDateStr(dateStr);
  if (!p) return dateStr;
  const q = parts(zonedTs(p.y, p.m, p.d, 12));
  return (HARI[q.weekday] || q.weekday) + ', ' + p.d + ' ' + BULAN[p.m - 1];
}

/* 'Today · 19:55' or '15 Sep · 21:10', decided when the row is read so a
   stored timestamp never says "Today" about yesterday. */
export function atLabel(ts, sep = ' · ') {
  const day = bizDate(ts) === todayStr() ? 'Today' : fmtDay(bizShift(ts));
  return day + sep + fmtClock(ts);
}

/* The last n business days, newest first: today, yesterday, ... */
export function lastDates(n) {
  const out = [];
  const now = bizShift(Date.now());
  for (let i = 0; i < n; i++) out.push(fmtDate(now - i * 86400000));
  return out;
}

/* ---------- validation ---------- */
export function str(v, name, { max = 200, required = true } = {}) {
  const s = typeof v === 'string' ? v.trim() : (v == null ? '' : String(v).trim());
  if (required && !s) throw bad(name + ' is required');
  if (s.length > max) throw bad(name + ' is too long');
  return s;
}
export function int(v, name, { min = 0, max = 1e9, required = true } = {}) {
  if (v === undefined || v === null || v === '') {
    if (required) throw bad(name + ' is required');
    return null;
  }
  const n = typeof v === 'number' ? v : parseInt(String(v).replace(/[^0-9-]/g, ''), 10);
  if (!Number.isInteger(n)) throw bad(name + ' must be a whole number');
  if (n < min) throw bad(name + ' must be at least ' + min);
  if (n > max) throw bad(name + ' must be at most ' + max);
  return n;
}
export function oneOf(v, name, list) {
  if (list.indexOf(v) === -1) throw bad(name + ' must be one of: ' + list.join(', '));
  return v;
}
export function arr(v, name, { max = 200 } = {}) {
  if (!Array.isArray(v)) throw bad(name + ' must be a list');
  if (v.length > max) throw bad(name + ' has too many entries');
  return v;
}

export const digits = (s) => String(s || '').replace(/[^0-9]/g, '');
export const rupiah = (n) => 'Rp ' + Math.round(n).toLocaleString('id-ID');
