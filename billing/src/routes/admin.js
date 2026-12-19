import express from "express";
import { config, razorpayConfigured } from "../config.js";
import { db } from "../db.js";
import { requireAdmin } from "../auth.js";
import { addDays, HttpError, nowIso } from "../util.js";
import {
  createSubscription,
  getOrCreateCustomer,
  getSettings,
  issueLicense,
  licenseWithComputed,
  updateSetting,
} from "../services.js";

const router = express.Router();
router.use(requireAdmin);

function safeJson(value, fallback) {
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function serializePlan(row) {
  return {
    ...row,
    features: safeJson(row.features, []),
    active: Boolean(row.active),
    popular: Boolean(row.popular),
  };
}

function subscriptionStatus(row, now = nowIso()) {
  if (row.status !== "active") return row.status || "cancelled";
  return new Date(row.expires_at).getTime() > new Date(now).getTime() ? "active" : "expired";
}

// Adds the customer's current access summary and the subscription the admin
// "Deactivate"/"Activate" shortcut should act on.
async function attachCustomerAccess(customers) {
  if (!customers.length) return customers;
  const now = nowIso();
  const nowMs = new Date(now).getTime();
  const subs = await db.all(
    "SELECT id, customer_id, plan_name, starts_at, expires_at, status FROM subscriptions ORDER BY id DESC",
  );
  const byCustomer = new Map();
  for (const sub of subs) {
    if (!byCustomer.has(sub.customer_id)) byCustomer.set(sub.customer_id, []);
    byCustomer.get(sub.customer_id).push(sub);
  }
  const rank = (sub) => {
    const status = subscriptionStatus(sub, now);
    if (status === "active") return 0;
    if (status === "inactive") return 1;
    if (status === "expired") return 2;
    if (status === "cancelled") return 3;
    return 4;
  };
  for (const customer of customers) {
    const list = byCustomer.get(customer.id) || [];
    const active =
      list
        .filter((sub) => subscriptionStatus(sub, now) === "active")
        .sort(
          (a, b) =>
            new Date(b.expires_at).getTime() - new Date(a.expires_at).getTime() || b.id - a.id,
        )[0] || null;
    const target =
      list.slice().sort((a, b) => rank(a) - rank(b) || b.id - a.id)[0] || null;
    customer.access_status = active ? "active" : target ? subscriptionStatus(target, now) : "free";
    customer.current_plan_name = active?.plan_name || target?.plan_name || null;
    customer.current_expires_at = active?.expires_at || null;
    customer.toggle_subscription_id = target?.id ?? null;
    customer.toggle_active = Boolean(active);
    customer.latest_expiry = active?.expires_at || null;
  }
  return customers;
}

function planInput(body, existing = null) {
  const name = String(body.name ?? existing?.name ?? "").trim();
  const tagline = String(body.tagline ?? existing?.tagline ?? "").trim();
  const durationDays = Math.round(Number(body.duration_days ?? existing?.duration_days));
  const pricePaise =
    body.price_paise !== undefined
      ? Math.round(Number(body.price_paise))
      : body.price !== undefined
        ? Math.round(Number(body.price) * 100)
        : existing?.price_paise;

  if (name.length < 2 || name.length > 60) {
    throw new HttpError(400, "Plan name must be 2-60 characters");
  }
  if (!Number.isFinite(durationDays) || durationDays < 1 || durationDays > 3650) {
    throw new HttpError(400, "Duration must be between 1 and 3650 days");
  }
  if (!Number.isFinite(pricePaise) || pricePaise < 0 || pricePaise > 100000000) {
    throw new HttpError(400, "Price is not valid");
  }

  let features;
  if (Array.isArray(body.features)) features = body.features;
  else if (typeof body.features === "string") features = body.features.split("\n");
  else features = existing ? safeJson(existing.features, []) : [];

  features = features.map((item) => String(item).trim()).filter(Boolean).slice(0, 12);

  return {
    name,
    tagline,
    durationDays,
    pricePaise,
    features: JSON.stringify(features),
    active: body.active !== undefined ? (body.active ? 1 : 0) : (existing?.active ?? 1),
    popular: body.popular !== undefined ? (body.popular ? 1 : 0) : (existing?.popular ?? 0),
    sortOrder: Math.round(Number(body.sort_order ?? existing?.sort_order ?? 0)) || 0,
  };
}

router.get("/session", (req, res) => res.json({ authenticated: true }));

router.get("/config", (req, res) => {
  res.json({
    razorpay_configured: razorpayConfigured(),
    test_mode: config.testMode,
    currency: config.currency,
    public_base_url: config.publicBaseUrl,
    webhook_url: `${config.publicBaseUrl}/api/webhooks/razorpay`,
    pricing_url: `${config.publicBaseUrl}/pricing`,
  });
});

router.get("/overview", async (req, res) => {
  const now = nowIso();
  const monthStart = new Date();
  monthStart.setUTCDate(1);
  monthStart.setUTCHours(0, 0, 0, 0);
  const soon = addDays(now, 7);
  const twoWeeks = addDays(now, 14);

  const series = [];
  const today = new Date();
  for (let i = 5; i >= 0; i -= 1) {
    const date = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - i, 1));
    series.push({
      key: date.toISOString().slice(0, 7),
      label: date.toLocaleString("en-IN", { month: "short", timeZone: "UTC" }),
      amount_paise: 0,
    });
  }
  const seriesStart = `${series[0].key}-01T00:00:00.000Z`;

  const [
    customersCount,
    activeSubsCount,
    expiring7Count,
    activeLicensesCount,
    revenueRow,
    monthRevenueRow,
    recentPayments,
    expiring,
    paidRows,
  ] = await Promise.all([
    db.get("SELECT COUNT(*) AS count FROM customers"),
    db.get(
      "SELECT COUNT(*) AS count FROM subscriptions WHERE status = 'active' AND expires_at > ?",
      [now],
    ),
    db.get(
      `
        SELECT COUNT(*) AS count FROM subscriptions
        WHERE status = 'active' AND expires_at > ? AND expires_at <= ?
      `,
      [now, soon],
    ),
    db.get(
      "SELECT COUNT(*) AS count FROM licenses WHERE status = 'active' AND expires_at > ?",
      [now],
    ),
    db.get("SELECT COALESCE(SUM(amount_paise), 0) AS total FROM payments WHERE status = 'paid'"),
    db.get(
      `
        SELECT COALESCE(SUM(amount_paise), 0) AS total FROM payments
        WHERE status = 'paid' AND paid_at >= ?
      `,
      [monthStart.toISOString()],
    ),
    db.all(
      `
      SELECT p.*, c.name AS customer_name, pl.name AS plan_name
      FROM payments p
      LEFT JOIN customers c ON c.id = p.customer_id
      LEFT JOIN plans pl ON pl.id = p.plan_id
      ORDER BY p.id DESC LIMIT 8
    `,
    ),
    db.all(
      `
      SELECT s.*, c.name AS customer_name, c.phone AS customer_phone
      FROM subscriptions s
      JOIN customers c ON c.id = s.customer_id
      WHERE s.status = 'active' AND s.expires_at > ? AND s.expires_at <= ?
      ORDER BY s.expires_at ASC LIMIT 8
    `,
      [now, twoWeeks],
    ),
    db.all(
      "SELECT amount_paise, paid_at FROM payments WHERE status = 'paid' AND paid_at >= ?",
      [seriesStart],
    ),
  ]);

  const stats = {
    customers: Number(customersCount?.count ?? 0),
    active_subscriptions: Number(activeSubsCount?.count ?? 0),
    expiring_7_days: Number(expiring7Count?.count ?? 0),
    active_licenses: Number(activeLicensesCount?.count ?? 0),
    revenue_paise: Number(revenueRow?.total ?? 0),
    month_revenue_paise: Number(monthRevenueRow?.total ?? 0),
  };

  const seriesMap = new Map(series.map((item) => [item.key, item]));
  for (const payment of paidRows) {
    const item = seriesMap.get(String(payment.paid_at).slice(0, 7));
    if (item) item.amount_paise += Number(payment.amount_paise);
  }

  res.json({ stats, recent_payments: recentPayments, expiring, revenue_series: series });
});

