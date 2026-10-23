# RAD Playstation: Pre-deployment plan

Status as of 2026-10-24. Repo state at the time: `main` @ `0d6fe71`. Backend (Express + SQLite) and frontend are disconnected, and the public Vercel build runs in demo-snapshot mode until development is approved.

This file is the agreed plan for taking the online web (Track A) from demo to a real soft launch. Work top to bottom.

## Decisions (confirmed)

| Area | Decision |
|---|---|
| Host | Railway, single instance, persistent volume, Singapore region |
| Serving | One Node server serves API + built frontend (`backend/src/server.js` already does). Drop the Vercel split. |
| Database | Keep SQLite (`better-sqlite3`) for launch. No async rewrite. Move to Postgres/MySQL only if multi-instance is ever needed. |
| Backups | Continuous/nightly to Cloudflare R2 or S3 (Litestream), plus a tested restore |
| Soft-launch payments | Cash booking + static QRIS image on the web. The operator on shift confirms QRIS manually. |
| Abuse control | No OTP in launch 1. Captcha + per-phone cap + no-show release + persistent rate limit. |
| Future-date booking | **Open.** Today-only vs max 3 days ahead. Depends on how customers book today (walk-in vs WhatsApp ahead). |

## Phase 0: Fixes before anything goes public

1. **Pending bookings must expire.** Add a no-show release (15 min grace after slot start). Today, pending bookings hold slots forever. See `takenSlots` in `backend/src/services/snapshot.js` and `createBooking` in `backend/src/services/booking.js`.
2. **Apply weekend rates in billing.** They are stored (`weekend` on rooms) but `backend/src/services/billing.js` bills at the weekday rate.
3. **Owner Statistics screens use real data.** They still read the demo month table. Wire them to `GET /api/owner/summary` (`backend/src/services/reports.js`).
4. **Disable demo fallback in production.** `frontend/src/store/api.js` silently falls back to the bundled snapshot when the API is unreachable. Gate it behind a build flag so an outage shows an error, not fake data.
5. **Credentials.** Reseed with real passwords (`SEED_OPERATOR_PASSWORD`, `SEED_OWNER_PASSWORD`) and set `AUTH_SECRET` explicitly. The README's seeded passwords are public.
6. **Auth hardening (consider).** Move the session token from `localStorage` to an httpOnly cookie.
7. **Privacy notice.** Names and phone numbers are stored, so add a short notice that follows Indonesia's PDP law.

## Phase 1: Soft-launch features

1. **Static QRIS page** (`frontend/src/pages/customer/PaymentQris.jsx`):
   - Replace the placeholder QR box with the shop's real QRIS image.
   - Show the exact amount and "show payment proof to the operator".
   - Remove the hardcoded "Expires in 09:59" and replace it with the real no-show rule.
2. **Abuse control without OTP** (public booking, `backend/src/routes/api.js`):
   - Cloudflare Turnstile captcha on the booking form.
   - Max 2 active pending bookings per phone number.
   - Persistent rate limit (the current one is in memory and resets on restart).
3. **Future-date booking** (only once the open decision is settled):
   - `createBooking` accepts a date within the allowed range.
   - `takenSlots` works per date (today it blocks only today and past hours).
   - The operator view filters bookings by date (only today's are listed now).
   - "Start from booking" is limited to the booking's own date.
   - No-show release applies to future bookings too.

## Phase 2: Hosting and deployment

1. Create the Railway service with a persistent volume. Point `RAD_DB` at the volume.
2. Set env: `AUTH_SECRET`, `TRUST_PROXY=1`, `SHOP_TZ=Asia/Jakarta`, seed passwords. Set `CORS_ORIGIN` only if the frontend is hosted separately.
3. Build the frontend (`npm run build`), then start with `npm start`. Confirm `frontend/dist` is served by the same server.
4. Custom domain + HTTPS.
5. Deploy on push to `main`, with a staging copy first.
6. Auto-restart, `/api/health` check, uptime monitoring, Sentry for errors.
7. Set up backups and run a restore test before the first real booking.

## Phase 3: Go-live checklist

- [ ] `npm test` passes (`backend/test/api.test.js`)
- [ ] Demo fallback is off in the production build
- [ ] Seed passwords changed, `AUTH_SECRET` set
- [ ] QRIS image + amount verified by the operator on a real test booking
- [ ] No-show release tested (booking releases its slot after grace)
- [ ] Restore from backup tested
- [ ] Outage plan agreed with the owner: if shop internet drops, the operator falls back to the offline edition (Track B)
- [ ] Privacy notice live

## Later phases

- Dynamic QRIS via a gateway (Midtrans / Xendit / Doku) with webhook auto-confirm
- WhatsApp booking confirmation and reminder (official WhatsApp Business API or a local provider); WhatsApp OTP only if abuse appears
- Receipt printing
- Google Maps and Instagram links
- CSV export for accounting (the endpoint `/api/owner/export/receipts.csv` already exists)
