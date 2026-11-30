# Railway-only deployment plan

Written 2026-11-30, based on `beta` @ `b3dc170`.

**Status: plan only.** No app code has changed. Do not deploy this branch as a one-server setup yet.
Until the changes below are made, `README.md` and `pre-deployment-plan.md` still describe Vercel + Railway.

## Decision

Run the frontend, API and SQLite database on **one Railway service**.

Why: Vercel's Hobby plan is limited to personal or non-commercial use, and RAD Playstation is a business.
One server also removes the cross-site setup between frontend and API.

| Need | Where | Cost |
|---|---|---|
| Frontend, API, database | Railway Hobby (volume at `/data`, Singapore) | $5/month, includes $5 of usage; extra is billed |
| Deploy from GitHub, variables, HTTPS, `*.up.railway.app` | Railway | Included |
| Captcha | Cloudflare Turnstile | Free |
| Backups (Litestream) | Cloudflare R2 | Free within its allowance |
| Custom domain | Domain registrar | Paid yearly, price not checked |

$5 is about Rp91.875/month at Rp18.375 per US$ (checked 2026-11-30), before tax and bank fees.
Whether the app fits inside the included usage is an estimate: check the usage page after week one.

Sources: <https://railway.com/pricing> · <https://vercel.com/legal/terms>

## Code changes

1. **`backend/src/server.js`**
   - Serve `frontend/dist`: static files, long cache on `/assets`, `index.html` fallback for non-API routes.
   - Replace the JSON response on `/`.
   - Limit `Cache-Control: no-store` to `/api` and `index.html` (it is global now).
   - Move the headers from `vercel.json` here (`Referrer-Policy`, `Permissions-Policy`).
   - Drop the empty `CORS_ORIGIN` warning; same-origin needs no CORS.
2. **`backend/Dockerfile`**
   - Add a stage that builds the frontend and copy `dist` into the image, keeping the path the server expects.
   - Declare each needed `VITE_*` as a build `ARG` so Railway variables reach the build.
3. **`.dockerignore`**: stop excluding `frontend` (keep `node_modules`, `dist` and env files out).
4. **`railway.json`**: add `frontend/**` to `watchPatterns`.
5. **Env examples**: leave `VITE_API_URL` empty, `CORS_ORIGIN` not needed, merge the notes for one service.
6. **`vercel.json`**: remove, but only when the live Vercel site is ready to be retired (see Risks).
7. **Docs**: update `README.md` and `pre-deployment-plan.md` (its lower half is already outdated).
8. **Tests**: cover the static files, the page fallback and unknown `/api` routes returning 404.

## Deploy steps (after the code changes)

1. `npm run install:all`, `npm test`, `npm run build`.
2. Railway: new project from GitHub, Root Directory empty, volume at `/data`, region Singapore.
3. Variables: `NODE_ENV`, `AUTH_SECRET`, `SEED_OPERATOR_PASSWORD`, `SEED_OWNER_PASSWORD`, `TRUST_PROXY=1`,
   `RAD_DB=/data/rad.sqlite`, `TURNSTILE_SECRET_KEY`, `VITE_TURNSTILE_SITE_KEY`, `LITESTREAM_*`.
4. Add the real QRIS image at `frontend/public/qris.png`.
5. Generate the domain, add it to Turnstile, clear any `[warn]` log lines.
6. Run `scripts/restore-test.sh` through `railway ssh`.
7. Change passwords in the app, count in snack stock, set the opening cash, check rates.
8. Test booking, QRIS amount, 15-minute no-show release, abuse limits and owner reports.
9. Add the custom domain and an uptime monitor on `/api/health`.

## Risks

- **Live site:** `main` is what Vercel deploys today. Merging the removal of `vercel.json` changes that site,
  so decide the cutover first.
- **Secrets:** `VITE_*` values are visible in the browser. Keep secret keys in backend variables only,
  and never commit real keys.
- **One server:** if it is down, both site and API are down. The counter falls back to the offline edition.
- **Redeploys:** frontend edits now redeploy the API too, so expect a short interruption. Deploy outside shop hours.

## Later

httpOnly cookie (simpler once same-origin), Sentry, staging environment, dynamic QRIS gateway,
WhatsApp confirmation, receipt printing.
