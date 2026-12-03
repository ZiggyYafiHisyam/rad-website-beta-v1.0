/* Owner → Settings → "Reset transactions" (prototype testing): wipes every
   transaction and starts the numbering again, keeping the shop's setup.
     wiped   bookings, running sessions, receipts, refunds, shift closings, kasbon,
             audit log, live feed, notices, member points + point history,
             rate-limit counters
     kept    accounts, rooms & rates, snacks (and their stock counts), add-ons,
             rewards, members (points back to 0), membership requests,
             feedback, the QRIS image, profile pictures, who is on shift
   Needs the owner's password and the word RESET. */
import { verifyPassword } from '../auth.js';
import { setSettingValue } from '../db.js';
import { bad } from '../util.js';

const WIPE = ['session_charges', 'session_log', 'sessions', 'bookings', 'receipts', 'refunds', 'shifts', 'kasbon',
  'audit_log', 'live_txns', 'notices', 'member_ledger', 'rate_hits'];

export async function resetTransactions(db, ownerId, body) {
  const b = body || {};
  if (String(b.confirm || '').trim() !== 'RESET') throw bad('Type RESET (in capitals) to confirm.');
  const u = await db.get("SELECT pass_hash FROM users WHERE id=? AND role='owner'", ownerId);
  if (!u || !verifyPassword(String(b.password || ''), u.pass_hash)) throw bad('Your owner password is wrong.');
  const counts = {};
  for (const t of WIPE) counts[t] = (await db.run('DELETE FROM ' + t)).changes;
  await db.run('UPDATE members SET points=0');
  await db.run('UPDATE addons SET booked=0');
  await setSettingValue(db, 'audit_seq', 1000);
  console.log('RESET transactions by owner #' + ownerId + ' · ' + JSON.stringify(counts));
  return { bookings: counts.bookings, receipts: counts.receipts, refunds: counts.refunds, shifts: counts.shifts, sessions: counts.sessions };
}
