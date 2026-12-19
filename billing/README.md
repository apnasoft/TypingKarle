# TypingKarle Billing & Admin Panel

Standalone service that adds subscription plans, Razorpay payments, license keys and an admin
panel on top of the TypingKarle desktop app — without modifying the app itself.

- **Pricing page** — `/pricing` (customer picks a plan and pays)
- **Admin panel** — `/admin` (you set prices, see customers, payments, licenses)
- **License API** — `/api/license/validate` and `/api/license/activate` for the desktop app
- **Database** — [Turso](https://turso.tech) cloud database (free, SQLite-compatible, no credit
  card) when `TURSO_DATABASE_URL` is set; otherwise a local SQLite file for development

## What you can do

| Area | Features |
| --- | --- |
| Plans | Add / edit / hide plans, set any price in ₹, 30/90/180/365 days (any number of days) |
| Customers | Auto-created on checkout, or added manually |
| Subscriptions | Create manually (cash/UPI), extend, cancel |
| Payments | Recorded automatically from Razorpay, or manually |
| Licenses | Generated automatically on payment, revoke, reset PC binding |
| Settings | Brand name, support email/phone/WhatsApp, checkout note |

## Local test (no Razorpay account needed)

```powershell
cd C:\Users\JS\source\repos\TypingKarle\billing
npm install
Copy-Item .env.example .env
# Edit .env: set ADMIN_PASSWORD and PAYMENTS_TEST_MODE=1
npm start
```

Open:

- Admin: <http://localhost:4000/admin> (password from `.env`)
- Pricing: <http://localhost:4000/pricing>

When `TURSO_DATABASE_URL` is empty, data is stored in `billing/data/billing.db`. With
`PAYMENTS_TEST_MODE=1`, checkout instantly issues a license without charging. Set it back to `0`
when Razorpay is connected.

## Free cloud hosting (no credit card)

Use **Render free web service** for the server and **Turso free database** for storage. Render's
free service has an ephemeral disk, so the database lives in Turso instead — your plans, customers
and licenses stay safe across restarts and redeploys.

> Note: Render free services sleep after ~15 minutes of inactivity. The first visit after sleeping
> takes 30–60 seconds to wake up. Turso free plan allows 100 databases, 5 GB storage and plenty of
> reads/writes for a small business.

### Step 1 — Create the Turso database

1. Sign up at <https://app.turso.tech/signup> (GitHub / Google / email — no card).
2. Create a database, e.g. `typingkarle`.
3. Copy the **Database URL** (`libsql://typingkarle-<your-org>.turso.io`).
4. Create a **Database Token** (read & write) and copy it.

### Step 2 — Deploy on Render

1. Push this repo to GitHub (already done for `sonu-coder0/TypingKarle`).
2. Go to <https://dashboard.render.com> → sign in with GitHub (no card needed for free plan).
3. **New → Blueprint** → choose the `sonu-coder0/TypingKarle` repo. Render reads `render.yaml`
   from the repo root.
4. Fill the environment variables it asks for:
   - `ADMIN_PASSWORD` — a strong password for the admin panel
   - `TURSO_DATABASE_URL` — the URL from step 1
   - `TURSO_AUTH_TOKEN` — the token from step 1
   - Razorpay keys can be left empty for now
5. Click **Apply / Deploy** and wait for the deploy to finish.
6. Open `https://<your-service>.onrender.com/admin` and log in with `ADMIN_PASSWORD`.

`SESSION_SECRET` is generated automatically by the Blueprint. `PUBLIC_BASE_URL` is detected from
Render's `RENDER_EXTERNAL_URL`, so links and webhook URLs work without extra configuration.

The Blueprint deploys with `PAYMENTS_TEST_MODE=1` so you can test checkout immediately without
Razorpay. Once Razorpay keys are added, set `PAYMENTS_TEST_MODE=0` in Render → Environment.

### Step 3 — Connect Razorpay (when ready)

1. Create an account at <https://razorpay.com> and complete KYC.
2. Dashboard → **Account & Settings → API Keys** → generate **Live** keys.
3. In Render → your service → **Environment**, add:

   ```
   RAZORPAY_KEY_ID=rzp_live_...
   RAZORPAY_KEY_SECRET=...
   RAZORPAY_WEBHOOK_SECRET=...
   PAYMENTS_TEST_MODE=0
   ```

4. In Razorpay → **Account & Settings → Webhooks** → **Add webhook**:
   - URL: `https://<your-service>.onrender.com/api/webhooks/razorpay`
   - Secret: a long random string (same value as `RAZORPAY_WEBHOOK_SECRET`)
   - Events: `payment.captured` (and optionally `order.paid`)
5. Save and restart/redeploy the service. The admin **Settings** page shows whether Razorpay is
   connected.

> Payments are created through the Orders API, so money settles in your Razorpay account.
> The webhook is a safety net: even if the customer closes the browser after paying, the
> license is issued automatically.

Generate secrets with:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

### Other hosts (Railway / VPS)

- Any Node 20+ host works. Set `TURSO_DATABASE_URL` + `TURSO_AUTH_TOKEN` (recommended), or mount a
  persistent volume and set `DATABASE_PATH` inside it.
- Docker: `docker build -t typingkarle-billing ./billing` then run:
  `docker run -d -p 4000:4000 --env-file billing/.env typingkarle-billing`
- Put HTTPS in front (Render does this automatically). Razorpay checkout requires HTTPS in
  production.

