/* ================= BACKEND CLIENT =================
   Every server call goes through api(). The server answers writes with
   { data, state }: `data` is the operation's result, `state` the caller's
   fresh snapshot, which hydrate() pours into the same S object the pages
   already read — so screens redraw exactly as before, just from real data. */
import { S, HIST_DATES, PAGE_URLS, notify, goTo, staffDefaults } from './state';
import demoData from '../demo/snapshot.json';

/* Same origin: on Vercel the API is a function under /api on the site's own
   domain, and locally Vite proxies /api. VITE_API_URL only for an API elsewhere. */
const API = (import.meta.env.VITE_API_URL || '').replace(/\/+$/, '');

/* Demo fallback (bundled snapshot when no backend answers) is OFF unless the
   build sets VITE_DEMO_FALLBACK=true — e.g. a design preview. A real deploy
   with the API down shows "Can't reach the server", never fake data. */
export const DEMO_ALLOWED = import.meta.env.VITE_DEMO_FALLBACK === 'true';
const DOWN_MSG = 'Can’t reach the server — check the connection and try again.';

/* ---------- sessions, one per area ----------
   The operator console (/admin) and the owner pages (/owner) keep separate
   sign-ins, so signing in on one never replaces the other on a shared device.
   Customer pages send no sign-in at all.
   Operator: remembered on the device (a closed browser keeps the open shift;
   only End shift, after closing the drawer, signs out).
   Owner: kept for this browser tab only — closing the tab or browser signs
   out, and opening an /owner link always asks for the password. */
const ROLE_OF_AREA = { admin: 'operator', owner: 'owner', customer: null };
let area = null;                 // 'customer' | 'admin' | 'owner' — set by App from the URL
const memory = {};               // fallback when localStorage is blocked (private mode)
const tokenKey = (role) => 'rad.token.' + role;
const userKey = (role) => 'rad.user.' + role;

const storageFor = (k) => (k.indexOf('.owner') !== -1 ? window.sessionStorage : window.localStorage);
function store(k, v) {
  try { const st = storageFor(k); if (v === null) st.removeItem(k); else st.setItem(k, v); } catch (e) { /* private mode */ }
  if (v === null) delete memory[k]; else memory[k] = v;
}
function read(k) {
  try { const v = storageFor(k).getItem(k); if (v !== null) return v; } catch (e) { /* private mode */ }
  return memory[k] === undefined ? null : memory[k];
}
/* drop any owner sign-in an older version saved on the device itself */
try { localStorage.removeItem('rad.token.owner'); localStorage.removeItem('rad.user.owner'); } catch (e) { /* private mode */ }

/* One-off: a sign-in saved before areas were split moves to its own role */
(function migrateOldSession() {
  const t = read('rad.token'), u = read('rad.user');
  if (!t) return;
  try {
    const user = JSON.parse(u);
    if (user && user.role === 'operator') {   // an old owner sign-in is simply dropped
      store(tokenKey(user.role), t); store(userKey(user.role), u);
    }
  } catch (e) { /* unreadable: drop it */ }
  store('rad.token', null); store('rad.user', null);
})();

export const areaRole = () => ROLE_OF_AREA[area] || null;

export function getToken(role = areaRole()) {
  return role ? read(tokenKey(role)) : null;
}
function setSession(role, token, user) {
  store(tokenKey(role), token || null);
  store(userKey(role), token ? JSON.stringify(user) : null);
}
export function currentUser(role = areaRole()) {
  try { return role ? JSON.parse(read(userKey(role))) : null; } catch (e) { return null; }
}

/* ---------- demo mode ----------
   With no backend behind the site (a Vercel preview, say) the app runs on a
   bundled snapshot of the seeded database so every page and route can still be
   browsed. Reads and sign-in work; writes are refused with a clear message.
   As soon as a real backend answers, none of this is used. */
