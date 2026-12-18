# TypingKarle Billing & Admin Panel

Standalone service that adds subscription plans, Razorpay payments, license keys and an admin
panel on top of the TypingKarle desktop app — without modifying the app itself.

- **Pricing page** — `/pricing` (customer picks a plan and pays)
- **Admin panel** — `/admin` (you set prices, see customers, payments, licenses)
- **License API** — `/api/license/validate` and `/api/license/activate` for the desktop app
- **Database** — SQLite file (easy backups, no extra service needed)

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

With `PAYMENTS_TEST_MODE=1`, checkout instantly issues a license without charging. Set it back
to `0` when Razorpay is connected.

## Razorpay setup

1. Create an account at <https://razorpay.com> and complete KYC.
2. Dashboard → **Account & Settings → API Keys** → generate **Live** keys.
3. Put them in the server environment:

   ```
   RAZORPAY_KEY_ID=rzp_live_...
   RAZORPAY_KEY_SECRET=...
   ```

4. Dashboard → **Account & Settings → Webhooks** → **Add webhook**:
   - URL: `https://your-domain.com/api/webhooks/razorpay`
   - Secret: a long random string (also put it in `RAZORPAY_WEBHOOK_SECRET`)
   - Events: `payment.captured` (and optionally `payment.failed`)
5. Restart the server. The admin **Settings** page shows whether Razorpay is connected.

> Payments are created through the Orders API, so money settles in your Razorpay account.
> The webhook is a safety net: even if the customer closes the browser after paying, the
> license is issued automatically.

## Deploy to the cloud

### Render (recommended, easiest)

1. Push this repo to GitHub.
2. Render → **New → Web Service** → connect the repo.
3. Settings:
   - **Root directory**: `billing`
   - **Runtime**: Docker (uses `billing/Dockerfile`) — or Node with build `npm install`, start `npm start`
   - **Health check path**: `/healthz`
4. Add a **Disk**:
   - Mount path: `/var/data`
   - Size: 1 GB (enough for tens of thousands of customers)
5. Environment variables:

   ```
   NODE_ENV=production
   PUBLIC_BASE_URL=https://your-app.onrender.com
   ADMIN_PASSWORD=<strong password>
   SESSION_SECRET=<64 random hex chars>
   DATABASE_PATH=/var/data/billing.db
   RAZORPAY_KEY_ID=rzp_live_...
   RAZORPAY_KEY_SECRET=...
   RAZORPAY_WEBHOOK_SECRET=...
   PAYMENTS_TEST_MODE=0
   ```

6. Deploy. Then open `https://your-app.onrender.com/admin` and log in.

You can also use `render.yaml` in this folder (Blueprint deploy) — create the service from the
Blueprint, then fill in the secret env vars in the Render dashboard.

Generate secrets with:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

### Railway / VPS

- Any Node 20+ host works. Mount a persistent volume and set `DATABASE_PATH` inside it.
- Docker: `docker build -t typingkarle-billing ./billing` then run with a mounted volume:
  `docker run -d -p 4000:4000 -v billing-data:/var/data --env-file billing/.env typingkarle-billing`
- Put HTTPS in front (Caddy, Nginx, or the host's built-in TLS). Razorpay checkout requires HTTPS
  in production.

## Connecting the desktop app (later step)

The app currently uses its own license server. When you are ready, point its activation call at
this service:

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

Everything lives in one SQLite file (`DATABASE_PATH`, default `billing/data/billing.db`).
Download it from the Render disk (or your VPS) regularly. To back up while running:

```powershell
# SQLite WAL mode: use the backup command, not a plain copy
sqlite3 data/billing.db ".backup 'backup.db'"
```

## Environment reference

| Variable | Required | Description |
| --- | --- | --- |
| `PORT` | no | Server port (default 4000) |
| `NODE_ENV` | prod | Set `production` when deployed |
| `PUBLIC_BASE_URL` | prod | Public HTTPS URL, used in links and webhook info |
| `ADMIN_PASSWORD` | yes | Admin panel password |
| `SESSION_SECRET` | yes | Signs admin cookies (32+ random bytes) |
| `LICENSE_SIGNING_SECRET` | no | Signs license responses (falls back to session secret) |
| `DATABASE_PATH` | no | SQLite file path (default `data/billing.db`) |
| `RAZORPAY_KEY_ID` | for payments | Razorpay API key id |
| `RAZORPAY_KEY_SECRET` | for payments | Razorpay API key secret |
| `RAZORPAY_WEBHOOK_SECRET` | for payments | Webhook secret you set in Razorpay |
| `PAYMENTS_TEST_MODE` | no | `1` = simulate payments (never in production) |
| `CORS_ORIGIN` | no | Optional origin allowed to call the public API |

## Security notes

- Admin password is hashed-compared in constant time; login is rate-limited per IP.
- Sessions are HMAC-signed, HttpOnly, SameSite=Strict cookies; all admin mutations require the
  `X-Requested-With: fetch` header (CSRF protection).
- Production refuses to start with the default password.
- Razorpay payment signatures and webhook signatures are verified with `crypto.timingSafeEqual`.
- Payment processing is idempotent: duplicate webhooks / verify calls never issue two licenses.
- Keep `.env` out of git (already in `.gitignore`).