## Connected to the TypingKarle app (My Plan page)

The app's **My Plan** page (`/#/subscription`) talks directly to this service:

- `GET /api/plans` and `GET /api/public/settings` — live plans, prices, test-mode flag.
- `POST /api/checkout/start` — starts checkout for the signed-in user; in test mode (or for a
  free plan) it returns `paid: true` with the license key immediately, otherwise it returns a
  Razorpay order for Razorpay Checkout.
- `POST /api/checkout/verify` — verifies the Razorpay payment signature and issues the license.
- `GET /api/license/validate?key=TK-...` — used by the "Already have a license key?" box in My
  Plan to activate a key bought elsewhere (e.g. the hosted `/pricing` page).
- `GET /api/account/status` — called with the app's Supabase access token
  (`Authorization: Bearer <token>`). The server verifies the token with Supabase, finds the
  customer by email and returns the active plan, expiry and license key so My Plan can restore
  the user's plan on any device.

When a purchase or key activation succeeds, the app saves the plan expiry in its own Supabase
profile (`tw_users`: `subscription_status = "pro"`, `subscription_ends_at`, `web_ends_at`,
`software_ends_at`, `efficiency_ends_at`) and unlocks Pro immediately.

**CORS:** the public API sends CORS headers for the TypingKarle web app origins, localhost and the
Electron app by default (see `DEFAULT_CORS_ORIGINS` in `src/config.js`). To change the allow-list
set `CORS_ORIGIN` (comma separated) in Render → Environment; `*` allows every origin. The Render
free service sleeps after ~15 minutes of inactivity, so the first request can take 30–60 seconds;
the My Plan page shows a "waking up / Retry" message for this.

## Connecting the desktop app (license activation)

The desktop app can also bind a license key to a PC with this service:

```
POST https://your-domain.com/api/license/activate
Content-Type: application/json

{ "key": "TK-XXXX-XXXX-XXXX", "machine_id": "<stable machine id>" }
```

Response:

```json
{
  "valid": true,
  "key": "TK-XXXX-XXXX-XXXX",
  "plan": "3 Months",
  "expires_at": "2027-03-11T00:00:00.000Z",
  "activated_at": "2026-12-11T10:00:00.000Z",
  "machine_bound": true,
  "signature": "<HMAC-SHA256 of key|expires_at|machine_id>"
}
```

Validation (without binding):

```
GET /api/license/validate?key=TK-...&machine_id=...
```

- First `activate` binds the key to that machine id. Later calls from a different machine return
  `{ "valid": false, "reason": "machine_mismatch" }`.
- Use **Reset PC** in the admin Licenses page to move a customer to a new computer.
- `signature` lets the app verify the response offline with `LICENSE_SIGNING_SECRET`.

## Data & backups

- **Cloud (Turso):** data lives in your Turso database. You can inspect or export it from the
  Turso dashboard, or with the Turso CLI (`turso db shell <db-name> .dump`).
- **Local development:** data lives in `DATABASE_PATH` (default `billing/data/billing.db`).

## Environment reference

| Variable | Required | Description |
| --- | --- | --- |
| `PORT` | no | Server port (default 4000; Render sets it automatically) |
| `NODE_ENV` | prod | Set `production` when deployed |
| `PUBLIC_BASE_URL` | no | Public HTTPS URL; auto-detected from `RENDER_EXTERNAL_URL` on Render |
| `ADMIN_PASSWORD` | yes | Admin panel password (production refuses the default) |
| `SESSION_SECRET` | prod | Signs admin cookies (32+ random bytes); production refuses to start without it |
| `LICENSE_SIGNING_SECRET` | no | Signs license responses (falls back to session secret) |
| `TURSO_DATABASE_URL` | cloud | Turso database URL (`libsql://...`); empty = local SQLite file |
| `TURSO_AUTH_TOKEN` | cloud | Turso database token (needed with `TURSO_DATABASE_URL`) |
| `DATABASE_PATH` | no | Local SQLite file path when Turso is not used (default `data/billing.db`) |
| `RAZORPAY_KEY_ID` | for payments | Razorpay API key id |
| `RAZORPAY_KEY_SECRET` | for payments | Razorpay API key secret |
| `RAZORPAY_WEBHOOK_SECRET` | for payments | Webhook secret you set in Razorpay |
| `PAYMENTS_TEST_MODE` | no | `1` = simulate payments (use `0` in production once Razorpay is connected) |
| `CORS_ORIGIN` | no | Comma-separated browser origins allowed to call the public API. Empty = built-in defaults (TypingKarle web app, localhost, Electron); `*` = any origin |
| `SUPABASE_URL` | no | Supabase project URL used to verify app tokens for `/api/account/status` (defaults to the TypingKarle project) |
| `SUPABASE_ANON_KEY` | no | Supabase publishable/anon key for the same check (public-safe; defaults to the TypingKarle key) |

## Security notes

- Admin password is hashed-compared in constant time; login is rate-limited per IP.
- Sessions are HMAC-signed, HttpOnly, SameSite=Strict cookies; all admin mutations require the
  `X-Requested-With: fetch` header (CSRF protection).
- Production refuses to start with the default admin password or without `SESSION_SECRET`.
- Razorpay payment signatures and webhook signatures are verified with `crypto.timingSafeEqual`.
- Payment processing is idempotent: duplicate webhooks / verify calls never issue two licenses.
- Keep `.env` out of git (already in `.gitignore`). Database credentials live only in Render's
  environment variables.
