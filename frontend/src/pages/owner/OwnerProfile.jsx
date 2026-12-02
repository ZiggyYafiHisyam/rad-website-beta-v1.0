import { showPage, signOut } from '../../store';
import { Page, Phone, OwnerTabs, TodoTrigger } from '../../components/Phone';
import { ProfileEditor } from '../../components/Profile';

/* /owner/profile — the owner's own name, picture and password (phone layout;
   the desktop console shows the same form under My profile) */
export default function OwnerProfile() {
  return (
    <Page id="owner-profile">
      <Phone>
        <div className="phone-content">
          <div className="row" style={{ margin: "6px 0 4px" }}>
            <div className="h-title">My profile</div>
            <TodoTrigger />
          </div>
          <div style={{ fontSize: "10.5px", color: "var(--text-faint)", marginBottom: "18px" }}>
            <span onClick={() => showPage('owner-people')} style={{ cursor: "pointer", color: "var(--blue-bright)" }}>‹ People</span>
            {" · your name, picture and password"}
          </div>
          <div className="card" style={{ padding: "18px", marginBottom: "20px" }}>
            <ProfileEditor role="owner" />
          </div>
          <div className="btn ghost" id="owner-sign-out" style={{ marginBottom: "20px" }} onClick={() => signOut('owner')}>Sign out of the owner console</div>
        </div>
        <OwnerTabs active="people" />
      </Phone>
    </Page>
  );
}
