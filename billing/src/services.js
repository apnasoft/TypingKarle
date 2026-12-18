import { config, razorpayConfigured } from "./config.js";
import { db } from "./db.js";
import {
  HttpError,
  addDays,
  isValidEmail,
  newLicenseKey,
  normalizeEmail,
  normalizePhone,
  nowIso,
  signLicensePayload,
} from "./util.js";

export { razorpayConfigured };

export function getSettings(publicOnly = false) {
  const rows = db.prepare("SELECT key, value FROM settings").all();
  const all = Object.fromEntries(rows.map((row) => [row.key, row.value]));
  const allowed = [
    "brand_name",
    "support_whatsapp",
    "support_phone",
    "support_email",
    "checkout_note",
  ];
  if (!publicOnly) return all;
  return Object.fromEntries(Object.entries(all).filter(([key]) => allowed.includes(key)));
}

export function updateSetting(key, value) {
  db.prepare(`
    INSERT INTO settings (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run(key, String(value ?? ""));
}

export function getOrCreateCustomer({ name, email, phone, notes = null }) {
  const cleanName = String(name || "").trim();
  const emailValue = normalizeEmail(email);
  const phoneValue = phone ? normalizePhone(phone) : null;

  if (cleanName.length < 2) throw new HttpError(400, "Customer name is required");
  if (emailValue && !isValidEmail(emailValue)) {
    throw new HttpError(400, "Please enter a valid email address");
  }
  if (phoneValue && !/^\d{10,15}$/.test(phoneValue)) {
    throw new HttpError(400, "Please enter a valid phone number");
  }
  if (!emailValue && !phoneValue) {
    throw new HttpError(400, "Email or phone number is required");
  }

  let row = null;
  if (emailValue) {
    row = db.prepare("SELECT * FROM customers WHERE lower(email) = ?").get(emailValue);
  }
  if (!row && phoneValue) {
    row = db.prepare("SELECT * FROM customers WHERE phone = ?").get(phoneValue);
  }

  if (row) {
    db.prepare(`
      UPDATE customers
      SET name = ?, email = COALESCE(?, email), phone = COALESCE(?, phone),
          notes = COALESCE(?, notes)
      WHERE id = ?
    `).run(cleanName, emailValue, phoneValue, notes, row.id);
    return db.prepare("SELECT * FROM customers WHERE id = ?").get(row.id);
  }

  const info = db
    .prepare("INSERT INTO customers (name, email, phone, notes, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(cleanName, emailValue, phoneValue, notes, nowIso());
  return db.prepare("SELECT * FROM customers WHERE id = ?").get(info.lastInsertRowid);
}

export function issueLicense({ customerId = null, planId = null, subscriptionId = null, expiresAt }) {
  const insert = db.prepare(`
    INSERT INTO licenses
      (key, customer_id, plan_id, subscription_id, status, expires_at, created_at)
    VALUES (?, ?, ?, ?, 'active', ?, ?)
  `);
  const created = nowIso();
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const key = newLicenseKey();
    try {
      insert.run(key, customerId, planId, subscriptionId, expiresAt, created);
      return key;
    } catch (error) {
      if (!String(error?.message || "").includes("UNIQUE")) throw error;
    }
  }
  throw new HttpError(500, "Could not generate a unique license key");
}

export function createSubscription({
  customerId,
  plan,
  source = "manual",
  pricePaise = null,
  paymentId = null,
}) {
  const now = nowIso();
  const current = db
    .prepare(`
      SELECT MAX(expires_at) AS expires_at
      FROM subscriptions
      WHERE customer_id = ? AND status = 'active'
    `)
    .get(customerId);

  const base =
    current?.expires_at && new Date(current.expires_at) > new Date(now)
      ? current.expires_at
      : now;
  const expiresAt = addDays(base, plan.duration_days);

  const info = db
    .prepare(`
      INSERT INTO subscriptions
        (customer_id, plan_id, plan_name, price_paise, starts_at, expires_at,
         status, source, payment_id, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)
    `)
    .run(
      customerId,
      plan.id,
      plan.name,
      pricePaise ?? plan.price_paise,
      now,
      expiresAt,
      source,
      paymentId,
      now,
    );

  const subscriptionId = Number(info.lastInsertRowid);
  const licenseKey = issueLicense({
    customerId,
    planId: plan.id,
    subscriptionId,
    expiresAt,
  });

  return { subscriptionId, expiresAt, licenseKey };
}

function resultFromPayment(payment) {
  const subscription = payment.subscription_id
    ? db.prepare("SELECT * FROM subscriptions WHERE id = ?").get(payment.subscription_id)
    : null;
  const license = subscription
    ? db
        .prepare("SELECT * FROM licenses WHERE subscription_id = ? ORDER BY id DESC LIMIT 1")
        .get(subscription.id)
    : null;
  const plan = payment.plan_id
    ? db.prepare("SELECT name FROM plans WHERE id = ?").get(payment.plan_id)
    : null;
  const customer = payment.customer_id
    ? db.prepare("SELECT name FROM customers WHERE id = ?").get(payment.customer_id)
    : null;

  return {
    already: true,
    licenseKey: license?.key ?? null,
    expiresAt: subscription?.expires_at ?? license?.expires_at ?? null,
    planName: plan?.name ?? subscription?.plan_name ?? null,
    customerName: customer?.name ?? null,
    amountPaise: payment.amount_paise,
    subscriptionId: payment.subscription_id,
  };
}

const processOrderTx = db.transaction(({ orderId, paymentId, method }) => {
  const existing = db
    .prepare("SELECT * FROM payments WHERE razorpay_payment_id = ?")
    .get(paymentId);
  if (existing) return resultFromPayment(existing);

  const pending = db.prepare("SELECT * FROM pending_orders WHERE id = ?").get(orderId);
  if (!pending) throw new HttpError(404, "Order not found");

  const plan = db.prepare("SELECT * FROM plans WHERE id = ?").get(pending.plan_id);
  if (!plan) throw new HttpError(400, "The plan for this order no longer exists");
  const customer = db
    .prepare("SELECT * FROM customers WHERE id = ?")
    .get(pending.customer_id);
  if (!customer) throw new HttpError(400, "The customer for this order no longer exists");

  const now = nowIso();
  const paymentInfo = db
    .prepare(`
      INSERT INTO payments
        (customer_id, plan_id, amount_paise, currency, status, method,
         razorpay_order_id, razorpay_payment_id, created_at, paid_at)
      VALUES (?, ?, ?, ?, 'paid', ?, ?, ?, ?, ?)
    `)
    .run(
      customer.id,
      plan.id,
      pending.amount_paise,
      config.currency,
      method,
      orderId,
      paymentId,
      now,
      now,
    );
  const paymentRowId = Number(paymentInfo.lastInsertRowid);

  const subscription = createSubscription({
    customerId: customer.id,
    plan,
    source: method === "test" ? "test" : "razorpay",
    pricePaise: pending.amount_paise,
    paymentId: paymentRowId,
  });

  db.prepare("UPDATE payments SET subscription_id = ? WHERE id = ?").run(
    subscription.subscriptionId,
    paymentRowId,
  );
  db.prepare("UPDATE pending_orders SET status = 'paid' WHERE id = ?").run(orderId);

  return {
    already: false,
    licenseKey: subscription.licenseKey,
    expiresAt: subscription.expiresAt,
    planName: plan.name,
    customerName: customer.name,
    customerEmail: customer.email,
    amountPaise: pending.amount_paise,
    subscriptionId: subscription.subscriptionId,
    paymentId: paymentRowId,
  };
});

export function processPaidOrder({ orderId, paymentId, method = "razorpay" }) {
  return processOrderTx({ orderId, paymentId, method });
}

export function findPendingOrder(orderId) {
  return db.prepare("SELECT * FROM pending_orders WHERE id = ?").get(orderId);
}

export function addPendingOrder({ orderId, customerId, planId, amountPaise }) {
  db.prepare(`
    INSERT INTO pending_orders (id, customer_id, plan_id, amount_paise, status, created_at)
    VALUES (?, ?, ?, ?, 'pending', ?)
  `).run(orderId, customerId, planId, amountPaise, nowIso());
}

export function validatedLicenseRow(key) {
  return db.prepare("SELECT * FROM licenses WHERE key = ?").get(String(key || "").trim().toUpperCase());
}

export function licenseResponse(row, { machineId = null, activate = false } = {}) {
  if (!row) return { valid: false, reason: "not_found" };
  if (row.status !== "active") return { valid: false, reason: "revoked" };

  const now = nowIso();
  if (new Date(row.expires_at) <= new Date(now)) {
    return { valid: false, reason: "expired", expires_at: row.expires_at };
  }

  if (machineId) {
    const normalized = String(machineId).trim();
    if (!normalized) return { valid: false, reason: "machine_required" };

    if (!row.machine_id) {
      if (!activate) {
        return { valid: true, key: row.key, expires_at: row.expires_at, machine_bound: false };
      }
      db.prepare(`
        UPDATE licenses
        SET machine_id = ?, activated_at = COALESCE(activated_at, ?), last_check_at = ?
        WHERE id = ?
      `).run(normalized, now, now, row.id);
      row = { ...row, machine_id: normalized, activated_at: row.activated_at || now };
    } else if (row.machine_id !== normalized) {
      return { valid: false, reason: "machine_mismatch" };
    } else {
      db.prepare("UPDATE licenses SET last_check_at = ? WHERE id = ?").run(now, row.id);
    }
  } else {
    db.prepare("UPDATE licenses SET last_check_at = ? WHERE id = ?").run(now, row.id);
  }

  const plan = row.plan_id
    ? db.prepare("SELECT name FROM plans WHERE id = ?").get(row.plan_id)
    : null;

  return {
    valid: true,
    key: row.key,
    plan: plan?.name ?? null,
    expires_at: row.expires_at,
    activated_at: row.activated_at,
    machine_bound: Boolean(row.machine_id),
    signature: signLicensePayload(row, config.licenseSecret),
  };
}

export function licenseWithComputed(row) {
  const expired = new Date(row.expires_at) <= new Date();
  return {
    ...row,
    effective_status: row.status !== "active" ? row.status : expired ? "expired" : "active",
  };
}
