import { useEffect } from 'react';
import { S, notify } from './state';
import { rupiah, statShort } from './format';
import { refundPending } from './refunds';
import { lowSnacks } from './inventory';
import { api } from './api';

/* ================= OWNER STATISTICS — real figures =================
   Everything here is computed from GET /api/owner/stats (stored receipts,
   approved refunds, shift closings), bucketed per day in the shop's timezone.
   Nothing is estimated or scaled from a demo table. */

const HARI = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];
const pad = (n) => (n < 10 ? '0' + n : '' + n);
const daysIn = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const weekdayOf = (y, m, d) => new Date(Date.UTC(y, m - 1, d)).getUTCDay();

/* ---------- loading ---------- */
let loading = null;
export async function statLoad(force) {
  if (S.role !== 'owner' || S.demo) return;
  if (!force && S.ownerStats && Date.now() - S.ownerStatsAt < 60000) return;
  if (loading) return loading;
  loading = api('GET', '/owner/stats?months=6')
    .then((data) => {
      if (data) { S.ownerStats = data; S.ownerStatsAt = Date.now(); notify(); }
    })
    .catch(() => { /* the banner already says the server is down */ })
    .finally(() => { loading = null; });
  return loading;
}

/* Owner screens that show figures call this: loads now, refreshes every minute */
export function useOwnerStats() {
  useEffect(() => {
    statLoad();
    const t = setInterval(() => { if (!document.hidden) statLoad(true); }, 60000);
    return () => clearInterval(t);
  }, [S.role]);
}

/* The months the picker offers, newest first. Before the first load: just this month. */
export function statMonths() {
  if (S.ownerStats && S.ownerStats.months && S.ownerStats.months.length) return S.ownerStats.months;
  const now = new Date();
  const y = now.getFullYear(), m = now.getMonth() + 1;
  return [{ key: y + '-' + pad(m), y, m, label: MONTH_NAMES[m - 1] + ' ' + y, days: daysIn(y, m) }];
}
export function statMonthByIdx(i) {
  const list = statMonths();
  return list[Math.min(i, list.length - 1)] || list[0];
}

/* ---------- picker state ---------- */
export function statSetGrain(g) {
  S.statGrain = g;
  notify();
}

export function statTogglePerf() {
  S.statPerfOpen = !S.statPerfOpen;
  notify();
}

export function statPickMonth(i) {
  S.statMonthIdx = i;
  S.statRange = { type:'month' };
  notify();
}

export function statSetRange(o) {
  S.statRange = (o.t === 'month') ? { type:'month' } : { type:'week', n:o.n };
  notify();
}

export const STAT_RANGE_OPTS = [
  { t:'month', l:'Whole month' }, { t:'week', n:1, l:'1st week' }, { t:'week', n:2, l:'2nd week' },
  { t:'week', n:3, l:'3rd week' }, { t:'week', n:4, l:'4th week' }, { t:'date', l:'Per date…' }
];

export function statRangeActive(o) {
  return (o.t === 'month' && S.statRange.type === 'month') ||
    (o.t === 'week' && S.statRange.type === 'week' && S.statRange.n === o.n) ||
    (o.t === 'date' && S.statRange.type === 'date');
}

export function statOpenDatePicker() {
  S.ui.statDate = true;
  notify();
}

export function statCloseDatePicker() {
  S.ui.statDate = false;
  notify();
}

export function statPickDate(day) {
  S.statRange = { type:'date', d:day };
  S.ui.statDate = false;
  notify();
}

/* ---------- range helpers ----------
   Weeks are calendar chunks of the month: 1–7, 8–14, 15–21, 22–end. */
function rangeDays(m, range) {
  if (range.type === 'date') return [range.d];
  let from = 1, to = m.days;
  if (range.type === 'week') { from = (range.n - 1) * 7 + 1; to = range.n === 4 ? m.days : range.n * 7; }
  const out = [];
  for (let d = from; d <= to; d++) out.push(d);
  return out;
}

/* Days of the range that have already happened (occupancy only counts those) */
function elapsedDays(m, days) {
  const st = S.ownerStats;
  if (!st || !st.today) return days.length;
  const t = st.today;
  return days.filter((d) => (m.key + '-' + pad(d)) <= t).length;
}

function rowsFor(list, m, days) {
  const keys = new Set(days.map((d) => m.key + '-' + pad(d)));
  return (list || []).filter((r) => keys.has(r.key));
}

function sum(rows, k) { return rows.reduce((t, r) => t + (r[k] || 0), 0); }

function emptyDay(m, d) {
  return { key: m.key + '-' + pad(d), y: m.y, m: m.m, d, wd: weekdayOf(m.y, m.m, d), total: 0, tx: 0, cash: 0, qris: 0, rent: 0, fnb: 0, refunds: 0, refundCount: 0, disc: 0, shifts: 0, bookings: 0, ops: [] };
}

