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

function isUniqueError(error) {
  return /unique/i.test(`${error?.code || ""} ${error?.message || ""}`);
}

export async function getSettings(publicOnly = false, q = db) {
  const rows = await q.all("SELECT key, value FROM settings");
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

export async function updateSetting(key, value, q = db) {
  await q.run(
    `
    INSERT INTO settings (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `,
    [key, String(value ?? "")],
  );
}

export async function getOrCreateCustomer({ name, email, phone, notes = null }, q = db) {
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
    row = await q.get("SELECT * FROM customers WHERE lower(email) = ?", [emailValue]);
  }
  if (!row && phoneValue) {
    row = await q.get("SELECT * FROM customers WHERE phone = ?", [phoneValue]);
  }

  if (row) {
    await q.run(
      `
      UPDATE customers
      SET name = ?, email = COALESCE(?, email), phone = COALESCE(?, phone),
          notes = COALESCE(?, notes)
      WHERE id = ?
    `,
      [cleanName, emailValue, phoneValue, notes, row.id],
    );
    return q.get("SELECT * FROM customers WHERE id = ?", [row.id]);
  }

  const info = await q.run(
    "INSERT INTO customers (name, email, phone, notes, created_at) VALUES (?, ?, ?, ?, ?)",
    [cleanName, emailValue, phoneValue, notes, nowIso()],
  );
  return q.get("SELECT * FROM customers WHERE id = ?", [info.lastInsertRowid]);
}

export async function issueLicense(
  { customerId = null, planId = null, subscriptionId = null, expiresAt },
  q = db,
) {
  const created = nowIso();
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const key = newLicenseKey();
    try {
      await q.run(
        `
        INSERT INTO licenses
          (key, customer_id, plan_id, subscription_id, status, expires_at, created_at)
        VALUES (?, ?, ?, ?, 'active', ?, ?)
      `,
        [key, customerId, planId, subscriptionId, expiresAt, created],
      );
      return key;
    } catch (error) {
      if (!isUniqueError(error)) throw error;
    }
  }
  throw new HttpError(500, "Could not generate a unique license key");
}

export async function createSubscription(
  { customerId, plan, source = "manual", pricePaise = null, paymentId = null },
  q = db,
) {
  const now = nowIso();
  const current = await q.get(
    `
      SELECT MAX(expires_at) AS expires_at
      FROM subscriptions
      WHERE customer_id = ? AND status = 'active'
    `,
    [customerId],
  );

  const base =
    current?.expires_at && new Date(current.expires_at) > new Date(now) ? current.expires_at : now;
  const expiresAt = addDays(base, plan.duration_days);

  const info = await q.run(
    `
      INSERT INTO subscriptions
        (customer_id, plan_id, plan_name, price_paise, starts_at, expires_at,
         status, source, payment_id, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)
    `,
    [
      customerId,
      plan.id,
      plan.name,
      pricePaise ?? plan.price_paise,
      now,
      expiresAt,
      source,
      paymentId,
      now,
    ],
  );

  const subscriptionId = Number(info.lastInsertRowid);
  const licenseKey = await issueLicense(
    {
      customerId,
      planId: plan.id,
      subscriptionId,
      expiresAt,
    },
    q,
  );

  return { subscriptionId, expiresAt, licenseKey };
}