router.get("/plans", async (req, res) => {
  const rows = await db.all("SELECT * FROM plans ORDER BY sort_order ASC, duration_days ASC");
  res.json({ plans: rows.map(serializePlan) });
});

router.post("/plans", async (req, res) => {
  const input = planInput(req.body);
  const now = nowIso();
  const info = await db.run(
    `
      INSERT INTO plans
        (name, tagline, duration_days, price_paise, features, active, popular, sort_order,
         created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `,
    [
      input.name,
      input.tagline,
      input.durationDays,
      input.pricePaise,
      input.features,
      input.active,
      input.popular,
      input.sortOrder,
      now,
      now,
    ],
  );
  const row = await db.get("SELECT * FROM plans WHERE id = ?", [info.lastInsertRowid]);
  res.status(201).json({ plan: serializePlan(row) });
});

router.put("/plans/:id", async (req, res) => {
  const existing = await db.get("SELECT * FROM plans WHERE id = ?", [req.params.id]);
  if (!existing) throw new HttpError(404, "Plan not found");
  const input = planInput(req.body, existing);
  await db.run(
    `
    UPDATE plans
    SET name = ?, tagline = ?, duration_days = ?, price_paise = ?, features = ?,
        active = ?, popular = ?, sort_order = ?, updated_at = ?
    WHERE id = ?
  `,
    [
      input.name,
      input.tagline,
      input.durationDays,
      input.pricePaise,
      input.features,
      input.active,
      input.popular,
      input.sortOrder,
      nowIso(),
      existing.id,
    ],
  );
  const plan = await db.get("SELECT * FROM plans WHERE id = ?", [existing.id]);
  res.json({ plan: serializePlan(plan) });
});

