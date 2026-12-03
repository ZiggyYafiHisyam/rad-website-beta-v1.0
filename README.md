# rad-website-beta-v1.0

RAD Playstation online web: customer booking, operator console, owner console.

| Folder | What | Deployed to |
|---|---|---|
| `frontend/` | React + Vite app | **Vercel**, as the static site |
| `backend/` | Express API on Postgres | **Vercel**, as one serverless function (`api/index.mjs`) on the same domain |
| `api/index.mjs` | Vercel's entry point: hands every `/api/*` request to the Express app | |
| Database | Postgres | **Neon** |
| `docs/archive/` | the original single-file HTML prototype, for reference only | none |

Everything (site and API) is one Vercel project on one domain, so there is no CORS or API URL to configure.

## Deploy (Vercel + Neon)

1. **Neon**: create a project and pick the region **AWS Asia Pacific (Singapore)**, since the functions run in Vercel's Singapore region (`sin1`).
   On the project dashboard, click **Connect**, turn **Connection pooling** on, and copy the connection string
   (`postgresql://…-pooler….neon.tech/neondb?sslmode=require`).
   Alternatively, Vercel → Storage → *Neon* adds a database and sets the variable for you.
2. **Vercel** → Project → Settings → Environment Variables:

   | Variable | Value | |
   |---|---|---|
   | `DATABASE_URL` | the Neon pooled connection string | **required** (`POSTGRES_URL` from the Vercel–Neon integration also works) |
   | `AUTH_SECRET` | 64 random hex chars | optional: without it a key is generated once and kept in the database |
   | `TURNSTILE_SECRET_KEY` + `VITE_TURNSTILE_SITE_KEY` | Cloudflare Turnstile keys | optional captcha on the booking form |
   | `BACKUP_KEY` | 24+ random characters | optional: turns on automatic daily backups to Google Drive (`docs/google-drive-backup.md`) |
   | `VITE_SHOP_WHATSAPP`, `VITE_SHOP_ADDRESS`, `VITE_SHOP_NEWS`, `VITE_QRIS_MERCHANT` | see `frontend/.env.example` | optional |

   The shop's QRIS image is uploaded in the app: Owner → Settings (or the bottom of the People page on a phone).

   Leave `VITE_API_URL` **empty** and `VITE_DEMO_FALLBACK` unset/`false`.
3. **Redeploy.** The first request creates the tables and seeds the shop: the eight TVs/rooms and the staff accounts.
   No other data is seeded; snacks, add-ons, rewards, members and the rest are entered in the app.

Check it: `https://<your-site>/api/health` → `{"ok":true,…}`.

### Sign-in (prototype testing)

Every password is the same as the name. **Change them before real customers use the site**: everyone can change their own name, picture and password under **My profile** (operators: `/admin/profile`, also in the operator menu; owner: the picture next to *To-do list*, or `/owner/profile`). The owner can also reset operator passwords under Operators & Members → Edit Operators. The name is also the sign-in name.

| Role | URL | Name | Password |
|---|---|---|---|
| Operator | `/admin` | `Zeke` / `Qori` / `Mutya` | `Zeke` / `Qori` / `Mutya` |
| Owner | `/owner` | `owner` | `owner` |

Names are matched case-insensitively; passwords are case-sensitive.

### Starting over

The database keeps everything between deploys. To wipe it back to the empty starting state, either reset the branch in Neon's console, or
run `DATABASE_URL=<neon url> npm --prefix backend run seed:reset` from your computer.

## How the counter works (prototype rules)

- **Hours & the business day:** open 10.00, online bookings up to a last slot at 00.00, counter sessions must end by the
  closing time (02.30 at the latest). "Today" (revenue, closings, statistics) runs **03:00 → 03:00**, so a sale at 01:00
  counts for the night before. A 00.00 booking on a date means the first hour after that night's midnight.
  The owner changes hours, the no-show minutes (default 5) and the **starting cash** under Owner → Settings → Shop hours & money.
- **Closing (selisih):** expected cash = starting cash + cash taken since the previous closing − cash refunds; expected QRIS
  = QRIS taken since the previous closing − QRIS refunds. Two shifts in one day never count the same money twice.
  A gap is shown to the owner under Transactions, who marks it **resolved** with a note.
- **Shift gaps (selisih) & kasbon:** every cash or snack gap of a closing is settled by the owner under Transactions →
  **Shift gaps** as *Misinput* (counting/typing error, nothing owed) or *Add to kasbon* (a shortage the operator pays back;
  a snack kasbon also corrects stock to the shelf count). Kasbon shows in its own list until marked **Paid back**.
  A month's report (PDF / spreadsheet) only downloads once that month has no open gap, and it ends with the gap
  reconciliation (misinput, kasbon, kasbon still owed).
