/* Owner settings: the shop's QRIS image. Rendered at the bottom of the mobile
   People page and as the Settings panel of the desktop console, so the two
   views share one implementation. (Name / picture / password: Profile.jsx) */
import { useRef, useState } from 'react';
import { useStore, ownerUploadQris, ownerRemoveQris, QRIS_MERCHANT, api, getToken, ownerSaveShopRules, rupiah, moneyInput } from '../store';

const hint = { fontSize: "10.5px", color: "var(--text-faint)", lineHeight: "1.5" };
const msgStyle = (err) => ({ fontSize: "11px", marginTop: "9px", color: err ? "var(--red)" : "var(--green)" });

export function QrisSettings() {
  const S = useStore();
  const fileRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);

  async function pick(e) {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true); setMsg(null);
    const err = await ownerUploadQris(file);
    setBusy(false);
    setMsg(err ? { err: true, text: err } : { err: false, text: 'QRIS saved — customers see it on the QRIS payment page now.' });
  }
  async function remove() {
    if (!window.confirm('Remove the QRIS image? Customers who pick QRIS will be told to pay at the counter.')) return;
    setBusy(true); setMsg(null);
    const err = await ownerRemoveQris();
    setBusy(false);
    setMsg(err ? { err: true, text: err } : { err: false, text: 'QRIS image removed.' });
  }

  return (
    <div>
      <div style={{ display: "flex", gap: "14px", alignItems: "flex-start", flexWrap: "wrap" }}>
        <div style={{ background: "#fff", borderRadius: "12px", padding: "10px", flexShrink: "0" }}>
          {S.qrisImage ? (
            <img id="owner-qris-preview" src={S.qrisImage} alt={'QRIS ' + QRIS_MERCHANT} style={{ width: "150px", height: "150px", objectFit: "contain", display: "block" }} />
          ) : (
            <div style={{ width: "150px", height: "150px", display: "flex", alignItems: "center", justifyContent: "center", textAlign: "center", color: "#5A6270", fontSize: "11px", padding: "10px" }}>No QRIS uploaded yet</div>
          )}
        </div>
        <div style={{ flex: "1", minWidth: "160px" }}>
          <div style={hint}>Customers who choose QRIS scan this on their payment page and pay the exact amount. Upload a clear screenshot or photo of the shop's static QRIS (PNG, JPG or WebP; big photos are shrunk automatically).</div>
          <input ref={fileRef} id="owner-qris-file" type="file" accept="image/png,image/jpeg,image/webp" onChange={pick} style={{ display: "none" }} />
          <div style={{ display: "flex", gap: "8px", marginTop: "12px", flexWrap: "wrap" }}>
            <span className="btn sm primary" style={{ width: "auto", opacity: busy ? "0.6" : undefined }} onClick={() => { if (!busy) fileRef.current.click(); }}>
              {busy ? 'Saving…' : (S.qrisImage ? 'Replace image' : 'Upload QRIS')}
            </span>
            {S.qrisImage ? <span className="btn sm ghost" style={{ width: "auto" }} onClick={() => { if (!busy) remove(); }}>Remove</span> : null}
          </div>
        </div>
      </div>
      {msg ? <div id="owner-qris-msg" style={msgStyle(msg.err)}>{msg.text}</div> : null}
    </div>
  );
}

/* Danger zone: wipe every transaction (prototype testing). Needs the owner
   password and the word RESET; the server does the actual check. */
export function ResetTransactions() {
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  async function go() {
    if (busy) return;
    setBusy(true); setMsg(null);
    try {
      const r = await api('POST', '/owner/reset-transactions', { confirm, password });
      setMsg({ err: false, text: 'Done — removed ' + r.bookings + ' bookings, ' + r.receipts + ' receipts, ' + r.refunds + ' refunds and ' + r.shifts + ' shift closings. Receipt numbers start again.' });
      setConfirm(''); setPassword(''); setOpen(false);
    } catch (e) { setMsg({ err: true, text: e.message }); }
    setBusy(false);
  }
  return (
    <div id="owner-reset">
      <div style={{ fontSize: "10.5px", color: "var(--text-faint)", lineHeight: "1.5", marginBottom: "10px" }}>
        For testing: deletes every booking, running session, receipt, refund, shift closing, audit entry, live-feed line and notice, and sets member points back to 0.
        Accounts, rooms & rates, snacks, add-ons, rewards, members, feedback and the QRIS image stay. This cannot be undone.
      </div>
      {!open ? (
        <span className="btn sm ghost" id="owner-reset-open" style={{ width: "auto", color: "var(--red)", borderColor: "rgba(255,92,92,0.5)" }} onClick={() => { setOpen(true); setMsg(null); }}>Reset all transactions…</span>
      ) : (
        <div style={{ maxWidth: "360px" }}>
          <label>Type RESET to confirm</label>
          <input id="owner-reset-confirm" type="text" autoComplete="off" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          <label>Your owner password</label>
          <input id="owner-reset-password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          <div style={{ display: "flex", gap: "8px", marginTop: "12px" }}>
            <span className="btn sm" id="owner-reset-go" style={{ width: "auto", background: "var(--red)", color: "#fff", opacity: busy || confirm !== 'RESET' ? "0.5" : undefined }} onClick={go}>{busy ? 'Resetting…' : 'Delete all transactions'}</span>
            <span className="btn sm ghost" style={{ width: "auto" }} onClick={() => setOpen(false)}>Cancel</span>
          </div>
        </div>
      )}
      {msg ? <div id="owner-reset-msg" style={msgStyle(msg.err)}>{msg.text}</div> : null}
    </div>
  );
}

/* Download a full backup file (owner). Automatic daily copies to Google Drive:
   docs/google-drive-backup.md */
