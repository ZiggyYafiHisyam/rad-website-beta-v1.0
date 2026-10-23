# RAD PlayStation — backend

Express + SQLite (better-sqlite3). One process serves the JSON API and, once the
frontend is built, the site itself.

## Run it

```powershell
# terminal 1 — API on :3001 (creates data/rad.sqlite and seeds demo data on first run)
cd backend
npm install
npm run dev

# terminal 2 — UI on :5173 (Vite proxies /api to :3001)
cd frontend
npm install
npm run dev
```

Or from the repo root: `npm run install:all` once, then `npm run dev`.

This server is the **API only**. In production the site is a static build on Vercel and calls this API at
`VITE_API_URL`; Railway builds `backend/Dockerfile` (see the root README for the full deploy guide).

Needs Node 20.19+ (the image uses Node 22).

## Sign-in

Outside production the first run seeds demo accounts:

| Role | Name | Password |
|---|---|---|
| Operator | Zeke / Qori / Mutya | `rad1234` |
| Owner | `owner` | `owner1234` |

In production (`NODE_ENV=production`) the first run **requires** `SEED_OPERATOR_PASSWORD` and `SEED_OWNER_PASSWORD`
(8+ chars) and seeds no demo history (members, receipts…) unless `SEED_DEMO=1`. Change passwords later from
**Owner → Operators** and `POST /api/owner/password`. `npm run seed:reset` wipes the local database and re-seeds it.

## Environment

All of them are listed with explanations in [`.env.example`](.env.example).

| Variable | Default | |
|---|---|---|
| `NODE_ENV` | — | `production` turns on the startup guards below |
| `PORT` | `3001` | Railway sets it |
| `RAD_DB` | `backend/data/rad.sqlite` (`/data/rad.sqlite` in the image) | database file, on the Railway volume |
| `AUTH_SECRET` | generated, stored in the DB | token signing key. **Required (32+ chars) in production** |
| `SEED_OPERATOR_PASSWORD` / `SEED_OWNER_PASSWORD` | demo passwords | first-run passwords. **Required in production** |
| `SEED_DEMO` | on outside production | `1` = seed demo history (staging) |
| `CORS_ORIGIN` | — | the Vercel site's origin(s), comma-separated |
| `TRUST_PROXY` | unset | `1` behind Railway so rate limits see real IPs |
| `TURNSTILE_SECRET_KEY` | unset | turns on the captcha check for `POST /api/public/bookings` |
| `SHOP_TZ` | `Asia/Jakarta` | timezone for "today", receipts and slots |
| `BOOKING_DAYS_AHEAD` | `7` | customers book today … today + N days |
| `NO_SHOW_GRACE_MIN` | `15` | a pending booking is released this long after its start time |
| `MAX_PENDING_PER_PHONE` | `2` | pending bookings one WhatsApp number may hold |
| `LITESTREAM_BUCKET` … | unset | off-site backups (see `litestream.yml`, `scripts/start.sh`) |

## Booking rules

- **One price rule everywhere** (`priceFor` in `src/util.js`, mirrored in `frontend/src/store/format.js`): hourly rate minus
  Rp 5.000 for each hour after the first, at most 2 discounted hours (50k · 95k · 140k · 190k). The booking quote,
  counter checkout and the operator's preview all use it. There are no weekend rates.
- **Dates**: today up to `BOOKING_DAYS_AHEAD` days ahead. Slots are per date; today also blocks past hours and running
  sessions. A future booking appears under *Upcoming bookings* for the operator and can only be started on its day.
- **No-show release**: `pending` → `expired` once `NO_SHOW_GRACE_MIN` has passed since the slot started. Runs every minute
  and before every snapshot/booking, and writes a *No-show release* entry to the owner's audit log.
- **Abuse control (no OTP)**: Cloudflare Turnstile on the booking form, max `MAX_PENDING_PER_PHONE` pending bookings per
  number, and per-IP rate limits stored in SQLite (they survive restarts).
- **Privacy**: the public booking lookup masks the phone number and surname (booking codes are guessable).

## Backups

`scripts/start.sh` wraps the server in Litestream when `LITESTREAM_BUCKET` is set: an empty volume restores the
latest backup first, then every change streams to R2/S3. `npm run backup:restore-test` (or `sh scripts/restore-test.sh`
inside the container) restores into a scratch file and checks it.

## API

Every write answers `{ data, state }`; `state` is the caller's fresh snapshot (the shape of the frontend's `S` object).
Send `Authorization: Bearer <token>` from `POST /api/auth/login`. Errors are `{ "error": "message" }`.

**Health** — `GET /api/health` (Railway health check)

**Public** — `GET /api/state` · `POST /api/public/member-lookup` · `POST /api/public/bookings` · `GET /api/public/bookings/:code` · `POST /api/public/feedback`

**Operator** (owner allowed too) — `POST /api/operator/…`
`sessions` (start) · `sessions/from-booking` · `sessions/:box/pause` · `sessions/:box/charges` · `sessions/:box/checkout` ·
`counter-orders` · `PATCH bookings/:id` · `bookings/:id/delete` · `PUT rooms/:id/maintenance` · `refunds` ·
`member-requests` · `shift/close`

**Owner** — `/api/owner/…`
`PUT operators|rewards|snacks|addons|rates` · `POST password` · `PATCH|DELETE members/:id` ·
`member-requests/:id/approve|reject` · `refunds/:id/approve|reject` · `feedback/:id/pin|done`, `feedback/mark-read` ·
`GET summary?days=30` · `GET stats?months=6` (everything the Statistics screens and monthly report draw) ·
`GET export/receipts.csv?days=30`

Money is always worked out on the server: checkout recomputes hours and amounts from the stored timer, points are
awarded/deducted server-side (cap 300), and shift-closing expectations come from the day's receipts and approved refunds.

## Tests

`npm test` — end-to-end API tests against an in-memory database.

## Not covered yet

* **QRIS is a static image**, not a payment gateway. The operator confirms the payment in the merchant app and starts
  the session. Dynamic QRIS with webhook auto-confirm (Midtrans / Xendit / Doku) is a later phase.
* No WhatsApp confirmation/reminder messages yet; no error tracker (Sentry) wired in.
