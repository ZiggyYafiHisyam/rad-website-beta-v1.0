/* "My profile" for operators and the owner: name (also the sign-in name),
   picture and password. ProfileEditor is the shared form; Avatar / ProfileChip /
   OperatorBadge show the signed-in person's picture around the app. */
import { useRef, useState } from 'react';
import {
  useStore, showPage, ownerGo, myName, myAvatar, myRename, myUploadAvatar, myRemoveAvatar, myChangePassword
} from '../store';
import { IMG } from '../assets/images';

const hint = { fontSize: "10.5px", color: "var(--text-faint)", lineHeight: "1.5" };
const msgStyle = (err) => ({ fontSize: "11px", marginTop: "9px", color: err ? "var(--red)" : "var(--green)" });

/* The signed-in person's picture; without one, operators keep the stock photo
   and the owner gets their initial */
export function Avatar({ size = 26, fallback = 'initial' }) {
  useStore();
  const src = myAvatar() || (fallback === 'operator' ? IMG['operator.jpg'] : null);
  const box = { width: size + "px", height: size + "px", borderRadius: "50%", border: "1px solid var(--border)", flexShrink: "0" };
  if (src) return <img className="my-avatar" src={src} alt="" style={{ ...box, objectFit: "cover", display: "block" }} />;
  return (
    <span className="my-avatar" style={{ ...box, background: "var(--surface-2)", display: "flex", alignItems: "center", justifyContent: "center", fontFamily: "'Rajdhani',sans-serif", fontWeight: "700", fontSize: Math.round(size * 0.46) + "px", color: "var(--blue-bright)" }}>
      {(myName() || '?').charAt(0).toUpperCase()}
    </span>
  );
}

/* Owner headers: the avatar next to "To-do list", opens My profile */
export function ProfileChip() {
  return (
    <span className="profile-chip" title="My profile" onClick={() => ownerGo('profile')} style={{ cursor: "pointer", display: "flex" }}>
      <Avatar size={28} />
    </span>
  );
}

/* Operator topbars: picture + name + "on duty", opens My profile */
export function OperatorBadge() {
  const S = useStore();
  return (
    <span className="operator-badge" title="My profile" onClick={() => showPage('admin-profile')} style={{ display: "flex", alignItems: "center", gap: "6px", cursor: "pointer" }}>
      <Avatar size={22} fallback="operator" />
      <span className="admin-operator-name">{S.activeOperator}</span>
      {" on duty"}
    </span>
  );
}

function Section({ title, children, last }) {
  return (
    <div style={{ borderBottom: last ? "none" : "1px solid var(--border)", paddingBottom: last ? "0" : "18px", marginBottom: last ? "0" : "18px" }}>
      <div className="h-title" style={{ fontSize: "14px", marginBottom: "10px" }}>{title}</div>
      {children}
    </div>
  );
}

function PictureForm({ fallback }) {
  useStore();
  const fileRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const has = !!myAvatar();
  async function pick(e) {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true); setMsg(null);
    const err = await myUploadAvatar(file);
    setBusy(false);
    setMsg(err ? { err: true, text: err } : { err: false, text: 'Picture saved.' });
  }
  async function remove() {
    setBusy(true); setMsg(null);
    const err = await myRemoveAvatar();
    setBusy(false);
    setMsg(err ? { err: true, text: err } : { err: false, text: 'Picture removed.' });
  }
  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", gap: "16px", flexWrap: "wrap" }}>
        <Avatar size={84} fallback={fallback} />
        <div style={{ flex: "1", minWidth: "150px" }}>
          <div style={hint}>A square photo works best — it's cropped to a circle. JPG, PNG or WebP.</div>
          <input ref={fileRef} id="profile-avatar-file" type="file" accept="image/png,image/jpeg,image/webp" onChange={pick} style={{ display: "none" }} />
          <div style={{ display: "flex", gap: "8px", marginTop: "10px", flexWrap: "wrap" }}>
            <span className="btn sm primary" style={{ width: "auto", opacity: busy ? "0.6" : undefined }} onClick={() => { if (!busy) fileRef.current.click(); }}>
              {busy ? 'Saving…' : (has ? 'Change picture' : 'Upload picture')}
            </span>
            {has ? <span className="btn sm ghost" style={{ width: "auto" }} onClick={() => { if (!busy) remove(); }}>Remove</span> : null}
          </div>
        </div>
      </div>
      {msg ? <div id="profile-avatar-msg" style={msgStyle(msg.err)}>{msg.text}</div> : null}
    </div>
  );
}

function NameForm({ role }) {
  const current = myName();
  const [name, setName] = useState(current);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  async function save() {
    if (busy) return;
    setBusy(true); setMsg(null);
    const err = await myRename(name);
    setBusy(false);
    setMsg(err ? { err: true, text: err } : { err: false, text: 'Name saved. Sign in with “' + name.trim().replace(/\s+/g, ' ') + '” from now on.' });
  }
  return (
    <div style={{ maxWidth: "360px" }}>
      <div style={{ ...hint, marginBottom: "10px" }}>
        {role === 'owner'
          ? 'Shown on the owner console. It is also the username you type to sign in.'
          : 'Shown on the admin console, receipts and the audit log from now on (older records keep the old name). It is also the name you pick to sign in.'}
      </div>
      <label>Name</label>
      <input id="profile-name" type="text" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') save(); }} />
      <span className="btn sm primary" style={{ width: "auto", marginTop: "12px", display: "inline-block", opacity: busy || name.trim() === current ? "0.6" : undefined }} onClick={save}>{busy ? 'Saving…' : 'Save name'}</span>
      {msg ? <div id="profile-name-msg" style={msgStyle(msg.err)}>{msg.text}</div> : null}
    </div>
  );
}

function PasswordForm() {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  async function save() {
    if (busy) return;
    setBusy(true); setMsg(null);
    const err = await myChangePassword(current, next, confirm);
    setBusy(false);
    if (err) { setMsg({ err: true, text: err }); return; }
    setCurrent(''); setNext(''); setConfirm('');
    setMsg({ err: false, text: 'Password changed. Use the new one next time you sign in.' });
  }
  const onKey = (e) => { if (e.key === 'Enter') save(); };
  return (
    <div style={{ maxWidth: "360px" }}>
      <label>Current password</label>
      <input id="profile-pw-current" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} onKeyDown={onKey} />
      <label>New password</label>
      <input id="profile-pw-next" type="password" autoComplete="new-password" placeholder="at least 4 characters" value={next} onChange={(e) => setNext(e.target.value)} onKeyDown={onKey} />
      <label>Repeat new password</label>
      <input id="profile-pw-confirm" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} onKeyDown={onKey} />
      <span className="btn sm primary" style={{ width: "auto", marginTop: "12px", display: "inline-block", opacity: busy ? "0.6" : undefined }} onClick={save}>{busy ? 'Saving…' : 'Change password'}</span>
      {msg ? <div id="profile-pw-msg" style={msgStyle(msg.err)}>{msg.text}</div> : null}
    </div>
  );
}

/* The whole form. key={me.id} upstream resets it if a different person signs in. */
export function ProfileEditor({ role }) {
  const S = useStore();
  if (!S.me) return null;
  return (
    <div id="profile-editor" key={S.me.id}>
      <Section title="Picture"><PictureForm fallback={role === 'owner' ? 'initial' : 'operator'} /></Section>
      <Section title="Name"><NameForm role={role} /></Section>
      <Section title="Password" last><PasswordForm /></Section>
    </div>
  );
}