async function resultFromPayment(payment, q = db) {
  const subscription = payment.subscription_id
    ? await q.get("SELECT * FROM subscriptions WHERE id = ?", [payment.subscription_id])
    : null;
  const license = subscription
    ? await q.get(
        "SELECT * FROM licenses WHERE subscription_id = ? ORDER BY id DESC LIMIT 1",
        [subscription.id],
      )
    : null;
  const plan = payment.plan_id
    ? await q.get("SELECT name FROM plans WHERE id = ?", [payment.plan_id])
    : null;
  const customer = payment.customer_id
    ? await q.get("SELECT name FROM customers WHERE id = ?", [payment.customer_id])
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

export async function processPaidOrder({ orderId, paymentId, method = "razorpay" }) {
  const existing = await db.get("SELECT * FROM payments WHERE razorpay_payment_id = ?", [
    paymentId,
  ]);
  if (existing) return resultFromPayment(existing);

  try {
    return await db.transaction(async (tx) => {
      const existingInTx = await tx.get("SELECT * FROM payments WHERE razorpay_payment_id = ?", [
        paymentId,
      ]);
      if (existingInTx) return resultFromPayment(existingInTx, tx);

      const pending = await tx.get("SELECT * FROM pending_orders WHERE id = ?", [orderId]);
      if (!pending) throw new HttpError(404, "Order not found");

      const plan = await tx.get("SELECT * FROM plans WHERE id = ?", [pending.plan_id]);
      if (!plan) throw new HttpError(400, "The plan for this order no longer exists");
      const customer = await tx.get("SELECT * FROM customers WHERE id = ?", [pending.customer_id]);
      if (!customer) throw new HttpError(400, "The customer for this order no longer exists");

      const now = nowIso();
      const paymentInfo = await tx.run(
        `
          INSERT INTO payments
            (customer_id, plan_id, amount_paise, currency, status, method,
             razorpay_order_id, razorpay_payment_id, created_at, paid_at)
          VALUES (?, ?, ?, ?, 'paid', ?, ?, ?, ?, ?)
        `,
        [
          customer.id,
          plan.id,
          pending.amount_paise,
          config.currency,
          method,
          orderId,
          paymentId,
          now,
          now,
        ],
      );
      const paymentRowId = Number(paymentInfo.lastInsertRowid);

      const subscription = await createSubscription(
        {
          customerId: customer.id,
          plan,
          source: method === "test" ? "test" : "razorpay",
          pricePaise: pending.amount_paise,
          paymentId: paymentRowId,
        },
        tx,
      );

      await tx.run("UPDATE payments SET subscription_id = ? WHERE id = ?", [
        subscription.subscriptionId,
        paymentRowId,
      ]);
      await tx.run("UPDATE pending_orders SET status = 'paid' WHERE id = ?", [orderId]);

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
  } catch (error) {
    // If a concurrent request processed the same payment first, return its result.
    const raced = await db.get("SELECT * FROM payments WHERE razorpay_payment_id = ?", [paymentId]);
    if (raced) return resultFromPayment(raced);
    throw error;
  }
}

export async function findPendingOrder(orderId, q = db) {
  return q.get("SELECT * FROM pending_orders WHERE id = ?", [orderId]);
}

export async function addPendingOrder({ orderId, customerId, planId, amountPaise }, q = db) {
  await q.run(
    `
    INSERT INTO pending_orders (id, customer_id, plan_id, amount_paise, status, created_at)
    VALUES (?, ?, ?, ?, 'pending', ?)
  `,
    [orderId, customerId, planId, amountPaise, nowIso()],
  );
}

export async function validatedLicenseRow(key, q = db) {
  return q.get("SELECT * FROM licenses WHERE key = ?", [
    String(key || "").trim().toUpperCase(),
  ]);
}

export async function licenseResponse(
  row,
  { machineId = null, activate = false } = {},
  q = db,
) {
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
      await q.run(
        `
        UPDATE licenses
        SET machine_id = ?, activated_at = COALESCE(activated_at, ?), last_check_at = ?
        WHERE id = ?
      `,
        [normalized, now, now, row.id],
      );
      row = { ...row, machine_id: normalized, activated_at: row.activated_at || now };
    } else if (row.machine_id !== normalized) {
      return { valid: false, reason: "machine_mismatch" };
    } else {
      await q.run("UPDATE licenses SET last_check_at = ? WHERE id = ?", [now, row.id]);
    }
  } else {
    await q.run("UPDATE licenses SET last_check_at = ? WHERE id = ?", [now, row.id]);
  }

  const plan = row.plan_id
    ? await q.get("SELECT name FROM plans WHERE id = ?", [row.plan_id])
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
