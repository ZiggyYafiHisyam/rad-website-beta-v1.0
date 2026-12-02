import { useState } from 'react';
import { ownerSignIn, showPage } from '../../store';
import { Page, Phone } from '../../components/Phone';

export default function OwnerLogin() {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const submit = (page) => ownerSignIn(username, password, page);
  return (
    <Page id="owner-login">
      <Phone>
        <div className="phone-content">
          <div style={{ height: "100%", display: "flex", flexDirection: "column", justifyContent: "center", padding: "0 4px" }}>
            <div style={{ textAlign: "center", marginBottom: "26px" }}>
              <div className="h-title" style={{ fontSize: "20px", letterSpacing: "1px" }}>RAD PLAYSTATION</div>
              <div style={{ display: "inline-block", fontSize: "10.5px", letterSpacing: "1.5px", color: "var(--purple)", border: "1px solid rgba(139,107,255,0.55)", borderRadius: "999px", padding: "3px 10px", marginTop: "8px" }}>OWNER CONSOLE</div>
              <div style={{ fontSize: "11.5px", color: "var(--text-faint)", marginTop: "8px" }}>Sign in with your owner name</div>
            </div>
            <label>Owner name</label>
            <input type="text" id="owner-login-username" placeholder="owner name" autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} />
            <label>Password</label>
            <input type="password" id="owner-login-password" placeholder="••••••••" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') submit('owner-revenue'); }} />
            <div className="btn primary" style={{ marginTop: "20px" }} onClick={() => submit('owner-revenue')}>Sign in</div>
            <div className="btn ghost" style={{ marginTop: "8px", fontSize: "12px" }} onClick={() => submit('owner-desktop')}>Open desktop console</div>
            <div style={{ fontSize: "10.5px", color: "var(--text-faint)", marginTop: "12px", textAlign: "center" }}>Owner access only · separate from the operator console</div>
            <div style={{ fontSize: "10.5px", color: "var(--text-faint)", marginTop: "14px", textAlign: "center", borderTop: "1px solid var(--border)", paddingTop: "12px" }}>
              {"Operator? "}<span id="to-admin-login" style={{ color: "var(--blue-bright)", cursor: "pointer" }} onClick={() => showPage('admin-login')}>Start a shift on the operator console</span>
            </div>
          </div>
        </div>
      </Phone>
    </Page>
  );
}
