import { useEffect } from 'react';
import { useParams } from 'react-router-dom';
import { useStore, loadBooking, rupiah } from '../store';

/* The booking behind a /payment/…/:code page (null until the server has answered).
   poll: re-read it every 10 s while it is still waiting, so the page follows the
   operator (QRIS payment confirmed, session started) or the no-show release
   (expired) without a reload. */
export function useBooking({ poll } = {}) {
  const S = useStore();
  const { id } = useParams();
  useEffect(() => {
    if (id && (!S.booking || S.booking.code !== id)) loadBooking(id);
  }, [id]);
  const b = S.booking && S.booking.code === id ? S.booking : null;
  const waiting = !!(poll && b && !b.missing && b.status === 'pending');
  useEffect(() => {
    if (!waiting) return undefined;
    const t = setInterval(() => { if (!document.hidden) loadBooking(id); }, 10000);
    return () => clearInterval(t);
  }, [waiting, id]);
  return b;
}

export function money(b) { return b && !b.missing ? rupiah(b.total) : '—'; }

const STATUS = {
  pending: { cls: 'booked', text: 'Menunggu kamu datang' },
  started: { cls: 'available', text: 'Sudah dikonfirmasi operator' },
  expired: { cls: 'off', text: 'Booking dilepas — tidak datang tepat waktu' },
  deleted: { cls: 'off', text: 'Booking dibatalkan operator' }
};

export function BookingStatus({ b }) {
  if (!b) return <span className="pill off">Memuat…</span>;
  if (b.missing) return <span className="pill off">Booking tidak ditemukan</span>;
  if (b.status === 'pending' && b.paid) return <span className="pill available" style={{ display: "inline-block" }}>{'Pembayaran QRIS diterima' + (b.paidAt ? ' · ' + b.paidAt : '')}</span>;
  const st = STATUS[b.status] || STATUS.pending;
  return <span className={'pill ' + st.cls} style={{ display: "inline-block" }}>{st.text}</span>;
}

/* The no-show rule as the customer should read it */
export function BookingRule({ b }) {
  if (!b || b.missing || b.status !== 'pending' || !b.validUntil) return null;
  return (
    <div style={{ fontSize: "11.5px", color: "var(--amber)", lineHeight: "1.5" }}>
      {'Datang sebelum '}<b>{b.validUntil}</b>{' · ' + (b.today ? 'hari ini' : b.dateLabel)}
      <div style={{ fontSize: "10.5px", color: "var(--text-faint)" }}>Lewat {b.graceMin} menit dari jam mulai tanpa datang, slot otomatis dilepas.</div>
    </div>
  );
}

/* The "Booking details" table shared by the cash and QRIS pages */
export function BookingRows({ b }) {
  const S = useStore();
  const ok = b && !b.missing;
  return (
    <table className="receipt" style={{ textAlign: "left" }}>
      <tbody>
        <tr><td>Booking code</td><td>{ok ? b.code : (b && b.missing ? 'Tidak ditemukan' : '…')}</td></tr>
        <tr><td>Nama</td><td>{ok ? b.name : '—'}</td></tr>
        <tr><td>Nomor WA</td><td>{ok ? b.wa : '—'}</td></tr>
        <tr><td>Meja</td><td>{ok ? b.room : '—'}</td></tr>
        <tr><td>Tanggal</td><td>{ok ? (b.dateLabel || b.date) : '—'}</td></tr>
        <tr><td>Jam</td><td>{ok ? b.start + '–' + b.end + ' (' + b.hours + ' jam)' + (b.afterMidnight ? ' · lewat tengah malam' : '') : '—'}</td></tr>
        <tr><td>Add-ons</td><td className="receipt-addons">{ok ? b.addons : '—'}</td></tr>
        <tr><td>Notes</td><td>{ok && b.note ? b.note : '—'}</td></tr>
        <tr className="receipt-member-row" style={{ display: S.receipt.member ? undefined : "none" }}>
          <td>Member</td>
          <td className="receipt-member">{S.receipt.member || '—'}</td>
        </tr>
      </tbody>
    </table>
  );
}
