/* No-show release: a pending booking whose first hour started more than
   NO_SHOW_GRACE_MIN minutes ago, and that nobody has turned into a session,
   gives its slot back. Runs lazily before every snapshot and booking, and on
   a timer in server.js, so it happens whether or not anyone is looking. */
import { audit } from './core.js';
import { NO_SHOW_GRACE_MIN, rupiah } from '../util.js';

export function releaseNoShows(db, now = Date.now()) {
  const cutoff = now - NO_SHOW_GRACE_MIN * 60000;
  const due = db.prepare("SELECT * FROM bookings WHERE status='pending' AND slot_ts IS NOT NULL AND slot_ts <= ?").all(cutoff);
  if (!due.length) return 0;
  db.transaction(() => {
    const expire = db.prepare("UPDATE bookings SET status='expired' WHERE id=? AND status='pending'");
    due.forEach((b) => {
      if (!expire.run(b.id).changes) return;
      audit(db, 'System', b.room + ' — booking ' + b.code + ' released: no-show ' + NO_SHOW_GRACE_MIN +
        ' min after ' + b.time + ' (' + b.method + ' · ' + rupiah(b.total) + ')',
      { action: 'No-show release', type: 'override', cust: b.cust, phone: b.phone || '—' });
    });
  })();
  return due.length;
}
