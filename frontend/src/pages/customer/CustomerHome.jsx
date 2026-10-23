import { useStore, custFilter, openRoom, rupiah, custRateFor, SHOP_WA_URL, SHOP_ADDRESS, SHOP_NEWS } from '../../store';
import { Page, Phone, CustomerTabs } from '../../components/Phone';
import { IMG } from '../../assets/images';

/* Card photo per unit; any unit the owner adds later falls back by type */
const PHOTO = { 'billing-private': 'private-room.jpg', 'billing-vip': 'vip-room.jpg', 'billing-lounge': 'lounge-room.jpg' };
const photoFor = (r) => IMG[PHOTO[r.id] || (r.type === 'room' ? 'lounge-room.jpg' : 'tv.png')];

const PILL = {
  available: { cls: 'available', text: 'Available' },
  booked: { cls: 'booked', text: 'Booked' },
  inuse: { cls: 'inuse', text: 'In use' },
  maintenance: { cls: 'off', text: 'Maintenance' }
};
const SHADOW = "0 1px 5px rgba(0,0,0,0.85)";

/* "Max 2 · PS 4, Netflix" -> "Max 2 orang · PS 4, Netflix" */
function amenLine(r) {
  const a = r.amen || '';
  return r.type === 'room' ? a.replace(/^Max (\d+) ·/, 'Max $1 orang ·') : a;
}

function RoomCard({ r, st, shown }) {
  const big = r.type === 'room';
  const status = st.status;
  const ready = status === 'available';
  const p = PILL[status] || PILL.available;
  const note = status === 'inuse' ? 'Sedang dipakai' : (status === 'maintenance' ? 'Sedang perbaikan' : '');
  return (
    <div className="room-card" data-kind={r.type} data-status={status} onClick={() => openRoom(r.id)}
      style={{ gridColumn: big ? "span 2" : undefined, minHeight: big ? "152px" : "140px", position: "relative", padding: "12px", overflow: "hidden", borderRadius: "14px", border: "1px solid var(--border)", backgroundImage: `linear-gradient(175deg, rgba(0,0,0,0.05) 0%, rgba(0,0,0,0.32) 45%, rgba(0,0,0,0.9) 100%), url('${photoFor(r)}')`, backgroundSize: "cover", backgroundPosition: "center", display: shown ? "flex" : "none", flexDirection: "column", justifyContent: "flex-end", cursor: "pointer", opacity: ready ? undefined : "0.8", borderColor: ready ? "rgba(47,143,255,0.5)" : undefined }}>
      <span className={'pill ' + p.cls} style={{ position: "absolute", top: "10px", left: "10px", fontSize: "9px", padding: "3px 7px" }}>{p.text}</span>
      {note ? <span style={{ position: "absolute", top: "12px", right: "10px", fontSize: "9px", color: "rgba(237,241,250,0.8)", textShadow: SHADOW }}>{note}</span> : null}
      <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: "10px", position: "relative", zIndex: "1" }}>
        <div style={{ minWidth: "0" }}>
          <div style={{ fontFamily: "'Rajdhani',sans-serif", fontWeight: "700", fontSize: big ? "19px" : "16px", lineHeight: "1.1", color: "#FFFFFF", textShadow: SHADOW }}>{r.name}</div>
          <div style={{ fontSize: big ? "10px" : "9.5px", color: "rgba(237,241,250,0.86)", marginTop: "2px", textShadow: SHADOW }}>{amenLine(r)}</div>
          {st.next ? <div style={{ fontSize: "9px", color: "var(--amber)", marginTop: "2px", textShadow: SHADOW }}>Dibooking {st.next}</div> : null}
          <div style={{ marginTop: big ? "4px" : "5px" }}>
            <div className="cust-rate" data-room={r.id} style={{ fontSize: "11px", fontWeight: "600", color: "var(--cyan)", whiteSpace: "nowrap", textShadow: SHADOW }}>
              {rupiah(custRateFor(r.id))}
              <span style={{ color: "rgba(237,241,250,0.6)", fontWeight: "400" }}>/jam</span>
            </div>
          </div>
        </div>
        {big && ready ? <span className="btn sm primary" style={{ flexShrink: "0", padding: "5px 11px", fontSize: "10.5px" }}>Booking</span> : null}
      </div>
    </div>
  );
}

