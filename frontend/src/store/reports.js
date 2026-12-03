import { S } from './state';
import { statFigures, statMonthByIdx, statDays, statLoad } from './stats';
import { docOpen } from './docs';

/* ================= LAPORAN BULANAN (downloadable report) =================
   Modelled on the owner's existing Google Sheets: a daily cash ledger
   (Laporan Keuangan Bulanan) and a stock/margin table (Laporan Penjualan
   Makanan & Minuman). Every number comes from stored receipts, approved
   refunds and shift closings (GET /api/owner/stats) — nothing is estimated.

   A report always covers the WHOLE month the dropdown names — the in-card
   range filter is for reading on screen, not for what gets downloaded. */

let RPT_BULAN = ['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];
let RPT_EN2ID = { January:'Januari', February:'Februari', March:'Maret', April:'April', May:'Mei',
  June:'Juni', July:'Juli', August:'Agustus', September:'September', October:'Oktober',
  November:'November', December:'Desember' };

export function rptMonthId(label){
  let p = String(label).split(' ');
  return (RPT_EN2ID[p[0]] || p[0]) + ' ' + (p[1] || '');
}

/* Text that came from people (customer names, refund reasons…) goes into the
   printable HTML report — escape it so it can never run as markup there. */
function esc(v){
  return String(v === null || v === undefined ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function statReportRows(){
  let savedRange = S.statRange, savedGrain = S.statGrain;
  S.statRange = { type:'month' };
  S.statGrain = 'week';
  let f = statFigures();
  S.statRange = savedRange;
  S.statGrain = savedGrain;
  return { f:f, cash:f.cash, qris:f.qris };
}

/* Refunds the owner approved inside the report month */
function rptRefunds(m){
  return (S.refunds || []).filter(function(x){
    if(x.status !== 'approved') return false;
    let p = String(x.date).split(' ');
    let mon = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'].indexOf(p[1]) + 1;
    return +p[2] === m.y && mon === m.m;
  });
}

/* ---------- Sheet 1: daily cash ledger ---------- */
function rptDailyLedger(){
  let m = statMonthByIdx(S.statMonthIdx);
  let all = [];
  for(let d = 1; d <= m.days; d++) all.push(d);
  /* the current month stops at today — no empty rows for days still to come */
  let today = S.ownerStats && S.ownerStats.today;
  let days = statDays(m, all).filter(function(r){ return !today || r.key <= today; });

  let rows = [], run = 0;
  let totals = { sewa:0, fnb:0, masuk:0, keluar:0, saldo:0, tunai:0 };
  days.forEach(function(r){
    let saldo = r.total - r.refunds;
    run += saldo;
    rows.push({
      day: r.d,
      tanggal: r.d + ' ' + rptMonthId(m.label),
      petugas: r.ops && r.ops.length ? r.ops.join(', ') : '–',
      sewa: r.rent, fnb: r.fnb,
      pemasukan: r.total, keluar: r.refunds,
      saldo: saldo, tunai: r.cash, kumulatif: run
    });
    totals.sewa += r.rent; totals.fnb += r.fnb; totals.masuk += r.total;
    totals.keluar += r.refunds; totals.saldo += saldo; totals.tunai += r.cash;
  });
  return { rows:rows, totals:totals, monthId: rptMonthId(m.label), days:rows.length, month:m };
}

/* ---------- Sheet 2: food & drink sold, at cost and at price ----------
   The app records what was SOLD (receipts) and what is on the shelf now; it
   has no purchase log, so "barang masuk" is not invented here. */
function rptStockLedger(){
  let m = statMonthByIdx(S.statMonthIdx);
  let sold = {};
  ((S.ownerStats && S.ownerStats.snacks) || []).forEach(function(x){
    if(x.month === m.key) sold[x.name] = x;
  });
  let names = S.snackStock.map(function(s){ return s.name; });
  Object.keys(sold).forEach(function(n){ if(names.indexOf(n) === -1) names.push(n); });

  let items = names.map(function(name, i){
    let s = S.snackStock.find(function(x){ return x.name === name; }) || { name:name, code:'—', cost:0, price:0, qty:null, low:5 };
    let q = sold[name] ? sold[name].qty : 0;
    let jual = sold[name] ? sold[name].amount : 0;
    let cost = s.cost || 0;
    return {
      code: s.code || ('B-' + (i + 1)), nama: name, beli: cost, jual: s.price || 0,
      keluar: q, akhir: s.qty, totalBeli: q * cost, totalJual: jual,
      laba: jual - q * cost,
      low: s.qty !== null && s.qty <= (s.low || 5)
    };
  });

  let t = { keluar:0, akhir:0, totalBeli:0, totalJual:0, laba:0 };
  items.forEach(function(x){
    t.keluar += x.keluar; t.akhir += (x.akhir || 0);
    t.totalBeli += x.totalBeli; t.totalJual += x.totalJual; t.laba += x.laba;
  });
  return { items:items, totals:t };
}

/* ---------- Rental side, per unit ---------- */
function rptUnitLedger(){
  let r = statReportRows();
  return r.f.units.map(function(u){
    return { nama:u.name, tarif:u.rate, okupansi:u.occ, jam:Math.round(u.hours * 10) / 10, pendapatan:u.amt };
  });
}

/* Downloads need the latest figures — fetch them first if they are stale */
async function fresh(){
  try { await statLoad(true); } catch(e){ /* use what is on screen */ }
}

/* ---------- shift gaps of the report month ----------
   A report is only downloadable once every cash / snack gap of its month is
   settled (misinput or kasbon) — then the books reconcile with nothing left
   to audit: sales come from receipts, and each gap is explained below them. */
function monthGaps(){
  let m = statMonthByIdx(S.statMonthIdx);
  let all = (S.ownerStats && S.ownerStats.gaps) || [];
  return all.filter(function(g){ return m && g.month === m.key; });
}
function openGapBlock(){
  let open = monthGaps().filter(function(g){ return g.cashStatus === 'open' || g.snackStatus === 'open'; });
  if(!open.length) return false;
  alert(open.length + (open.length > 1 ? ' shift gaps are' : ' shift gap is') + ' still open this month (' +
    open.map(function(g){ return g.by + ' ' + g.date; }).join(', ') + ').\n\n' +
    'Settle each one as “Misinput” or “Add to kasbon” under Transactions → Shift gaps, then download the report.');
  return true;
}
/* totals for the reconciliation block */
function gapTotals(){
  let t = { misinputCash:0, kasbonCash:0, misinputSnack:0, kasbonSnack:0, kasbon:0, kasbonPaid:0, rows: monthGaps() };
  t.rows.forEach(function(g){
    if(g.cashStatus === 'misinput') t.misinputCash += g.cash;
    if(g.cashStatus === 'kasbon') t.kasbonCash += g.cash;
    if(g.snackStatus === 'misinput') t.misinputSnack += g.snack;
    if(g.snackStatus === 'kasbon') t.kasbonSnack += g.snack;
    t.kasbon += g.kasbon; t.kasbonPaid += g.kasbonPaid;
  });
  return t;
}
const STATUS_ID = { ok:'—', open:'Belum diselesaikan', misinput:'Salah input', kasbon:'Kasbon' };

/* ================= EXPORT: CSV ================= */
export async function statExportCsv(){
  await fresh();
  if(openGapBlock()) return;
  let gt = gapTotals();
  let r = statReportRows(), f = r.f;
  let led = rptDailyLedger(), stk = rptStockLedger(), units = rptUnitLedger();
  let rows = [];
  function row(){ rows.push(Array.prototype.slice.call(arguments)); }
  function blank(){ rows.push([]); }

  row('LAPORAN KEUANGAN BULANAN — RAD PLAYSTATION');
  row('Periode', led.monthId);
  row('Dicetak', new Date().toLocaleString('id-ID'));
  blank();

  row('RINGKASAN');
  row('Keterangan', 'Nilai (Rp)');
  row('Pendapatan kotor', f.gross);
  row('Pengeluaran / refund', -f.refunds);
  row('Pendapatan bersih', f.total);
  row('Sewa PS', led.totals.sewa);
  row('Penjualan makanan & minuman', led.totals.fnb);
  row('Laba makanan & minuman', stk.totals.laba);
  row('Jumlah transaksi', f.tx);
  row('Tunai', r.cash);
  row('QRIS', r.qris);
  row('Selisih kas', f.disc);
  blank();

  row('LAPORAN KEUANGAN HARIAN');
  row('Tanggal', 'Petugas Input', 'Sewa PS', 'Penjualan Makanan & Minuman', 'Pemasukan', 'Pengeluaran', 'Saldo Harian', 'Jumlah Uang Tunai');
  led.rows.forEach(function(d){
    row(d.tanggal, d.petugas, d.sewa, d.fnb, d.pemasukan, d.keluar, d.saldo, d.tunai);
  });
  row('JUMLAH', '', led.totals.sewa, led.totals.fnb, led.totals.masuk, led.totals.keluar, led.totals.saldo, led.totals.tunai);
  blank();

  row('LAPORAN PENJUALAN MAKANAN & MINUMAN');
  row('Kode Barang', 'Nama Barang', 'Harga Beli', 'Harga Jual', 'Terjual', 'Stok Saat Ini', 'HPP (Modal Terjual)', 'Total Penjualan', 'Laba');
  stk.items.forEach(function(x){
    row(x.code, x.nama, x.beli, x.jual, x.keluar, x.akhir === null ? '' : x.akhir, x.totalBeli, x.totalJual, x.laba);
  });
  row('JUMLAH', '', '', '', stk.totals.keluar, stk.totals.akhir, stk.totals.totalBeli, stk.totals.totalJual, stk.totals.laba);
  blank();

  row('PENDAPATAN PER TV / ROOM');
  row('Unit', 'Tarif / Jam', 'Okupansi', 'Jam Terpakai', 'Pendapatan');
  units.forEach(function(u){ row(u.nama, u.tarif, u.okupansi + '%', u.jam, u.pendapatan); });
  blank();

  row('KAS PER OPERATOR');
  row('Operator', 'Pendapatan', 'Selisih Kas');
  f.operators.forEach(function(o){ row(o.name, o.amt, o.gap); });
  row('TOTAL SELISIH', '', f.disc);
  blank();

  row('PENYELESAIAN SELISIH SHIFT');
  row('Tanggal', 'Operator', 'Shift', 'Selisih Kas', 'Status Kas', 'Selisih Snack', 'Status Snack', 'Kasbon', 'Kasbon Dibayar', 'Catatan');
  gt.rows.forEach(function(g){
    row(g.date, g.by, g.id, g.cash, STATUS_ID[g.cashStatus] || g.cashStatus, g.snack, STATUS_ID[g.snackStatus] || g.snackStatus, g.kasbon, g.kasbonPaid, [g.cashNote, g.snackNote].filter(Boolean).join(' / '));
  });
  row('Salah input (kas)', '', '', gt.misinputCash);
  row('Kasbon (kas)', '', '', gt.kasbonCash);
  row('Salah input (snack)', '', '', '', '', gt.misinputSnack);
  row('Kasbon (snack)', '', '', '', '', gt.kasbonSnack);
  row('Kasbon belum dibayar', '', '', '', '', '', '', gt.kasbon - gt.kasbonPaid);

  let settled = rptRefunds(led.month);
  if(settled.length){
    blank();
    row('REFUND DISETUJUI');
    row('Tanggal', 'Unit', 'Pelanggan', 'Jumlah', 'Metode', 'Alasan', 'Diajukan oleh');
    settled.forEach(function(x){ row(x.date, x.room, x.cust, -x.amount, x.method, x.reason, x.by); });
  }

  let csv = rows.map(function(rw){
    return rw.map(function(c){
      let v = (c === null || c === undefined) ? '' : String(c);
      return /[",\n;]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
    }).join(',');
  }).join('\n');

  let name = 'Laporan-Keuangan-' + led.monthId.replace(/\s+/g, '-') + '.csv';
  try {
    let blob = new Blob(['﻿' + csv], { type:'text/csv;charset=utf-8;' });
    let url = URL.createObjectURL(blob);
    let a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(function(){ URL.revokeObjectURL(url); }, 1500);
  } catch(e){
    docOpen('Laporan · CSV', { kind:'csv', csv:csv }, name);
  }
}

/* ================= EXPORT: PDF (print) ================= */
export async function statExportPdf(){
  await fresh();
  if(openGapBlock()) return;
  let gt = gapTotals();
  let gapRows = gt.rows.map(function(g){
    return '<tr><td>' + esc(g.date) + '</td><td>' + esc(g.by) + '</td>' +
      '<td class="n">' + (g.cash ? (g.cash < 0 ? '(' : '') + Math.abs(g.cash).toLocaleString('id-ID') + (g.cash < 0 ? ')' : '') : '–') + '</td><td>' + esc(STATUS_ID[g.cashStatus] || g.cashStatus) + '</td>' +
      '<td class="n">' + (g.snack ? (g.snack < 0 ? '(' : '') + Math.abs(g.snack).toLocaleString('id-ID') + (g.snack < 0 ? ')' : '') : '–') + '</td><td>' + esc(STATUS_ID[g.snackStatus] || g.snackStatus) + '</td>' +
      '<td>' + esc([g.cashNote, g.snackNote].filter(Boolean).join(' / ')) + '</td></tr>';
  }).join('');
  let r = statReportRows(), f = r.f;
  let led = rptDailyLedger(), stk = rptStockLedger(), units = rptUnitLedger();
  function rp(n){ return 'Rp ' + Math.round(n).toLocaleString('id-ID'); }
  function num(n){ return Math.round(n).toLocaleString('id-ID'); }
  function pct(a, b){ return b ? Math.round(a / b * 100) + '%' : '0%'; }
  let maxDay = led.rows.reduce(function(a, d){ return Math.max(a, d.pemasukan); }, 1);
  let best = led.rows.reduce(function(a, d){ return d.saldo > a.saldo ? d : a; }, led.rows[0] || { tanggal:'–', saldo:0 });

  let dailyRows = led.rows.map(function(d){
    return '<tr>' +
      '<td class="tgl">' + d.day + '</td>' +
      '<td>' + esc(d.petugas) + '</td>' +
      '<td class="n">' + num(d.sewa) + '</td>' +
      '<td class="n">' + num(d.fnb) + '</td>' +
      '<td class="n b">' + num(d.pemasukan) + '</td>' +
      '<td class="n ' + (d.keluar ? 'neg' : 'muted') + '">' + (d.keluar ? '(' + num(d.keluar) + ')' : '–') + '</td>' +
      '<td class="n b">' + num(d.saldo) + '</td>' +
      '<td class="n muted">' + num(d.tunai) + '</td>' +
      '<td class="bar"><span style="width:' + Math.round(d.pemasukan / maxDay * 100) + '%"></span></td>' +
    '</tr>';
  }).join('');

  let stockRows = stk.items.map(function(x){
    return '<tr>' +
      '<td class="tgl">' + esc(x.code) + '</td>' +
      '<td>' + esc(x.nama) + (x.low ? ' <span class="chip">stok menipis</span>' : '') + '</td>' +
      '<td class="n muted">' + num(x.beli) + '</td>' +
      '<td class="n">' + num(x.jual) + '</td>' +
      '<td class="n">' + x.keluar + '</td>' +
      '<td class="n ' + (x.low ? 'neg' : '') + '">' + (x.akhir === null ? '–' : x.akhir) + '</td>' +
      '<td class="n muted">' + num(x.totalBeli) + '</td>' +
      '<td class="n b">' + num(x.totalJual) + '</td>' +
      '<td class="n pos b">' + num(x.laba) + '</td>' +
    '</tr>';
  }).join('');

  let unitRows = units.map(function(u){
    return '<tr><td>' + esc(u.nama) + '</td><td class="n muted">' + num(u.tarif) + '</td>' +
      '<td class="n">' + u.okupansi + '%</td><td class="n muted">' + u.jam + ' jam</td>' +
      '<td class="n b">' + rp(u.pendapatan) + '</td>' +
      '<td class="bar"><span style="width:' + Math.round(u.pendapatan / (units[0] ? units[0].pendapatan : 1) * 100) + '%"></span></td></tr>';
  }).join('');

  let opRows = f.operators.map(function(o){
    return '<tr><td>' + esc(o.name) + '</td><td class="n b">' + rp(o.amt) + '</td>' +
      '<td class="n ' + (o.gap === 0 ? 'pos' : 'neg') + '">' + (o.gap === 0 ? 'Rp 0' : '(' + num(Math.abs(o.gap)) + ')') + '</td></tr>';
  }).join('');

  let settled = rptRefunds(led.month);
  let refundBlock = settled.length
    ? '<h2>Refund disetujui</h2><table class="tight"><thead><tr><th>Tanggal</th><th>Unit</th><th>Pelanggan</th>' +
      '<th class="n">Jumlah</th><th>Metode</th><th>Alasan</th><th>Diajukan</th></tr></thead><tbody>' +
      settled.map(function(x){
        return '<tr><td>' + esc(x.date) + '</td><td>' + esc(x.room) + '</td><td>' + esc(x.cust) + '</td>' +
          '<td class="n neg">(' + num(x.amount) + ')</td><td>' + esc(x.method) + '</td><td>' + esc(x.reason) + '</td><td class="muted">' + esc(x.by) + '</td></tr>';
      }).join('') + '</tbody></table>'
    : '';

  let html = '<!DOCTYPE html><html lang="id"><head><meta charset="utf-8">' +
    '<title>Laporan Keuangan Bulanan — RAD Playstation — ' + led.monthId + '</title><style>' +
    '*{box-sizing:border-box;}' +
    'body{font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif; color:#14181F; margin:0; padding:26px 30px 34px; font-size:10.5px;}' +
    '.head{display:flex; justify-content:space-between; align-items:flex-start; gap:20px; border-bottom:2.5px solid #14181F; padding-bottom:12px; margin-bottom:6px;}' +
    '.brand{font-size:20px; font-weight:800; letter-spacing:1.2px; line-height:1;}' +
    '.brand small{display:block; font-size:10px; font-weight:600; letter-spacing:2.4px; color:#5B6472; margin-top:5px;}' +
    '.doc{font-size:13px; font-weight:700; margin-top:9px;}' +
    '.meta{text-align:right; font-size:9.5px; color:#5B6472; line-height:1.6;}' +
    '.meta b{color:#14181F; font-size:11px;}' +
    'h2{font-size:10px; text-transform:uppercase; letter-spacing:1.3px; color:#2F3B4D; margin:20px 0 7px; padding-bottom:4px; border-bottom:1px solid #C9D1DD;}' +
    'table{width:100%; border-collapse:collapse; font-size:10px;}' +
    'th{text-align:left; font-size:8.5px; font-weight:700; text-transform:uppercase; letter-spacing:0.5px; color:#5B6472; padding:6px 7px; background:#EEF1F6; border-bottom:1px solid #C9D1DD; white-space:nowrap;}' +
    'td{padding:5px 7px; border-bottom:1px solid #EDF0F5; vertical-align:middle;}' +
    'tbody tr:nth-child(even) td{background:#FAFBFD;}' +
    'td.n,th.n{text-align:right; white-space:nowrap;} td.b{font-weight:700;} td.muted{color:#78828F;}' +
    'td.tgl{font-weight:700; color:#2F3B4D; white-space:nowrap;}' +
    '.pos{color:#15754C;} .neg{color:#B4302A;}' +
    'tfoot td{background:#E7ECF4; font-weight:800; border-top:1.5px solid #9AA6B6; border-bottom:none; padding:7px;}' +
    '.bar{width:52px; padding-right:0;} .bar span{display:block; height:5px; border-radius:3px; background:#2F6BFF;}' +
    '.chip{display:inline-block; font-size:7.5px; font-weight:700; text-transform:uppercase; letter-spacing:0.4px; color:#B4302A; background:#FBE9E8; border:1px solid #F3C9C6; border-radius:3px; padding:1px 4px; margin-left:4px;}' +
    '.kpis{display:flex; gap:8px; margin:14px 0 4px;}' +
    '.kpi{flex:1; border:1px solid #C9D1DD; border-radius:6px; padding:9px 11px;}' +
    '.kpi .l{font-size:8px; text-transform:uppercase; letter-spacing:0.7px; color:#5B6472;}' +
    '.kpi .v{font-size:15px; font-weight:800; margin-top:3px; white-space:nowrap;}' +
    '.kpi .s{font-size:8.5px; color:#78828F; margin-top:2px;}' +
    '.two{display:flex; gap:22px; align-items:flex-start;} .two > *{flex:1; min-width:0;}' +
    '.note{font-size:8.5px; color:#78828F; margin-top:5px; line-height:1.5;}' +
    '.sign{display:flex; gap:40px; margin-top:26px; page-break-inside:avoid;}' +
    '.sign div{flex:1; font-size:9px; color:#5B6472;}' +
    '.sign .line{margin-top:44px; border-top:1px solid #9AA6B6; padding-top:4px; color:#14181F;}' +
    '.foot{margin-top:18px; padding-top:8px; border-top:1px solid #C9D1DD; font-size:8px; color:#8C95A2; line-height:1.6;}' +
    'thead{display:table-header-group;} tr{page-break-inside:avoid;}' +
    '@media print{ body{padding:0;} @page{ size:A4; margin:13mm; } }' +
    '</style></head><body>' +

    '<div class="head">' +
      '<div><div class="brand">RAD PLAYSTATION<small>RENTAL PLAYSTATION &amp; ROOM</small></div>' +
      '<div class="doc">Laporan Keuangan Bulanan</div></div>' +
      '<div class="meta">Periode<br><b>' + led.monthId + '</b><br>' +
      'Dicetak ' + new Date().toLocaleString('id-ID') + '<br>Owner console · ' + led.days + ' hari</div>' +
    '</div>' +

    '<div class="kpis">' +
      '<div class="kpi"><div class="l">Pendapatan bersih</div><div class="v">' + rp(f.total) + '</div>' +
      '<div class="s">' + (f.deltaPct === null ? led.monthId : (f.deltaPct >= 0 ? '+' : '') + f.deltaPct + '% ' + f.deltaNote) + '</div></div>' +
      '<div class="kpi"><div class="l">Sewa PS</div><div class="v">' + rp(led.totals.sewa) + '</div><div class="s">' + pct(led.totals.sewa, led.totals.masuk) + ' dari pemasukan</div></div>' +
      '<div class="kpi"><div class="l">Makanan &amp; minuman</div><div class="v">' + rp(led.totals.fnb) + '</div>' +
      '<div class="s">laba ' + rp(stk.totals.laba) + '</div></div>' +
      '<div class="kpi"><div class="l">Pengeluaran</div><div class="v ' + (f.refunds ? 'neg' : '') + '">' + (f.refunds ? '(' + num(f.refunds) + ')' : 'Rp 0') + '</div>' +
      '<div class="s">' + (f.refundCount || 0) + ' refund disetujui</div></div>' +
      '<div class="kpi"><div class="l">Transaksi</div><div class="v">' + num(f.tx) + '</div><div class="s">rata-rata ' + rp(f.total / (f.tx || 1)) + '</div></div>' +
    '</div>' +

    '<div class="two">' +
      '<div><h2>Ringkasan kas</h2><table><tbody>' +
        '<tr><td>Tunai</td><td class="n b">' + rp(r.cash) + '</td><td class="n muted">' + pct(r.cash, r.cash + r.qris) + '</td></tr>' +
        '<tr><td>QRIS</td><td class="n b">' + rp(r.qris) + '</td><td class="n muted">' + pct(r.qris, r.cash + r.qris) + '</td></tr>' +
        '<tr><td>Selisih kas</td><td class="n ' + (f.disc ? 'neg ' : '') + 'b">' + (f.disc ? '(' + num(Math.abs(f.disc)) + ')' : 'Rp 0') + '</td><td class="n muted">seluruh bulan</td></tr>' +
      '</tbody></table></div>' +
      '<div><h2>Kas per operator</h2><table><thead><tr><th>Operator</th><th class="n">Pendapatan</th><th class="n">Selisih kas</th></tr></thead>' +
      '<tbody>' + opRows + '</tbody></table></div>' +
    '</div>' +

    '<h2>Penyelesaian selisih shift</h2>' +
    (gt.rows.length
      ? '<table><thead><tr><th>Tanggal</th><th>Operator</th><th class="n">Selisih kas</th><th>Status</th><th class="n">Selisih snack</th><th>Status</th><th>Catatan</th></tr></thead><tbody>' + gapRows + '</tbody></table>' +
        '<p class="muted" style="font-size:11px">Salah input: kas ' + rp(gt.misinputCash) + ' · snack ' + rp(gt.misinputSnack) +
        ' — Kasbon: kas ' + rp(gt.kasbonCash) + ' · snack ' + rp(gt.kasbonSnack) +
        ' — Kasbon belum dibayar: ' + rp(gt.kasbon - gt.kasbonPaid) + '. Semua selisih bulan ini sudah diselesaikan.</p>'
      : '<p class="muted" style="font-size:11px">Tidak ada selisih shift bulan ini — semua penutupan kas cocok.</p>') +
    '<h2>Laporan keuangan harian</h2>' +
    '<table><thead><tr>' +
      '<th>Tgl</th><th>Petugas Input</th><th class="n">Sewa PS</th><th class="n">Makanan &amp; Minuman</th>' +
      '<th class="n">Pemasukan</th><th class="n">Pengeluaran</th><th class="n">Saldo Harian</th><th class="n">Uang Tunai</th><th></th>' +
    '</tr></thead><tbody>' + dailyRows + '</tbody>' +
    '<tfoot><tr><td colspan="2">JUMLAH</td>' +
      '<td class="n">' + num(led.totals.sewa) + '</td>' +
      '<td class="n">' + num(led.totals.fnb) + '</td>' +
      '<td class="n">' + num(led.totals.masuk) + '</td>' +
      '<td class="n neg">' + (led.totals.keluar ? '(' + num(led.totals.keluar) + ')' : '–') + '</td>' +
      '<td class="n">' + num(led.totals.saldo) + '</td>' +
      '<td class="n">' + num(led.totals.tunai) + '</td><td></td></tr></tfoot></table>' +
    '<div class="note">Semua nilai dalam Rupiah. Pemasukan = Sewa PS + Makanan &amp; Minuman. Saldo Harian = Pemasukan − Pengeluaran. ' +
    'Hari teramai: <b>' + best.tanggal + '</b> (' + rp(best.saldo) + ').</div>' +

    '<h2>Laporan penjualan makanan &amp; minuman</h2>' +
    '<table><thead><tr>' +
      '<th>Kode</th><th>Nama Barang</th><th class="n">Harga Beli</th><th class="n">Harga Jual</th>' +
      '<th class="n">Terjual</th><th class="n">Stok Saat Ini</th>' +
      '<th class="n">HPP</th><th class="n">Total Penjualan</th><th class="n">Laba</th>' +
    '</tr></thead><tbody>' + stockRows + '</tbody>' +
    '<tfoot><tr><td colspan="4">JUMLAH</td>' +
      '<td class="n">' + stk.totals.keluar + '</td><td class="n">' + stk.totals.akhir + '</td>' +
      '<td class="n">' + num(stk.totals.totalBeli) + '</td><td class="n">' + num(stk.totals.totalJual) + '</td>' +
      '<td class="n pos">' + num(stk.totals.laba) + '</td></tr></tfoot></table>' +
    '<div class="note">Terjual dan Total Penjualan diambil dari struk bulan ini. HPP = Terjual × Harga Beli saat ini. Laba = Total Penjualan − HPP. Stok Saat Ini = stok di sistem ketika laporan dicetak. ' +
    'Margin rata-rata <b>' + (stk.totals.totalJual ? Math.round(stk.totals.laba / stk.totals.totalJual * 100) : 0) + '%</b>.</div>' +

    '<h2>Pendapatan per TV / Room</h2>' +
    '<table><thead><tr><th>Unit</th><th class="n">Tarif / Jam</th><th class="n">Okupansi</th><th class="n">Jam Terpakai</th><th class="n">Pendapatan</th><th></th></tr></thead>' +
    '<tbody>' + unitRows + '</tbody></table>' +

    refundBlock +

    '<div class="sign">' +
      '<div>Disiapkan oleh<div class="line">Operator / Petugas Input</div></div>' +
      '<div>Diperiksa oleh<div class="line">Owner RAD Playstation</div></div>' +
    '</div>' +

    '<div class="foot">Laporan ini dibuat otomatis oleh sistem RAD Playstation pada ' + new Date().toLocaleString('id-ID') + '. ' +
    'Angka sudah dikurangi refund yang disetujui owner. Rincian transaksi per struk tersedia pada menu Transaction history.</div>' +
    '</body></html>';

  /* Print through a hidden frame so it works even where popups are blocked */
  let old = document.getElementById('stat-print-frame');
  if(old) old.parentNode.removeChild(old);
  let frame = document.createElement('iframe');
  frame.id = 'stat-print-frame';
  frame.style.cssText = 'position:fixed; right:0; bottom:0; width:0; height:0; border:0; opacity:0;';
  document.body.appendChild(frame);
  let doc = frame.contentWindow.document;
  doc.open(); doc.write(html); doc.close();
  setTimeout(function(){
    try { frame.contentWindow.focus(); frame.contentWindow.print(); }
    catch(e){ let w = window.open('', '_blank'); if(w){ w.document.write(html); w.document.close(); } }
  }, 280);
}
