import crypto from "node:crypto";
import { config, razorpayConfigured } from "./config.js";
import { HttpError } from "./util.js";

const API_BASE = "https://api.razorpay.com/v1";

async function razorpayRequest(path, options = {}) {
  if (!razorpayConfigured()) {
    throw new HttpError(503, "Razorpay is not configured yet");
  }
  const auth = Buffer.from(
    `${config.razorpay.keyId}:${config.razorpay.keySecret}`,
  ).toString("base64");

  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Basic ${auth}`,
      ...(options.headers || {}),
    },
  });

  const text = await response.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = { raw: text };
  }

  if (!response.ok) {
    const message =
      body?.error?.description ||
      body?.error?.reason ||
      `Razorpay request failed (${response.status})`;
    throw new HttpError(502, message);
  }
  return body;
}

export function createOrder({ amountPaise, receipt, notes }) {
  return razorpayRequest("/orders", {
    method: "POST",
    body: JSON.stringify({
      amount: amountPaise,
      currency: config.currency,
      receipt,
      notes,
      payment_capture: 1,
    }),
  });
}

export function verifyPaymentSignature({ orderId, paymentId, signature }) {
  if (!config.razorpay.keySecret) return false;
  const expected = crypto
    .createHmac("sha256", config.razorpay.keySecret)
    .update(`${orderId}|${paymentId}`)
    .digest("hex");
  const provided = String(signature || "");
  if (expected.length !== provided.length) return false;
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(provided));
}

export function verifyWebhookSignature(rawBody, signature) {
  if (!config.razorpay.webhookSecret) return false;
  const expected = crypto
    .createHmac("sha256", config.razorpay.webhookSecret)
    .update(rawBody)
    .digest("hex");
  const provided = String(signature || "");
  if (expected.length !== provided.length) return false;
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(provided));
}

export { razorpayConfigured };
