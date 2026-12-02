/* Owner → Reports → Bookings history: every booking slip of the last 45 days,
   whatever became of it. Filter by outcome, search by code / name / number,
   tap a row to open its full slip. Used by the phone page and the desktop console. */
import { useState } from 'react';
import { useStore, rupiah } from '../store';

const OUTCOME = {
  waiting: ['booked', 'Waiting'],
  paid: ['available', 'QRIS paid · waiting'],
  started: ['available', 'Played'],
  expired: ['off', 'No-show'],
  deleted: ['inuse', 'Cancelled']
};
const outcomeOf = (b) => (b.status === 'pending' ? (b.paid ? 'paid' : 'waiting') : b.status);
const FILTERS = [['all', 'All'], ['started', 'Played'], ['waiting', 'Waiting'], ['expired', 'No-show'], ['deleted', 'Cancelled']];

function Slip({ b }) {
  const line = (k, v) => (
    <div style={{ display: "flex", justifyContent: "space-between", gap: "12px", padding: "4px 0", fontSize: "11.5px" }}>
      <span style={{ color: "var(--text-faint)" }}>{k}</span><span style={{ textAlign: "right" }}>{v}</span>
    </div>
  );
  const addons = (b.addons || []).length ? b.addons.map((a) => a.name + (a.qty > 1 ? ' ×' + a.qty : '')).join(', ') : '—';
  const end = (+b.time.split(':')[0] + b.hours) + ':00';
  return (
    <div className="booking-slip" style={{ borderTop: "1px dashed var(--border)", marginTop: "9px", paddingTop: "8px" }}>
      {line('Booking code', b.code)}
      {line('Customer', b.cust + (b.memberPhone ? ' ★ member' : ''))}
      {line('WhatsApp', b.phone || '—')}
      {line('Play date', b.date)}
      {line('Time', b.time + '–' + end + ' (' + b.hours + ' jam)')}
      {line('Payment', b.method + (b.method === 'QRIS' ? (b.paid ? ' · confirmed by ' + b.paidBy + ' · ' + b.paidAt : ' · not confirmed') : ' at the counter'))}
      {line('Add-ons', addons)}
      {line('Note', b.note || '—')}
      {line('Booked', b.bookedAt)}
      {line('Total', rupiah(b.total))}
    </div>
  );
}

export function BookingHistory() {
  const S = useStore();
  const [filter, setFilter] = useState('all');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(null);
  const all = S.bookingHistory || [];
  const needle = q.trim().toLowerCase();
  const digits = needle.replace(/[^0-9]/g, '');
  const list = all.filter((b) => {
    const o = outcomeOf(b);
    if (filter !== 'all' && !(filter === 'waiting' ? (o === 'waiting' || o === 'paid') : o === filter)) return false;
    if (!needle) return true;
    return b.code.toLowerCase().indexOf(needle) !== -1 || b.cust.toLowerCase().indexOf(needle) !== -1
      || (digits.length >= 4 && String(b.phone || '').replace(/[^0-9]/g, '').indexOf(digits) !== -1);
  });
  const count = (k) => all.filter((b) => (k === 'waiting' ? ['waiting', 'paid'].indexOf(outcomeOf(b)) !== -1 : outcomeOf(b) === k)).length;
  return (
    <div id="owner-booking-history">
      <div style={{ display: "flex", flexWrap: "wrap", gap: "6px", marginBottom: "9px" }}>
        {FILTERS.map(([k, label]) => (
          <span key={k} className="chip" onClick={() => setFilter(k)} data-filter={k}
            style={filter === k ? { background: "var(--surface-2)", color: "var(--blue-bright)", borderColor: "var(--blue)", margin: "0" } : { margin: "0" }}>
            {label + ' ' + (k === 'all' ? all.length : count(k))}
          </span>
        ))}
      </div>
      <input type="text" id="owner-booking-search" placeholder="Search code, name or number" value={q} onChange={(e) => setQ(e.target.value)} style={{ marginBottom: "10px" }} />
      {!list.length ? (
        <div style={{ padding: "12px 0", fontSize: "11.5px", color: "var(--text-faint)", textAlign: "center" }}>{all.length ? 'No booking matches.' : 'No bookings in the last 45 days yet.'}</div>
      ) : list.map((b) => {
        const [cls, text] = OUTCOME[outcomeOf(b)] || OUTCOME.waiting;
        return (
          <div key={b.id} className="card booking-history-row" onClick={() => setOpen(open === b.id ? null : b.id)} style={{ marginBottom: "6px", padding: "10px 12px", cursor: "pointer" }}>
            <div className="row">
              <span style={{ fontSize: "12.5px", fontWeight: "600" }}>{b.room + ' · ' + b.cust}</span>
              <span className={'pill ' + cls} style={{ fontSize: "9.5px" }}>{text}</span>
            </div>
            <div className="row" style={{ marginTop: "4px", fontSize: "10.5px", color: "var(--text-faint)" }}>
              <span>{b.dateLabel + ' · ' + b.time + ' · ' + b.hours + 'j · ' + b.method}</span>
              <span style={{ color: "var(--text-dim)" }}>{rupiah(b.total)}</span>
            </div>
            {open === b.id ? <Slip b={b} /> : null}
          </div>
        );
      })}
    </div>
  );
}