router.delete("/plans/:id", async (req, res) => {
  const existing = await db.get("SELECT * FROM plans WHERE id = ?", [req.params.id]);
  if (!existing) throw new HttpError(404, "Plan not found");
  await db.run("UPDATE plans SET active = 0, updated_at = ? WHERE id = ?", [
    nowIso(),
    existing.id,
  ]);
  res.json({ ok: true });
});

router.get("/customers", async (req, res) => {
  const search = String(req.query.q || "").trim().toLowerCase();
  const like = `%${search}%`;
  const now = nowIso();
  const rows = await db.all(
    `
      SELECT c.*,
        (SELECT MAX(s.expires_at) FROM subscriptions s
          WHERE s.customer_id = c.id AND s.status = 'active' AND s.expires_at > ?) AS latest_expiry,
        (SELECT COUNT(*) FROM licenses l
          WHERE l.customer_id = c.id AND l.status = 'active' AND l.expires_at > ?) AS active_licenses,
        (SELECT COALESCE(SUM(p.amount_paise), 0) FROM payments p
          WHERE p.customer_id = c.id AND p.status = 'paid') AS paid_paise
      FROM customers c
      WHERE (? = '' OR lower(c.name) LIKE ? OR lower(COALESCE(c.email, '')) LIKE ?
             OR COALESCE(c.phone, '') LIKE ?)
      ORDER BY c.id DESC
      LIMIT 500
    `,
    [now, now, search, like, like, like],
  );
  await attachCustomerAccess(rows);
  res.json({ customers: rows });
});

router.post("/customers", async (req, res) => {
  const customer = await getOrCreateCustomer({
    name: req.body?.name,
    email: req.body?.email,
    phone: req.body?.phone,
    notes: req.body?.notes ? String(req.body.notes).slice(0, 1000) : null,
  });
  res.status(201).json({ customer });
});

