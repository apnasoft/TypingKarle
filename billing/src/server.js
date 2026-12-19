import express from "express";
import path from "node:path";
import { config, isAllowedCorsOrigin, razorpayConfigured } from "./config.js";
import { db, initDb } from "./db.js";
import { adminAuthRouter } from "./auth.js";
import adminRouter from "./routes/admin.js";
import publicRouter from "./routes/public.js";
import webhookRouter from "./routes/webhook.js";

if (config.isProduction && config.usingDefaultPassword) {
  console.error(
    "Refusing to start in production: set a strong ADMIN_PASSWORD environment variable.",
  );
  process.exit(1);
}

if (config.isProduction && config.usingEphemeralSecret) {
  console.error(
    "Refusing to start in production: set a SESSION_SECRET environment variable.",
  );
  process.exit(1);
}

try {
  await initDb();
} catch (error) {
  console.error("Database initialization failed:", error);
  process.exit(1);
}

const app = express();
app.set("trust proxy", 1);
app.disable("x-powered-by");

app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  if (config.isProduction && config.publicBaseUrl.startsWith("https://")) {
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  // CORS for the public API only. The admin panel is same-origin and keeps its cookies private.
  const origin = req.headers.origin;
  if (!req.path.startsWith("/api/admin") && origin && isAllowedCorsOrigin(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader(
      "Access-Control-Allow-Headers",
      "Content-Type, Authorization, X-Requested-With",
    );
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Max-Age", "86400");
    if (req.method === "OPTIONS") return res.sendStatus(204);
  }
  next();
});

// Webhooks need the raw body for signature verification, so mount before JSON parsing.
app.use("/api/webhooks", webhookRouter);

app.use(express.json({ limit: "200kb" }));

app.use("/api/admin", adminAuthRouter);
app.use("/api/admin", adminRouter);
app.use("/api", publicRouter);

app.get("/healthz", (req, res) => {
  res.json({
    ok: true,
    service: "typingkarle-billing",
    features: ["cors", "account-status", "checkout", "licenses", "admin-toggle"],
    time: new Date().toISOString(),
  });
});

app.use("/api", (req, res) => {
  res.status(404).json({ error: "API route not found" });
});

const adminDir = path.join(config.root, "public", "admin");
const payDir = path.join(config.root, "public", "pay");

app.use("/admin", express.static(adminDir, { index: "index.html" }));
app.use("/pay", express.static(payDir, { index: "index.html" }));
app.get(["/", "/pricing"], (req, res) => {
  res.sendFile(path.join(payDir, "index.html"));
});

app.use((req, res) => {
  res.status(404).send("Not found");
});

app.use((error, req, res, next) => {
  const status = Number(error?.status) || 500;
  if (status >= 500) console.error("[server]", error);

  if (req.path.startsWith("/api")) {
    return res.status(status).json({
      error: status >= 500 ? "Something went wrong. Please try again." : error.message,
    });
  }
  if (status >= 500) return res.status(500).send("Something went wrong");
  return res.status(status).send(error.message || "Error");
});

const server = app.listen(config.port, () => {
  const base = config.publicBaseUrl;
  console.log("");
  console.log("TypingKarle billing");
  console.log(`  Admin panel : ${base}/admin`);
  console.log(`  Pricing page: ${base}/pricing`);
  console.log(`  Health      : ${base}/healthz`);
  console.log(
    `  Razorpay    : ${
      razorpayConfigured()
        ? config.testMode
          ? "configured (TEST MODE on — payments are simulated)"
          : "configured"
        : "NOT configured"
    }`,
  );
  console.log(
    `  Database    : ${config.usingTurso ? "Turso cloud" : config.databasePath}`,
  );
  console.log(
    `  CORS        : ${config.corsOrigin.includes("*") ? "all origins" : config.corsOrigin.join(", ")}`,
  );
  console.log("");
  if (config.usingDefaultPassword) {
    console.warn(
      '[security] ADMIN_PASSWORD is not set. Default login is "admin123" — change it before deploying.',
    );
  }
  if (config.usingEphemeralSecret) {
    console.warn(
      "[security] SESSION_SECRET is not set. Admin sessions will be invalidated on every restart.",
    );
  }
});

function shutdown() {
  server.close(() => {
    try {
      db.close();
    } catch {
      /* already closed */
    }
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 5000).unref();
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
