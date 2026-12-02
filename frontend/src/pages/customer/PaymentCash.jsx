import { BookingRows, useBooking, money, BookingStatus, BookingRule } from '../../components/BookingRows';
import { Page, Phone } from '../../components/Phone';
import { showPage } from '../../store';

export default function PaymentCash() {
  const b = useBooking({ poll: true });
  return (
    <Page id="customer-payment-cash">
      <Phone>
        <div className="phone-content" style={{ textAlign: "center", paddingTop: "24px" }}>
          <svg width="64" height="64" viewBox="0 0 24 24" fill="none" stroke="var(--green)" strokeWidth="1.6" style={{ marginBottom: "10px" }}>
            <circle cx="12" cy="12" r="10" />
            <path d="M7.5 12.5l3 3 6-6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <div className="h-title" style={{ fontSize: "17px" }}>Booked! Bayar di lokasi</div>
          <div style={{ margin: "8px 0 12px" }}><BookingStatus b={b} /></div>
          <div style={{ fontFamily: "'Rajdhani',sans-serif", fontWeight: "700", fontSize: "30px", marginBottom: "12px" }}>{money(b)}</div>
          <BookingRule b={b} />
          <div className="section-label" style={{ textAlign: "left", marginTop: "14px" }}>Booking details</div>
          <BookingRows b={b} />
        </div>
        <div style={{ padding: "14px 18px 20px", borderTop: "1px solid var(--border)", textAlign: "center" }}>
          <div style={{ fontFamily: "'Rajdhani',sans-serif", fontWeight: "600", fontSize: "13px" }}>Terima kasih!</div>
          <div style={{ fontSize: "11px", color: "var(--text-faint)", marginTop: "3px" }}>Screenshot halaman ini dan tunjukkan ke operator.</div>
          <div className="btn primary" id="back-home" style={{ marginTop: "14px" }} onClick={() => showPage('customer-home')}>Kembali ke beranda</div>
          <div className="btn ghost" id="to-my-bookings" style={{ marginTop: "8px", fontSize: "12px" }} onClick={() => showPage('customer-bookings')}>Lihat booking saya</div>
        </div>
      </Phone>
    </Page>
  );
}
