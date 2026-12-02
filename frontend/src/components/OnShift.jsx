/* Who is on shift right now (server: services/shift.js). Shown to customers on
   the home page and to the owner on Live / the desktop Overview. */
import { useStore, SHOP_WA_URL } from '../store';
import { IMG } from '../assets/images';

function Face({ op, size }) {
  return <img src={op && op.avatar ? op.avatar : IMG['operator.jpg']} alt="" style={{ width: size + "px", height: size + "px", borderRadius: "50%", objectFit: "cover", border: "1px solid var(--border)", flexShrink: "0", display: "block" }} />;
}

const names = (list) => list.map((o) => o.name).join(' & ');

/* Customer home: the operator on duty, plus the WhatsApp button when the shop set one */
export function OnShiftCustomer() {
  const S = useStore();
  const list = S.onShift || [];
  const first = list[0];
  return (
    <div className="card" id="cust-on-shift" style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "14px" }}>
      <div style={{ display: "flex", flexShrink: "0" }}>
        {list.length ? list.slice(0, 3).map((o, i) => <span key={o.name} style={{ marginLeft: i ? "-10px" : "0" }}><Face op={o} size={34} /></span>) : <Face op={null} size={34} />}
      </div>
      <div style={{ flex: "1", minWidth: "0" }}>
        <div style={{ fontSize: "10px", color: "var(--text-faint)", display: "flex", alignItems: "center", gap: "5px" }}>
          <span style={{ width: "6px", height: "6px", borderRadius: "50%", background: list.length ? "var(--green)" : "var(--text-faint)" }} />
          {list.length ? 'Operator jaga sekarang' : 'Operator RAD Playstation'}
        </div>
        <div style={{ fontSize: "13px", fontWeight: "600" }}>{list.length ? names(list) : 'Belum ada operator jaga'}</div>
        <div style={{ fontSize: "9.5px", color: "var(--text-faint)", marginTop: "1px" }}>
          {first ? 'Jaga sejak ' + first.since.replace(':', '.') + (SHOP_WA_URL ? ' · tanya jadwal lewat WhatsApp' : '') : (SHOP_WA_URL ? 'Tanya jadwal atau titip pesan lewat WhatsApp' : 'Booking online tetap bisa kapan saja')}
        </div>
      </div>
      {SHOP_WA_URL ? (
        <a href={SHOP_WA_URL} target="_blank" rel="noopener noreferrer" style={{ width: "32px", height: "32px", borderRadius: "50%", background: "#25D366", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: "0" }}>
          <svg width="17" height="17" viewBox="0 0 24 24" fill="#0B0B0F">
            <path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.46 1.32 4.96L2.05 22l5.25-1.38a9.87 9.87 0 004.74 1.21h.01c5.46 0 9.9-4.45 9.9-9.91 0-2.65-1.03-5.14-2.9-7.01A9.82 9.82 0 0012.04 2zm5.8 14.03c-.24.68-1.4 1.3-1.93 1.35-.5.06-1.06.28-3.57-.74-3-1.22-4.94-4.28-5.09-4.48-.15-.2-1.22-1.62-1.22-3.1s.78-2.2 1.06-2.5c.28-.3.6-.36.8-.36h.58c.19 0 .43-.02.66.5.24.55.8 1.9.87 2.03.07.14.11.3.02.49-.09.19-.14.3-.27.46-.14.16-.29.36-.41.48-.14.14-.28.29-.12.56.16.28.71 1.17 1.52 1.9 1.05.94 1.93 1.23 2.2 1.37.28.14.44.12.6-.07.16-.19.68-.78.87-1.05.19-.27.37-.22.62-.13.25.09 1.6.75 1.87.89.28.14.46.2.53.32.07.11.07.65-.17 1.33z" />
          </svg>
        </a>
      ) : null}
    </div>
  );
}

/* Owner Live / desktop Overview: everyone on shift, with when they started */
export function OnShiftOwner() {
  const S = useStore();
  const list = S.onShift || [];
  return (
    <div className="card" id="owner-on-shift" style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "12px", padding: "11px 13px" }}>
      <span style={{ fontSize: "10px", color: "var(--text-faint)", textTransform: "uppercase", letterSpacing: "0.5px", flexShrink: "0" }}>On shift</span>
      {list.length ? (
        <div style={{ display: "flex", flexWrap: "wrap", gap: "10px", flex: "1", minWidth: "0" }}>
          {list.map((o) => (
            <span key={o.name} style={{ display: "flex", alignItems: "center", gap: "7px" }}>
              <Face op={o} size={24} />
              <span style={{ fontSize: "12.5px", fontWeight: "600" }}>{o.name}</span>
              <span style={{ fontSize: "10.5px", color: "var(--text-faint)" }}>{'since ' + o.since}</span>
            </span>
          ))}
        </div>
      ) : <span style={{ fontSize: "12px", color: "var(--text-dim)" }}>Nobody — no operator has started a shift</span>}
    </div>
  );
}
