/* REST API. Every write answers { data, state }: `data` is the operation's
   result (a receipt, a booking code…) and `state` is the caller's fresh
   snapshot, so the frontend never has to make a second request to redraw.
   Each write runs in one transaction under the shared write lock (db.js), so
   concurrent requests can never double-book a slot or reuse a receipt number. */
import { Router } from 'express';
import { verifyPassword, signToken, requireRole } from '../auth.js';
import { rateLimit, clearRate, turnstile, turnstileEnabled } from '../guard.js';
import { stateFor } from '../services/snapshot.js';
import * as billing from '../services/billing.js';
import * as booking from '../services/booking.js';
import * as refunds from '../services/refunds.js';
import * as closing from '../services/closing.js';
import * as owner from '../services/owner.js';
import { summary, receiptsCsv, stats } from '../services/reports.js';
import { saveQris, removeQris, getQris, saveRoomPhoto, removeRoomPhoto, getRoomPhoto } from '../services/files.js';
import * as profile from '../services/profile.js';
import { logVisit } from '../visits.js';
import { startShift, endShift } from '../services/shift.js';
import { resetTransactions } from '../services/reset.js';
import { redeem, removeRewardLine } from '../services/redeem.js';
import { buildBackup, backupFileName, backupKeyStatus } from '../services/backup.js';
import { HttpError, oneOf, str } from '../util.js';

