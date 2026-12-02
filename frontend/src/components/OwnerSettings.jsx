/* Owner settings: the shop's QRIS image and the owner's own password.
   Rendered at the bottom of the mobile People page and as the Settings panel
   of the desktop console, so the two views share one implementation. */
import { useRef, useState } from 'react';
import { useStore, ownerUploadQris, ownerRemoveQris, ownerChangePassword, QRIS_MERCHANT } from '../store';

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

export function PasswordSettings() {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);

  async function save() {
    if (busy) return;
    setBusy(true); setMsg(null);
    const err = await ownerChangePassword(current, next, confirm);
    setBusy(false);
    if (err) { setMsg({ err: true, text: err }); return; }
    setCurrent(''); setNext(''); setConfirm('');
    setMsg({ err: false, text: 'Password changed. Use the new one next time you sign in.' });
  }
  const onKey = (e) => { if (e.key === 'Enter') save(); };

  return (
    <div style={{ maxWidth: "360px" }}>
      <div style={{ ...hint, marginBottom: "12px" }}>Your own sign-in for the owner pages. Operator passwords are changed under Operators.</div>
      <label>Current password</label>
      <input id="owner-pw-current" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} onKeyDown={onKey} />
      <label>New password</label>
      <input id="owner-pw-next" type="password" autoComplete="new-password" placeholder="at least 4 characters" value={next} onChange={(e) => setNext(e.target.value)} onKeyDown={onKey} />
      <label>Repeat new password</label>
      <input id="owner-pw-confirm" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} onKeyDown={onKey} />
      <span className="btn sm primary" style={{ width: "auto", marginTop: "12px", display: "inline-block", opacity: busy ? "0.6" : undefined }} onClick={save}>{busy ? 'Saving…' : 'Change password'}</span>
      {msg ? <div id="owner-pw-msg" style={msgStyle(msg.err)}>{msg.text}</div> : null}
    </div>
  );
}