function demoState() {
  const u = currentUser();
  if (u && u.role === 'owner') return demoData.owner;
  if (u && u.role === 'operator' && demoData.operators[u.name]) return demoData.operators[u.name].state;
  return demoData.public;
}
function enterDemo() {
  if (!S.demo) { S.demo = true; S.serverDown = false; }
  hydrate(demoState());
}
function demoLogin(role, name) {
  if (role === 'owner') return demoData.ownerUser;
  const hit = Object.keys(demoData.operators).find((n) => n.toLowerCase() === String(name).toLowerCase());
  if (!hit) throw new Error('Wrong name or password');
  return demoData.operators[hit].user;
}
const DEMO_WRITE_MSG = 'Demo preview — no backend is connected, so changes are not saved.';

/* ---------- transport ---------- */
let issued = 0;    // sequence of requests sent
let applied = 0;   // sequence of the newest snapshot already shown

/* App calls this whenever the URL moves to another area: the screen waits
   (S.area !== area) until a snapshot for the new area's sign-in arrives, and
   any reply still in flight for the old area is ignored. */
export function setArea(next) {
  if (next === area) return;
  area = next;
  applied = issued + 1;
  refresh();
}

function offline(method) {
  if (!DEMO_ALLOWED) {
    if (!S.serverDown) { S.serverDown = true; }
    S.ready = true;
    S.area = area;
    notify();
    if (method === 'GET') return null;
    const err = new Error(DOWN_MSG);
    err.network = true;
    throw err;
  }
  enterDemo();
  if (method === 'GET') return null;
  throw new Error(DEMO_WRITE_MSG);
}

export async function api(method, path, body) {
  if (S.demo) return offline(method);
  const seq = ++issued;
  const reqArea = area;
  const token = getToken();
  let res;
  try {
    res = await fetch(API + '/api' + path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
  } catch (e) {
    return offline(method);
  }
  let json = null;
  try { json = await res.json(); } catch (e) { /* empty body */ }
  /* A page of HTML instead of JSON means there is no API behind this address */
  if (json === null && res.ok) return offline(method);
  if (S.serverDown) { S.serverDown = false; notify(); }
  if (!res.ok) {
    if (res.status === 401 && token && path !== '/auth/login') expireSession();
    const err = new Error((json && json.error) || 'Request failed (' + res.status + ')');
    err.status = res.status;
    throw err;
  }
  /* Only the newest snapshot wins, so a slow poll can never overwrite a fresh write */
  if (json && json.state && seq >= applied && reqArea === area) {
    applied = seq;
    hydrate(json.state);
  }
  return json ? json.data : null;
}

/* Run an action; failures show the server's message the way the prototype showed validation alerts */
export async function run(fn) {
  try { return await fn(); }
  catch (e) { alert(e.message); return undefined; }
}

/* Ignore a second tap on the same button while its request is still in flight */
const inflight = new Set();
export async function once(key, fn) {
  if (inflight.has(key)) return undefined;
  inflight.add(key);
  try { return await fn(); }
  finally { inflight.delete(key); }
}

/* ---------- snapshot -> S ---------- */
export function hydrate(st) {
  /* Anything the snapshot doesn't carry belongs to a role the caller doesn't have */
  const defaults = staffDefaults();
  Object.keys(defaults).forEach((k) => { S[k] = defaults[k]; });
  Object.keys(st).forEach((k) => {
    if (k === 'HIST_DATES') HIST_DATES.splice(0, HIST_DATES.length, ...st.HIST_DATES);
    else if (k === 'today') S.today = st.today;
    else S[k] = st[k];
  });
  S.role = st.role || null;
  S.area = area;
  Object.keys(S.billingState).forEach((id) => { S.billingState[id].startedAt = new Date(S.billingState[id].startedAt); });
  if (HIST_DATES.indexOf(S.histDate) === -1) S.histDate = HIST_DATES[0];
  if (HIST_DATES.indexOf(S.rptDate) === -1) S.rptDate = HIST_DATES[0];
  S.ready = true;
  notify();
}

/* ---------- loading & polling ---------- */
export async function refresh() {
  try { await api('GET', '/state'); }
  catch (e) { S.ready = true; notify(); }   // stop the splash whatever happens
}

let pollTimer = null;
/* Refresh pace follows use, so an idle screen lets the database sleep:
     used in the last 2 minutes   every 5 s
     idle 2–15 minutes            every 30 s
     idle 15+ minutes             paused (S.pollPaused) until a tap, key,
                                  scroll or the tab coming back
     tab hidden                   nothing */
const ACTIVE_MS = 5000, IDLE_MS = 30000, IDLE_AFTER = 2 * 60000, PAUSE_AFTER = 15 * 60000;
let lastActive = Date.now();

function schedule() {
  clearTimeout(pollTimer);
  const idle = Date.now() - lastActive;
  if (idle >= PAUSE_AFTER) {
    pollTimer = null;
    if (!S.pollPaused) { S.pollPaused = true; notify(); }
    return;
  }
  pollTimer = setTimeout(() => {
    if (!document.hidden) refresh();
    schedule();
  }, idle >= IDLE_AFTER ? IDLE_MS : ACTIVE_MS);
}

function wake() {
  const wasIdle = Date.now() - lastActive >= IDLE_AFTER || S.pollPaused;
  lastActive = Date.now();
  if (S.pollPaused) { S.pollPaused = false; notify(); }
  if (wasIdle) { refresh(); schedule(); }
}

let polling = false;
export function startPolling() {
  if (polling) return;
  polling = true;
  ['pointerdown', 'keydown', 'touchstart', 'wheel'].forEach((ev) => window.addEventListener(ev, wake, { passive: true }));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { lastActive = Date.now(); if (S.pollPaused) { S.pollPaused = false; notify(); } refresh(); schedule(); } });
  schedule();
}

