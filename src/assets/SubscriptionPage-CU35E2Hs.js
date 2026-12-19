import { a, j as e } from "./typing-engine-DEiMlmIA.js";
import {
  c as re,
  cB as KeyRoundIcon,
  a1 as CloseIcon,
  C as CircleCheckIcon,
  cC as CircleAlertIcon,
  L as LoaderIcon,
  u as useNavigate,
  ai as useTranslation,
  i as useAuth,
  c1 as Card,
  ci as CardContent,
  a2 as CrownIcon,
  b5 as CheckIcon,
  b$ as Badge,
  co as SparklesIcon,
  B as Button,
  O as AuthModal,
  c2 as ShareModal,
  b7 as supabase,
} from "./index-Bmez8QEm.js";
import { T as TimerIcon } from "./timer-BCWkNn2c.js";

const Pe = [
    ["path", { d: "M8 2v4", key: "1cmpym" }],
    ["path", { d: "M16 2v4", key: "4m81vk" }],
    ["rect", { width: "18", height: "18", x: "3", y: "4", rx: "2", key: "1hopcy" }],
    ["path", { d: "M3 10h18", key: "8toen8" }]
  ],
  CalendarIcon = re("calendar", Pe);

// ---------------------------------------------------------------------------
// Billing service client (TypingKarle billing API on Render)
// ---------------------------------------------------------------------------

const BILLING_FALLBACK = "https://typingkarle-billing.onrender.com";

function billingBase() {
  return (typeof window !== "undefined" && window.__TW_BILLING_URL__) || BILLING_FALLBACK;
}

async function billingFetch(path, options = {}, timeoutMs = 25000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(billingBase() + path, {
      ...options,
      signal: controller.signal,
      headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    });
    let data = {};
    try {
      data = await response.json();
    } catch {
      data = {};
    }
    if (!response.ok) {
      const error = new Error(data?.error || `Request failed (${response.status})`);
      error.status = response.status;
      throw error;
    }
    return data;
  } catch (error) {
    if (error?.name === "AbortError") {
      const timeoutError = new Error("The billing server is taking too long to respond.");
      timeoutError.isTimeout = true;
      throw timeoutError;
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

let razorpayScriptPromise = null;

function loadRazorpayScript() {
  if (typeof window !== "undefined" && window.Razorpay) return Promise.resolve(window.Razorpay);
  if (razorpayScriptPromise) return razorpayScriptPromise;
  razorpayScriptPromise = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.async = true;
    script.onload = () => {
      if (window.Razorpay) resolve(window.Razorpay);
      else reject(new Error("Razorpay did not load"));
    };
    script.onerror = () => {
      razorpayScriptPromise = null;
      reject(new Error("Razorpay did not load"));
    };
    document.head.appendChild(script);
  });
  return razorpayScriptPromise;
}

function formatRupees(paise) {
  const value = Number(paise) || 0;
  try {
    return new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency: "INR",
      maximumFractionDigits: 0,
    }).format(value / 100);
  } catch {
    return "₹" + Math.round(value / 100);
  }
}

function formatDate(iso) {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" });
}

function formatDuration(days) {
  const n = Number(days) || 0;
  if (n === 365) return "1 year";
  if (n === 180) return "6 months";
  if (n === 90) return "3 months";
  if (n === 30) return "1 month";
  if (n === 7) return "7 days";
  return `${n} days`;
}

// Paid billing plans unlock the same full-access (Website + Software) tier the app
// used to sell: subscription_status + subscription_ends_at drive the Pro flag, and
// web_ends_at / software_ends_at drive the per-feature gates.
function proFields(expiresAt) {
  return {
    subscription_status: "pro",
    subscription_ends_at: expiresAt,
    web_ends_at: expiresAt,
    software_ends_at: expiresAt,
    efficiency_ends_at: expiresAt,
  };
}

const freeFields = {
  subscription_status: "free",
  subscription_ends_at: null,
  web_ends_at: null,
  software_ends_at: null,
  efficiency_ends_at: null,
};

async function persistPlanFields(userId, fields) {
  let result = await supabase.from("tw_users").update(fields).eq("id", userId);
  if (result.error) {
    try {
      await supabase.auth.refreshSession();
    } catch {
      /* refresh best effort */
    }
    result = await supabase.from("tw_users").update(fields).eq("id", userId);
  }
  if (result.error) throw new Error(result.error.message || "Could not update your plan");
}

async function persistPro(userId, expiresAt) {
  await persistPlanFields(userId, proFields(expiresAt));
}

async function persistFree(userId) {
  await persistPlanFields(userId, freeFields);
}

const licenseStorageKey = (userId) => `tw_billing_license_${userId}`;

function readSavedLicense(userId) {
  try {
    return JSON.parse(localStorage.getItem(licenseStorageKey(userId)) || "null");
  } catch {
    return null;
  }
}

function saveLicense(userId, info) {
  try {
    localStorage.setItem(licenseStorageKey(userId), JSON.stringify(info));
  } catch {
    /* storage may be unavailable */
  }
}

