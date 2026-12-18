import crypto from "node:crypto";

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const nowIso = () => new Date().toISOString();

export function addDays(date, days) {
  return new Date(new Date(date).getTime() + Number(days) * 86400000).toISOString();
}

export function formatInr(paise) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(Number(paise) / 100);
}

const KEY_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

export function newLicenseKey() {
  const bytes = crypto.randomBytes(12);
  let body = "";
  for (let i = 0; i < 12; i += 1) body += KEY_ALPHABET[bytes[i] % KEY_ALPHABET.length];
  return `TK-${body.slice(0, 4)}-${body.slice(4, 8)}-${body.slice(8, 12)}`;
}

export function normalizePhone(raw) {
  let digits = String(raw || "").replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  return digits;
}

export function normalizeEmail(raw) {
  const value = String(raw || "").trim().toLowerCase();
  return value || null;
}

export function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export function sha256(value) {
  return crypto.createHash("sha256").update(String(value)).digest();
}

export function safeEqual(a, b) {
  const left = sha256(a);
  const right = sha256(b);
  return crypto.timingSafeEqual(left, right);
}

export function signSession(payload, secret, ttlMs = 7 * 24 * 60 * 60 * 1000) {
  const body = Buffer.from(
    JSON.stringify({ ...payload, exp: Date.now() + ttlMs }),
  ).toString("base64url");
  const signature = crypto.createHmac("sha256", secret).update(body).digest("base64url");
  return `${body}.${signature}`;
}

export function verifySession(token, secret) {
  if (typeof token !== "string" || !token.includes(".")) return null;
  const [body, signature] = token.split(".");
  if (!body || !signature) return null;
  const expected = crypto.createHmac("sha256", secret).update(body).digest("base64url");
  if (expected.length !== signature.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signature))) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (!payload || typeof payload.exp !== "number" || payload.exp < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

export function parseCookies(header = "") {
  const out = {};
  for (const part of String(header).split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    const key = part.slice(0, index).trim();
    if (!key) continue;
    out[key] = decodeURIComponent(part.slice(index + 1).trim());
  }
  return out;
}

export function signLicensePayload(license, secret) {
  const payload = JSON.stringify({
    key: license.key,
    plan_id: license.plan_id ?? null,
    expires_at: license.expires_at,
    machine_id: license.machine_id ?? null,
  });
  return crypto.createHmac("sha256", secret).update(payload).digest("hex");
}

export function parseMoneyToPaise(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) return null;
  return Math.round(number * 100);
}