/* Every day of the range, zero-filled where nothing was sold */
export function statDays(m, days) {
  const byKey = {};
  rowsFor(S.ownerStats && S.ownerStats.days, m, days).forEach((r) => { byKey[r.key] = r; });
  return days.map((d) => byKey[m.key + '-' + pad(d)] || emptyDay(m, d));
}

/* ---------- the figures every statistics screen reads ---------- */
export function statFigures() {
  const m = statMonthByIdx(S.statMonthIdx);
  const range = S.statRange;
  const st = S.ownerStats;
  const days = rangeDays(m, range);
  const dayRows = statDays(m, days);
  const f = { monthLabel: m.label, loaded: !!st };

  f.gross = sum(dayRows, 'total');
  f.refunds = sum(dayRows, 'refunds');
  f.refundCount = sum(dayRows, 'refundCount');
  f.total = f.gross - f.refunds;
  f.tx = sum(dayRows, 'tx');
  f.disc = sum(dayRows, 'disc');
  f.cash = sum(dayRows, 'cash');
  f.qris = sum(dayRows, 'qris');
  f.rent = sum(dayRows, 'rent');
  f.fnb = sum(dayRows, 'fnb');
  f.sessions = sum(dayRows, 'bookings');

  if (range.type === 'month') {
    f.rangeLabel = 'Whole month';
    f.sub = 'Whole month · ' + m.label;
    f.discLabel = 'Discrepancy · ' + m.label;
    if (S.statGrain === 'day') {
      f.trendLabel = 'Revenue trend · by day';
      f.series = {
        labels: dayRows.map((r) => (r.d % 5 === 1 || r.d === m.days ? String(r.d) : '')),
        vals: dayRows.map((r) => r.total - r.refunds), dense: true
      };
    } else {
      f.trendLabel = 'Revenue trend · by week';
      f.series = {
        labels: ['W1', 'W2', 'W3', 'W4'],
        vals: [1, 2, 3, 4].map((n) => sum(statDays(m, rangeDays(m, { type: 'week', n })), 'total') - sum(statDays(m, rangeDays(m, { type: 'week', n })), 'refunds'))
      };
    }
  } else if (range.type === 'week') {
    const ord = ['1st', '2nd', '3rd', '4th'][range.n - 1];
    f.rangeLabel = ord + ' week';
    f.sub = ord + ' week of ' + m.label + ' · ' + days[0] + '–' + days[days.length - 1];
    f.discLabel = 'Discrepancy · ' + ord + ' week';
    f.trendLabel = 'Revenue trend · ' + ord + ' week';
    f.series = { labels: dayRows.map((r) => HARI[r.wd] + ' ' + r.d), vals: dayRows.map((r) => r.total - r.refunds) };
  } else {
    const short = m.label.split(' ')[0].slice(0, 3);
    f.rangeLabel = range.d + ' ' + short;
    f.sub = range.d + ' ' + m.label + ' · single day';
    f.discLabel = 'Discrepancy · ' + range.d + ' ' + m.label;
    f.trendLabel = 'Revenue trend · by hour';
    const open = S.bookingRules.openHour || 10;
    const bins = [0, 1, 2, 3, 4, 5, 6].map((i) => open + i * 2);
    const hrs = rowsFor(st && st.hours, m, days);
    f.series = {
      labels: bins.map((h) => String(h)),
      vals: bins.map((h, i) => sum(hrs.filter((r) => {
        const hh = r.h < open ? 24 + r.h : r.h;   // after-midnight sales belong to the night
        return hh >= h && (i === bins.length - 1 || hh < h + 2);
      }), 'total'))
    };
  }

  /* Month-on-month, only meaningful when looking at a whole month */
  const prevM = statMonths()[S.statMonthIdx + 1];
  if (range.type === 'month' && prevM && st) {
    const prev = statDays(prevM, rangeDays(prevM, { type: 'month' }));
    const prevNet = sum(prev, 'total') - sum(prev, 'refunds');
    f.prevTotal = prevNet;
    f.prevLabel = prevM.label;
    if (prevNet > 0) {
      f.deltaPct = Math.round((f.total - prevNet) / prevNet * 1000) / 10;
      f.deltaNote = 'vs ' + prevM.label;
    } else {
      f.deltaPct = null;
      f.deltaNote = 'no sales recorded in ' + prevM.label;
    }
  } else {
    f.deltaPct = null;
    f.deltaNote = range.type === 'month' ? 'no earlier month on record' : 'comparison shown for whole months';
  }

  /* Per unit: real revenue and real hours played → occupancy of open hours */
  const roomRows = rowsFor(st && st.rooms, m, days);
  const openHours = Math.max(1, elapsedDays(m, days)) * (S.bookingRules.slotCount || 14);
  const names = S.LIVE_ROOMS.map((r) => r.name);
  roomRows.forEach((r) => { if (names.indexOf(r.room) === -1) names.push(r.room); });
  f.units = names.map((name) => {
    const live = S.LIVE_ROOMS.find((r) => r.name === name);
    const mine = roomRows.filter((r) => r.room === name);
    const hours = sum(mine, 'hours');
    return { name, rate: live ? live.rate : 0, hours, occ: Math.min(100, Math.round(hours / openHours * 100)), amt: sum(mine, 'total') };
  }).sort((a, b) => b.amt - a.amt);
  f.unitMax = f.units.length ? (f.units[0].amt || 1) : 1;

  /* Per operator: what they rang up, and their drawer gaps at closing */
  const opRows = rowsFor(st && st.operators, m, days);
  const ops = {};
  opRows.forEach((r) => {
    if (!ops[r.by]) ops[r.by] = { name: r.by, amt: 0, gap: 0 };
    ops[r.by].amt += r.total; ops[r.by].gap += r.disc;
  });
  f.operators = Object.values(ops).sort((a, b) => b.amt - a.amt);
  f.topOperator = f.operators[0] || null;
  const worst = f.operators.filter((o) => o.gap < 0).sort((a, b) => a.gap - b.gap)[0];
  f.worstOperator = worst || null;

  /* Performance detail */
  f.byWeekday = [1, 2, 3, 4, 5, 6, 0].map((wd) => ({ label: HARI[wd], v: sum(dayRows.filter((r) => r.wd === wd), 'bookings') }));
  const hrs = rowsFor(st && st.hours, m, days);
  const open = S.bookingRules.openHour || 10;
  f.byHour = [];
  for (let h = open; h < open + (S.bookingRules.slotCount || 14); h++) {
    f.byHour.push({ h, v: sum(hrs.filter((r) => (r.h < open ? 24 + r.h : r.h) === h), 'tx') });
  }
  return f;
}