// Formats anything the user types/pastes into TK-XXXX-XXXX-XXXX.
function formatLicenseInput(raw) {
  const upper = String(raw || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  // While the user is still typing the literal "TK" prefix, keep it as-is
  // instead of auto-inserting a second "TK".
  if (upper === "T" || upper === "TK") return upper;
  let s = upper.startsWith("TK") ? upper.slice(2) : upper;
  s = s.slice(0, 12);
  if (!s) return "";
  const parts = ["TK", s.slice(0, 4)];
  if (s.length > 4) parts.push(s.slice(4, 8));
  if (s.length > 8) parts.push(s.slice(8, 12));
  return parts.join("-");
}

// ---------------------------------------------------------------------------
// Legacy institute licence dialogs (desktop app only)
// ---------------------------------------------------------------------------

function LicenseActivateDialog({ open: o, onClose: t, onActivated: i }) {
  const [g, k] = a.useState("");
  const [d, x] = a.useState("idle");
  const [P, m] = a.useState("");
  const [f, b] = a.useState(null);

  a.useEffect(() => {
    if (o) {
      k("");
      x("idle");
      m("");
      b(null);
    }
  }, [o]);

  function p(n) {
    const r = n.toUpperCase().replace(/[^A-Z0-9]/g, "");
    let l = "";
    if (r.length > 0) l = r.slice(0, 2);
    if (r.length > 2) l += "-" + r.slice(2, 6);
    if (r.length > 6) l += "-" + r.slice(6, 12);
    if (r.length > 12) l += "-" + r.slice(12, 14);
    k(l);
  }

  function L() {
    const n = g.replace(/-/g, "");
    return n.length >= 14 ? `TW-${n.slice(2, 6)}-${n.slice(6, 12)}-${n.slice(12, 14)}` : g;
  }

  async function c() {
    const n = L().trim();
    if (!n || n.length < 17) {
      m("Please enter a complete license key.");
      return;
    }
    x("activating");
    m("");
    try {
      const r = await window.electronAPI?.license.activate(n);
      if (!r) {
        x("error");
        m("Cannot connect to Electron API.");
        return;
      }
      if (r.success) {
        const l = await window.electronAPI?.license.getReceipt();
        b(l ?? null);
        x("success");
        i();
      } else {
        x("error");
        m(r.error ?? "Activation failed. Please try again.");
      }
    } catch (r) {
      x("error");
      m(r?.message ?? "An unexpected error occurred.");
    }
  }

  function A(n) {
    return new Date(n).toLocaleDateString("en-IN", {
      day: "numeric",
      month: "long",
      year: "numeric",
    });
  }

  if (!o) return null;
  return e.jsxs("div", {
    className: "fixed inset-0 z-50 flex items-center justify-center",
    children: [
      e.jsx("div", {
        className: "absolute inset-0 bg-black/50 backdrop-blur-sm",
        onClick: d !== "activating" ? t : void 0,
      }),
      e.jsxs("div", {
        className:
          "relative bg-background rounded-2xl shadow-2xl w-full max-w-md mx-4 overflow-hidden text-foreground border border-border",
        children: [
          e.jsxs("div", {
            className: "flex items-center justify-between px-6 py-5 border-b border-border",
            children: [
              e.jsxs("div", {
                className: "flex items-center gap-3",
                children: [
                  e.jsx("div", {
                    className: "w-9 h-9 rounded-lg flex items-center justify-center bg-primary/10",
                    children: e.jsx(KeyRoundIcon, { className: "h-5 w-5 text-primary" }),
                  }),
                  e.jsxs("div", {
                    children: [
                      e.jsx("h2", {
                        className: "font-bold text-[15px] text-foreground",
                        children: "Activate Pro License",
                      }),
                      e.jsx("p", {
                        className: "text-xs text-muted-foreground",
                        children: "Coaching Center Edition",
                      }),
                    ],
                  }),
                ],
              }),
              d !== "activating" &&
                e.jsx("button", {
                  onClick: t,
                  className:
                    "p-1.5 rounded-lg text-muted-foreground hover:bg-muted cursor-pointer transition-colors",
                  children: e.jsx(CloseIcon, { className: "h-4 w-4" }),
                }),
            ],
          }),
          e.jsx("div", {
            className: "px-6 py-6",
            children:
              d === "success" && f
                ? e.jsxs("div", {
                    className: "text-center py-2",
                    children: [
                      e.jsx("div", {
                        className: "flex justify-center mb-4",
                        children: e.jsx(CircleCheckIcon, { className: "h-14 w-14 text-green-500" }),
                      }),
                      e.jsx("h3", {
                        className: "text-xl font-bold text-foreground mb-1",
                        children: "Pro Activated!",
                      }),
                      e.jsx("p", {
                        className: "text-muted-foreground text-sm mb-6",
                        children: "This PC now has full Pro access.",
                      }),
                      e.jsxs("div", {
                        className: "bg-muted rounded-xl p-4 text-left space-y-2 mb-6",
                        children: [
                          e.jsx(MonoRow, { label: "License Key", value: f.key }),
                          e.jsx(MonoRow, { label: "Activated On", value: A(f.activatedAt) }),
                          e.jsx(MonoRow, { label: "Valid Until", value: A(f.expiresAt) }),
                        ],
                      }),
                      e.jsx("button", {
                        onClick: t,
                        className:
                          "w-full py-3 rounded-xl font-semibold text-primary-foreground bg-primary transition-opacity hover:opacity-90 cursor-pointer",
                        children: "Start Practicing",
                      }),
                    ],
                  })
                : e.jsxs(e.Fragment, {
                    children: [
                      e.jsx("p", {
                        className: "text-muted-foreground text-sm mb-5",
                        children:
                          "Enter the license key provided by your institution to unlock Pro features on this PC.",
                      }),
                      e.jsxs("div", {
                        className: "mb-4",
                        children: [
                          e.jsx("label", {
                            className:
                              "block text-xs font-semibold text-muted-foreground mb-2 uppercase tracking-wide",
                            children: "License Key",
                          }),
                          e.jsx("input", {
                            type: "text",
                            value: g,
                            onChange: (n) => p(n.target.value),
                            onKeyDown: (n) => n.key === "Enter" && d !== "activating" && c(),
                            placeholder: "TW-XXXX-XXXXXX-XX",
                            maxLength: 17,
                            disabled: d === "activating",
                            className:
                              "w-full px-4 py-3 rounded-xl border border-input bg-background text-foreground font-mono text-lg tracking-widest placeholder:text-muted-foreground/40 focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary disabled:opacity-60 transition-all text-center",
                            autoFocus: !0,
                          }),
                          e.jsx("p", {
                            className: "text-xs text-muted-foreground mt-1.5 text-center",
                            children: "Format: TW-XXXX-XXXXXX-XX  ·  Example: TW-MP01-X7K2M9-4F",
                          }),
                        ],
                      }),
                      d === "error" &&
                        P &&
                        e.jsxs("div", {
                          className:
                            "flex items-start gap-2.5 p-3 rounded-xl bg-destructive/10 text-destructive mb-4",
                          children: [
                            e.jsx(CircleAlertIcon, { className: "h-4 w-4 mt-0.5 shrink-0" }),
                            e.jsx("p", { className: "text-sm", children: P }),
                          ],
                        }),
                      e.jsxs("button", {
                        onClick: c,
                        disabled: d === "activating" || g.replace(/-/g, "").length < 14,
                        className:
                          "w-full py-3 rounded-xl font-semibold text-primary-foreground bg-primary flex items-center justify-center gap-2 transition-opacity hover:opacity-90 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed",
                        children:
                          d === "activating"
                            ? e.jsxs(e.Fragment, {
                                children: [
                                  e.jsx(LoaderIcon, { className: "h-4 w-4 animate-spin" }),
                                  "Activating...",
                                ],
                              })
                            : e.jsxs(e.Fragment, {
                                children: [
                                  e.jsx(CircleCheckIcon, { className: "h-4 w-4" }),
                                  "Activate License",
                                ],
                              }),
                      }),
                      e.jsx("p", {
                        className: "text-xs text-muted-foreground text-center mt-4",
                        children:
                          "License is tied to this PC. One-time activation. Needs an internet connection.",
                      }),
                    ],
                  }),
          }),
        ],
      }),
    ],
  });
}

function MonoRow({ label: o, value: t }) {
  return e.jsxs("div", {
    className: "flex items-center justify-between text-sm",
    children: [
      e.jsx("span", { className: "text-gray-500 dark:text-gray-400", children: o }),
      e.jsx("span", { className: "font-medium text-black dark:text-white font-mono", children: t }),
    ],
  });
}

function KeyValueRow({ label: o, value: t }) {
  return e.jsxs("div", {
    className: "flex items-center justify-between text-sm",
    children: [
      e.jsx("span", { className: "text-muted-foreground", children: o }),
      e.jsx("span", { className: "font-medium font-mono", children: t }),
    ],
  });
}

// ---------------------------------------------------------------------------
// My Plan / Subscription page
// ---------------------------------------------------------------------------

function SubscriptionPage() {
  const navigate = useNavigate();
  const { t, i18n } = useTranslation();
  const { user, sessionReady, refetchUser } = useAuth();
  const hi = String(i18n?.language || "").startsWith("hi");
  const L = (en, h) => (hi ? h : en);

  // ---- Billing service state ----
  const [plans, setPlans] = a.useState(null);
  const [plansLoading, setPlansLoading] = a.useState(true);
  const [plansError, setPlansError] = a.useState("");
  const [settings, setSettings] = a.useState(null);
  const [selectedId, setSelectedId] = a.useState(null);

  const [billing, setBilling] = a.useState(null);
  const [paying, setPaying] = a.useState(false);
  const [payError, setPayError] = a.useState("");
  const [purchase, setPurchase] = a.useState(null);
  const [copied, setCopied] = a.useState(false);

  const [keyInput, setKeyInput] = a.useState("");
  const [activating, setActivating] = a.useState(false);
  const [activateError, setActivateError] = a.useState("");

  // ---- Existing dialogs & desktop licence state ----
  const [shareOpen, setShareOpen] = a.useState(false);
  const [authOpen, setAuthOpen] = a.useState(false);
  const [instituteOpen, setInstituteOpen] = a.useState(false);
  const [licenseState, setLicenseState] = a.useState(null);
  const [receipt, setReceipt] = a.useState(null);
  const [licenseChecked, setLicenseChecked] = a.useState(false);
  const [afterAuthNonce, setAfterAuthNonce] = a.useState(0);

  const userRef = a.useRef(null);
  userRef.current = user;
  const refetchUserRef = a.useRef(refetchUser);
  refetchUserRef.current = refetchUser;
  const pendingRef = a.useRef(null);
  const wantAfterAuthRef = a.useRef(false);

  function describeError(error) {
    if (error?.isTimeout) {
      return L(
        "The billing server is waking up. Wait 30–60 seconds and tap Retry.",
        "Billing server wake ho raha hai. 30–60 second ruk kar Retry dabayein.",
      );
    }
    const msg = String(error?.message || "");
    if (/failed to fetch|networkerror|load failed|network request failed/i.test(msg)) {
      return L(
        "Could not connect to the billing server. Check your internet and tap Retry.",
        "Billing server se connect nahi ho paya. Internet check karein aur Retry dabayein.",
      );
    }
    return msg || L("Something went wrong. Please try again.", "Kuch galat ho gaya. Dobara koshish karein.");
  }

  function reasonMessage(reason) {
    switch (reason) {
      case "not_found":
        return L(
          "License key not found. Please check the key and try again.",
          "Ye license key nahi mili. Key check karke dobara try karein.",
        );
      case "expired":
        return L(
          "This license key has expired. Please renew your plan.",
          "Ye license key expire ho chuki hai. Naya plan lein.",
        );
      case "revoked":
        return L(
          "This license key has been cancelled. Please contact support.",
          "Ye license key cancel ho chuki hai. Support se contact karein.",
        );
      default:
        return L("This license key is not valid.", "Ye license key sahi nahi hai.");
    }
  }

  // ---- Desktop (Electron) institute licence status ----
  a.useEffect(() => {
    Promise.all([
      window.electronAPI?.license
        ?.getStatus?.()
        .then((s) => setLicenseState(s ?? null))
        .catch(() => setLicenseState(null)),
      window.electronAPI?.license
        ?.getReceipt?.()
        .then((r) => setReceipt(r ?? null))
        .catch(() => setReceipt(null)),
    ]).finally(() => setLicenseChecked(true));
    const off = window.electronAPI?.license?.onStatusChanged?.((s) => setLicenseState(s ?? null));
    return () => {
      if (typeof off === "function") off();
    };
  }, []);

  // ---- Load live plans + public settings from the billing service ----
  const loadPlans = a.useCallback(async () => {
    setPlansLoading(true);
    setPlansError("");
    try {
      const [plansRes, settingsRes] = await Promise.allSettled([
        billingFetch("/api/plans", {}, 20000),
        billingFetch("/api/public/settings", {}, 20000),
      ]);
      if (plansRes.status === "fulfilled" && Array.isArray(plansRes.value?.plans)) {
        const list = plansRes.value.plans;
        setPlans(list);
        setSelectedId((prev) =>
          list.some((plan) => plan.id === prev)
            ? prev
            : (list.find((plan) => plan.popular)?.id ?? list[0]?.id ?? null),
        );
      } else {
        throw plansRes.status === "rejected"
          ? plansRes.reason
          : new Error(L("Plans are not available right now.", "Plans abhi uplabdh nahi hain."));
      }
      if (settingsRes.status === "fulfilled") setSettings(settingsRes.value || null);
    } catch (error) {
      setPlansError(describeError(error));
    } finally {
      setPlansLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hi]);

  a.useEffect(() => {
    loadPlans();
  }, [loadPlans]);

  // ---- Sync current plan / license from the billing service ----
  const syncBillingAccount = a.useCallback(async () => {
    const currentUser = userRef.current;
    if (!currentUser?.id) return;

    const saved = readSavedLicense(currentUser.id);
    if (saved?.key) {
      setBilling((prev) =>
        prev?.licenseKey === saved.key
          ? prev
          : {
              active: false,
              planName: saved.planName || null,
              expiresAt: saved.expiresAt || null,
              licenseKey: saved.key,
              cached: true,
            },
      );
    }

    const applyIfAhead = async (u, info) => {
      const localExp = u.subscription_ends_at ? new Date(u.subscription_ends_at).getTime() : 0;
      const billExp = new Date(info.expiresAt).getTime();
      const localProActive = u.subscription_status === "pro" && localExp > Date.now();
      if (billExp > Date.now() && (!localProActive || billExp > localExp + 1000)) {
        try {
          await persistPro(u.id, info.expiresAt);
          await refetchUserRef.current?.();
        } catch {
          /* the page still shows the paid plan; Supabase sync can retry on next visit */
        }
      }
    };

    // When an admin deactivates the subscription or revokes its license, remove Pro
    // from the Supabase profile if the local expiry matches that billing plan/license.
    const applyIfInactive = async (
      u,
      { planExpiresAt = null, licenseKey = null, allowSavedExpiry = false } = {},
    ) => {
      const localExp = u.subscription_ends_at ? new Date(u.subscription_ends_at).getTime() : 0;
      const localProActive = u.subscription_status === "pro" && localExp > Date.now();
      if (!localProActive) return false;
      const near = (a, b) => a > 0 && b > 0 && Math.abs(a - b) <= 3000;
      const planExp = planExpiresAt ? new Date(planExpiresAt).getTime() : 0;
      const savedExp = saved?.expiresAt ? new Date(saved.expiresAt).getTime() : 0;
      const samePlanExpiry = near(localExp, planExp);
      const sameLicense =
        Boolean(saved?.key && licenseKey && saved.key === licenseKey) &&
        (!savedExp || near(localExp, savedExp));
      const sameSavedExpiry = allowSavedExpiry && Boolean(saved?.key) && near(localExp, savedExp);
      if (!samePlanExpiry && !sameLicense && !sameSavedExpiry) return false;
      try {
        await persistFree(u.id);
        await refetchUserRef.current?.();
        return true;
      } catch {
        /* the next visit will retry; do not break the page */
        return false;
      }
    };

    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const token = session?.access_token;
      if (!token) return;
      const status = await billingFetch(
        "/api/account/status",
        { headers: { Authorization: `Bearer ${token}` } },
        20000,
      );
      const u = userRef.current;
      if (!u?.id) return;
      if (status?.active && status.plan?.expires_at) {
        const info = {
          active: true,
          planName: status.plan.name || null,
          expiresAt: status.plan.expires_at,
          licenseKey: status.license?.key || saved?.key || null,
          source: status.plan.source || null,
        };
        setBilling(info);
        if (info.licenseKey) {
          saveLicense(u.id, {
            key: info.licenseKey,
            planName: info.planName,
            expiresAt: info.expiresAt,
          });
        }
        await applyIfAhead(u, info);
        return;
      }

      setBilling((prev) => (prev ? { ...prev, active: false, checked: true } : prev));
      const downgraded = await applyIfInactive(u, {
        planExpiresAt: status.plan?.expires_at || null,
        licenseKey: status.license?.key || null,
      });

      // A saved key may belong to another email (gifted / coaching / hosted checkout).
      if (saved?.key) {
        try {
          const validated = await billingFetch(
            `/api/license/validate?key=${encodeURIComponent(saved.key)}`,
            {},
            20000,
          );
          const u2 = userRef.current;
          if (!u2?.id) return;
          if (validated?.valid && validated.expires_at) {
            const info = {
              active: true,
              planName: validated.plan || saved.planName || null,
              expiresAt: validated.expires_at,
              licenseKey: validated.key || saved.key,
            };
            setBilling(info);
            saveLicense(u2.id, {
              key: info.licenseKey,
              planName: info.planName,
              expiresAt: info.expiresAt,
            });
            await applyIfAhead(u2, info);
          } else {
            if (!downgraded) await applyIfInactive(u2, { allowSavedExpiry: true });
            setBilling({
              active: false,
              planName: saved.planName || null,
              expiresAt: validated?.expires_at || saved.expiresAt || null,
              licenseKey: saved.key,
              invalid: true,
              reason: validated?.reason || null,
            });
          }
        } catch {
          /* keep the cached info when offline */
        }
      }
    } catch {
      /* Billing asleep/offline: the Supabase plan fields still drive the UI. */
    }
  }, []);

  a.useEffect(() => {
    if (!sessionReady) return;
    if (!user?.id) {
      setBilling(null);
      return;
    }
    syncBillingAccount();
  }, [sessionReady, user?.id, user?.email, syncBillingAccount]);

  // Re-check the billing account when the user comes back to the app (for example
  // after paying on the hosted pricing page that opened in their browser).
  a.useEffect(() => {
    if (!sessionReady || !user?.id) return;
    const refresh = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      syncBillingAccount();
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [sessionReady, user?.id, syncBillingAccount]);

  // ---- Derived plan status (same rules as the rest of the app) ----
  const subscriptionEnds = user?.subscription_ends_at ? new Date(user.subscription_ends_at) : null;
  const proActive = Boolean(
    user?.subscription_status === "pro" && subscriptionEnds && subscriptionEnds.getTime() > Date.now(),
  );
  const proExpired = Boolean(
    user?.subscription_status === "pro" && subscriptionEnds && subscriptionEnds.getTime() <= Date.now(),
  );
  const trialEnds = user?.trial_expires_at ? new Date(user.trial_expires_at) : null;
  const trialActive = Boolean(
    !proActive && user?.has_free_month && trialEnds && trialEnds.getTime() > Date.now(),
  );
  const trialExpired = Boolean(user?.has_free_month && trialEnds && trialEnds.getTime() <= Date.now());
  const activeNow = proActive || trialActive;
  const expired = !activeNow && (proExpired || trialExpired);
  const activeExpiry = proActive ? subscriptionEnds : trialActive ? trialEnds : null;
  const expiredOn = proExpired ? subscriptionEnds : trialExpired ? trialEnds : null;
  const daysRemaining = activeExpiry
    ? Math.max(0, Math.ceil((activeExpiry.getTime() - Date.now()) / 86400000))
    : null;
  const expiringSoon = proActive && daysRemaining !== null && daysRemaining > 0 && daysRemaining <= 7;

  const selectedPlan = (plans || []).find((plan) => plan.id === selectedId) || null;
  const testMode = Boolean(settings?.test_mode);
  const razorpayOn = Boolean(settings?.razorpay_configured);
  const paymentsUnavailable = settings !== null && !testMode && !razorpayOn;
  const checkoutNote = settings?.settings?.checkout_note || "";
  const supportEmail = settings?.settings?.support_email || "";
  const supportPhone = settings?.settings?.support_phone || "";
  const planBadge = proActive ? billing?.planName || t("subscriptionPage.proOption") : null;

  async function copyKey() {
    const key = purchase?.licenseKey || billing?.licenseKey;
    if (!key) return;
    try {
      await navigator.clipboard.writeText(key);
    } catch {
      const area = document.createElement("textarea");
      area.value = key;
      document.body.appendChild(area);
      area.select();
      try {
        document.execCommand("copy");
      } catch {
        /* ignore */
      }
      document.body.removeChild(area);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  // ---- Checkout flow ----
  async function completePurchase(data, plan) {
    const currentUser = userRef.current;
    const expiresAt = data?.expiresAt || data?.expires_at || null;
    const licenseKey = data?.licenseKey || data?.license_key || null;
    const planName = data?.planName || data?.plan_name || plan?.name || null;
    if (!expiresAt) {
      throw new Error(
        L(
          "Your plan was activated but the expiry date was missing. Please contact support.",
          "Plan activate hua par expiry date nahi mili. Support se contact karein.",
        ),
      );
    }
    let syncError = null;
    if (currentUser?.id) {
      if (licenseKey) saveLicense(currentUser.id, { key: licenseKey, planName, expiresAt });
      try {
        await persistPro(currentUser.id, expiresAt);
        await refetchUserRef.current?.();
      } catch (error) {
        syncError = error?.message || "Could not sync your plan";
      }
    }
    setBilling({ active: true, planName, expiresAt, licenseKey });
    setPurchase({
      licenseKey,
      planName,
      expiresAt,
      testMode: Boolean(data?.test_mode),
      syncError,
    });
  }

  async function openRazorpay(order, plan) {
    let RazorpayCtor = null;
    try {
      RazorpayCtor = await loadRazorpayScript();
    } catch {
      RazorpayCtor = null;
    }
    if (!RazorpayCtor) {
      const url = billingBase().replace(/\/$/, "") + "/pricing";
      if (window.electronAPI?.openExternal) window.electronAPI.openExternal(url);
      else window.open(url, "_blank", "noopener");
      setPayError(
        L(
          "Razorpay could not open inside this app. We opened the pricing page in your browser — pay there, then come back and activate your license key in the box below.",
          "Is app me Razorpay nahi khul paya. Browser me pricing page khol diya hai — wahan payment karke wapas aayein aur niche apni license key activate karein.",
        ),
      );
      return;
    }
    const rzp = new RazorpayCtor({
      key: order.key_id,
      amount: order.amount,
      currency: order.currency || "INR",
      order_id: order.order_id,
      name: settings?.settings?.brand_name || "TypingKarle",
      description: `${plan.name} Plan`,
      prefill: order.prefill || {},
      theme: { color: "#1a56db" },
      handler: async (response) => {
        setPaying(true);
        setPayError("");
        try {
          const verified = await billingFetch(
            "/api/checkout/verify",
            {
              method: "POST",
              body: JSON.stringify({
                razorpay_order_id: response.razorpay_order_id,
                razorpay_payment_id: response.razorpay_payment_id,
                razorpay_signature: response.razorpay_signature,
              }),
            },
            45000,
          );
          if (verified?.paid) await completePurchase(verified, plan);
          else {
            setPayError(
              L(
                "Payment could not be verified. If money was deducted, contact support with your payment id.",
                "Payment verify nahi ho paya. Paisa kat gaya ho to support ko payment id bhejein.",
              ),
            );
          }
        } catch (error) {
          setPayError(describeError(error));
        } finally {
          setPaying(false);
        }
      },
      modal: {
        ondismiss: () => {
          setPaying(false);
        },
      },
    });
    if (typeof rzp.on === "function") {
      rzp.on("payment.failed", () => {
        setPaying(false);
        setPayError(
          L(
            "Payment failed. No money was deducted — please try again.",
            "Payment fail ho gaya. Paisa nahi kata — dobara koshish karein.",
          ),
        );
      });
    }
    rzp.open();
  }

  async function startCheckout() {
    const currentUser = userRef.current;
    if (!currentUser) {
      pendingRef.current = { type: "pay" };
      wantAfterAuthRef.current = false;
      setAuthOpen(true);
      return;
    }
    if (!selectedPlan) {
      setPayError(L("Please select a plan first.", "Pehle ek plan chunein."));
      return;
    }
    if (paymentsUnavailable) {
      setPayError(
        L(
          "Online payments are not configured yet. Please contact support.",
          "Online payment abhi chalu nahi hai. Support se contact karein.",
        ),
      );
      return;
    }
    if (paying) return;
    setPayError("");
    setPurchase(null);
    setPaying(true);
    try {
      const body = {
        plan_id: selectedPlan.id,
        name: String(
          currentUser.name || (currentUser.email || "").split("@")[0] || "TypingKarle User",
        ).trim(),
        email: currentUser.email || undefined,
        phone: currentUser.mobile
          ? String(currentUser.mobile).replace(/\D/g, "").slice(-10)
          : undefined,
      };
      const data = await billingFetch(
        "/api/checkout/start",
        { method: "POST", body: JSON.stringify(body) },
        60000,
      );
      if (data?.paid) {
        await completePurchase(data, selectedPlan);
      } else if (data?.order_id) {
        await openRazorpay(data, selectedPlan);
      } else {
        throw new Error(
          L("Unexpected response from the billing server.", "Billing server se galat jawab mila."),
        );
      }
    } catch (error) {
      setPayError(describeError(error));
    } finally {
      setPaying(false);
    }
  }

  // ---- License key activation flow ----
  async function activateLicense() {
    const currentUser = userRef.current;
    const key = keyInput.trim().toUpperCase();
    if (!key) {
      setActivateError(L("Enter your license key first.", "Pehle license key daalein."));
      return;
    }
    if (!/^TK(-[A-Z0-9]{4}){3}$/.test(key)) {
      setActivateError(
        L("License key format is TK-XXXX-XXXX-XXXX.", "License key ka format TK-XXXX-XXXX-XXXX hota hai."),
      );
      return;
    }
    if (!currentUser) {
      pendingRef.current = { type: "activate", key };
      wantAfterAuthRef.current = false;
      setAuthOpen(true);
      return;
    }
    if (activating) return;
    setActivateError("");
    setActivating(true);
    try {
      const result = await billingFetch(
        `/api/license/validate?key=${encodeURIComponent(key)}`,
        {},
        25000,
      );
      if (!result?.valid || !result.expires_at) {
        setActivateError(reasonMessage(result?.reason));
        return;
      }
      const expiresAt = result.expires_at;
      const planName = result.plan || null;
      let syncError = null;
      try {
        await persistPro(currentUser.id, expiresAt);
        await refetchUserRef.current?.();
      } catch (error) {
        syncError = error?.message || "Could not sync your plan";
      }
      saveLicense(currentUser.id, { key: result.key || key, planName, expiresAt });
      setBilling({ active: true, planName, expiresAt, licenseKey: result.key || key });
      setPurchase({
        licenseKey: result.key || key,
        planName,
        expiresAt,
        testMode: false,
        activated: true,
        syncError,
      });
      setKeyInput("");
      setPayError("");
    } catch (error) {
      setActivateError(describeError(error));
    } finally {
      setActivating(false);
    }
  }

  // ---- Run the action the user wanted after signing in through the modal ----
  a.useEffect(() => {
    if (!sessionReady || !user) return;
    if (!wantAfterAuthRef.current) return;
    wantAfterAuthRef.current = false;
    const pending = pendingRef.current;
    pendingRef.current = null;
    if (pending?.type === "pay") startCheckout();
    else if (pending?.type === "activate") activateLicense();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, sessionReady, afterAuthNonce]);

  // ---- Render ----
  if (!sessionReady || !licenseChecked) return null;
  const instituteActive =
    typeof licenseState === "string" &&
    ["active", "grace", "soft_locked"].includes(licenseState);

  if (instituteActive && receipt) {
    const remainingDays = Math.max(
      0,
      Math.ceil((new Date(receipt.expiresAt).getTime() - Date.now()) / 86400000),
    );
    return e.jsx("div", {
      className: "p-6",
      children: e.jsxs("div", {
        className: "max-w-lg mx-auto grid gap-4",
        children: [
          e.jsxs("div", {
            className: "text-center",
            children: [
              e.jsx("div", {
                className:
                  "inline-flex items-center justify-center size-10 rounded-xl bg-green-500/10 mb-2",
                children: e.jsx(CircleCheckIcon, { className: "h-5 w-5 text-green-500" }),
              }),
              e.jsx("h1", { className: "text-xl font-bold", children: "Institute Pro License" }),
              e.jsx("p", {
                className: "text-xs text-muted-foreground mt-0.5",
                children: "This PC has full Pro access",
              }),
            ],
          }),
          e.jsx(Card, {
            className: "border-green-500/40 bg-green-500/10",
            children: e.jsxs(CardContent, {
              className: "pt-4 pb-4 space-y-2",
              children: [
                e.jsx(KeyValueRow, { label: "License Key", value: receipt.key }),
                e.jsx(KeyValueRow, { label: "Activated On", value: formatDate(receipt.activatedAt) }),
                e.jsx(KeyValueRow, { label: "Valid Until", value: formatDate(receipt.expiresAt) }),
                e.jsx(KeyValueRow, { label: "Days Remaining", value: `${remainingDays} days` }),
              ],
            }),
          }),
          licenseState === "grace" &&
            e.jsx("p", {
              className: "text-xs text-amber-600 dark:text-amber-400 text-center",
              children: "License verification overdue. Connect to the internet to refresh.",
            }),
          licenseState === "soft_locked" &&
            e.jsx("p", {
              className: "text-xs text-red-600 dark:text-red-400 text-center",
              children: "Offline 30+ days. Please connect to the internet to keep Pro access.",
            }),
        ],
      }),
    });
  }

  return e.jsxs("div", {
    className: "p-6",
    children: [
      e.jsxs("div", {
        className: "max-w-lg mx-auto grid gap-4",
        children: [
          // Header
          e.jsxs("div", {
            className: "text-center",
            children: [
              e.jsx("div", {
                className:
                  "inline-flex items-center justify-center size-10 rounded-xl bg-primary/10 mb-2",
                children: e.jsx(CrownIcon, { className: "h-5 w-5 text-primary" }),
              }),
              e.jsx("h1", { className: "text-xl font-bold", children: L("My Plan", "मेरा प्लान") }),
              e.jsx("p", {
                className: "text-xs text-muted-foreground mt-0.5",
                children: L(
                  "Your plan, billing and license key — all in one place.",
                  "आपका प्लान, बिलिंग और लाइसेंस की — सब एक जगह।",
                ),
              }),
            ],
          }),

          // Purchase / activation success
          purchase &&
            e.jsx(Card, {
              className: "border-green-500/40 bg-green-500/10",
              children: e.jsxs(CardContent, {
                className: "pt-4 pb-4 grid gap-3",
                children: [
                  e.jsxs("div", {
                    className: "flex items-start gap-3",
                    children: [
                      e.jsx(CircleCheckIcon, {
                        className: "h-6 w-6 text-green-500 shrink-0",
                      }),
                      e.jsxs("div", {
                        className: "flex-1",
                        children: [
                          e.jsx("p", {
                            className:
                              "text-sm font-semibold text-green-700 dark:text-green-400",
                            children: purchase.activated
                              ? L(
                                  "License activated — Pro is now active!",
                                  "License activate ho gaya — Pro ab active hai!",
                                )
                              : L(
                                  "Payment successful — Pro is now active!",
                                  "Payment successful — Pro ab active hai!",
                                ),
                          }),
                          e.jsxs("p", {
                            className: "text-xs text-muted-foreground mt-0.5",
                            children: [
                              purchase.planName ? `${purchase.planName} · ` : "",
                              L("valid until ", "वैध: "),
                              formatDate(purchase.expiresAt),
                              purchase.testMode ? ` · ${L("test mode", "टेस्ट मोड")}` : "",
                            ],
                          }),
                        ],
                      }),
                    ],
                  }),
                  purchase.licenseKey &&
                    e.jsxs("div", {
                      className: "bg-muted rounded-xl p-3 text-left space-y-1.5",
                      children: [
                        e.jsx("p", {
                          className:
                            "text-[11px] font-semibold text-muted-foreground uppercase tracking-wide",
                          children: L("Your license key", "आपकी लाइसेंस की"),
                        }),
                        e.jsxs("div", {
                          className: "flex items-center justify-between gap-3",
                          children: [
                            e.jsx("span", {
                              className: "font-mono text-sm font-semibold break-all select-all",
                              children: purchase.licenseKey,
                            }),
                            e.jsx(Button, {
                              variant: "outline",
                              size: "sm",
                              className: "shrink-0",
                              onClick: copyKey,
                              children: copied ? L("Copied", "कॉपी हो गई") : L("Copy", "कॉपी करें"),
                            }),
                          ],
                        }),
                        e.jsx("p", {
                          className: "text-[11px] text-muted-foreground",
                          children: L(
                            "Keep this key safe — you can use it to activate TypingKarle on your PC.",
                            "इस key को संभाल कर रखें — PC पर TypingKarle activate करने के लिए इसी की इस्तेमाल होगी।",
                          ),
                        }),
                      ],
                    }),
                  purchase.syncError &&
                    e.jsx("p", {
                      className: "text-[11px] text-amber-700 dark:text-amber-400",
                      children: L(
                        "Your plan is active, but syncing it to your profile failed. Refresh the page or sign in again.",
                        "Plan active है, पर profile में sync नहीं हुआ। Page refresh करें या दोबारा sign in करें।",
                      ),
                    }),
                  e.jsxs("div", {
                    className: "flex items-center gap-2",
                    children: [
                      e.jsx(Button, {
                        className: "flex-1",
                        onClick: () => navigate("/dashboard"),
                        children: L("Start practicing", "अभ्यास शुरू करें"),
                      }),
                      e.jsx(Button, {
                        variant: "outline",
                        className: "shrink-0",
                        onClick: () => setPurchase(null),
                        children: L("Dismiss", "बंद करें"),
                      }),
                    ],
                  }),
                ],
              }),
            }),

          // Current plan status
          e.jsx(Card, {
            className: activeNow
              ? "border-green-500/40 bg-green-500/10"
              : expired
                ? "border-amber-500/40 bg-amber-500/10"
                : "border-dashed",
            children: e.jsxs(CardContent, {
              className: "pt-4 pb-4 grid gap-2",
              children: [
                activeNow
                  ? e.jsxs(e.Fragment, {
                      children: [
                        e.jsxs("div", {
                          className: "flex items-start gap-3",
                          children: [
                            e.jsx(CircleCheckIcon, {
                              className: "h-5 w-5 text-green-500 shrink-0 mt-0.5",
                            }),
                            e.jsxs("div", {
                              className: "flex-1",
                              children: [
                                e.jsxs("div", {
                                  className: "flex items-center gap-2 flex-wrap",
                                  children: [
                                    e.jsx("p", {
                                      className:
                                        "text-sm font-semibold text-green-700 dark:text-green-400",
                                      children: proActive
                                        ? t("subscriptionPage.proActive")
                                        : t("subscriptionPage.freeActive"),
                                    }),
                                    planBadge &&
                                      e.jsx(Badge, {
                                        variant: "outline",
                                        className:
                                          "text-[10px] px-1.5 py-0 border-green-500/50 text-green-700 dark:text-green-400",
                                        children: planBadge,
                                      }),
                                    trialActive &&
                                      e.jsx(Badge, {
                                        variant: "outline",
                                        className:
                                          "text-[10px] px-1.5 py-0 border-green-500/50 text-green-700 dark:text-green-400",
                                        children: t("subscriptionPage.freeMonthLabel"),
                                      }),
                                  ],
                                }),
                                e.jsxs("p", {
                                  className:
                                    "text-xs text-muted-foreground flex items-center gap-1 mt-0.5 flex-wrap",
                                  children: [
                                    e.jsx(CalendarIcon, { className: "h-3 w-3" }),
                                    e.jsx("span", {
                                      children: t("subscriptionPage.expiresOn", {
                                        date: formatDate(activeExpiry),
                                      }),
                                    }),
                                    daysRemaining !== null &&
                                      e.jsxs("span", {
                                        children: [
                                          "· ",
                                          daysRemaining,
                                          " ",
                                          L(
                                            daysRemaining === 1 ? "day left" : "days left",
                                            "दिन बाकी",
                                          ),
                                        ],
                                      }),
                                  ],
                                }),
                              ],
                            }),
                          ],
                        }),
                        proActive &&
                          billing?.licenseKey &&
                          e.jsxs("div", {
                            className:
                              "rounded-xl bg-background p-3 flex items-center justify-between gap-3",
                            children: [
                              e.jsxs("div", {
                                className: "min-w-0",
                                children: [
                                  e.jsx("p", {
                                    className:
                                      "text-[10px] font-semibold text-muted-foreground uppercase tracking-wide",
                                    children: L("License key", "लाइसेंस की"),
                                  }),
                                  e.jsx("p", {
                                    className:
                                      "font-mono text-xs font-semibold break-all select-all",
                                    children: billing.licenseKey,
                                  }),
                                ],
                              }),
                              e.jsx(Button, {
                                variant: "outline",
                                size: "sm",
                                className: "shrink-0",
                                onClick: copyKey,
                                children: copied ? L("Copied", "कॉपी हो गई") : L("Copy", "कॉपी करें"),
                              }),
                            ],
                          }),
                      ],
                    })
                  : expired
                    ? e.jsxs("div", {
                        className: "flex items-start gap-3",
                        children: [
                          e.jsx(CircleAlertIcon, {
                            className: "h-5 w-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5",
                          }),
                          e.jsxs("div", {
                            children: [
                              e.jsx("p", {
                                className:
                                  "text-sm font-semibold text-amber-700 dark:text-amber-400",
                                children: t("subscriptionPage.planExpired"),
                              }),
                              e.jsx("p", {
                                className: "text-xs text-muted-foreground",
                                children: t("subscriptionPage.planExpiredDesc", {
                                  date: formatDate(expiredOn),
                                }),
                              }),
                            ],
                          }),
                        ],
                      })
                    : e.jsxs("div", {
                        className: "flex items-center gap-3",
                        children: [
                          e.jsx(SparklesIcon, { className: "h-5 w-5 text-primary shrink-0" }),
                          e.jsxs("div", {
                            children: [
                              e.jsx("p", {
                                className: "text-sm font-semibold",
                                children: L("Free plan", "फ्री प्लान"),
                              }),
                              e.jsx("p", {
                                className: "text-xs text-muted-foreground",
                                children: L(
                                  "No paid plan is active right now. Pick a plan below to unlock full Pro access.",
                                  "अभी कोई paid plan active नहीं है। नीचे से plan चुनकर पूरा Pro access पाएं।",
                                ),
                              }),
                            ],
                          }),
                        ],
                      }),
                expiringSoon &&
                  e.jsxs("div", {
                    className:
                      "rounded-lg border border-amber-500/40 bg-amber-50 dark:bg-amber-500/10 px-4 py-2.5 flex items-center gap-3",
                    children: [
                      e.jsx(TimerIcon, {
                        className: "h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0",
                      }),
                      e.jsxs("p", {
                        className: "text-xs text-amber-700 dark:text-amber-300",
                        children: [
                          e.jsx("span", {
                            className: "font-semibold",
                            children: L(
                              `Plan expiring in ${daysRemaining} ${daysRemaining === 1 ? "day" : "days"}:`,
                              `Plan ${daysRemaining} दिन में खत्म हो रहा है:`,
                            ),
                          }),
                          " ",
                          L(
                            "renew below to keep Pro without a break.",
                            "बिना रुकावट Pro जारी रखने के लिए नीचे से renew करें।",
                          ),
                        ],
                      }),
                    ],
                  }),
              ],
            }),
          }),

          // Share & get free Pro (existing free-month flow)
          !activeNow &&
            e.jsx(Card, {
              className: "border-dashed",
              children: e.jsx(CardContent, {
                className: "py-3 px-4 flex items-center justify-between gap-3",
                children: [
                  e.jsxs("div", {
                    className: "flex items-center gap-3",
                    children: [
                      e.jsx(SparklesIcon, { className: "h-4 w-4 text-primary shrink-0" }),
                      e.jsxs("div", {
                        children: [
                          e.jsxs("p", {
                            className: "text-sm font-semibold",
                            children: [t("subscriptionPage.freeOption"), ": ₹0"],
                          }),
                          e.jsx("p", {
                            className: "text-xs text-muted-foreground",
                            children: t("subscriptionPage.offerDesc"),
                          }),
                        ],
                      }),
                    ],
                  }),
                  trialExpired
                    ? e.jsx("p", {
                        className: "text-xs text-amber-600 dark:text-amber-400 shrink-0",
                        children: t("subscriptionPage.freeMonthExpired"),
                      })
                    : user?.has_free_month
                      ? e.jsxs("div", {
                          className: "flex items-center gap-1.5 shrink-0",
                          children: [
                            e.jsx(CircleCheckIcon, { className: "h-4 w-4 text-green-500" }),
                            e.jsx("span", {
                              className:
                                "text-xs font-medium text-green-600 dark:text-green-400",
                              children: t("subscriptionPage.alreadyUnlocked"),
                            }),
                          ],
                        })
                      : e.jsx(Button, {
                          variant: "outline",
                          size: "sm",
                          className: "shrink-0",
                          onClick: () => setShareOpen(true),
                          children: t("subscriptionPage.shareToUnlock"),
                        }),
                ],
              }),
            }),

          // Plans from the billing service
          e.jsxs("div", {
            className: "grid gap-2",
            children: [
              e.jsxs("div", {
                className: "flex items-center justify-between gap-2",
                children: [
                  e.jsx("h2", {
                    className: "text-sm font-semibold",
                    children: L("Choose your plan", "अपना प्लान चुनें"),
                  }),
                  e.jsx("button", {
                    type: "button",
                    onClick: loadPlans,
                    disabled: plansLoading,
                    className:
                      "text-xs text-muted-foreground hover:text-primary transition-colors cursor-pointer disabled:opacity-50",
                    children: plansLoading
                      ? L("Loading…", "लोड हो रहा है…")
                      : L("Refresh plans", "प्लान रीफ्रेश करें"),
                  }),
                ],
              }),
              plansLoading && !plans
                ? e.jsx(Card, {
                    className: "border-dashed",
                    children: e.jsxs(CardContent, {
                      className: "py-4 px-4 flex items-center gap-3",
                      children: [
                        e.jsx(LoaderIcon, {
                          className: "h-4 w-4 animate-spin text-primary shrink-0",
                        }),
                        e.jsx("p", {
                          className: "text-sm text-muted-foreground",
                          children: L(
                            "Loading plans from the billing server… (first load can take up to a minute)",
                            "Billing server से plans load हो रहे हैं… (पहली बार में एक मिनट तक लग सकता है)",
                          ),
                        }),
                      ],
                    }),
                  })
                : plansError && !plans
                  ? e.jsx(Card, {
                      className: "border-dashed",
                      children: e.jsxs(CardContent, {
                        className: "py-4 px-4 grid gap-3",
                        children: [
                          e.jsxs("div", {
                            className: "flex items-start gap-2.5 text-destructive",
                            children: [
                              e.jsx(CircleAlertIcon, { className: "h-4 w-4 mt-0.5 shrink-0" }),
                              e.jsx("p", { className: "text-sm", children: plansError }),
                            ],
                          }),
                          e.jsx(Button, {
                            variant: "outline",
                            className: "w-full",
                            onClick: loadPlans,
                            disabled: plansLoading,
                            children: plansLoading
                              ? L("Retrying…", "फिर कोशिश हो रही है…")
                              : L("Retry", "फिर कोशिश करें"),
                          }),
                        ],
                      }),
                    })
                  : plans && plans.length > 0
                    ? e.jsxs(e.Fragment, {
                        children: [
                          plansError &&
                            e.jsx("p", { className: "text-xs text-destructive", children: plansError }),
                          e.jsx("div", {
                            className: "grid gap-3 sm:grid-cols-2",
                            children: plans.map((plan) => {
                              const selected = plan.id === selectedId;
                              return e.jsxs(
                                "button",
                                {
                                  type: "button",
                                  onClick: () => {
                                    setSelectedId(plan.id);
                                    setPayError("");
                                  },
                                  "aria-pressed": selected,
                                  className: `relative rounded-2xl border-2 pt-4 pb-4 px-4 flex flex-col text-left transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                                    selected
                                      ? "border-primary bg-primary text-primary-foreground shadow-lg"
                                      : "border-border bg-card hover:border-primary/60 text-foreground"
                                  }`,
                                  children: [
                                    e.jsxs("div", {
                                      className: "flex items-start justify-between gap-2",
                                      children: [
                                        e.jsxs("div", {
                                          children: [
                                            e.jsx("p", {
                                              className: "font-bold text-base",
                                              children: plan.name,
                                            }),
                                            e.jsx("p", {
                                              className: `text-[11px] mt-0.5 ${
                                                selected
                                                  ? "text-primary-foreground/80"
                                                  : "text-muted-foreground"
                                              }`,
                                              children:
                                                plan.tagline ||
                                                L("Full access", "पूरा एक्सेस"),
                                            }),
                                          ],
                                        }),
                                        plan.popular &&
                                          e.jsx("span", {
                                            className:
                                              "text-[10px] font-bold uppercase tracking-wide shrink-0",
                                            children: t("subscriptionPage.popular"),
                                          }),
                                      ],
                                    }),
                                    e.jsx("p", {
                                      className: "text-3xl font-black mt-3",
                                      children: formatRupees(plan.price_paise),
                                    }),
                                    e.jsxs("p", {
                                      className: `text-[11px] mt-1 ${
                                        selected
                                          ? "text-primary-foreground/80"
                                          : "text-muted-foreground"
                                      }`,
                                      children: [
                                        formatDuration(plan.duration_days),
                                        " · ",
                                        L("one-time payment", "एक बार भुगतान"),
                                      ],
                                    }),
                                    Array.isArray(plan.features) &&
                                      plan.features.length > 0 &&
                                      e.jsx("ul", {
                                        className: "mt-3 space-y-1.5",
                                        children: plan.features.map((feature, index) =>
                                          e.jsxs(
                                            "li",
                                            {
                                              className: `flex items-start gap-1.5 text-xs ${
                                                selected
                                                  ? "text-primary-foreground/80"
                                                  : "text-muted-foreground"
                                              }`,
                                              children: [
                                                e.jsx(CheckIcon, {
                                                  className: "h-3.5 w-3.5 mt-0.5 shrink-0",
                                                }),
                                                e.jsx("span", { children: feature }),
                                              ],
                                            },
                                            index,
                                          ),
                                        ),
                                      }),
                                  ],
                                },
                                plan.id,
                              );
                            }),
                          }),
                        ],
                      })
                    : plans
                      ? e.jsx(Card, {
                          className: "border-dashed",
                          children: e.jsx(CardContent, {
                            className: "py-4 px-4 text-center",
                            children: e.jsx("p", {
                              className: "text-sm text-muted-foreground",
                              children: L(
                                "No plans are available right now. Please check back soon.",
                                "अभी कोई plan उपलब्ध नहीं है। कृपया थोड़ी देर बाद देखें।",
                              ),
                            }),
                          }),
                        })
                      : null,
            ],
          }),

          // Checkout
          plans &&
            plans.length > 0 &&
            e.jsxs("div", {
              className: "grid gap-2",
              children: [
                selectedPlan &&
                  e.jsx("p", {
                    className: "text-[11px] text-muted-foreground text-center",
                    children: [
                      selectedPlan.name,
                      " · ",
                      formatDuration(selectedPlan.duration_days),
                      " · ",
                      L("no auto-renewal", "कोई ऑटो-रिन्यू नहीं"),
                    ],
                  }),
                e.jsxs(Button, {
                  className: "w-full",
                  size: "lg",
                  onClick: startCheckout,
                  disabled: paying || !selectedPlan || paymentsUnavailable,
                  children: [
                    paying
                      ? e.jsx(LoaderIcon, { className: "h-4 w-4 mr-2 animate-spin" })
                      : e.jsx(SparklesIcon, { className: "h-4 w-4 mr-2" }),
                    paying
                      ? L("Processing…", "प्रोसेस हो रहा है…")
                      : `${L("Pay", "भुगतान करें")} ${
                          selectedPlan ? formatRupees(selectedPlan.price_paise) : ""
                        }`,
                  ],
                }),
                payError &&
                  e.jsxs("div", {
                    className:
                      "flex items-start gap-2.5 p-3 rounded-xl bg-destructive/10 text-destructive",
                    children: [
                      e.jsx(CircleAlertIcon, { className: "h-4 w-4 mt-0.5 shrink-0" }),
                      e.jsx("p", { className: "text-sm", children: payError }),
                    ],
                  }),
                settings &&
                  (testMode
                    ? e.jsx("p", {
                        className: "text-[11px] text-amber-700 dark:text-amber-300 text-center",
                        children: L(
                          "Test mode is ON: payment is simulated and Pro activates instantly — no money is charged.",
                          "Test mode ON है: payment simulate होता है और Pro तुरंत activate हो जाता है — कोई पैसा नहीं कटता।",
                        ),
                      })
                    : razorpayOn
                      ? e.jsx("p", {
                          className: "text-[11px] text-muted-foreground text-center",
                          children: L(
                            "Secure payment via Razorpay — UPI, cards, netbanking.",
                            "Razorpay से सुरक्षित भुगतान — UPI, cards, netbanking।",
                          ),
                        })
                      : e.jsx("p", {
                          className: "text-[11px] text-destructive text-center",
                          children: L(
                            "Online payments are not configured yet. Please contact support.",
                            "Online payment अभी चालू नहीं है। Support से संपर्क करें।",
                          ),
                        })),
                checkoutNote &&
                  e.jsx("p", {
                    className: "text-[11px] text-muted-foreground text-center",
                    children: checkoutNote,
                  }),
                (supportEmail || supportPhone) &&
                  e.jsxs("p", {
                    className: "text-[11px] text-muted-foreground text-center",
                    children: [
                      L("Need help? ", "मदद चाहिए? "),
                      [supportEmail, supportPhone].filter(Boolean).join(" · "),
                    ],
                  }),
              ],
            }),

          // License key activation
          e.jsx(Card, {
            className: "border-border",
            children: e.jsxs(CardContent, {
              className: "pt-4 pb-4 grid gap-2.5",
              children: [
                e.jsxs("div", {
                  className: "flex items-center gap-2",
                  children: [
                    e.jsx(KeyRoundIcon, { className: "h-4 w-4 text-primary shrink-0" }),
                    e.jsx("p", {
                      className: "text-sm font-semibold",
                      children: L("Already have a license key?", "लाइसेंस की मिल गई है?"),
                    }),
                  ],
                }),
                e.jsx("p", {
                  className: "text-xs text-muted-foreground",
                  children: L(
                    "Enter a TypingKarle license key (TK-XXXX-XXXX-XXXX) to activate Pro on this account.",
                    "TypingKarle license key (TK-XXXX-XXXX-XXXX) डालकर इस अकाउंट पर Pro चालू करें।",
                  ),
                }),
                e.jsx("input", {
                  type: "text",
                  value: keyInput,
                  onChange: (event) => {
                    setKeyInput(formatLicenseInput(event.target.value));
                    setActivateError("");
                  },
                  onKeyDown: (event) => {
                    if (event.key === "Enter" && !activating) activateLicense();
                  },
                  placeholder: "TK-XXXX-XXXX-XXXX",
                  maxLength: 17,
                  disabled: activating,
                  className:
                    "w-full px-4 py-2.5 rounded-xl border border-input bg-background text-foreground font-mono text-sm tracking-widest placeholder:text-muted-foreground/40 focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary disabled:opacity-60 transition-all text-center",
                }),
                e.jsxs(Button, {
                  variant: "outline",
                  className: "w-full",
                  onClick: activateLicense,
                  disabled: activating || keyInput.length < 17,
                  children: [
                    activating
                      ? e.jsx(LoaderIcon, { className: "h-4 w-4 mr-2 animate-spin" })
                      : e.jsx(KeyRoundIcon, { className: "h-4 w-4 mr-2" }),
                    activating
                      ? L("Checking…", "जाँच हो रही है…")
                      : L("Activate key", "की चालू करें"),
                  ],
                }),
                activateError &&
                  e.jsxs("div", {
                    className:
                      "flex items-start gap-2.5 p-3 rounded-xl bg-destructive/10 text-destructive",
                    children: [
                      e.jsx(CircleAlertIcon, { className: "h-4 w-4 mt-0.5 shrink-0" }),
                      e.jsx("p", { className: "text-sm", children: activateError }),
                    ],
                  }),
              ],
            }),
          }),

          // Desktop institute licence (unchanged legacy section)
          e.jsxs("div", {
            className: "mt-2 pt-4 border-t border-border space-y-2",
            children: [
              licenseState === "active"
                ? e.jsxs("div", {
                    className:
                      "flex items-center justify-center gap-2 text-sm text-green-600 dark:text-green-400 font-medium",
                    children: [
                      e.jsx(CircleCheckIcon, { className: "h-4 w-4" }),
                      "Institute Pro License active on this PC",
                    ],
                  })
                : e.jsxs(e.Fragment, {
                    children: [
                      e.jsxs("button", {
                        onClick: () => navigate("/institute"),
                        className:
                          "w-full text-center text-sm text-muted-foreground hover:text-primary transition-colors py-1 cursor-pointer",
                        children: [
                          "From a coaching centre?  ",
                          e.jsx("span", {
                            className: "underline",
                            children: "Set up this computer →",
                          }),
                        ],
                      }),
                      e.jsxs("button", {
                        onClick: () => setInstituteOpen(true),
                        className:
                          "w-full text-center text-[11px] text-muted-foreground/70 hover:text-primary transition-colors py-1 cursor-pointer",
                        children: [
                          "Have an older institute licence key? ",
                          e.jsx("span", { className: "underline", children: "Activate it" }),
                        ],
                      }),
                    ],
                  }),
            ],
          }),
        ],
      }),

      // Modals
      e.jsx(LicenseActivateDialog, {
        open: instituteOpen,
        onClose: () => setInstituteOpen(false),
        onActivated: () => {},
      }),
      e.jsx(AuthModal, {
        open: authOpen,
        onOpenChange: (open) => {
          setAuthOpen(open);
          if (!open) {
            setTimeout(() => {
              if (!wantAfterAuthRef.current && !userRef.current) pendingRef.current = null;
            }, 50);
          }
        },
        onSuccess: () => {
          wantAfterAuthRef.current = true;
          setAuthOpen(false);
          setAfterAuthNonce((value) => value + 1);
        },
      }),
      e.jsx(ShareModal, { open: shareOpen, onOpenChange: setShareOpen }),
    ],
  });
}

export { SubscriptionPage };
