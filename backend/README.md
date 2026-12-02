# RAD PlayStation — backend

Express 5 API on Postgres (Neon), via `pg`. In production it runs on Vercel as one serverless function
(`/api/index.mjs` at the repo root) on the same domain as the site; see the root README for deploying.

## Run it

```sh
export DATABASE_URL=postgres://…   # a Neon branch or a local Postgres (required)
npm install
npm run dev                         # API on :3001; run the frontend's `npm run dev` beside it
```

The first request creates the tables and seeds an empty shop (`src/db.js`). `npm run seed:reset` wipes the database
at `DATABASE_URL` and seeds it again.

## Data and concurrency

- Schema: `src/db.js` (`CREATE TABLE IF NOT EXISTS`, run on the first request after a cold start).
- Every write runs in one transaction that holds a single Postgres advisory lock, so writes run one at a time across all
  serverless instances: two customers can never get the same slot, and receipt / refund / shift numbers never collide.
- Timestamps are epoch milliseconds (`BIGINT`), money is whole rupiah (`INTEGER`).

## Sign-in

The first run seeds `Zeke`, `Qori`, `Mutya` (operators) and `owner` (owner). **Each password equals the name**, unless
`SEED_OPERATOR_PASSWORD` / `SEED_OWNER_PASSWORD` are set. Operator passwords are changed under **Owner → Operators** (min 4
characters); every account edits its own name, picture and password on its **My profile** page (`/api/me/*`).

## Environment

All of them are listed with explanations in [`.env.example`](.env.example).

| Variable | Default | |
|---|---|---|
| `DATABASE_URL` | — | **required**: Neon pooled connection string (`POSTGRES_URL` also accepted) |
| `AUTH_SECRET` | generated, stored in the DB | token signing key |
| `SEED_OPERATOR_PASSWORD` / `SEED_OWNER_PASSWORD` | the account name | first-run passwords |
| `SEED_OPENING_CASH` | `0` | drawer float for the first shift |
| `SEED_DEMO` | off | `1` = also seed sample history (used by the tests only) |
| `TURNSTILE_SECRET_KEY` | unset | turns on the captcha check for `POST /api/public/bookings` |
| `SHOP_TZ` | `Asia/Jakarta` | timezone for "today", receipts and slots |
| `BOOKING_DAYS_AHEAD` | `7` | customers book today … today + N days |
| `NO_SHOW_GRACE_MIN` | `15` | a pending booking is released this long after its start time |
| `MAX_PENDING_PER_PHONE` | `2` | pending bookings one WhatsApp number may hold |
| `PG_POOL_MAX` | `5` | connections per instance |
| `PORT`, `CORS_ORIGIN`, `TRUST_PROXY` | | only for running as a standalone server |

## Booking rules

- **One price rule everywhere** (`priceFor` in `src/util.js`, mirrored in `frontend/src/store/format.js`): hourly rate minus
  Rp 5.000 for each hour after the first, at most 2 discounted hours (50k · 95k · 140k · 190k). The booking quote,
  counter checkout and the operator's preview all use it. There are no weekend rates.
- **Dates**: today up to `BOOKING_DAYS_AHEAD` days ahead. Slots are per date; today also blocks past hours and running
  sessions. A future booking appears under *Upcoming bookings* for the operator and can only be started on its day.
- **No-show release**: `pending` → `expired` once `NO_SHOW_GRACE_MIN` has passed since the slot started. Runs before every snapshot/booking
  (and every minute when run as a standalone server), and writes a *No-show release* entry to the owner's audit log.
- **Abuse control (no OTP)**: Cloudflare Turnstile on the booking form, max `MAX_PENDING_PER_PHONE` pending bookings per
  number, and per-IP rate limits stored in the database (they survive cold starts and redeploys).
- **Privacy**: the public booking lookup masks the phone number and surname (booking codes are guessable).

## Backups

`scripts/start.sh` wraps the server in Litestream when `LITESTREAM_BUCKET` is set: an empty volume restores the
latest backup first, then every change streams to R2/S3. `npm run backup:restore-test` (or `sh scripts/restore-test.sh`
inside the container) restores into a scratch file and checks it.

## API

Every write answers `{ data, state }`; `state` is the caller's fresh snapshot (the shape of the frontend's `S` object).
Send `Authorization: Bearer <token>` from `POST /api/auth/login`. Errors are `{ "error": "message" }`.

**Health** — `GET /api/health` (answers only when the database does)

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

`npm test` runs the API tests against a real Postgres, wiping and re-seeding `TEST_DATABASE_URL`
(default `postgres://postgres:postgres@127.0.0.1:5432/rad_test`). Never point it at production.

## Not covered yet

* **QRIS is a static image**, not a payment gateway. The operator confirms the payment in the merchant app and starts
  the session. Dynamic QRIS with webhook auto-confirm (Midtrans / Xendit / Doku) is a later phase.
* No WhatsApp confirmation/reminder messages yet; no error tracker (Sentry) wired in.
