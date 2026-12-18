import express from "express";
import crypto from "node:crypto";
import { config, razorpayConfigured } from "../config.js";
import { db } from "../db.js";
import {
  addPendingOrder,
  findPendingOrder,
  getOrCreateCustomer,
  getSettings,
  licenseResponse,
  processPaidOrder,
  validatedLicenseRow,
} from "../services.js";
import { createOrder, verifyPaymentSignature } from "../razorpay.js";
import { HttpError } from "../util.js";

const router = express.Router();

function serializePlan(row) {
  let features = [];
  try {
    features = JSON.parse(row.features);
  } catch {
    features = [];
  }
  return {
    id: row.id,
    name: row.name,
    tagline: row.tagline,
    duration_days: row.duration_days,
    price_paise: row.price_paise,
    features,
    popular: Boolean(row.popular),
  };
}

async function orderResult(orderId) {
  const payment = await db.get(
    "SELECT * FROM payments WHERE razorpay_order_id = ? ORDER BY id DESC LIMIT 1",
    [orderId],
  );
  if (!payment) return null;
  const subscription = payment.subscription_id
    ? await db.get("SELECT * FROM subscriptions WHERE id = ?", [payment.subscription_id])
    : null;
  const license = subscription
    ? await db.get(
        "SELECT * FROM licenses WHERE subscription_id = ? ORDER BY id DESC LIMIT 1",
        [subscription.id],
      )
    : null;
  const customer = payment.customer_id
    ? await db.get("SELECT * FROM customers WHERE id = ?", [payment.customer_id])
    : null;
  const plan = payment.plan_id
    ? await db.get("SELECT * FROM plans WHERE id = ?", [payment.plan_id])
    : null;

  return {
    licenseKey: license?.key ?? null,
    expiresAt: subscription?.expires_at ?? license?.expires_at ?? null,
    planName: subscription?.plan_name ?? plan?.name ?? null,
    customerName: customer?.name ?? null,
    amountPaise: payment.amount_paise,
    subscriptionId: subscription?.id ?? null,
    licenseId: license?.id ?? null,
  };
}

router.get("/plans", async (req, res) => {
  const rows = await db.all(
    "SELECT * FROM plans WHERE active = 1 ORDER BY sort_order ASC, duration_days ASC",
  );
  res.json({ plans: rows.map(serializePlan) });
});

router.get("/public/settings", async (req, res) => {
  res.json({
    settings: await getSettings(true),
    test_mode: config.testMode,
    razorpay_configured: razorpayConfigured(),
    currency: config.currency,
  });
});

router.post("/checkout/start", async (req, res) => {
  const plan = await db.get("SELECT * FROM plans WHERE id = ? AND active = 1", [
    req.body?.plan_id,
  ]);
  if (!plan) throw new HttpError(404, "This plan is not available");

  const customer = await getOrCreateCustomer({
    name: req.body?.name,
    email: req.body?.email,
    phone: req.body?.phone,
  });

  if (plan.price_paise === 0) {
    const orderId = `free_${crypto.randomUUID()}`;
    await addPendingOrder({
      orderId,
      customerId: customer.id,
      planId: plan.id,
      amountPaise: 0,
    });
    const result = await processPaidOrder({
      orderId,
      paymentId: `free_${crypto.randomUUID()}`,
      method: "free",
    });
    return res.json({ paid: true, test_mode: false, ...result });
  }

  if (config.testMode) {
    const orderId = `test_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    const paymentId = `testpay_${crypto.randomUUID()}`;
    await addPendingOrder({
      orderId,
      customerId: customer.id,
      planId: plan.id,
      amountPaise: plan.price_paise,
    });
    const result = await processPaidOrder({ orderId, paymentId, method: "test" });
    return res.json({ paid: true, test_mode: true, ...result });
  }

  if (!razorpayConfigured()) {
    throw new HttpError(503, "Online payments are not configured yet. Please contact support.");
  }

  const order = await createOrder({
    amountPaise: plan.price_paise,
    receipt: `tk_${Date.now()}`,
    notes: { plan_id: String(plan.id), plan_name: plan.name },
  });

  await addPendingOrder({
    orderId: order.id,
    customerId: customer.id,
    planId: plan.id,
    amountPaise: plan.price_paise,
  });

  res.json({
    paid: false,
    test_mode: false,
    order_id: order.id,
    amount: order.amount,
    currency: order.currency,
    key_id: config.razorpay.keyId,
    prefill: {
      name: customer.name,
      email: customer.email || "",
      contact: customer.phone ? `+91${customer.phone}` : "",
    },
    plan: serializePlan(plan),
  });
});

router.post("/checkout/verify", async (req, res) => {
  const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body || {};
  if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
    throw new HttpError(400, "Payment details are incomplete");
  }
  if (
    !verifyPaymentSignature({
      orderId: razorpay_order_id,
      paymentId: razorpay_payment_id,
      signature: razorpay_signature,
    })
  ) {
    throw new HttpError(400, "Payment could not be verified");
  }

  const result = await processPaidOrder({
    orderId: razorpay_order_id,
    paymentId: razorpay_payment_id,
    method: "razorpay",
  });
  res.json({ paid: true, ...result });
});

router.get("/checkout/status/:orderId", async (req, res) => {
  const pending = await findPendingOrder(req.params.orderId);
  if (!pending) throw new HttpError(404, "Order not found");
  if (pending.status !== "paid") return res.json({ status: "pending" });
  const result = await orderResult(pending.id);
  if (!result) return res.json({ status: "pending" });
  res.json({ status: "paid", ...result });
});

router.get("/license/validate", async (req, res) => {
  const row = await validatedLicenseRow(req.query.key);
  res.json(await licenseResponse(row, { machineId: req.query.machine_id || null }));
});

router.post("/license/activate", async (req, res) => {
  const key = String(req.body?.key || "").trim();
  const machineId = String(req.body?.machine_id || "").trim();
  if (!key) throw new HttpError(400, "License key is required");
  if (!machineId) throw new HttpError(400, "Machine id is required");

  const row = await validatedLicenseRow(key);
  res.json(await licenseResponse(row, { machineId, activate: true }));
});

export default router;
