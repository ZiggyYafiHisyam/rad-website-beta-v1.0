import { useState } from 'react';
import { useStore, adminSignIn, notify, showPage } from '../../store';
import { Page } from '../../components/Phone';

export default function AdminLogin() {
  const S = useStore();
  const [password, setPassword] = useState('');
  const names = S.operatorNames;
  return (
    <Page id="admin-login">
        <div className="desktop-page" style={{ display: "flex", alignItems: "center", justifyContent: "center", minHeight: "100vh", background: "radial-gradient(ellipse 900px 500px at 50% 30%, #0E1A2E 0%, var(--bg) 60%)" }}>
          <div style={{ width: "380px", background: "var(--bg-panel)", border: "1px solid var(--border)", borderRadius: "14px", padding: "30px" }}>
            <div style={{ textAlign: "center", marginBottom: "22px" }}>
              <div className="h-title" style={{ fontSize: "18px", letterSpacing: "1px" }}>RAD PLAYSTATION</div>
              <div style={{ display: "inline-block", fontSize: "10.5px", letterSpacing: "1.5px", color: "var(--blue-bright)", border: "1px solid var(--blue)", borderRadius: "999px", padding: "3px 10px", marginTop: "8px" }}>OPERATOR CONSOLE</div>
              <div style={{ fontSize: "11.5px", color: "var(--text-faint)", marginTop: "8px" }}>Pick your name and start your shift</div>
            </div>
            <label>Operator</label>
            <select id="admin-login-operator" value={S.adminLoginOperator || names[0] || ''} onChange={(e) => { S.adminLoginOperator = e.target.value; notify(); }}>
              {names.map((n) => <option key={n}>{n}</option>)}
            </select>
            <label>Password</label>
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') adminSignIn(password); }} />
            <div className="btn primary" style={{ marginTop: "18px" }} onClick={() => adminSignIn(password)}>Start shift</div>
            <div style={{ fontSize: "10.5px", color: "var(--text-faint)", marginTop: "10px", textAlign: "center" }}>Customers will see you as the operator on duty</div>
            <div style={{ fontSize: "10.5px", color: "var(--text-faint)", marginTop: "14px", textAlign: "center", borderTop: "1px solid var(--border)", paddingTop: "12px" }}>
              {"Owner? "}<span id="to-owner-login" style={{ color: "var(--purple)", cursor: "pointer" }} onClick={() => showPage('owner-login')}>Sign in to the owner console</span>
            </div>
          </div>
        </div>
    </Page>
  );
}
