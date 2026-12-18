import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { config } from "./config.js";
import { nowIso } from "./util.js";

fs.mkdirSync(path.dirname(config.databasePath), { recursive: true });

export const db = new Database(config.databasePath);
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");
db.pragma("busy_timeout = 5000");

db.exec(`
CREATE TABLE IF NOT EXISTS plans (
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
);

CREATE TABLE IF NOT EXISTS customers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT,
  phone TEXT,
  notes TEXT,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_customers_email
  ON customers (lower(email)) WHERE email IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_customers_phone ON customers (phone);

CREATE TABLE IF NOT EXISTS subscriptions (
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
);
CREATE INDEX IF NOT EXISTS idx_subscriptions_customer ON subscriptions (customer_id);
CREATE INDEX IF NOT EXISTS idx_subscriptions_expiry ON subscriptions (expires_at);

CREATE TABLE IF NOT EXISTS payments (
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
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_payment_id
  ON payments (razorpay_payment_id) WHERE razorpay_payment_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_payments_customer ON payments (customer_id);
CREATE INDEX IF NOT EXISTS idx_payments_paid_at ON payments (paid_at);

CREATE TABLE IF NOT EXISTS licenses (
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
);
CREATE INDEX IF NOT EXISTS idx_licenses_customer ON licenses (customer_id);
CREATE INDEX IF NOT EXISTS idx_licenses_expiry ON licenses (expires_at);

CREATE TABLE IF NOT EXISTS pending_orders (
  id TEXT PRIMARY KEY,
  customer_id INTEGER NOT NULL,
  plan_id INTEGER NOT NULL,
  amount_paise INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`);

const now = nowIso();

if (db.prepare("SELECT COUNT(*) AS count FROM plans").get().count === 0) {
  const insert = db.prepare(`
    INSERT INTO plans
      (name, tagline, duration_days, price_paise, features, active, popular, sort_order, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const defaults = [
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
  const features = JSON.stringify([
    "All English, Hindi and Marathi lessons",
    "Test mode and exam mode",
    "Typing games",
    "License for 1 PC",
  ]);
  const seed = db.transaction(() => {
    for (const plan of defaults) {
      insert.run(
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
      );
    }
  });
  seed();
}

const settings = {
  brand_name: "TypingKarle",
  support_whatsapp: "",
  support_phone: "",
  support_email: "",
  checkout_note: "License is tied to one PC. Keep your key safe.",
};

const insertSetting = db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)");
for (const [key, value] of Object.entries(settings)) insertSetting.run(key, value);