export default function api(db) {
  const r = Router();

  /* wrap(fn): fn(req, t) returns the `data` part, inside a transaction; the
     snapshot is attached after the commit */
  const wrap = (fn) => async (req, res) => {
    const data = await db.tx((t) => fn(req, t));
    res.json({ data: data === undefined ? null : data, state: await stateFor(db, req.user) });
  };
  const op = (req) => req.user.name;

  /* Health check: answers only when the database does */
  r.get('/health', async (req, res) => {
    await db.get('SELECT 1 AS ok');
    res.json({ ok: true, captcha: turnstileEnabled() });
  });

  /* Page-visit log for Vercel → Logs (see src/visits.js) */
  r.post('/visit', rateLimit(db, 'visit', 60, 60000), logVisit);

  /* Automatic backups (Google Drive script): needs the BACKUP_KEY header */
  const sendBackup = async (res) => {
    const data = await buildBackup(db);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="' + backupFileName() + '"');
    res.send(JSON.stringify(data));
  };
  r.get('/backup', rateLimit(db, 'backup', 10, 60 * 60000), async (req, res) => {
    const k = backupKeyStatus(req.headers['x-backup-key']);
    if (k === 'off') throw new HttpError(503, 'Automatic backups are off: BACKUP_KEY is not set on the server. Add it in Vercel (Production) and redeploy.');
    if (k === 'short') throw new HttpError(503, 'Automatic backups are off: BACKUP_KEY on the server is shorter than 24 characters.');
    if (k === 'missing') throw new HttpError(401, 'No backup key was sent (X-Backup-Key header).');
    if (k === 'wrong') throw new HttpError(401, 'The backup key does not match BACKUP_KEY on the server.');
    await sendBackup(res);
  });

  /* ---------- auth ---------- */
  const loginLimit = rateLimit(db, 'login', 10, 5 * 60000, 'Too many attempts — wait a few minutes');
  r.post('/auth/login', loginLimit, async (req, res) => {
    const role = oneOf(req.body.role, 'role', ['operator', 'owner']);
    const name = str(req.body.name, 'Name', { max: 60 });
    const u = await db.get('SELECT * FROM users WHERE role=? AND lower(name)=lower(?) ORDER BY id LIMIT 1', role, name);
    if (!u || !verifyPassword(String(req.body.password || ''), u.pass_hash)) throw new HttpError(401, 'Wrong name or password');
    await clearRate(db, 'login', req);
    const user = { id: u.id, role: u.role, name: u.name };
    if (u.role === 'operator') await startShift(db, u.id);   // signing in on the admin console = Start shift
    res.json({ token: signToken(user), user, state: await stateFor(db, user) });
  });

  r.get('/auth/me', requireRole('operator'), (req, res) => res.json({ user: req.user }));

  /* ---------- state (role-aware) ---------- */
  r.get('/state', async (req, res) => res.json({ state: await stateFor(db, req.user) }));

  /* ---------- public / customer ---------- */
  const pub = rateLimit(db, 'public', 30, 60000);
  const bookLimit = rateLimit(db, 'booking', 10, 10 * 60000, 'Terlalu banyak booking dari jaringan ini — coba lagi nanti.');
  r.post('/public/member-lookup', pub, async (req, res) => res.json({ data: await booking.lookupMember(db, req.body.phone) }));
  r.post('/public/bookings', bookLimit, turnstile(), wrap((req, t) => booking.createBooking(t, req.body)));
  r.post('/public/my-bookings', pub, async (req, res) =>
    res.json({ data: await booking.bookingsForPhone(db, req.body.phone, req.body.history ? 'history' : 'active') }));
  r.get('/public/bookings/:code', pub, async (req, res) => res.json({ data: await booking.getBooking(db, req.params.code) }));
  /* the shop's QRIS image (public: customers scan it) */
  r.get('/qris', async (req, res) => {
    const f = await getQris(db);
    res.setHeader('Content-Type', f.mime);
    /* the URL carries ?v=<upload time>, so a cached copy is never stale */
    res.setHeader('Cache-Control', req.query.v ? 'public, max-age=31536000, immutable' : 'no-cache');
    res.send(f.data);
  });
  /* staff profile pictures (public, like the QRIS: they are plain images) */
  r.get('/avatar/:id', async (req, res) => {
    const f = await profile.getAvatar(db, req.params.id);
    res.setHeader('Content-Type', f.mime);
    res.setHeader('Cache-Control', req.query.v ? 'public, max-age=31536000, immutable' : 'no-cache');
    res.send(f.data);
  });
  r.get('/room-photo/:id', async (req, res) => {
    const f = await getRoomPhoto(db, req.params.id);
    res.setHeader('Content-Type', f.mime);
    res.setHeader('Cache-Control', req.query.v ? 'public, max-age=31536000, immutable' : 'no-cache');
    res.send(f.data);
  });
  r.post('/public/feedback', rateLimit(db, 'feedback', 5, 60000), wrap((req, t) => owner.addFeedback(t, req.body.text)));

  /* ---------- my profile (any signed-in staff account) ---------- */
  const me = Router();
  me.use(requireRole('operator'));
  me.put('/name', async (req, res) => {
    const user = await db.tx((t) => profile.renameMe(t, req.user, req.body.name));
    res.json({ data: user, state: await stateFor(db, user) });
  });
  me.post('/password', wrap((req, t) => profile.changeMyPassword(t, req.user.id, req.body.current, req.body.next)));
  me.put('/avatar', wrap((req, t) => profile.saveAvatar(t, req.user.id, req.body)));
  me.delete('/avatar', wrap((req, t) => profile.removeAvatar(t, req.user.id)));
  r.use('/me', me);

  /* ---------- operator (also open to the owner) ---------- */
  const staff = Router();
  staff.use(requireRole('operator'));
  staff.post('/sessions', wrap((req, t) => billing.startSession(t, op(req), req.body)));
  staff.post('/sessions/from-booking', wrap((req, t) => billing.startFromBooking(t, op(req), req.body.bookingId)));
  staff.post('/sessions/:boxId/pause', wrap((req, t) => billing.togglePause(t, op(req), req.params.boxId)));
  staff.post('/sessions/:boxId/charges', wrap((req, t) => billing.addCharges(t, op(req), req.params.boxId, req.body)));
  staff.post('/sessions/:boxId/checkout', wrap((req, t) => billing.checkout(t, op(req), req.params.boxId, req.body)));
  staff.post('/redeem', wrap((req, t) => redeem(t, op(req), req.body)));
  staff.delete('/sessions/:boxId/rewards/:id', wrap((req, t) => removeRewardLine(t, op(req), req.params.boxId, req.params.id)));
  staff.post('/counter-orders', wrap((req, t) => billing.counterOrder(t, op(req), req.body)));
  staff.patch('/bookings/:id', wrap((req, t) => billing.editBooking(t, op(req), req.params.id, req.body)));
  staff.post('/bookings/:id/confirm-qris', wrap((req, t) => billing.confirmQris(t, op(req), req.params.id)));
  staff.post('/bookings/:id/delete', wrap((req, t) => billing.deleteBooking(t, op(req), req.params.id, req.body)));
  staff.put('/rooms/:id/maintenance', wrap((req, t) => billing.setMaintenance(t, req.params.id, !!req.body.maintenance)));
  staff.post('/refunds', wrap((req, t) => refunds.requestRefund(t, op(req), req.body)));
  staff.post('/member-requests', wrap((req, t) => owner.requestMember(t, op(req), req.body)));
  staff.post('/shift/end', wrap((req, t) => endShift(t, req.user.id)));
  staff.post('/shift/close', wrap((req, t) => closing.closeShift(t, op(req), req.body)));
  staff.post('/notices/read', wrap(async (req, t) => { await t.run('UPDATE notices SET unread=0'); }));
  r.use('/operator', staff);

  /* ---------- owner only ---------- */
  const own = Router();
  own.use(requireRole('owner'));
  own.put('/operators', wrap((req, t) => owner.saveOperators(t, req.body.rows)));
  own.post('/password', wrap((req, t) => profile.changeMyPassword(t, req.user.id, req.body.current, req.body.next)));
  own.patch('/members/:id', wrap((req, t) => owner.updateMember(t, req.params.id, req.body)));
  own.delete('/members/:id', wrap((req, t) => owner.deleteMember(t, req.params.id)));
  own.post('/member-requests/:id/approve', wrap((req, t) => owner.approveRequest(t, req.params.id)));
  own.post('/member-requests/:id/reject', wrap((req, t) => owner.rejectRequest(t, req.params.id, req.body)));
  own.put('/rewards', wrap((req, t) => owner.saveRewards(t, req.body)));
  own.put('/snacks', wrap((req, t) => owner.saveSnacks(t, req.body.rows)));
  own.put('/addons', wrap((req, t) => owner.saveAddons(t, req.body.rows)));
  own.post('/reset-transactions', wrap((req, t) => resetTransactions(t, req.user.id, req.body)));
  own.post('/shifts/:id/resolve', wrap((req, t) => closing.resolveGap(t, req.params.id, req.body)));
  own.post('/kasbon/:id/paid', wrap((req, t) => closing.kasbonPaid(t, req.params.id, req.body)));
  own.put('/shop-rules', wrap((req, t) => owner.saveShopRules(t, req.body)));
  own.put('/rooms/:id/photo', wrap((req, t) => saveRoomPhoto(t, req.params.id, req.body)));
  own.delete('/rooms/:id/photo', wrap((req, t) => removeRoomPhoto(t, req.params.id)));
  own.put('/qris', wrap((req, t) => saveQris(t, req.body)));
  own.delete('/qris', wrap((req, t) => removeQris(t)));
  own.put('/rates', wrap((req, t) => owner.saveRates(t, req.body.rows)));
  own.post('/refunds/:id/approve', wrap((req, t) => refunds.approveRefund(t, req.params.id)));
  own.post('/refunds/:id/reject', wrap((req, t) => refunds.rejectRefund(t, req.params.id, req.body)));
  own.post('/feedback/mark-read', wrap((req, t) => owner.feedbackMarkRead(t)));
  own.post('/feedback/:id/pin', wrap((req, t) => owner.pinFeedback(t, req.params.id)));
  own.post('/feedback/:id/done', wrap((req, t) => owner.feedbackDone(t, req.params.id)));
  own.get('/backup', async (req, res) => sendBackup(res));
  own.get('/summary', async (req, res) => res.json({ data: await summary(db, req.query.days) }));
  own.get('/stats', async (req, res) => res.json({ data: await stats(db, req.query.months) }));
  own.get('/export/receipts.csv', async (req, res) => {
    const csv = await receiptsCsv(db, req.query.days);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="rad-receipts.csv"');
    res.send(csv);
  });
  r.use('/owner', own);

  return r;
}
