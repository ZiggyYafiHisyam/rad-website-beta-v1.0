import { useEffect, useLayoutEffect } from 'react';
import { Routes, Route, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { setNavigator, startClock, useStore, startPolling, accessFor, hasAccess, PAGE_URLS, trackVisit, setArea, refresh } from './store';
import Modals from './components/Modals';
import { resolveRedirect, areaOf } from './routes';
import { applyViewport } from './viewport';

import CustomerHome from './pages/customer/CustomerHome';
import CustomerTable from './pages/customer/CustomerTable';
import PaymentCash from './pages/customer/PaymentCash';
import PaymentQris from './pages/customer/PaymentQris';
import CustomerMember from './pages/customer/CustomerMember';
import CustomerFeedback from './pages/customer/CustomerFeedback';
import CustomerBookings from './pages/customer/CustomerBookings';
import AdminLogin from './pages/admin/AdminLogin';
import AdminHome from './pages/admin/AdminHome';
import AdminInventory from './pages/admin/AdminInventory';
import AdminClosing from './pages/admin/AdminClosing';
import AdminProfile from './pages/admin/AdminProfile';
import OwnerLogin from './pages/owner/OwnerLogin';
import OwnerLive from './pages/owner/OwnerLive';
import OwnerRevenue from './pages/owner/OwnerRevenue';
import OwnerReports from './pages/owner/OwnerReports';
import OwnerHistory from './pages/owner/OwnerHistory';
import OwnerPeople from './pages/owner/OwnerPeople';
import OwnerStock from './pages/owner/OwnerStock';
import OwnerDesktop from './pages/owner/OwnerDesktop';
import OwnerProfile from './pages/owner/OwnerProfile';

/* Any URL that is not a page (/admin, /owner, unknown or trailing-slash paths)
   is sent where src/routes.js says — the same map the server redirects with. */
function Fallback() {
  const { pathname, search } = useLocation();
  const target = resolveRedirect(pathname);
  return target ? <Navigate to={target + search} replace /> : <CustomerHome />;
}

export default function App() {
  const S = useStore();
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const need = accessFor(pathname);
  const area = areaOf(pathname);
  /* the snapshot on screen belongs to this area's sign-in (see setArea) */
  const areaReady = S.ready && S.area === area;
  const allowed = hasAccess(need);

  useEffect(() => { setNavigator(navigate); }, [navigate]);
  useEffect(() => { startClock(); }, []);
  /* Load the snapshot for this area's sign-in (again whenever the area changes),
     then keep every screen in step with the server */
  useLayoutEffect(() => { setArea(area); }, [area]);
  useEffect(() => { startPolling(); }, []);
  /* Operator and owner pages need a signed-in session of the right role;
     a login page with a session already open goes straight in */
  useEffect(() => {
    if (!areaReady) return;
    if (!allowed) navigate(PAGE_URLS[need === 'owner' ? 'owner-login' : 'admin-login'], { replace: true });
    else if (pathname === '/admin/login' && S.role === 'operator') navigate(PAGE_URLS['admin-home'], { replace: true });
    else if (pathname === '/owner/login' && S.role === 'owner') navigate(PAGE_URLS['owner-revenue'], { replace: true });
  }, [areaReady, allowed, need, pathname, S.role]);
  /* Phones: desktop layout for operator pages / owner console, app layout elsewhere */
  useLayoutEffect(() => { applyViewport(pathname); }, [pathname]);
  /* Every page opens scrolled to the top */
  useEffect(() => { window.scrollTo(0, 0); }, [pathname, search]);
  /* One "VISIT" line in Vercel's Logs per page opened (once signed-in state is known) */
  useEffect(() => { if (areaReady && allowed) trackVisit(pathname); }, [pathname, areaReady, allowed]);

  const noData = S.serverDown && !S.LIVE_ROOMS.length;
  if (noData) {
    return (
      <div className="stage">
        <div style={{ padding: "60px 24px", textAlign: "center", color: "var(--text-dim)", fontSize: "14px" }}>
          <div className="h-title" style={{ marginBottom: "8px" }}>Can’t reach the server</div>
          <div style={{ fontSize: "12px", color: "var(--text-faint)", marginBottom: "18px" }}>The RAD backend isn’t answering. Check that it is running, then try again.</div>
          <div className="btn primary" style={{ display: "inline-block", padding: "10px 22px" }} onClick={refresh}>Try again</div>
        </div>
      </div>
    );
  }
  if (!areaReady) return <div className="stage"><div style={{ padding: "40px 20px", textAlign: "center", color: "var(--text-faint)", fontSize: "13px" }}>Loading…</div></div>;
  if (!allowed) return null;

  return (
    <div className="stage">
      {S.demo ? <div style={{ position: "fixed", bottom: 8, left: "50%", transform: "translateX(-50%)", zIndex: 999, background: "var(--surface-2, #222)", color: "var(--text-dim)", border: "1px solid var(--border, #333)", borderRadius: 999, fontSize: "11px", padding: "4px 12px", pointerEvents: "none" }}>Demo preview · no backend connected</div> : null}
      {S.pollPaused ? <div id="poll-paused" style={{ position: "fixed", top: 8, left: "50%", transform: "translateX(-50%)", zIndex: 998, background: "var(--surface-2, #222)", color: "var(--text-dim)", border: "1px solid var(--border, #333)", borderRadius: 999, fontSize: "11px", padding: "4px 12px", cursor: "pointer" }}>Live updates paused · tap anywhere to refresh</div> : null}
      {S.serverDown ? <div style={{ position: "fixed", top: 0, left: 0, right: 0, zIndex: 999, background: "var(--red)", color: "#fff", textAlign: "center", fontSize: "12px", padding: "6px" }}>Can’t reach the server — retrying…</div> : null}
      <Routes>
        <Route path="/" element={<CustomerHome />} />
        <Route path="/tv" element={<CustomerTable />} />
        <Route path="/tv/:id" element={<CustomerTable />} />
        <Route path="/payment/cash" element={<PaymentCash />} />
        <Route path="/payment/cash/:id" element={<PaymentCash />} />
        <Route path="/payment/qris" element={<PaymentQris />} />
        <Route path="/payment/qris/:id" element={<PaymentQris />} />
        <Route path="/member" element={<CustomerMember />} />
        <Route path="/feedback" element={<CustomerFeedback />} />
        <Route path="/bookings" element={<CustomerBookings view="active" />} />
        <Route path="/bookings/history" element={<CustomerBookings view="history" />} />
        <Route path="/admin/login" element={<AdminLogin />} />
        <Route path="/admin/home" element={<AdminHome />} />
        <Route path="/admin/inventory" element={<AdminInventory />} />
        <Route path="/admin/closing" element={<AdminClosing />} />
        <Route path="/admin/profile" element={<AdminProfile />} />
        <Route path="/owner/login" element={<OwnerLogin />} />
        <Route path="/owner/live" element={<OwnerLive />} />
        <Route path="/owner/stats" element={<OwnerRevenue />} />
        <Route path="/owner/reports" element={<OwnerReports />} />
        <Route path="/owner/history" element={<OwnerHistory />} />
        <Route path="/owner/people" element={<OwnerPeople />} />
        <Route path="/owner/stock" element={<OwnerStock />} />
        <Route path="/owner/desktop" element={<OwnerDesktop />} />
        <Route path="/owner/profile" element={<OwnerProfile />} />
        <Route path="*" element={<Fallback />} />
      </Routes>
      <Modals />
    </div>
  );
}