/* ---------- sessions ---------- */
function expireSession() {
  const role = areaRole();
  if (!role) return;
  setSession(role, null);
  S.role = null;
  goTo(role === 'owner' ? PAGE_URLS['owner-login'] : PAGE_URLS['admin-login']);
  refresh();
}

export async function login(role, name, password) {
  if (S.demo) return demoSignIn(role, name);
  const res = await fetch(API + '/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ role, name, password })
  }).catch(() => null);
  const json = res ? await res.json().catch(() => null) : null;
  if (!json) {
    if (DEMO_ALLOWED) return demoSignIn(role, name);   // nothing answered: preview on demo data
    throw new Error(DOWN_MSG);
  }
  if (!res.ok) throw new Error(json.error || 'Sign-in failed');
  setSession(role, json.token, json.user);
  applied = ++issued;
  if (areaRole() === role) hydrate(json.state);
  return json.user;
}

function demoSignIn(role, name) {
  const user = demoLogin(role, name);
  setSession(role, 'demo', user);
  S.demo = true;
  hydrate(demoState());
  return user;
}

export function logout(role = areaRole()) {
  if (role) setSession(role, null);
  S.ownerStats = null;
  refresh();
}

/* ---------- page-visit log ----------
   Tells the server which page was just opened; it writes one line to Vercel's
   Logs (search "VISIT"). A random id per browser tells devices apart. */
function deviceId() {
  try {
    let id = localStorage.getItem('rad.device');
    if (!id) {
      id = Math.random().toString(36).slice(2, 8);
      localStorage.setItem('rad.device', id);
    }
    return id;
  } catch (e) { return 'private'; }
}

export function trackVisit(page) {
  if (S.demo) return;
  const token = getToken();
  try {
    fetch(API + '/api/visit', {
      method: 'POST',
      keepalive: true,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: JSON.stringify({ page, device: deviceId() })
    }).catch(() => {});
  } catch (e) { /* never let logging break a page */ }
}