export default function CustomerHome() {
  const S = useStore();
  const f = S.custFilterValue;
  const statusOf = (id) => (S.roomStatus && S.roomStatus[id]) || { status: S.roomMaintenance[id] ? 'maintenance' : 'available', next: '' };
  /* same rule the prototype's custFilter() applied to each card */
  const cardShown = (kind, status) => f === 'all' || (f === 'available' && status === 'available') || f === kind;
  const chipStyle = (key) => (key === f
    ? { cursor: "pointer", whiteSpace: "nowrap", color: "#0A0D14", background: "var(--blue-bright)", borderColor: "var(--blue-bright)" }
    : { cursor: "pointer", whiteSpace: "nowrap" });
  const rooms = S.LIVE_ROOMS;
  const count = (st) => rooms.filter((r) => statusOf(r.id).status === st).length;
  const ready = count('available');
  const inUse = count('inuse');
  const bookedToday = rooms.filter((r) => statusOf(r.id).status === 'booked' || statusOf(r.id).next).length;
  const tvs = rooms.filter((r) => r.type !== 'room');
  const bigRooms = rooms.filter((r) => r.type === 'room');
  /* opening hours come from the server's booking rules */
  const open = S.bookingRules.openHour;
  const close = open + S.bookingRules.slotCount;
  /* the shop's clock, not the visitor's phone */
  let hourNow = new Date().getHours();
  try { hourNow = +new Intl.DateTimeFormat('en-GB', { timeZone: S.bookingRules.tz || 'Asia/Jakarta', hour: 'numeric', hourCycle: 'h23' }).format(new Date()); } catch (e) { /* old browser: local time */ }
  const isOpen = hourNow >= open && hourNow < close;
  const pad = (h) => (h % 24 < 10 ? '0' : '') + (h % 24) + '.00';
  const hoursText = 'Setiap hari ' + pad(open) + ' – ' + (close === 24 ? '24.00' : pad(close)) + (SHOP_ADDRESS ? ' · ' + SHOP_ADDRESS : '');
  return (
    <Page id="customer-home">
      <Phone>
        <div className="phone-content">
          <div className="hero" style={{ position: "relative", height: "100px", borderRadius: "16px", overflow: "hidden", margin: "6px 0 12px", display: "flex", alignItems: "center", justifyContent: "center", background: "#000" }}>
            <svg viewBox="0 0 400 190" preserveAspectRatio="none" style={{ position: "absolute", inset: "0", width: "100%", height: "100%" }}>
              <defs>
                <linearGradient id="waveGrad1" x1="0" y1="0" x2="1" y2="0">
                  <stop offset="0%" stopColor="#0B3E8C" />
                  <stop offset="100%" stopColor="#38E8FF" />
                </linearGradient>
                <pattern id="digiGrid" width="22" height="22" patternUnits="userSpaceOnUse">
                  <path d="M22 0H0V22" fill="none" stroke="#2F8FFF" strokeWidth="0.5" />
                </pattern>
                <pattern id="scanLines" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                  <line x1="0" y1="0" x2="0" y2="7" stroke="#38E8FF" strokeWidth="0.6" />
                </pattern>
              </defs>
              <rect width="400" height="190" fill="#000" />
              <rect width="400" height="190" fill="url(#digiGrid)" opacity="0.22" />
              <rect width="400" height="190" fill="url(#scanLines)" opacity="0.06" />
              <path d="M0,150 C60,110 100,180 160,140 C220,100 260,170 320,130 C360,105 380,120 400,110 L400,190 L0,190 Z" fill="url(#waveGrad1)" opacity="0.35" />
              <path d="M0,170 C70,130 120,190 180,155 C240,120 280,185 340,150 C370,132 385,140 400,132 L400,190 L0,190 Z" fill="#2F8FFF" opacity="0.3" />
              <path d="M0,40 C50,10 90,55 150,30 C210,5 250,50 310,25 C350,8 375,20 400,12 L400,0 L0,0 Z" fill="#5FB2FF" opacity="0.2" />
              <path d="M-10,95 C60,70 110,120 170,90 C230,60 270,110 340,80 C365,68 385,78 410,68" stroke="#5FB2FF" strokeWidth="1.5" fill="none" opacity="0.45" />
              <path d="M-10,60 C60,35 110,85 170,55 C230,25 270,75 340,45 C365,33 385,43 410,33" stroke="#38E8FF" strokeWidth="1" fill="none" opacity="0.3" />
              <circle cx="42" cy="28" r="1.6" fill="#38E8FF" opacity="0.8" />
              <circle cx="358" cy="162" r="1.6" fill="#5FB2FF" opacity="0.8" />
              <circle cx="368" cy="34" r="1.2" fill="#38E8FF" opacity="0.6" />
              <circle cx="28" cy="150" r="1.2" fill="#5FB2FF" opacity="0.6" />
              <circle cx="200" cy="18" r="1" fill="#38E8FF" opacity="0.5" />
              <circle cx="90" cy="172" r="1" fill="#5FB2FF" opacity="0.5" />
              <circle cx="320" cy="60" r="1" fill="#38E8FF" opacity="0.4" />
              <path d="M0,4 H400 M0,186 H400" stroke="#2F8FFF" strokeWidth="0.5" opacity="0.25" />
              <path d="M14,14 h14 M14,14 v14" stroke="#38E8FF" strokeWidth="1" opacity="0.5" />
              <path d="M386,176 h-14 M386,176 v-14" stroke="#5FB2FF" strokeWidth="1" opacity="0.5" />
              <ellipse cx="200" cy="70" rx="180" ry="55" fill="#1E6FE0" opacity="0.12" />
            </svg>
            <img src={IMG["logo.png"]} style={{ position: "relative", height: "62px", zIndex: "1", filter: "drop-shadow(0 0 14px rgba(95,178,255,0.7)) drop-shadow(0 0 28px rgba(47,143,255,0.35))" }} />
          </div>
          <div className="card" style={{ padding: "0", overflow: "hidden", marginBottom: "12px" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "8px", padding: "11px 13px", borderBottom: "1px solid var(--border)" }}>
              <span style={{ width: "7px", height: "7px", borderRadius: "50%", background: isOpen ? "var(--green)" : "var(--red)", boxShadow: "0 0 8px " + (isOpen ? "var(--green)" : "var(--red)"), flexShrink: "0" }} />
              <div style={{ flex: "1", minWidth: "0" }}>
                <div style={{ fontSize: "12.5px", fontWeight: "600" }}>{isOpen ? 'Buka sekarang' : 'Tutup · buka ' + pad(open)}</div>
                <div style={{ fontSize: "10px", color: "var(--text-faint)" }}>{hoursText}</div>
              </div>
              <span className={'pill ' + (ready ? 'available' : 'off')} style={{ fontSize: "9px" }}>{ready} siap</span>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr" }}>
              <div style={{ padding: "10px 4px", textAlign: "center", borderRight: "1px solid var(--border)" }}>
                <div style={{ fontFamily: "'Rajdhani',sans-serif", fontWeight: "700", fontSize: "20px", color: "var(--green)", lineHeight: "1" }}>{ready}</div>
                <div style={{ fontSize: "9.5px", color: "var(--text-faint)", marginTop: "3px" }}>Siap dipakai</div>
              </div>
              <div style={{ padding: "10px 4px", textAlign: "center", borderRight: "1px solid var(--border)" }}>
                <div style={{ fontFamily: "'Rajdhani',sans-serif", fontWeight: "700", fontSize: "20px", color: "var(--red)", lineHeight: "1" }}>{inUse}</div>
                <div style={{ fontSize: "9.5px", color: "var(--text-faint)", marginTop: "3px" }}>Dipakai</div>
              </div>
              <div style={{ padding: "10px 4px", textAlign: "center" }}>
                <div style={{ fontFamily: "'Rajdhani',sans-serif", fontWeight: "700", fontSize: "20px", color: "var(--amber)", lineHeight: "1" }}>{bookedToday}</div>
                <div style={{ fontSize: "9.5px", color: "var(--text-faint)", marginTop: "3px" }}>Dibooking</div>
              </div>
            </div>
          </div>
          {SHOP_WA_URL ? (
            <div className="card" style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "14px" }}>
              <img src={IMG["operator.jpg"]} style={{ width: "34px", height: "34px", borderRadius: "50%", objectFit: "cover", border: "1px solid var(--border)", flexShrink: "0" }} />
              <div style={{ flex: "1", minWidth: "0" }}>
                <div style={{ fontSize: "10px", color: "var(--text-faint)" }}>Operator RAD Playstation</div>
                <div style={{ fontSize: "13px", fontWeight: "600" }}>Chat lewat WhatsApp</div>
                <div style={{ fontSize: "9.5px", color: "var(--text-faint)", marginTop: "1px" }}>Tanya jadwal atau titip pesan</div>
              </div>
              <a href={SHOP_WA_URL} target="_blank" rel="noopener noreferrer" style={{ width: "32px", height: "32px", borderRadius: "50%", background: "#25D366", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: "0" }}>
                <svg width="17" height="17" viewBox="0 0 24 24" fill="#0B0B0F">
                  <path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.46 1.32 4.96L2.05 22l5.25-1.38a9.87 9.87 0 004.74 1.21h.01c5.46 0 9.9-4.45 9.9-9.91 0-2.65-1.03-5.14-2.9-7.01A9.82 9.82 0 0012.04 2zm5.8 14.03c-.24.68-1.4 1.3-1.93 1.35-.5.06-1.06.28-3.57-.74-3-1.22-4.94-4.28-5.09-4.48-.15-.2-1.22-1.62-1.22-3.1s.78-2.2 1.06-2.5c.28-.3.6-.36.8-.36h.58c.19 0 .43-.02.66.5.24.55.8 1.9.87 2.03.07.14.11.3.02.49-.09.19-.14.3-.27.46-.14.16-.29.36-.41.48-.14.14-.28.29-.12.56.16.28.71 1.17 1.52 1.9 1.05.94 1.93 1.23 2.2 1.37.28.14.44.12.6-.07.16-.19.68-.78.87-1.05.19-.27.37-.22.62-.13.25.09 1.6.75 1.87.89.28.14.46.2.53.32.07.11.07.65-.17 1.33z" />
                </svg>
              </a>
            </div>
          ) : null}
          <div className="banner" style={{ marginBottom: "10px" }}>Main lebih lama, lebih hemat — Rp 5.000 off tiap jam tambahan (maks. 2 jam)</div>
          {SHOP_NEWS.length ? (
            <>
              <div className="row" style={{ marginBottom: "7px" }}>
                <div className="section-label" style={{ margin: "0" }}>What's new</div>
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "6px", marginBottom: "18px" }}>
                {SHOP_NEWS.map((n, i) => (
                  <span key={i} className="chip" style={i % 2 ? { color: "var(--cyan)", borderColor: "rgba(56,232,255,0.28)" } : { color: "var(--purple)", borderColor: "rgba(139,107,255,0.3)" }}>{n}</span>
                ))}
              </div>
            </>
          ) : null}
          <div className="section-label">Cara booking</div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "7px", marginBottom: "20px" }}>
            <div className="card" style={{ padding: "10px 9px" }}>
              <div style={{ fontFamily: "'Rajdhani',sans-serif", fontWeight: "700", fontSize: "15px", color: "var(--blue-bright)", lineHeight: "1" }}>1</div>
              <div style={{ fontSize: "10.5px", color: "var(--text-dim)", marginTop: "4px", lineHeight: "1.4" }}>Pilih TV atau room, tanggal & jam main</div>
            </div>
            <div className="card" style={{ padding: "10px 9px" }}>
              <div style={{ fontFamily: "'Rajdhani',sans-serif", fontWeight: "700", fontSize: "15px", color: "var(--blue-bright)", lineHeight: "1" }}>2</div>
              <div style={{ fontSize: "10.5px", color: "var(--text-dim)", marginTop: "4px", lineHeight: "1.4" }}>Tambah add-on kalau perlu</div>
            </div>
            <div className="card" style={{ padding: "10px 9px" }}>
              <div style={{ fontFamily: "'Rajdhani',sans-serif", fontWeight: "700", fontSize: "15px", color: "var(--blue-bright)", lineHeight: "1" }}>3</div>
              <div style={{ fontSize: "10.5px", color: "var(--text-dim)", marginTop: "4px", lineHeight: "1.4" }}>Bayar cash atau QRIS, tunjukkan kode ke operator</div>
            </div>
          </div>
          <div className="row" style={{ marginBottom: "9px" }}>
            <div style={{ fontSize: "17px", fontWeight: "700", color: "#FFFFFF" }}>Pilih TV / Room</div>
            <span style={{ fontSize: "9.5px", color: "var(--text-faint)" }}>Tap untuk booking</span>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "6px", marginBottom: "11px" }}>
            <span className="chip cust-filter" data-f="all" onClick={() => custFilter('all')} style={chipStyle('all')}>Semua {rooms.length}</span>
            {" "}
            <span className="chip cust-filter" data-f="available" onClick={() => custFilter('available')} style={chipStyle('available')}>Siap {ready}</span>
            {" "}
            <span className="chip cust-filter" data-f="tv" onClick={() => custFilter('tv')} style={chipStyle('tv')}>TV {tvs.length}</span>
            {" "}
            <span className="chip cust-filter" data-f="room" onClick={() => custFilter('room')} style={chipStyle('room')}>Room {bigRooms.length}</span>
          </div>
          <div id="cust-room-grid" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "9px" }}>
            {tvs.concat(bigRooms).map((r) => {
              const st = statusOf(r.id);
              return <RoomCard key={r.id} r={r} st={st} shown={cardShown(r.type === 'room' ? 'room' : 'tv', st.status)} />;
            })}
          </div>
        </div>
        <CustomerTabs active="customer-home" />
      </Phone>
    </Page>
  );
}
