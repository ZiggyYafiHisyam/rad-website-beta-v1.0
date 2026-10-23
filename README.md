# rad-website-beta-v1.0

RAD Playstation online web: customer booking, operator console, owner console.

| Folder | What | Deployed to |
|---|---|---|
| `frontend/` | React + Vite app, the only frontend | **Vercel** (static build), configured by `vercel.json` |
| `backend/` | Express + SQLite API | **Railway** (Docker + persistent volume + Litestream backups), configured by `railway.json` and `backend/Dockerfile` |
| `docs/archive/` | the original single-file HTML prototype, for reference only (not built or served) | none |

Local dev: `npm run install:all` once, then `npm run dev` starts the API (:3001) and the UI (:5173). Vite proxies `/api`, so no env vars are needed locally. Run tests with `npm test`.

---

## Deploy

What you need: a GitHub repo (this one), a Railway account, a Vercel account, Cloudflare (free) for Turnstile and R2.

### 1. Railway: API + database

1. **New Project → Deploy from GitHub repo**, pick this repo and the branch to deploy (`beta` for staging).
   Leave **Root Directory empty**. `railway.json` tells Railway to build `backend/Dockerfile`, health-check `/api/health`, run one replica and restart on failure.
2. **Add a volume** (service → Settings → Volumes), mount path **`/data`**. SQLite lives at `/data/rad.sqlite`.
3. **Region**: Settings → Region → Southeast Asia (Singapore).
4. **Variables**: paste [`backend/.env.example`](backend/.env.example) and fill in:
   - `AUTH_SECRET`: 32+ random chars (`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`)
   - `SEED_OPERATOR_PASSWORD`, `SEED_OWNER_PASSWORD`: 8+ chars, used once when the database is created
   - `CORS_ORIGIN`: your Vercel URL, e.g. `https://rad-playstation.vercel.app` (add the custom domain later, comma-separated)
   - `TRUST_PROXY=1`
   - `TURNSTILE_SECRET_KEY` (step 3)
   - `LITESTREAM_*` (step 4)
5. **Networking → Generate Domain** (or add your custom API domain). Copy the URL for Vercel.

In production the server **refuses to start** without `AUTH_SECRET` or with the public demo passwords, and it never seeds demo data unless `SEED_DEMO=1`.

### 2. Vercel: the site

1. **Add New → Project**, import this repo. Leave **Root Directory as the repo root**. `vercel.json` installs and builds `frontend/` and serves `frontend/dist`.
2. **Environment Variables**: see [`frontend/.env.example`](frontend/.env.example):
   - `VITE_API_URL` = the Railway URL from step 1.5 (no trailing slash)
   - `VITE_TURNSTILE_SITE_KEY` (step 3)
   - optional: `VITE_SHOP_WHATSAPP`, `VITE_SHOP_ADDRESS`, `VITE_SHOP_NEWS`, `VITE_QRIS_IMAGE_URL`
3. **QRIS image**: put the shop's static QRIS at `frontend/public/qris.png`, or point `VITE_QRIS_IMAGE_URL` at a hosted copy. Until then the QRIS page tells customers to pay at the counter.
4. Deploy. Vercel builds production from `main` and a preview URL for every other branch (`beta` included). Env vars can be scoped per environment: give **Preview** the staging Railway URL and **Production** the live one.

> The live site on `main` keeps its current demo setup until `beta` is merged. After merging, Production **must** have `VITE_API_URL` set. The demo fallback is off by default, so a site without an API shows "Can't reach the server" instead of fake data (`VITE_DEMO_FALLBACK=true` brings the demo back for design previews only).

### 3. Cloudflare Turnstile (captcha on the booking form)

Cloudflare dashboard → Turnstile → **Add site** → add the Vercel domain(s) → Managed mode.
Site key → Vercel `VITE_TURNSTILE_SITE_KEY`. Secret key → Railway `TURNSTILE_SECRET_KEY`.

### 4. Backups: Cloudflare R2 + Litestream

1. R2 → **Create bucket** (e.g. `rad-backup`).
2. R2 → **Manage API tokens** → Create token with *Object Read & Write* on that bucket.
3. Railway variables: `LITESTREAM_BUCKET=rad-backup`, `LITESTREAM_ENDPOINT=https://<ACCOUNT_ID>.r2.cloudflarestorage.com`, `LITESTREAM_ACCESS_KEY_ID`, `LITESTREAM_SECRET_ACCESS_KEY`.
4. Redeploy. Logs should show `Backups: Litestream -> s3://rad-backup/rad.sqlite`. Every change streams to R2 within about a second, with 30 days of history.
5. **Restore drill before the first real booking**: `railway ssh` into the service, then `sh scripts/restore-test.sh`. It restores into a scratch file and checks integrity and row counts. If the volume is ever lost, the next start restores the newest backup automatically.

### 5. Custom domain, monitoring

- Vercel → Domains (site, e.g. `radplaystation.id`), Railway → Networking → Custom Domain (API, e.g. `api.radplaystation.id`). HTTPS is automatic on both. Update `CORS_ORIGIN` and `VITE_API_URL`, then redeploy Vercel.
- Uptime: point UptimeRobot / Better Stack at `https://<api>/api/health`.

### Go-live checklist

- [ ] `npm test` passes
- [ ] Railway logs show no `[warn]` lines (CORS, TRUST_PROXY, Turnstile, Litestream)
- [ ] Owner and operator passwords changed in the app after first sign-in
- [ ] QRIS image + exact amount verified on a real test booking
- [ ] A test booking left unattended is released 15 min after its start time
- [ ] `scripts/restore-test.sh` passed
- [ ] Outage plan agreed with the owner: if the site is down, the counter uses the offline edition (Track B)