export function BackupDownload() {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  async function download() {
    if (busy) return;
    setBusy(true); setMsg(null);
    try {
      const res = await fetch((import.meta.env.VITE_API_URL || '').replace(/\/+$/, '') + '/api/owner/backup', { headers: { Authorization: 'Bearer ' + getToken('owner') } });
      if (!res.ok) throw new Error(((await res.json().catch(() => null)) || {}).error || 'Backup failed (' + res.status + ')');
      const blob = await res.blob();
      const name = ((res.headers.get('content-disposition') || '').match(/filename="([^"]+)"/) || [])[1] || 'rad-backup.json';
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      setMsg({ err: false, text: 'Saved ' + name + ' (' + Math.max(1, Math.round(blob.size / 1024)) + ' KB). Keep it somewhere safe, e.g. Google Drive.' });
    } catch (e) { setMsg({ err: true, text: e.message }); }
    setBusy(false);
  }
  return (
    <div id="owner-backup">
      <div style={{ fontSize: "10.5px", color: "var(--text-faint)", lineHeight: "1.5", marginBottom: "10px" }}>
        One file with everything: bookings, receipts, refunds, shifts, members, stock, prices, settings and the images.
        Passwords are not included. Download one before any reset, and regularly once real customers use the site.
      </div>
      <span className="btn sm primary" id="owner-backup-download" style={{ width: "auto", opacity: busy ? "0.6" : undefined }} onClick={download}>{busy ? 'Preparing…' : 'Download backup'}</span>
      {msg ? <div id="owner-backup-msg" style={msgStyle(msg.err)}>{msg.text}</div> : null}
    </div>
  );
}

/* ---------- Shop hours & money ----------
   Opening hour, last online booking, closing time (02:30 at the latest), the
   no-show release and the starting cash in the drawer. The business day — the
   "today" of revenue, closings and statistics — always rolls over at 03:00. */
const hhmm = (min) => { const h = Math.floor(min / 60) % 24, m = min % 60; return (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m; };

export function ShopRules() {
  const S = useStore();
  const r = S.bookingRules;
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const f = form || {
    openHour: r.openHour, lastStart: hhmm((r.lastStartHour || 24) * 60), close: hhmm(r.closeMin || 1590),
    graceMin: r.graceMin, drawerFloat: String(S.drawerFloat || 0)
  };
  const set = (k, v) => setForm({ ...f, [k]: v });
  /* choices on the business clock: closing every 30 min up to 02:30; bookings on the hour */
  const closeOpts = [];
  for (let m = (+f.openHour + 4) * 60; m <= 26 * 60 + 30; m += 30) closeOpts.push(hhmm(m));
  const lastOpts = [];
  for (let h = +f.openHour; h <= 26; h++) lastOpts.push(hhmm(h * 60));
  async function save() {
    if (busy) return;
    setBusy(true); setMsg(null);
    const out = await ownerSaveShopRules({ ...f, openHour: +f.openHour, graceMin: +f.graceMin, drawerFloat: parseInt(String(f.drawerFloat).replace(/[^0-9]/g, ''), 10) || 0 });
    setBusy(false);
    if (out.error) { setMsg({ err: true, text: out.error }); return; }
    setForm(null);
    setMsg({ err: false, text: out.changed && out.changed.length ? 'Saved — operators get a notice.' : 'Nothing changed.' });
  }
  const sel = { width: "100%" };
  return (
    <div id="owner-shop-rules" style={{ maxWidth: "420px" }}>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "4px 12px" }}>
        <div>
          <label>Opens at</label>
          <select id="rules-open" style={sel} value={f.openHour} onChange={(e) => set('openHour', e.target.value)}>
            {[6, 7, 8, 9, 10, 11, 12, 13, 14].map((h) => <option key={h} value={h}>{hhmm(h * 60)}</option>)}
          </select>
        </div>
        <div>
          <label>Closes at (max 02:30)</label>
          <select id="rules-close" style={sel} value={f.close} onChange={(e) => set('close', e.target.value)}>
            {closeOpts.map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
        </div>
        <div>
          <label>Last online booking starts</label>
          <select id="rules-last" style={sel} value={f.lastStart} onChange={(e) => set('lastStart', e.target.value)}>
            {lastOpts.map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
        </div>
        <div>
          <label>No-show release after (min)</label>
          <input id="rules-grace" type="number" min="1" max="60" value={f.graceMin} onChange={(e) => set('graceMin', e.target.value)} />
        </div>
        <div style={{ gridColumn: "1 / -1" }}>
          <label>Starting cash in the drawer, every shift</label>
          <input id="rules-float" type="text" inputMode="numeric" value={moneyInput(f.drawerFloat)} onChange={(e) => set('drawerFloat', moneyInput(e.target.value))} />
          <div style={{ fontSize: "10px", color: "var(--text-faint)", marginTop: "4px" }}>
            {'Now ' + rupiah(parseInt(String(f.drawerFloat).replace(/[^0-9]/g, ''), 10) || 0) + '. Added to the cash the operator should count at closing.'}
          </div>
        </div>
      </div>
      <div style={{ fontSize: "10.5px", color: "var(--text-faint)", lineHeight: "1.5", margin: "10px 0 12px" }}>
        Times after midnight belong to the same night. The day itself — today’s revenue, closings and statistics — resets at 03:00.
        A booking at 00:00 on Wednesday means the first hour after Wednesday night’s midnight.
      </div>
      <span className="btn sm primary" id="rules-save" style={{ width: "auto", opacity: busy ? "0.6" : undefined }} onClick={save}>{busy ? 'Saving…' : 'Save shop settings'}</span>
      {msg ? <div id="rules-msg" style={msgStyle(msg.err)}>{msg.text}</div> : null}
    </div>
  );
}
