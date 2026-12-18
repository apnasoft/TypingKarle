import express from "express";
import { config } from "./config.js";
import {
  safeEqual,
  signSession,
  verifySession,
  parseCookies,
  HttpError,
} from "./util.js";

const COOKIE_NAME = "tk_admin";
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const attempts = new Map();

function loginRateLimited(ip) {
  const now = Date.now();
  const record = attempts.get(ip);
  if (!record || now > record.resetAt) {
    attempts.set(ip, { count: 1, resetAt: now + 15 * 60 * 1000 });
    return false;
  }
  record.count += 1;
  return record.count > 10;
}

function mutationGuard(req) {
  if (!["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) return true;
  if (req.get("x-requested-with") !== "fetch") return false;
  const origin = req.get("origin");
  if (!origin) return true;
  try {
    const parsed = new URL(origin);
    return parsed.host === req.get("host");
  } catch {
    return false;
  }
}

export function requireAdmin(req, res, next) {
  if (!mutationGuard(req)) {
    return res.status(403).json({ error: "Request blocked (CSRF check failed)" });
  }
  const cookies = parseCookies(req.headers.cookie || "");
  const session = verifySession(cookies[COOKIE_NAME], config.sessionSecret);
  if (!session) return res.status(401).json({ error: "Not signed in" });
  req.admin = session;
  next();
}

function cookieOptions() {
  return {
    httpOnly: true,
    sameSite: "strict",
    secure: config.isProduction || config.publicBaseUrl.startsWith("https://"),
    maxAge: SESSION_TTL_MS,
    path: "/",
  };
}

export const adminAuthRouter = express.Router();

adminAuthRouter.post("/login", (req, res) => {
  if (!mutationGuard(req)) {
    return res.status(403).json({ error: "Request blocked (CSRF check failed)" });
  }

  const ip = req.ip || req.socket.remoteAddress || "unknown";
  if (loginRateLimited(ip)) {
    throw new HttpError(429, "Too many attempts. Please wait 15 minutes.");
  }

  const password = String(req.body?.password || "");
  if (!password || !safeEqual(password, config.adminPassword)) {
    throw new HttpError(401, "Incorrect password");
  }

  attempts.delete(ip);
  const token = signSession({ role: "admin" }, config.sessionSecret, SESSION_TTL_MS);
  res.cookie(COOKIE_NAME, token, cookieOptions());
  res.json({ ok: true });
});

adminAuthRouter.get("/session", requireAdmin, (req, res) => {
  res.json({ authenticated: true });
});

adminAuthRouter.post("/logout", requireAdmin, (req, res) => {
  res.clearCookie(COOKIE_NAME, cookieOptions());
  res.json({ ok: true });
});
