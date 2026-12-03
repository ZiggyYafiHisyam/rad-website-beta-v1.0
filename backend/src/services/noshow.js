/* No-show release: a pending booking whose first hour started more than
   RULES.graceMin minutes ago (owner setting, default 5), and that nobody has turned into a session,
   gives its slot back. Runs lazily before every snapshot and booking (and on
   a timer when the API runs as a standalone server), so it happens whether or
   not anyone is looking. */
import { audit } from './core.js';
import { RULES, rupiah } from '../util.js';

export async function releaseNoShows(db, now = Date.now()) {
  const cutoff = now - RULES.graceMin * 60000;
  /* a QRIS booking the operator already confirmed as paid is never released automatically */
  const due = await db.get("SELECT 1 AS x FROM bookings WHERE status='pending' AND paid_ts IS NULL AND slot_ts IS NOT NULL AND slot_ts <= ? LIMIT 1", cutoff);
  if (!due) return 0;
  return db.tx(async (t) => {
    const rows = await t.all("UPDATE bookings SET status='expired' WHERE status='pending' AND paid_ts IS NULL AND slot_ts IS NOT NULL AND slot_ts <= ? RETURNING *", cutoff);
    for (const b of rows) {
      await audit(t, 'System', b.room + ' — booking ' + b.code + ' released: no-show ' + RULES.graceMin +
        ' min after ' + b.time + ' (' + b.method + ' · ' + rupiah(b.total) + ')',
      { action: 'No-show release', type: 'override', cust: b.cust, phone: b.phone || '—' });
    }
    return rows.length;
  });
}
