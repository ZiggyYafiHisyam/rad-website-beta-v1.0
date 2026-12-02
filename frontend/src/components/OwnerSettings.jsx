/* Owner settings: the shop's QRIS image. Rendered at the bottom of the mobile
   People page and as the Settings panel of the desktop console, so the two
   views share one implementation. (Name / picture / password: Profile.jsx) */
import { useRef, useState } from 'react';
import { useStore, ownerUploadQris, ownerRemoveQris, QRIS_MERCHANT, api, getToken } from '../store';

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
