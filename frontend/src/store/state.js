/* ================= APP STATE =================
   Every variable the prototype kept at the top level of its <script> lives on
   this one object, seeded with exactly the same demo data. Actions mutate it in
   place (as the prototype did) and call notify(), which re-renders whatever is
   on screen — the React stand-in for the prototype's render*() calls. */
import { useSyncExternalStore } from 'react';

const listeners = new Set();
let version = 0;

export function notify() {
  version++;
  listeners.forEach((l) => l());
}

function subscribe(l) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useStore() {
  useSyncExternalStore(subscribe, () => version);
  return S;
}

/* ---------- navigation bridge ----------
   Actions such as "Start shift" jump to another page. The router registers its
   navigate function here so plain store code can do that. */
let navigateFn = null;
export function setNavigator(fn) { navigateFn = fn; }

export const PAGE_URLS = {
  'customer-home':                 '/',
  'customer-table':                '/tv/1',
  'customer-payment-cash':         '/payment/cash/1',
  'customer-payment-qris-pending': '/payment/qris/1',
  'customer-member':               '/member',
  'customer-feedback':             '/feedback',
  'customer-bookings':             '/bookings',
  'customer-bookings-history':     '/bookings/history',
  'admin-login':                   '/admin/login',
  'admin-home':                    '/admin/home',
  'admin-inventory':               '/admin/inventory',
  'admin-closing':                 '/admin/closing',
  'admin-profile':                 '/admin/profile',
  'owner-login':                   '/owner/login',
  'owner-live':                    '/owner/live',
  'owner-revenue':                 '/owner/stats',
  'owner-reports':                 '/owner/reports',
  'owner-history':                 '/owner/history',
  'owner-people':                  '/owner/people',
  'owner-stock':                   '/owner/stock',
  'owner-desktop':                 '/owner/desktop',
  'owner-profile':                 '/owner/profile'
};

export function showPage(id) {
  goTo(PAGE_URLS[id] || '/');
}

export function goTo(url) {
  if (navigateFn) navigateFn(url);
}

export const MEMBER_POINT_CAP = 300;
/* The last five calendar days, newest first — the server sets them on every load */
export const HIST_DATES = [];

export const ADDON_SCOPES = [
  { key: 'all',  label: 'Anywhere' },
  { key: 'ps4',  label: 'PS 4' },
  { key: 'ps5',  label: 'PS 5' },
  { key: 'room', label: 'Room' }
];

export const ROOM_META = {
  'billing-tv1':     { type:'tv',   console:'ps5', amen:'Reguler · PS 5' },
  'billing-tv2':     { type:'tv',   console:'ps5', amen:'Reguler · PS 5' },
  'billing-tv3':     { type:'tv',   console:'ps5', amen:'Reguler · PS 5' },
  'billing-tv4':     { type:'tv',   console:'ps5', amen:'Reguler · PS 5' },
  'billing-tv5':     { type:'tv',   console:'ps4', amen:'Reguler · PS 4' },
  'billing-private': { type:'room', console:'ps4', amen:'Max 2 · PS 4, Netflix' },
  'billing-vip':     { type:'room', console:'ps4', amen:'Max 4 · PS 4, Netflix, Karaoke' },
  'billing-lounge':  { type:'room', console:'ps4', amen:'Max 10 · PS 4, Netflix, Board Game, Meeting Table' }
};

/* Everything the server owns. hydrate() (store/api.js) resets these to the
   values below and then fills in whatever the caller's role is allowed to see. */
