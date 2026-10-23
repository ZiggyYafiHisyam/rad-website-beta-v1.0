# RAD Playstation — React frontend

A React + JSX + CSS port of the single-file prototype (kept for reference in `docs/archive/`), wired to the
backend API. Pages are reached by URL (react-router).

## Run

```bash
cd frontend
npm install
npm run dev      # http://localhost:5173
npm run build    # production build in dist/
```

## Routes

| Path | Page |
| --- | --- |
| `/` | Customer · Home |
| `/tv/:id` | Customer · TV / room detail + booking (today … 7 days ahead) |
| `/payment/cash/:id` | Customer · booked, pay cash at location |
| `/payment/qris/:id` | Customer · static QRIS + exact amount; follows the booking's real status |
| `/member` | Customer · membership points |
| `/feedback` | Customer · anonymous feedback |
| `/admin/login` | Operator · start shift |
| `/admin/home` | Operator · dashboard (billing, bookings, refunds, requests) |
| `/admin/inventory` | Operator · inventory (read only) + room state |
| `/admin/closing` | Operator · shift closing |
| `/owner/login` | Owner · sign in |
| `/owner/live` | Owner · live floor |
| `/owner/stats` | Owner · statistics + report download |
| `/owner/reports` | Owner · refunds, audit log, feedback |
| `/owner/history` | Owner · receipts, settled refunds, shift summaries |
| `/owner/people` | Owner · operators, membership requests, members |
| `/owner/stock` | Owner · snacks, rates, add-ons, redeem catalog |
| `/owner/desktop` | Owner · desktop console |

### URL routing

`src/routes.js` is the one map of which URLs are pages. Anything else is redirected:

| You open | You land on |
| --- | --- |
| `/admin`, `/admin/<unknown>` | `/admin/login` |
| `/owner`, `/owner/<unknown>` | `/owner/login` |
| a page with extra segments, e.g. `/admin/home/x` | that page, `/admin/home` |
| a trailing slash, e.g. `/owner/stats/` | `/owner/stats` |
| any other unknown path | `/` |

`vercel.json` serves `index.html` for every path that is not a built file, and `src/App.jsx` redirects
anything that is not a page using `resolveRedirect` from `src/routes.js`. That is the only router; when adding a
page, add its path to `src/routes.js` and a `<Route>` in `src/App.jsx`.

### Talking to the API

`src/store/api.js` calls `VITE_API_URL + /api/...` (empty in dev, where Vite proxies `/api` to `localhost:3001`).
If no API answers, the app shows "Can't reach the server". The bundled demo snapshot (`src/demo/snapshot.json`,
regenerate with `npm run demo:snapshot` in `backend/`) is used only when the build sets `VITE_DEMO_FALLBACK=true`.
All build-time settings are in [`.env.example`](.env.example).

### Phones and computers

Computers and tablets get the layout as designed. Phones use fit-to-page: each page is laid out
at a fixed width and the browser scales it to exactly fill the screen, so it looks the same on
any phone and any browser (Chrome old and new, Safari, Samsung Internet, Firefox):

| Pages | Layout width on a phone |
| --- | --- |
| Customer + owner app pages | 480px |
| Operator pages (navbar + desktop page) | 1212px |
| Owner desktop console | 980px |

- `src/viewport.js` sets this per page, and `index.html` runs the same rule inline before the
  first paint. It also measures the visible screen height (`--app-h`), because older browsers
  put `100vh` under the address bar.
- `src/styles/app.css` turns off mobile text autosizing and, on narrow screens, lets the app
  pages fill the phone and keeps popups inside the screen.
- The build targets older browsers too (`vite.config.js`).

## Layout

```
src/
  main.jsx, App.jsx        router + global modals
  styles/app.css           the prototype's stylesheet (sidebar rules removed)
  assets/                  images that were inlined as base64
  store/                   state + logic, ported function by function
    state.js               all state and seed data, notify()/useStore()
    members.js             points engine, members, requests, notices, rewards
    inventory.js           snacks, add-ons, rates, room state, bookings lookup
    billing.js             billing timers, bookings, mid-session charges, payments, counter orders
    refunds.js  closing.js  stats.js  reports.js (CSV / PDF export)  audit.js  customer.js  desk.js
  components/              shared UI: phone frame + tabs, modals, document bodies, admin/owner lists
  pages/customer|admin|owner/   one component per page
```

Everything the server owns is loaded from the API (`GET /api/state`, polled every 5 s) and every write answers with a
fresh snapshot. Only the owner's sign-in token and UI choices live in the browser.
