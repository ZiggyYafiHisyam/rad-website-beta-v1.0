/* The operator console's navbar, in the owner desktop console's style: icon
   items, and the signed-in operator with "End shift" at the bottom. The login
   page has no navbar (there is nothing to navigate to before a shift starts). */
import { useState } from 'react';
import { useStore, showPage, endShift, refresh } from '../store';
import { Avatar } from './Profile';

const ICONS = {
  'admin-home': (<><rect x="3" y="3" width="7" height="9" rx="1.5" /><rect x="14" y="3" width="7" height="5" rx="1.5" /><rect x="14" y="12" width="7" height="9" rx="1.5" /><rect x="3" y="16" width="7" height="5" rx="1.5" /></>),
  'admin-inventory': (<><path d="M21 16V8a2 2 0 00-1-1.7l-7-4a2 2 0 00-2 0l-7 4A2 2 0 003 8v8a2 2 0 001 1.7l7 4a2 2 0 002 0l7-4A2 2 0 0021 16z" /><path d="M3.3 7L12 12l8.7-5" /><path d="M12 22V12" /></>),
  'admin-closing': (<><rect x="2" y="6" width="20" height="13" rx="2" /><circle cx="12" cy="12.5" r="2.6" /><path d="M6 9.5h.01M18 15.5h.01" /></>),
  'admin-profile': (<><circle cx="12" cy="8" r="4" /><path d="M4 21c0-4 3.6-6.5 8-6.5s8 2.5 8 6.5" /></>)
};
const GROUPS = [
  { label: 'Shift', items: [['admin-home', 'Dashboard'], ['admin-inventory', 'Inventory'], ['admin-closing', 'Closing']] },
  { label: 'Account', items: [['admin-profile', 'My profile']] }
];

const overlay = { display: "flex", position: "fixed", inset: "0", background: "rgba(0,0,0,0.7)", zIndex: "90", alignItems: "center", justifyContent: "center", padding: "24px" };

/* "End shift": warns when the drawer has not been closed during this shift */
export function EndShiftModal({ onClose }) {
  const S = useStore();
  const closed = S.myShift && S.myShift.closed;
  const go = (page) => { onClose(); showPage(page); };
  return (
    <div id="end-shift-modal" style={overlay} onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} style={{ width: "380px", background: "var(--bg-panel)", border: "1px solid var(--border)", borderRadius: "16px", padding: "22px" }}>
        <div className="h-title" style={{ fontSize: "16px", marginBottom: "6px" }}>{closed ? 'End your shift?' : 'Close the drawer first'}</div>
        <div style={{ fontSize: "12px", color: "var(--text-dim)", lineHeight: "1.55", marginBottom: "18px" }}>
          {closed
            ? 'You closed the drawer for this shift. Ending the shift signs you out, and customers stop seeing you as the operator on duty.'
            : 'You haven’t done the shift closing yet. Count the cash and QRIS on the Closing page before you sign out, so the owner gets your shift summary.'}
        </div>
        {closed ? (
          <>
            <div className="btn primary" id="end-shift-confirm" onClick={() => { onClose(); endShift(); }}>End shift and sign out</div>
            <div className="btn ghost" style={{ marginTop: "8px" }} onClick={onClose}>Stay on shift</div>
          </>
        ) : (
          <>
            <div className="btn primary" id="end-shift-closing" onClick={() => go('admin-closing')}>Go to Closing</div>
            <div className="btn ghost" id="end-shift-anyway" style={{ marginTop: "8px", color: "var(--red)" }} onClick={() => { onClose(); endShift(); }}>End shift without closing</div>
            <div className="btn ghost" style={{ marginTop: "8px" }} onClick={onClose}>Cancel</div>
          </>
        )}
      </div>
    </div>
  );
}

/* The End shift button: also used in the dashboard's top bar */
export function EndShiftButton({ className = 'btn sm ghost', style }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <span className={className + ' end-shift-btn'} style={style} onClick={() => { setOpen(true); refresh(); }}>End shift</span>
      {open ? <EndShiftModal onClose={() => setOpen(false)} /> : null}
    </>
  );
}

export default function OperatorLayout({ active, children }) {
  const S = useStore();
  const shift = S.myShift;
  return (
    <div className="admin-shell">
      <nav className="od-rail op-rail">
        <div className="od-brand">
          <span className="dot" />
          {" "}
          <span>
            <b>RAD</b>
            <span style={{ display: "block", marginTop: "1px" }}>OPERATOR CONSOLE</span>
          </span>
        </div>
        {GROUPS.map((g) => (
          <div key={g.label}>
            <div className="od-group">{g.label}</div>
            {g.items.map(([id, label]) => (
              <button key={id} className={'od-nav-item' + (id === active ? ' active' : '')} id={'nav-' + id} onClick={() => showPage(id)}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{ICONS[id]}</svg>
                {label}
              </button>
            ))}
          </div>
        ))}
        <div style={{ marginTop: "auto", padding: "12px 6px 0", borderTop: "1px solid var(--border)" }}>
          <div id="op-me" title="My profile" onClick={() => showPage('admin-profile')} style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "11px", color: "var(--text-dim)", padding: "4px 4px 10px", cursor: "pointer" }}>
            <Avatar size={26} fallback="operator" />
            <span style={{ minWidth: "0" }}>
              {S.activeOperator}
              <span style={{ display: "block", fontSize: "9.5px", color: shift && shift.closed ? "var(--green)" : "var(--text-faint)" }}>
                {shift && shift.onShift ? 'On shift since ' + shift.since + (shift.closed ? ' · drawer closed' : '') : 'Operator'}
              </span>
            </span>
          </div>
          <EndShiftButton style={{ width: "100%", fontSize: "11px", display: "block", textAlign: "center" }} />
        </div>
      </nav>
      <div className="admin-main">{children}</div>
    </div>
  );
}