export function staffDefaults() {
  return {
    today: '',
    role: null,
    activeOperator: '',
    me: null,                        // { id, role, name, avatar } of whoever is signed in
    operatorNames: [],
    onShift: [],                     // operators on shift now: [{ name, avatar, since }]
    myShift: null,                   // operator only: { onShift, since, closed }
    qrisImage: null,                 // uploaded QRIS ('/api/qris?v=…'), null = none yet
    slotsTaken: {},
    slotsByDate: {},
    bookingDates: [],
    bookingRules: { daysAhead: 7, graceMin: 5, openHour: 10, slotCount: 15, lastStartHour: 24, closeMin: 1590, closeLabel: '02.30', dayStartHour: 3, tz: 'Asia/Jakarta' },
    POINT_BLOCK_PTS: 5,
    POINT_BLOCK_RP: 5000,
    REDEEM_PTS: 50,                  // every 50 points…
    REDEEM_RP: 5000,                 // …take Rp 5.000 off a running bill
    LIVE_ROOMS: [],
    addOns: [],
    rewardCatalog: [],
    roomMaintenance: {},
    roomStatus: {},
    ownerOperators: [],
    snackStock: [],
    billingState: {},
    sessionCharges: {},
    todayBookings: [],
    upcomingBookings: [],
    ownerMembers: [],
    memberRequests: [],
    ownerNotices: [],
    ownerReceipts: [],
    refunds: [],
    ownerShifts: [],
    auditLog: [],
    liveTxns: [],
    liveCollectedToday: 0,
    ownerFeedbacks: [],
    drawerFloat: 0,                  // owner: starting cash in the drawer per shift
    kasbon: [],                      // owner: operator debts from shift gaps
    bookingHistory: [],              // owner: booking slips of the last 45 days, any status
    /* operator: what the drawer / QRIS app should hold at the next closing (server) */
    closeExpect: null
  };
}

export const S = {
  ...staffDefaults(),
  ready: false,          // first snapshot from the server has arrived
  area: null,            // which area ('customer' | 'admin' | 'owner') the shown snapshot belongs to
  serverDown: false,
  pollPaused: false,     // idle 15+ min: live updates paused until someone touches the screen
  demo: false,           // running on the bundled snapshot because no backend answered

  memberSearch: '',

  /* ---- customer TV detail page ---- */
  tvRangeStart: null,
  tvRangeEnd: null,
  custRoomId: 'billing-tv1',
  custDate: '',                    // play date picked on the TV page ('' = today)
  custCaptcha: '',                 // Cloudflare Turnstile token for the booking form
  tvAddonQty: {},
  tvVenue: { name: 'TV 1', type: 'tv', console: 'ps5' },
  tvGalleryIndex: 0,
  tvPaymentMethod: null,
  custIdModeValue: 'guest',
  custMember: null,
  custMemberResult: null,          // null | 'notfound' | 'found'
  custForm: { memberInput: '', name: '', wa: '', note: '' },
  receipt: { addons: '—', member: null },
  booking: null,                   // what the server confirmed, shown on the payment pages
  custFilterValue: 'all',

  /* ---- customer membership page ---- */
  custPtsPhone: '',
  custPtsMember: null,             // result of the last "Cek" — { name, phone, points, ledger… }
  custPtsMsgError: false,
  custPtsMsgChecked: false,
  /* ---- customer "My bookings" (by WhatsApp number) ---- */
  myBookings: { phone: '', active: null, history: null, error: '', busy: false },
  feedbackText: '',
  feedbackSent: false,

  /* ---- operator ---- */
  adminLoginOperator: '',
  opReqStatus: null,

  /* ---- owner desktop console / lists ---- */
  ownerStats: null,                // GET /api/owner/stats — real figures behind Statistics + reports
  ownerStatsAt: 0,
  statMonthIdx: 0,
  statRange: { type:'month' },
  statGrain: 'week',
  statPerfOpen: false,
  rptDate: '',
  histDate: '',
  ownerDeskCurrent: 'overview',

  /* ---- shift closing (what the operator typed) ---- */
  closeCashActual: '',
  closeQrisActual: '',
  closeSnackCount: {},

  /* ---- modals / popups (the prototype toggled their display:none) ---- */
  ui: {
    billing: null,       // start / stop billing
    charge: null,        // add to running session
    pay: null,           // payment at counter (payCtx)
    redeem: null,        // redeem member points (operator)
    order: null,         // counter snack order
    cpay: null,          // counter order payment (cpayCtx)
    todo: false,
    doc: null,           // receipt / summary document
    adminEdit: null,     // edit booking
    audit: null,         // audit log details (entry id)
    statDate: false,     // statistics date picker
    operatorEditor: null,
    memberEditor: null,
    reject: null,
    rateEditor: null,
    refund: null,
    refundDecide: null,
    addonEditor: null,
    snackEditor: null,
    rewardEditor: null
  }
};
