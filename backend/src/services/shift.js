/* Who is on shift. An operator's shift starts when they sign in on the admin
   console ("Start shift") and ends when they press "End shift". A shift nobody
   ended (browser closed) stops counting after SHIFT_MAX_HOURS. */
import { fmtClock, conflict } from '../util.js';
import { avatarUrl } from './profile.js';

export const SHIFT_MAX_HOURS = 16;
const cutoff = () => Date.now() - SHIFT_MAX_HOURS * 3600000;

export async function startShift(db, userId) {
  /* keep the start time of a shift already running; restart a stale one */
  await db.run('UPDATE users SET shift_since = CASE WHEN shift_since IS NULL OR shift_since < ? THEN ? ELSE shift_since END WHERE id=? AND role=?',
    cutoff(), Date.now(), userId, 'operator');
}

/* A shift can only end once its drawer is closed (see drawerClosed) */
export async function endShift(db, userId) {
  const u = await db.get('SELECT name,shift_since FROM users WHERE id=?', userId);
  if (u && u.shift_since && !(await drawerClosed(db, u))) {
    throw conflict('Close the drawer on the Closing page before ending your shift.');
  }
  await db.run('UPDATE users SET shift_since=NULL WHERE id=?', userId);
}

/* The drawer counts as closed when this operator did a shift closing during the
   current shift AND took no payment after that closing (otherwise those later
   payments were never counted, so they must close again). */
async function drawerClosed(db, u) {
  const last = await db.get('SELECT MAX(ts) AS ts FROM shifts WHERE by=? AND ts>=?', u.name, u.shift_since);
  if (!last || !last.ts) return false;
  const later = await db.get('SELECT 1 AS x FROM receipts WHERE by=? AND ts>? LIMIT 1', u.name, last.ts);
  return !later;
}

/* [{ name, avatar, since: '14:05' }] — for every visitor */
export async function onShift(db) {
  const rows = await db.all("SELECT id,name,avatar_v,shift_since FROM users WHERE role='operator' AND shift_since >= ? ORDER BY shift_since", cutoff());
  return rows.map((u) => ({ name: u.name, avatar: avatarUrl(u), since: fmtClock(u.shift_since) }));
}

/* The signed-in operator's own shift: since when, and whether they already
   closed the drawer (shift closing) during it */
export async function myShift(db, user) {
  const u = await db.get('SELECT name,shift_since FROM users WHERE id=?', user.id);
  if (!u || !u.shift_since || u.shift_since < cutoff()) return { onShift: false, since: '', closed: false };
  return { onShift: true, since: fmtClock(u.shift_since), closed: await drawerClosed(db, u) };
}
