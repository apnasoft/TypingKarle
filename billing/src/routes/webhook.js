import express from "express";
import { config } from "../config.js";
import { verifyWebhookSignature } from "../razorpay.js";
import { findPendingOrder, processPaidOrder } from "../services.js";

const router = express.Router();

router.post("/razorpay", express.raw({ type: "*/*" }), async (req, res) => {
  if (!config.razorpay.webhookSecret) {
    return res.status(503).json({ error: "Webhook secret is not configured" });
  }

  const signature = req.get("x-razorpay-signature");
  const rawBody = Buffer.isBuffer(req.body)
    ? req.body
    : Buffer.from(JSON.stringify(req.body || {}));

  if (!verifyWebhookSignature(rawBody, signature)) {
    return res.status(400).json({ error: "Invalid webhook signature" });
  }

  let event;
  try {
    event = JSON.parse(rawBody.toString("utf8"));
  } catch {
    return res.status(400).json({ error: "Invalid webhook payload" });
  }

  try {
    const eventName = String(event?.event || "");
    const payment = event?.payload?.payment?.entity;
    const orderId = payment?.order_id || event?.payload?.order?.entity?.id;
    const paidEvent = eventName === "payment.captured" || eventName === "order.paid";

    if (
      paidEvent &&
      payment?.id &&
      payment?.status !== "failed" &&
      orderId &&
      (await findPendingOrder(orderId))
    ) {
      await processPaidOrder({
        orderId,
        paymentId: payment.id,
        method: payment.method || "razorpay",
      });
    }
  } catch (error) {
    // Always 200 for verified webhooks so Razorpay does not retry forever.
    console.error("[webhook] failed to process payment:", error);
  }

  res.json({ received: true });
});

export default router;
