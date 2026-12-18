import express from "express";
import { config, razorpayConfigured } from "../config.js";
import { db } from "../db.js";
import { requireAdmin } from "../auth.js";
import {
  addDays,
  HttpError,
  nowIso,
} from "../util.js";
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

router.get("/overview", (req, res) => {
  const now = nowIso();
  const monthStart = new Date();
  monthStart.setUTCDate(1);
  monthStart.setUTCHours(0, 0, 0, 0);

  const stats = {
    customers: db.prepare("SELECT COUNT(*) AS count FROM customers").get().count,
    active_subscriptions: db
      .prepare("SELECT COUNT(*) AS count FROM subscriptions WHERE status = 'active' AND expires_at > ?")
      .get(now).count,
    expiring_7_days: db
      .prepare(`
        SELECT COUNT(*) AS count FROM subscriptions
        WHERE status = 'active' AND expires_at > ? AND expires_at <= ?
      `)
      .get(now, addDays(now, 7)).count,
    active_licenses: db
      .prepare("SELECT COUNT(*) AS count FROM licenses WHERE status = 'active' AND expires_at > ?")
      .get(now).count,
    revenue_paise: db
      .prepare("SELECT COALESCE(SUM(amount_paise), 0) AS total FROM payments WHERE status = 'paid'")
      .get().total,
    month_revenue_paise: db
      .prepare(`
        SELECT COALESCE(SUM(amount_paise), 0) AS total FROM payments
        WHERE status = 'paid' AND paid_at >= ?
      `)
      .get(monthStart.toISOString()).total,
  };

  const recentPayments = db
    .prepare(`
      SELECT p.*, c.name AS customer_name, pl.name AS plan_name
      FROM payments p
      LEFT JOIN customers c ON c.id = p.customer_id
      LEFT JOIN plans pl ON pl.id = p.plan_id
      ORDER BY p.id DESC LIMIT 8
    `)
    .all();

  const expiring = db
    .prepare(`
      SELECT s.*, c.name AS customer_name, c.phone AS customer_phone
      FROM subscriptions s
      JOIN customers c ON c.id = s.customer_id
      WHERE s.status = 'active' AND s.expires_at > ? AND s.expires_at <= ?
      ORDER BY s.expires_at ASC LIMIT 8
    `)
    .all(now, addDays(now, 14));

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
  const seriesMap = new Map(series.map((item) => [item.key, item]));
  const paidRows = db
    .prepare("SELECT amount_paise, paid_at FROM payments WHERE status = 'paid' AND paid_at >= ?")
    .all(`${series[0].key}-01T00:00:00.000Z`);
  for (const payment of paidRows) {
    const item = seriesMap.get(String(payment.paid_at).slice(0, 7));
    if (item) item.amount_paise += payment.amount_paise;
  }

  res.json({ stats, recent_payments: recentPayments, expiring, revenue_series: series });
});

router.get("/plans", (req, res) => {
  const rows = db.prepare("SELECT * FROM plans ORDER BY sort_order ASC, duration_days ASC").all();
  res.json({ plans: rows.map(serializePlan) });
});