- **Redeeming points:** every reward is free play time on the TVs / rooms the owner ticks in Edit rewards, e.g.
  "Free Reguler PS5 · 1 jam" (TV 1–4) or "Free Private Room · 1 jam". Operators redeem from **★ Redeem points**
  (member + running bill + a reward that fits that unit) or in the payment popup once a member is attached. It takes
  exactly that time's price off the bill (the session's own rate); the points are spent — nothing is given back at
  checkout. × on the bill line is only for correcting a mistake (points back). Rewards never pay for snacks, and
  can't go on a bill already prepaid by QRIS.
- **Bookings start on time:** a booking's Start session unlocks at its slot time (17.00 booking → from 17.00).
- **Shop QRIS everywhere:** the QRIS the owner uploads shows on every counter payment, not just online bookings.
- **TV / room photos:** Owner → Stock & Rewards → TV & Room rates → Edit; tap a picture to change it.
- **Prepaid QRIS:** confirming a QRIS booking records the money right then (it counts in that shift's QRIS). At checkout
  only what's left (extra time, snacks, add-ons) is collected; a fully prepaid bill needs no payment.

- **Shifts:** an operator's shift starts when they sign in at `/admin` and ends with **End shift** (bottom of the operator menu).
  Customers see who is on duty on the home page; the owner sees it on Live and the desktop Overview.
  End shift (and so signing out) is only possible after the drawer is closed on the Closing page; payments taken after a
  closing mean closing again. The server enforces this.
- **Separate sign-ins:** the operator console and the owner pages keep their own sign-in, so both can be open on one device.
  The operator's is remembered on the device (an open shift survives a closed browser); the owner's lasts only while that
  browser tab is open, so an `/owner` link always asks for the password in a new tab or browser.
- **QRIS bookings:** the operator checks the merchant app and presses **Confirm QRIS** on the dashboard; only then can the session
  start. The customer's QRIS page switches to "Pembayaran diterima". Confirmed (paid) bookings are never released as no-shows.
- **Billing at the counter:** every started hour is charged in full, minimum 1 jam (stopwatch, or a fixed session stopped early).
- **Customers' own bookings:** the Booking tab (`/bookings`) lists a WhatsApp number's active bookings; Riwayat (`/bookings/history`) its past slips.
- **Owner bookings history:** Reports → Bookings history, every booking slip of the last 45 days.
- **Starting over between test rounds:** Owner → Settings → **Reset transactions** (type RESET + owner password). It wipes bookings,
  sessions, receipts, refunds, shift closings, logs and member points; accounts, rooms, snacks, add-ons, rewards and members stay.

## Backups

- **Any time:** Owner → Settings → **Download backup**. One JSON file with all data and images; passwords are not included.
- **Automatically, every day, into Google Drive:** add `BACKUP_KEY` (24+ random characters) in Vercel, redeploy, then follow
  [`docs/google-drive-backup.md`](docs/google-drive-backup.md) (a copy-paste Google Apps Script, about 10 minutes, once).
- Neon's own restore window on the free plan is only hours, so keep these.

## Live updates and the database

Open pages refresh every 5 s while someone is using them, every 30 s after 2 idle minutes, and pause after 15 idle minutes
("Live updates paused · tap anywhere") until someone touches the screen or returns to the tab. This lets Neon sleep and saves
its free compute hours when a screen is left open.

## Who opened which page (Vercel Logs)

Every page someone opens writes one line to **Vercel → your project → Logs**. Search for `VISIT`:

```
VISIT /admin/closing · Qori (operator) · Android phone · Chrome · device 7k3q9x
VISIT /tv/3 · guest · iPhone · Safari · device ab12cd
```

Staff appear by name, customers as `guest`; the device code is a random id per browser, so you can tell devices apart.
No IP addresses are logged. The automatic 5-second refreshes are not logged, only real page opens.
Vercel keeps these logs for a limited time (about an hour on the free Hobby plan, longer on Pro).

## Local development

Needs Node 20.19+ and a Postgres database: a free Neon *branch* (recommended, so tests never touch production) or a local Postgres.

```sh
npm run install:all
export DATABASE_URL=postgres://…      # Windows PowerShell: $env:DATABASE_URL="postgres://…"
npm run dev                           # API on :3001, UI on :5173 (Vite proxies /api)
```

Tests (`npm test`) wipe and re-seed `TEST_DATABASE_URL` (default: local `postgres://postgres:postgres@127.0.0.1:5432/rad_test`).
**Never point it at the production database.**

## Go-live checklist

- [ ] `/api/health` answers `ok`
- [ ] All four accounts sign in; passwords changed in the app before real use
- [ ] QRIS image + exact amount verified on a real test booking
- [ ] A test booking left unattended is released 15 min after its start time
- [ ] Neon: point-in-time restore is on (default history window on the free plan is short, so consider upgrading for longer backups)