router.get("/customers/:id", async (req, res) => {
  const customer = await db.get("SELECT * FROM customers WHERE id = ?", [req.params.id]);
  if (!customer) throw new HttpError(404, "Customer not found");

  const subscriptions = (
    await db.all("SELECT * FROM subscriptions WHERE customer_id = ? ORDER BY id DESC", [
      customer.id,
    ])
  ).map((row) => ({ ...row, computed_status: subscriptionStatus(row) }));
  const payments = await db.all(
    "SELECT * FROM payments WHERE customer_id = ? ORDER BY id DESC",
    [customer.id],
  );
  const licenses = (
    await db.all("SELECT * FROM licenses WHERE customer_id = ? ORDER BY id DESC", [customer.id])
  ).map(licenseWithComputed);

  res.json({ customer, subscriptions, payments, licenses });
});

router.get("/subscriptions", async (req, res) => {
  const now = nowIso();
  const rows = await db.all(
    `
      SELECT s.*, c.name AS customer_name, c.email AS customer_email, c.phone AS customer_phone,
        CASE
          WHEN s.status != 'active' THEN s.status
          WHEN s.expires_at <= ? THEN 'expired'
          ELSE 'active'
        END AS computed_status
      FROM subscriptions s
      JOIN customers c ON c.id = s.customer_id
      ORDER BY s.id DESC
      LIMIT 1000
    `,
    [now],
  );
  const status = String(req.query.status || "").trim();
  res.json({
    subscriptions: status ? rows.filter((row) => row.computed_status === status) : rows,
  });
});

router.post("/subscriptions", async (req, res) => {
  const customer = await db.get("SELECT * FROM customers WHERE id = ?", [
    req.body?.customer_id,
  ]);
  if (!customer) throw new HttpError(404, "Customer not found");

  const plan = await db.get("SELECT * FROM plans WHERE id = ?", [req.body?.plan_id]);
  if (!plan) throw new HttpError(404, "Plan not found");

  const days = Math.round(Number(req.body?.days ?? plan.duration_days));
  if (!Number.isFinite(days) || days < 1 || days > 3650) {
    throw new HttpError(400, "Days must be between 1 and 3650");
  }
  const pricePaise =
    req.body?.price_paise !== undefined
      ? Math.round(Number(req.body.price_paise))
      : plan.price_paise;
  if (!Number.isFinite(pricePaise) || pricePaise < 0) {
    throw new HttpError(400, "Price is not valid");
  }

  const effectivePlan = { ...plan, duration_days: days, price_paise: pricePaise };
  const recordPayment = req.body?.record_payment !== false;
  const note = String(req.body?.note || "Manual subscription").slice(0, 500);

  const subscription = await db.transaction(async (tx) => {
    let paymentId = null;
    if (recordPayment) {
      const now = nowIso();
      const info = await tx.run(
        `
          INSERT INTO payments
            (customer_id, plan_id, amount_paise, currency, status, method, notes,
             created_at, paid_at)
          VALUES (?, ?, ?, ?, 'paid', 'manual', ?, ?, ?)
        `,
        [customer.id, plan.id, pricePaise, config.currency, note, now, now],
      );
      paymentId = Number(info.lastInsertRowid);
    }

    const sub = await createSubscription(
      {
        customerId: customer.id,
        plan: effectivePlan,
        source: "manual",
        pricePaise,
        paymentId,
      },
      tx,
    );

    if (paymentId) {
      await tx.run("UPDATE payments SET subscription_id = ? WHERE id = ?", [
        sub.subscriptionId,
        paymentId,
      ]);
    }
    return sub;
  });

  res.status(201).json({
    ok: true,
    customer,
    plan: effectivePlan,
    subscription,
  });
});

