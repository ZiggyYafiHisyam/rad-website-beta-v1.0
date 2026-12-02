/* Owner settings: the shop's QRIS image. Rendered at the bottom of the mobile
   People page and as the Settings panel of the desktop console, so the two
   views share one implementation. (Name / picture / password: Profile.jsx) */
import { useRef, useState } from 'react';
import { useStore, ownerUploadQris, ownerRemoveQris, QRIS_MERCHANT } from '../store';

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
