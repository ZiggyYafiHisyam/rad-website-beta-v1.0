import { useStore } from '../../store';
import { Page } from '../../components/Phone';
import OperatorLayout from '../../components/OperatorNav';
import { OperatorBadge, ProfileEditor } from '../../components/Profile';

/* /admin/profile — the signed-in operator's own name, picture and password */
export default function AdminProfile() {
  const S = useStore();
  return (
    <Page id="admin-profile">
      <OperatorLayout active="admin-profile">
        <div className="desktop-page">
          <div className="topbar">
            <div className="h-title">
              {"RAD PLAYSTATION "}
              <span style={{ color: "var(--text-faint)", fontWeight: "500", fontSize: "12px" }}>/ admin / profile</span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "12px", color: "var(--text-dim)" }}>
              <OperatorBadge />
            </div>
          </div>
          <div className="desktop-body">
            <div className="h-title" style={{ marginBottom: "4px" }}>My profile</div>
            <div style={{ fontSize: "11px", color: "var(--text-faint)", marginBottom: "18px" }}>
              {S.role === 'owner' ? 'You are signed in as the owner — changes here apply to the owner account.' : 'Only you can change these. The owner can still reset your password from Operators.'}
            </div>
            <div className="card" style={{ maxWidth: "520px", padding: "20px" }}>
              <ProfileEditor role={S.role === 'owner' ? 'owner' : 'operator'} />
            </div>
          </div>
        </div>
      </OperatorLayout>
    </Page>
  );
}