router.post("/subscriptions/:id/extend", async (req, res) => {
  const subscription = await db.get("SELECT * FROM subscriptions WHERE id = ?", [
    req.params.id,
  ]);
  if (!subscription) throw new HttpError(404, "Subscription not found");

  const days = Math.round(Number(req.body?.days));
  if (!Number.isFinite(days) || days < 1 || days > 3650) {
    throw new HttpError(400, "Days must be between 1 and 3650");
  }

  const base =
    new Date(subscription.expires_at) > new Date() ? subscription.expires_at : nowIso();
  const expiresAt = addDays(base, days);

  await db.transaction(async (tx) => {
    await tx.run("UPDATE subscriptions SET expires_at = ?, status = 'active' WHERE id = ?", [
      expiresAt,
      subscription.id,
    ]);
    await tx.run(
      `
        UPDATE licenses
        SET expires_at = ?, status = 'active', revoked_at = NULL
        WHERE subscription_id = ?
      `,
      [expiresAt, subscription.id],
    );
  });

  res.json({
    ok: true,
    expires_at: expiresAt,
    subscription: await db.get("SELECT * FROM subscriptions WHERE id = ?", [subscription.id]),
  });
});

// Admin toggle: deactivate pauses Pro access (subscription becomes inactive and its
// license is revoked). The customer's app syncs this on its next focus/open.
router.post("/subscriptions/:id/deactivate", async (req, res) => {
  const subscription = await db.get("SELECT * FROM subscriptions WHERE id = ?", [
    req.params.id,
  ]);
  if (!subscription) throw new HttpError(404, "Subscription not found");

  const now = nowIso();
  let licensesRevoked = 0;
  await db.transaction(async (tx) => {
    await tx.run("UPDATE subscriptions SET status = 'inactive' WHERE id = ?", [subscription.id]);
    const result = await tx.run(
      `
        UPDATE licenses SET status = 'revoked', revoked_at = ?
        WHERE subscription_id = ? AND status = 'active'
      `,
      [now, subscription.id],
    );
    licensesRevoked = result.changes || 0;
  });

  res.json({
    ok: true,
    active: false,
    licenses_revoked: licensesRevoked,
    subscription: await db.get("SELECT * FROM subscriptions WHERE id = ?", [subscription.id]),
  });
});

// Admin toggle: reactivate a deactivated, cancelled or expired subscription. If its
// expiry already passed, a fresh plan period starts from now so the customer gets
// working Pro access immediately.
router.post("/subscriptions/:id/activate", async (req, res) => {
  const subscription = await db.get("SELECT * FROM subscriptions WHERE id = ?", [
    req.params.id,
  ]);
  if (!subscription) throw new HttpError(404, "Subscription not found");

  const now = nowIso();
  let expiresAt = subscription.expires_at;
  let extended = false;
  if (!(new Date(expiresAt).getTime() > new Date(now).getTime())) {
    const plan = subscription.plan_id
      ? await db.get("SELECT * FROM plans WHERE id = ?", [subscription.plan_id])
      : null;
    const days = Math.max(1, Math.round(Number(plan?.duration_days) || 30));
    expiresAt = addDays(now, days);
    extended = true;
  }

  await db.transaction(async (tx) => {
    await tx.run("UPDATE subscriptions SET status = 'active', expires_at = ? WHERE id = ?", [
      expiresAt,
      subscription.id,
    ]);
    await tx.run(
      `
        UPDATE licenses
        SET status = 'active', revoked_at = NULL, expires_at = ?
        WHERE subscription_id = ?
      `,
      [expiresAt, subscription.id],
    );
  });

  res.json({
    ok: true,
    active: true,
    extended,
    expires_at: expiresAt,
    subscription: await db.get("SELECT * FROM subscriptions WHERE id = ?", [subscription.id]),
  });
});

router.post("/subscriptions/:id/cancel", async (req, res) => {
  const subscription = await db.get("SELECT * FROM subscriptions WHERE id = ?", [
    req.params.id,
  ]);
  if (!subscription) throw new HttpError(404, "Subscription not found");

  const now = nowIso();
  await db.transaction(async (tx) => {
    await tx.run("UPDATE subscriptions SET status = 'cancelled' WHERE id = ?", [
      subscription.id,
    ]);
    await tx.run(
      `
      UPDATE licenses SET status = 'revoked', revoked_at = ?
      WHERE subscription_id = ? AND status = 'active'
    `,
      [now, subscription.id],
    );
  });
  res.json({ ok: true });
});