/* Whole-month figures regardless of the on-screen range (overview + reports) */
export function statMonthFigures() {
  const savedRange = S.statRange, savedGrain = S.statGrain;
  S.statRange = { type:'month' };
  S.statGrain = 'week';
  const f = statFigures();
  S.statRange = savedRange;
  S.statGrain = savedGrain;
  return f;
}

/* The one strip that answers "is anything wrong right now?" */
export function statAttentionRows(f) {
  const rows = [];
  const pend = refundPending();
  if (pend.length) {
    const total = pend.reduce((a, r) => a + r.amount, 0);
    rows.push({
      tone:'red', icon:'refund',
      title: pend.length + ' refund' + (pend.length > 1 ? 's' : '') + ' waiting on you',
      note: rupiah(total) + ' held up · ' + pend[0].room + (pend.length > 1 ? ' and ' + (pend.length - 1) + ' more' : ''),
      action:'Review', go:'reports'
    });
  }
  if (f.disc) {
    rows.push({
      tone:'amber', icon:'warn',
      title:'Drawer is off by ' + rupiah(Math.abs(f.disc)),
      note:'Across ' + f.rangeLabel.toLowerCase() + (f.worstOperator ? ' · biggest gap on ' + f.worstOperator.name + "'s shifts (" + rupiah(Math.abs(f.worstOperator.gap)) + ')' : ''),
      action:'Shifts', go:'history'
    });
  }
  const lowStock = lowSnacks();
  if (lowStock.length) {
    rows.push({
      tone:'amber', icon:'box',
      title: lowStock.length + ' snack' + (lowStock.length > 1 ? 's' : '') + ' running low',
      note: lowStock.map((s) => s.name + ' (' + s.qty + ')').join(', '),
      action:'Stock', go:'stock'
    });
  }
  return rows;
}

/* Geometry of the revenue trend chart */
export function statChartGeometry(f) {
  const vals = f.series.vals, labels = f.series.labels, n = vals.length;
  const x0 = 34, x1 = 330, base = 110, top = 20;
  const max = Math.max.apply(null, vals.concat([0])) * 1.18 || 1;
  const pts = vals.map((v, i) => {
    const x = n === 1 ? (x0 + x1) / 2 : x0 + i * (x1 - x0) / (n - 1);
    const y = base - (v / max) * (base - top);
    return { x:Math.round(x * 10) / 10, y:Math.round(y * 10) / 10, v:v, l:labels[i] };
  });
  const line = pts.map((p) => p.x + ',' + p.y).join(' ');
  let peak = 0;
  pts.forEach((p, i) => { if (p.v > pts[peak].v) peak = i; });
  const g1 = 52, g2 = 25;
  function valAt(y) { return (base - y) / (base - top) * max; }
  return {
    pts, line, peak, base, g1, g2, n,
    g1Label: statShort(valAt(g1)).replace('Rp ', ''),
    g2Label: statShort(valAt(g2)).replace('Rp ', ''),
    peakLabel: statShort(pts[peak] ? pts[peak].v : 0).replace('Rp ', '')
  };
}

/* ================= OWNER TRANSACTION HISTORY ================= */
export function histPickDate(d) {
  S.histDate = d;
  notify();
}
