export function rupiah(n) { return 'Rp ' + Math.round(n || 0).toLocaleString('id-ID'); }

/* The one pricing rule (same as backend/src/util.js priceFor — keep identical):
   hourly rate, minus Rp 5.000 for each hour after the first, capped at two
   discounted hours. 1 jam 50k · 2 jam 95k · 3 jam 140k · 4 jam 190k; part
   hours pro-rated. The server always recomputes; this is for display. */
export function priceFor(rate, hours) {
  if (!(hours > 0)) return 0;
  return Math.round(rate * hours - Math.min(Math.max(hours - 1, 0), 2) * 5000);
}

export function billingFormatClock(d) {
  function pad(n) { return n < 10 ? '0' + n : '' + n; }
  return pad(d.getHours()) + ':' + pad(d.getMinutes());
}

export function billingFormatDuration(sec) {
  if (sec < 0) sec = 0;
  function pad(n) { return n < 10 ? '0' + n : '' + n; }
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  return pad(h) + ':' + pad(m) + ':' + pad(s);
}

export function statShort(n) {
  if (n >= 1000000) return 'Rp ' + (n / 1000000).toFixed(1) + 'M';
  return 'Rp ' + Math.round(n / 1000) + 'K';
}

/* Signed money as the closing screens print it: -Rp 5.000 / +Rp 5.000 / Rp 0 */
export function signedRupiah(n) {
  return (n < 0 ? '-' : (n > 0 ? '+' : '')) + rupiah(Math.abs(n));
}
