/* /bookings — "Booking saya": what this WhatsApp number still has booked.
   /bookings/history — "Riwayat": past booking slips (played, released, cancelled).
   Each row opens the booking's slip (the cash / QRIS page). */
import { useEffect } from 'react';
import { useStore, showPage, goTo, myBookingsPhone, myBookingsSetPhone, myBookingsLoad, rupiah } from '../../store';
import { Page, Phone, CustomerTabs } from '../../components/Phone';

const STATUS = {
  pending: ['booked', 'Menunggu kamu datang'],
  paid: ['available', 'QRIS lunas · menunggu kamu datang'],
  started: ['available', 'Sudah main'],
  expired: ['off', 'Dilepas — tidak datang'],
  deleted: ['off', 'Dibatalkan operator']
};

function slipUrl(b) {
  return (b.method === 'QRIS' ? '/payment/qris/' : '/payment/cash/') + encodeURIComponent(b.code);
}

function Row({ b }) {
  const [cls, text] = STATUS[b.status === 'pending' && b.paid ? 'paid' : b.status] || STATUS.pending;
  return (
    <div className="card my-booking" onClick={() => goTo(slipUrl(b))} style={{ cursor: "pointer", marginBottom: "8px", padding: "12px 13px" }}>
      <div className="row" style={{ marginBottom: "6px" }}>
        <span style={{ fontWeight: "600", fontSize: "13.5px" }}>{b.room}</span>
        <span className={'pill ' + cls} style={{ fontSize: "9.5px" }}>{text}</span>
      </div>
      <div style={{ fontSize: "12px", color: "var(--text-dim)" }}>{(b.today ? 'Hari ini' : b.dateLabel) + ' · ' + b.start + '–' + b.end + ' (' + b.hours + ' jam)'}</div>
      <div className="row" style={{ marginTop: "6px", fontSize: "11px", color: "var(--text-faint)" }}>
        <span>{b.code + ' · ' + b.method}</span>
        <span style={{ color: "var(--text)", fontWeight: "600", fontSize: "12.5px" }}>{rupiah(b.total)}</span>
      </div>
    </div>
  );
}

export default function CustomerBookings({ view = 'active' }) {
  const S = useStore();
  const mb = S.myBookings;
  const phone = myBookingsPhone();
  const list = mb[view];
  /* a number remembered on this phone is looked up straight away */
  useEffect(() => { if (phone && list === null) myBookingsLoad(view); }, [view]);
  const tab = (key, label, page) => (
    <span className="chip" id={'my-bookings-tab-' + key} onClick={() => showPage(page)}
      style={view === key ? { background: "var(--surface-2)", color: "var(--blue-bright)", borderColor: "var(--blue)" } : undefined}>{label}</span>
  );
  return (
    <Page id={view === 'history' ? 'customer-bookings-history' : 'customer-bookings'}>
      <Phone>
        <div className="phone-content">
          <div className="h-title" style={{ margin: "6px 0 12px" }}>Booking saya</div>
          <div style={{ display: "flex", gap: "6px", marginBottom: "14px" }}>
            {tab('active', 'Aktif', 'customer-bookings')}
            {tab('history', 'Riwayat', 'customer-bookings-history')}
          </div>
          <label>Nomor WhatsApp saat booking</label>
          <div style={{ display: "flex", gap: "7px" }}>
            <input type="text" id="my-bookings-phone" inputMode="tel" placeholder="08xx-xxxx-xxxx" value={phone}
              onChange={(e) => myBookingsSetPhone(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') myBookingsLoad(view); }} style={{ marginBottom: "0" }} />
            <span className="btn ghost" id="my-bookings-check" style={{ width: "auto", padding: "11px 16px", whiteSpace: "nowrap" }} onClick={() => myBookingsLoad(view)}>{mb.busy ? '…' : 'Cek'}</span>
          </div>
          <div style={{ fontSize: "10.5px", color: mb.error ? "var(--red)" : "var(--text-faint)", margin: "9px 0 16px" }}>
            {mb.error || (view === 'history'
              ? 'Slip booking 90 hari terakhir: yang sudah main, dilepas, atau dibatalkan. Tap untuk lihat slipnya.'
              : 'Booking yang masih menunggu. Tap untuk lihat slip & cara bayarnya.')}
          </div>
          <div id="my-bookings-list">
            {list === null || list === undefined ? null : (list.length ? list.map((b) => <Row key={b.code} b={b} />) : (
              <div style={{ textAlign: "center", fontSize: "12px", color: "var(--text-faint)", padding: "18px 0" }}>
                {view === 'history' ? 'Belum ada riwayat booking untuk nomor ini.' : 'Tidak ada booking aktif untuk nomor ini.'}
                {view === 'active' ? <div className="btn primary" style={{ marginTop: "14px" }} onClick={() => showPage('customer-home')}>Booking sekarang</div> : null}
              </div>
            ))}
          </div>
        </div>
        <CustomerTabs active="customer-bookings" />
      </Phone>
    </Page>
  );
}
