import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function loadEnvFile(file) {
  if (!fs.existsSync(file)) return;
  const text = fs.readFileSync(file, "utf8");
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*#/.test(line) || !line.includes("=")) continue;
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!match) continue;
    if (process.env[match[1]] !== undefined) continue;
    let value = match[2].trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    process.env[match[1]] = value;
  }
}

loadEnvFile(path.join(root, ".env"));

const env = process.env;
const bool = (value, fallback = false) =>
  value === undefined ? fallback : /^(1|true|yes|on)$/i.test(String(value));

const port = Number(env.PORT || 4000);
const localDatabasePath = path.resolve(root, env.DATABASE_PATH || "data/billing.db");
const tursoUrl = (env.TURSO_DATABASE_URL || "").trim();
const tursoAuthToken = (env.TURSO_AUTH_TOKEN || "").trim();
const localFileUrl = `file:${localDatabasePath.replace(/\\/g, "/")}`;
const databaseUrl = tursoUrl || localFileUrl;
const publicBaseUrl = (
  env.PUBLIC_BASE_URL ||
  env.RENDER_EXTERNAL_URL ||
  `http://localhost:${port}`
).replace(/\/$/, "");

const DEFAULT_CORS_ORIGINS = [
  "https://typingkarle.vercel.app",
  "https://typingkarle-sonutech.vercel.app",
  "http://localhost:4180",
  "http://127.0.0.1:4180",
  "http://localhost:5173",
  "http://127.0.0.1:5173",
  "http://localhost:4000",
  "http://127.0.0.1:4000",
  // Electron loads the desktop app from file:// (opaque "null" origin).
  "null",
];

function parseCorsOrigins(raw) {
  const list = String(raw || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  return list.length > 0 ? list : DEFAULT_CORS_ORIGINS;
}

const supabaseUrl = (
  env.SUPABASE_URL || "https://wlldogvyjiguqjkzlnoa.supabase.co"
).replace(/\/$/, "");
const supabaseAnonKey = (
  env.SUPABASE_ANON_KEY || "sb_publishable_rI7JnCIsExUGyZ3I_Mx2fg_TKQZJD3T"
).trim();

export const config = {
  root,
  port,
  // When TURSO_DATABASE_URL is set the app talks to Turso cloud; otherwise a local SQLite file.
  databasePath: localDatabasePath,
  databaseUrl,
  tursoAuthToken,
  usingTurso: Boolean(tursoUrl && !tursoUrl.toLowerCase().startsWith("file:")),
  usingLocalFile: !tursoUrl || tursoUrl.toLowerCase().startsWith("file:"),
  adminPassword: env.ADMIN_PASSWORD || "admin123",
  usingDefaultPassword: !env.ADMIN_PASSWORD,
  sessionSecret: env.SESSION_SECRET || crypto.randomBytes(32).toString("hex"),
  usingEphemeralSecret: !env.SESSION_SECRET,
  publicBaseUrl,
  corsOrigin: parseCorsOrigins(env.CORS_ORIGIN),
  currency: env.CURRENCY || "INR",
  testMode: bool(env.PAYMENTS_TEST_MODE, false),
  isProduction: env.NODE_ENV === "production",
  // Supabase project used only to verify the app's signed-in user token for /api/account/status.
  // Both values are public (they ship inside the TypingKarle front-end bundle).
  supabase: {
    url: supabaseUrl,
    anonKey: supabaseAnonKey,
  },
  razorpay: {
    keyId: env.RAZORPAY_KEY_ID || "",
    keySecret: env.RAZORPAY_KEY_SECRET || "",
    webhookSecret: env.RAZORPAY_WEBHOOK_SECRET || "",
  },
  licenseSecret: env.LICENSE_SIGNING_SECRET || env.SESSION_SECRET || "dev-license-secret",
};

export function isAllowedCorsOrigin(origin) {
  if (!origin) return false;
  const allowed = config.corsOrigin;
  if (allowed.includes("*")) return true;
  if (allowed.includes(origin)) return true;
  try {
    const parsed = new URL(origin);
    if (
      parsed.protocol === "https:" &&
      /^typingkarle[a-z0-9-]*\.vercel\.app$/i.test(parsed.hostname)
    ) {
      return true;
    }
  } catch {
    /* not a URL (for example the opaque "null" origin) */
  }
  return false;
}

export function razorpayConfigured() {
  return Boolean(config.razorpay.keyId && config.razorpay.keySecret);
}