router.get("/payments", async (req, res) => {
  const rows = await db.all(
    `
      SELECT p.*, c.name AS customer_name, c.email AS customer_email,
             pl.name AS plan_name
      FROM payments p
      LEFT JOIN customers c ON c.id = p.customer_id
      LEFT JOIN plans pl ON pl.id = p.plan_id
      ORDER BY p.id DESC
      LIMIT 1000
    `,
  );
  const status = String(req.query.status || "").trim();
  res.json({ payments: status ? rows.filter((row) => row.status === status) : rows });
});

router.get("/licenses", async (req, res) => {
  const now = nowIso();
  const rows = await db.all(
    `
      SELECT l.*, c.name AS customer_name, c.email AS customer_email,
             pl.name AS plan_name,
        CASE
          WHEN l.status != 'active' THEN l.status
          WHEN l.expires_at <= ? THEN 'expired'
          ELSE 'active'
        END AS computed_status
      FROM licenses l
      LEFT JOIN customers c ON c.id = l.customer_id
      LEFT JOIN plans pl ON pl.id = l.plan_id
      ORDER BY l.id DESC
      LIMIT 1000
    `,
    [now],
  );
  const status = String(req.query.status || "").trim();
  res.json({ licenses: status ? rows.filter((row) => row.computed_status === status) : rows });
});

router.post("/licenses", async (req, res) => {
  const customer = await db.get("SELECT * FROM customers WHERE id = ?", [
    req.body?.customer_id,
  ]);
  if (!customer) throw new HttpError(404, "Customer not found");

  let plan = null;
  if (req.body?.plan_id) {
    plan = await db.get("SELECT * FROM plans WHERE id = ?", [req.body.plan_id]);
    if (!plan) throw new HttpError(404, "Plan not found");
  }

  let expiresAt;
  if (req.body?.expires_at) {
    const parsed = new Date(req.body.expires_at);
    if (Number.isNaN(parsed.getTime())) throw new HttpError(400, "Invalid expiry date");
    expiresAt = parsed.toISOString();
  } else {
    const days = Math.round(Number(req.body?.days ?? plan?.duration_days ?? 30));
    if (!Number.isFinite(days) || days < 1 || days > 3650) {
      throw new HttpError(400, "Days must be between 1 and 3650");
    }
    expiresAt = addDays(nowIso(), days);
  }

  const key = await issueLicense({
    customerId: customer.id,
    planId: plan?.id ?? null,
    expiresAt,
  });

  const license = await db.get("SELECT * FROM licenses WHERE key = ?", [key]);
  res.status(201).json({ license: licenseWithComputed(license) });
});

router.post("/licenses/:id/revoke", async (req, res) => {
  const license = await db.get("SELECT * FROM licenses WHERE id = ?", [req.params.id]);
  if (!license) throw new HttpError(404, "License not found");
  await db.run("UPDATE licenses SET status = 'revoked', revoked_at = ? WHERE id = ?", [
    nowIso(),
    license.id,
  ]);
  res.json({ ok: true });
});

router.post("/licenses/:id/reset-machine", async (req, res) => {
  const license = await db.get("SELECT * FROM licenses WHERE id = ?", [req.params.id]);
  if (!license) throw new HttpError(404, "License not found");
  await db.run("UPDATE licenses SET machine_id = NULL, activated_at = NULL WHERE id = ?", [
    license.id,
  ]);
  res.json({ ok: true });
});

router.get("/settings", async (req, res) => {
  res.json({ settings: await getSettings(false) });
});

const SETTING_KEYS = [
  "brand_name",
  "support_whatsapp",
  "support_phone",
  "support_email",
  "checkout_note",
];

router.put("/settings", async (req, res) => {
  const body = req.body || {};
  for (const [key, value] of Object.entries(body)) {
    if (!SETTING_KEYS.includes(key)) continue;
    await updateSetting(key, String(value ?? "").slice(0, 500));
  }
  res.json({ settings: await getSettings(false) });
});

export default router;
