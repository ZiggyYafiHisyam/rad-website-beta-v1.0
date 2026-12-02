import { useState } from 'react';
import { BookingRows, useBooking, money, BookingStatus, BookingRule } from '../../components/BookingRows';
import { Page, Phone } from '../../components/Phone';
import { showPage } from '../../store';
import { useStore, qrisImageSrc, QRIS_MERCHANT } from '../../store';

/* /payment/qris/:code — static QRIS for soft launch. The customer pays the exact
   amount with any e-wallet / m-banking app; the operator on shift checks the
   merchant app and starts the session. The page follows the booking's real
   status (no fake countdown, no client-side "paid" switch). */
export default function PaymentQris() {
  useStore();
  const b = useBooking({ poll: true });
  const src = qrisImageSrc();
  const [missingSrc, setMissingSrc] = useState(null);
  const qrMissing = missingSrc === src;
  const ok = b && !b.missing;
  const confirmed = ok && b.status === 'started';
  const closed = ok && (b.status === 'expired' || b.status === 'deleted');
  const paid = ok && b.paid && b.status === 'pending';   // operator confirmed the QRIS money arrived
  return (
    <Page id="customer-payment-qris-pending">
      <Phone>
        <div className="phone-content" style={{ textAlign: "center", paddingTop: "20px" }}>
          <div className="h-title">Bayar dengan QRIS</div>
          <div style={{ margin: "8px 0 14px" }}><BookingStatus b={b} /></div>
          {paid ? (
            <div className="card" id="qris-paid" style={{ borderColor: "rgba(58,214,133,0.45)", margin: "4px 0 14px" }}>
              <div style={{ fontSize: "28px", color: "var(--green)", lineHeight: "1" }}>✓</div>
              <div style={{ fontWeight: "600", fontSize: "14px", marginTop: "6px" }}>Pembayaran diterima</div>
              <div style={{ fontSize: "11.5px", color: "var(--text-dim)", marginTop: "4px", lineHeight: "1.5" }}>
                {'Operator sudah cek pembayaran QRIS kamu' + (b.paidAt ? ' (pukul ' + b.paidAt + ')' : '') + '. Datang sesuai jadwal dan sebutkan kode booking ke operator.'}
              </div>
            </div>
          ) : null}
          {!confirmed && !closed && !paid ? (
            <>
              <div style={{ display: "inline-block", background: "#fff", borderRadius: "14px", padding: "12px", marginBottom: "8px" }}>
                {qrMissing ? (
                  <div style={{ width: "200px", height: "200px", display: "flex", alignItems: "center", justifyContent: "center", color: "#14181F", fontSize: "12px", padding: "16px", lineHeight: "1.5" }}>
                    Gambar QRIS belum dipasang. Bayar QRIS langsung di kasir ya.
                  </div>
                ) : (
                  <img src={src} alt={'QRIS ' + QRIS_MERCHANT} onError={() => setMissingSrc(src)} style={{ width: "200px", height: "200px", objectFit: "contain", display: "block" }} />
                )}
              </div>
              <div style={{ fontSize: "11px", color: "var(--text-faint)", marginBottom: "10px" }}>{QRIS_MERCHANT}</div>
            </>
          ) : null}
          <div style={{ fontSize: "10.5px", color: "var(--text-faint)", textTransform: "uppercase", letterSpacing: "0.6px" }}>{paid || confirmed ? 'Total dibayar' : 'Bayar tepat'}</div>
          <div style={{ fontFamily: "'Rajdhani',sans-serif", fontWeight: "700", fontSize: "30px", marginBottom: "12px" }}>{money(b)}</div>
          {!confirmed && !closed && !paid ? (
            <div className="card" style={{ textAlign: "left", fontSize: "11.5px", color: "var(--text-dim)", lineHeight: "1.55", marginBottom: "12px" }}>
              <div>1. Scan QR di atas pakai e-wallet atau m-banking.</div>
              <div>2. Masukkan nominal <b style={{ color: "var(--text)" }}>persis {money(b)}</b>.</div>
              <div>3. Screenshot bukti bayar, tunjukkan ke operator bersama kode booking.</div>
            </div>
          ) : null}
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