router.post("/plans", (req, res) => {
  const input = planInput(req.body);
  const now = nowIso();
  const info = db
    .prepare(`
      INSERT INTO plans
        (name, tagline, duration_days, price_paise, features, active, popular, sort_order,
         created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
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
    );
  const row = db.prepare("SELECT * FROM plans WHERE id = ?").get(info.lastInsertRowid);
  res.status(201).json({ plan: serializePlan(row) });
});

router.put("/plans/:id", (req, res) => {
  const existing = db.prepare("SELECT * FROM plans WHERE id = ?").get(req.params.id);
  if (!existing) throw new HttpError(404, "Plan not found");
  const input = planInput(req.body, existing);
  db.prepare(`
    UPDATE plans
    SET name = ?, tagline = ?, duration_days = ?, price_paise = ?, features = ?,
        active = ?, popular = ?, sort_order = ?, updated_at = ?
    WHERE id = ?
  `).run(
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
  );
  res.json({ plan: serializePlan(db.prepare("SELECT * FROM plans WHERE id = ?").get(existing.id)) });
});

router.delete("/plans/:id", (req, res) => {
  const existing = db.prepare("SELECT * FROM plans WHERE id = ?").get(req.params.id);
  if (!existing) throw new HttpError(404, "Plan not found");
  db.prepare("UPDATE plans SET active = 0, updated_at = ? WHERE id = ?").run(nowIso(), existing.id);
  res.json({ ok: true });
});

router.get("/customers", (req, res) => {
  const search = String(req.query.q || "").trim().toLowerCase();
  const like = `%${search}%`;
  const rows = db
    .prepare(`
      SELECT c.*,
        (SELECT MAX(s.expires_at) FROM subscriptions s
          WHERE s.customer_id = c.id AND s.status = 'active') AS latest_expiry,
        (SELECT COUNT(*) FROM licenses l
          WHERE l.customer_id = c.id AND l.status = 'active' AND l.expires_at > ?) AS active_licenses,
        (SELECT COALESCE(SUM(p.amount_paise), 0) FROM payments p
          WHERE p.customer_id = c.id AND p.status = 'paid') AS paid_paise
      FROM customers c
      WHERE (? = '' OR lower(c.name) LIKE ? OR lower(COALESCE(c.email, '')) LIKE ?
             OR COALESCE(c.phone, '') LIKE ?)
      ORDER BY c.id DESC
      LIMIT 500
    `)
    .all(nowIso(), search, like, like, like);
  res.json({ customers: rows });
});

router.post("/customers", (req, res) => {
  const customer = getOrCreateCustomer({
    name: req.body?.name,
    email: req.body?.email,
    phone: req.body?.phone,
    notes: req.body?.notes ? String(req.body.notes).slice(0, 1000) : null,
  });
  res.status(201).json({ customer });
});

router.get("/customers/:id", (req, res) => {
  const customer = db.prepare("SELECT * FROM customers WHERE id = ?").get(req.params.id);
  if (!customer) throw new HttpError(404, "Customer not found");

  const subscriptions = db
    .prepare("SELECT * FROM subscriptions WHERE customer_id = ? ORDER BY id DESC")
    .all(customer.id);
  const payments = db
    .prepare("SELECT * FROM payments WHERE customer_id = ? ORDER BY id DESC")
    .all(customer.id);
  const licenses = db
    .prepare("SELECT * FROM licenses WHERE customer_id = ? ORDER BY id DESC")
    .all(customer.id)
    .map(licenseWithComputed);

  res.json({ customer, subscriptions, payments, licenses });
});

router.get("/subscriptions", (req, res) => {
  const now = nowIso();
  const rows = db
    .prepare(`
      SELECT s.*, c.name AS customer_name, c.email AS customer_email, c.phone AS customer_phone,
        CASE
          WHEN s.status = 'cancelled' THEN 'cancelled'
          WHEN s.expires_at <= ? THEN 'expired'
          ELSE 'active'
        END AS computed_status
      FROM subscriptions s
      JOIN customers c ON c.id = s.customer_id
      ORDER BY s.id DESC
      LIMIT 1000
    `)
    .all(now);
  const status = String(req.query.status || "").trim();
  res.json({
    subscriptions: status ? rows.filter((row) => row.computed_status === status) : rows,
  });
});

router.post("/subscriptions", (req, res) => {
  const customer = db
    .prepare("SELECT * FROM customers WHERE id = ?")
    .get(req.body?.customer_id);
  if (!customer) throw new HttpError(404, "Customer not found");

  const plan = db.prepare("SELECT * FROM plans WHERE id = ?").get(req.body?.plan_id);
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

  const run = db.transaction(() => {
    let paymentId = null;
    if (recordPayment) {
      const now = nowIso();
      const info = db
        .prepare(`
          INSERT INTO payments
            (customer_id, plan_id, amount_paise, currency, status, method, notes,
             created_at, paid_at)
          VALUES (?, ?, ?, ?, 'paid', 'manual', ?, ?, ?)
        `)
        .run(customer.id, plan.id, pricePaise, config.currency, note, now, now);
      paymentId = Number(info.lastInsertRowid);
    }

    const subscription = createSubscription({
      customerId: customer.id,
      plan: effectivePlan,
      source: "manual",
      pricePaise,
      paymentId,
    });

    if (paymentId) {
      db.prepare("UPDATE payments SET subscription_id = ? WHERE id = ?").run(
        subscription.subscriptionId,
        paymentId,
      );
    }
    return subscription;
  });

  const subscription = run();
  res.status(201).json({
    ok: true,
    customer,
    plan: effectivePlan,
    subscription,
  });
});

router.post("/subscriptions/:id/extend", (req, res) => {
  const subscription = db
    .prepare("SELECT * FROM subscriptions WHERE id = ?")
    .get(req.params.id);
  if (!subscription) throw new HttpError(404, "Subscription not found");

  const days = Math.round(Number(req.body?.days));
  if (!Number.isFinite(days) || days < 1 || days > 3650) {
    throw new HttpError(400, "Days must be between 1 and 3650");
  }

  const base =
    new Date(subscription.expires_at) > new Date() ? subscription.expires_at : nowIso();
  const expiresAt = addDays(base, days);

  const run = db.transaction(() => {
    db.prepare(`
      UPDATE subscriptions SET expires_at = ?, status = 'active' WHERE id = ?
    `).run(expiresAt, subscription.id);
    db.prepare("UPDATE licenses SET expires_at = ? WHERE subscription_id = ?").run(
      expiresAt,
      subscription.id,
    );
  });
  run();

  res.json({
    ok: true,
    expires_at: expiresAt,
    subscription: db.prepare("SELECT * FROM subscriptions WHERE id = ?").get(subscription.id),
  });
});

router.post("/subscriptions/:id/cancel", (req, res) => {
  const subscription = db
    .prepare("SELECT * FROM subscriptions WHERE id = ?")
    .get(req.params.id);
  if (!subscription) throw new HttpError(404, "Subscription not found");

  const now = nowIso();
  const run = db.transaction(() => {
    db.prepare("UPDATE subscriptions SET status = 'cancelled' WHERE id = ?").run(subscription.id);
    db.prepare(`
      UPDATE licenses SET status = 'revoked', revoked_at = ?
      WHERE subscription_id = ? AND status = 'active'
    `).run(now, subscription.id);
  });
  run();
  res.json({ ok: true });
});

router.get("/payments", (req, res) => {
  const rows = db
    .prepare(`
      SELECT p.*, c.name AS customer_name, c.email AS customer_email,
             pl.name AS plan_name
      FROM payments p
      LEFT JOIN customers c ON c.id = p.customer_id
      LEFT JOIN plans pl ON pl.id = p.plan_id
      ORDER BY p.id DESC
      LIMIT 1000
    `)
    .all();
  const status = String(req.query.status || "").trim();
  res.json({ payments: status ? rows.filter((row) => row.status === status) : rows });
});

router.get("/licenses", (req, res) => {
  const now = nowIso();
  const rows = db
    .prepare(`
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
    `)
    .all(now);
  const status = String(req.query.status || "").trim();
  res.json({ licenses: status ? rows.filter((row) => row.computed_status === status) : rows });
});

router.post("/licenses", (req, res) => {
  const customer = db
    .prepare("SELECT * FROM customers WHERE id = ?")
    .get(req.body?.customer_id);
  if (!customer) throw new HttpError(404, "Customer not found");

  let plan = null;
  if (req.body?.plan_id) {
    plan = db.prepare("SELECT * FROM plans WHERE id = ?").get(req.body.plan_id);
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

  const key = issueLicense({
    customerId: customer.id,
    planId: plan?.id ?? null,
    expiresAt,
  });

  const license = db.prepare("SELECT * FROM licenses WHERE key = ?").get(key);
  res.status(201).json({ license: licenseWithComputed(license) });
});

router.post("/licenses/:id/revoke", (req, res) => {
  const license = db.prepare("SELECT * FROM licenses WHERE id = ?").get(req.params.id);
  if (!license) throw new HttpError(404, "License not found");
  db.prepare(`
    UPDATE licenses SET status = 'revoked', revoked_at = ? WHERE id = ?
  `).run(nowIso(), license.id);
  res.json({ ok: true });
});

router.post("/licenses/:id/reset-machine", (req, res) => {
  const license = db.prepare("SELECT * FROM licenses WHERE id = ?").get(req.params.id);
  if (!license) throw new HttpError(404, "License not found");
  db.prepare(`
    UPDATE licenses SET machine_id = NULL, activated_at = NULL WHERE id = ?
  `).run(license.id);
  res.json({ ok: true });
});

router.get("/settings", (req, res) => {
  res.json({ settings: getSettings(false) });
});

const SETTING_KEYS = [
  "brand_name",
  "support_whatsapp",
  "support_phone",
  "support_email",
  "checkout_note",
];

router.put("/settings", (req, res) => {
  const body = req.body || {};
  for (const [key, value] of Object.entries(body)) {
    if (!SETTING_KEYS.includes(key)) continue;
    updateSetting(key, String(value ?? "").slice(0, 500));
  }
  res.json({ settings: getSettings(false) });
});

export default router;
