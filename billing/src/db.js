import fs from "node:fs";
import path from "node:path";
import { createClient } from "@libsql/client";
import { config } from "./config.js";
import { nowIso } from "./util.js";

if (config.usingLocalFile) {
  fs.mkdirSync(path.dirname(config.databasePath), { recursive: true });
}

const client = createClient({
  url: config.databaseUrl,
  authToken: config.tursoAuthToken || undefined,
});

function makeHelpers(executor) {
  return {
    async all(sql, args = []) {
      const result = await executor.execute({ sql, args });
      return result.rows.map((row) =>
        Object.fromEntries(result.columns.map((column) => [column, row[column]])),
      );
    },
    async get(sql, args = []) {
      const result = await executor.execute({ sql, args });
      const row = result.rows[0];
      if (!row) return null;
      return Object.fromEntries(result.columns.map((column) => [column, row[column]]));
    },
    async run(sql, args = []) {
      const result = await executor.execute({ sql, args });
      return {
        changes: result.rowsAffected,
        lastInsertRowid:
          result.lastInsertRowid === undefined ? undefined : Number(result.lastInsertRowid),
      };
    },
  };
}

const base = makeHelpers(client);

export const db = {
  ...base,
  async transaction(fn) {
    const tx = await client.transaction("write");
    const helpers = makeHelpers(tx);
    try {
      const result = await fn(helpers);
      await tx.commit();
      return result;
    } catch (error) {
      try {
        await tx.rollback();
      } catch {
        /* transaction may already be closed */
      }
      throw error;
    }
  },
  async close() {
    client.close();
  },
};

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS plans (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    tagline TEXT NOT NULL DEFAULT '',
    duration_days INTEGER NOT NULL,
    price_paise INTEGER NOT NULL,
    features TEXT NOT NULL DEFAULT '[]',
    active INTEGER NOT NULL DEFAULT 1,
    popular INTEGER NOT NULL DEFAULT 0,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS customers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT,
    phone TEXT,
    notes TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_customers_email
    ON customers (lower(email)) WHERE email IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS idx_customers_phone ON customers (phone)`,
  `CREATE TABLE IF NOT EXISTS subscriptions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    customer_id INTEGER NOT NULL REFERENCES customers(id),
    plan_id INTEGER REFERENCES plans(id),
    plan_name TEXT NOT NULL,
    price_paise INTEGER NOT NULL DEFAULT 0,
    starts_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active',
    source TEXT NOT NULL DEFAULT 'manual',
    payment_id INTEGER,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_subscriptions_customer ON subscriptions (customer_id)`,
  `CREATE INDEX IF NOT EXISTS idx_subscriptions_expiry ON subscriptions (expires_at)`,
  `CREATE TABLE IF NOT EXISTS payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    customer_id INTEGER REFERENCES customers(id),
    plan_id INTEGER REFERENCES plans(id),
    subscription_id INTEGER,
    amount_paise INTEGER NOT NULL,
    currency TEXT NOT NULL DEFAULT 'INR',
    status TEXT NOT NULL DEFAULT 'created',
    method TEXT,
    razorpay_order_id TEXT,
    razorpay_payment_id TEXT,
    razorpay_signature TEXT,
    notes TEXT,
    created_at TEXT NOT NULL,
    paid_at TEXT
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_payment_id
    ON payments (razorpay_payment_id) WHERE razorpay_payment_id IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS idx_payments_customer ON payments (customer_id)`,
  `CREATE INDEX IF NOT EXISTS idx_payments_paid_at ON payments (paid_at)`,
  `CREATE TABLE IF NOT EXISTS licenses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    key TEXT NOT NULL UNIQUE,
    customer_id INTEGER REFERENCES customers(id),
    plan_id INTEGER REFERENCES plans(id),
    subscription_id INTEGER,
    status TEXT NOT NULL DEFAULT 'active',
    machine_id TEXT,
    activated_at TEXT,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    revoked_at TEXT,
    last_check_at TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_licenses_customer ON licenses (customer_id)`,
  `CREATE INDEX IF NOT EXISTS idx_licenses_expiry ON licenses (expires_at)`,
  `CREATE TABLE IF NOT EXISTS pending_orders (
    id TEXT PRIMARY KEY,
    customer_id INTEGER NOT NULL,
    plan_id INTEGER NOT NULL,
    amount_paise INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  )`,
];

const DEFAULT_PLANS = [
  {
    name: "Monthly",
    tagline: "Full access for 30 days",
    days: 30,
    price: 14900,
    popular: 1,
    order: 1,
  },
  {
    name: "3 Months",
    tagline: "Full access for 90 days",
    days: 90,
    price: 29900,
    popular: 0,
    order: 2,
  },
  {
    name: "6 Months",
    tagline: "Full access for 180 days",
    days: 180,
    price: 49900,
    popular: 0,
    order: 3,
  },
  {
    name: "12 Months",
    tagline: "Best value for a full year",
    days: 365,
    price: 69900,
    popular: 0,
    order: 4,
  },
];

const DEFAULT_SETTINGS = {
  brand_name: "TypingKarle",
  support_whatsapp: "",
  support_phone: "",
  support_email: "",
  checkout_note: "License is tied to one PC. Keep your key safe.",
};

let initialized = false;

export async function initDb() {
  if (initialized) return;
  await client.batch(
    SCHEMA.map((sql) => ({ sql, args: [] })),
    "write",
  );

  const countRow = await db.get("SELECT COUNT(*) AS count FROM plans");
  if (Number(countRow?.count || 0) === 0) {
    const now = nowIso();
    const features = JSON.stringify([
      "All English, Hindi and Marathi lessons",
      "Test mode and exam mode",
      "Typing games",
      "License for 1 PC",
    ]);
    await db.transaction(async (tx) => {
      for (const plan of DEFAULT_PLANS) {
        await tx.run(
          `INSERT INTO plans
            (name, tagline, duration_days, price_paise, features, active, popular, sort_order, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            plan.name,
            plan.tagline,
            plan.days,
            plan.price,
            features,
            1,
            plan.popular,
            plan.order,
            now,
            now,
          ],
        );
      }
    });
  }

  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    await db.run("INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)", [key, value]);
  }

  initialized = true;
}
