/*
 * TypingKarle plan sync (web + desktop).
 *
 * Keeps the signed-in user's Supabase profile (tw_users) in step with the billing
 * service whenever the app opens or regains focus. This is what makes an admin
 * "Deactivate" / "Activate" in the billing panel reach the customer's account:
 *
 *   - Active billing plan/key ahead of the local profile -> save Pro + expiry.
 *   - Billing subscription deactivated / license revoked, and the local Pro expiry
 *     matches that plan or license -> reset the local profile to Free.
 *
 * The My Plan page runs its own richer sync (with loading/error UI), so this
 * background helper skips that route.
 */
(function () {
  if (typeof window === "undefined") return;

  var BILLING_FALLBACK = "https://typingkarle-billing.onrender.com";
  var SUPABASE_URL = "https://wlldogvyjiguqjkzlnoa.supabase.co";
  var SUPABASE_KEY = "sb_publishable_rI7JnCIsExUGyZ3I_Mx2fg_TKQZJD3T";
  var SYNC_EVENT = "tw:billing-synced";
  var LICENSE_PREFIX = "tw_billing_license_";
  var USER_CACHE = "tw_user_cache";
  var SESSION_KEY = "tw_auth_session";
  var FOCUS_THROTTLE_MS = 4000;

  var FREE_FIELDS = {
    subscription_status: "free",
    subscription_ends_at: null,
    web_ends_at: null,
    software_ends_at: null,
    efficiency_ends_at: null,
  };

  function billingBase() {
    return window.__TW_BILLING_URL__ || BILLING_FALLBACK;
  }

  function readJson(key) {
    try {
      return JSON.parse(localStorage.getItem(key) || "null");
    } catch (e) {
      return null;
    }
  }

  function readSession() {
    var session = readJson(SESSION_KEY);
    if (!session || !session.access_token || !session.user || !session.user.id) return null;
    return session;
  }

  function readSavedLicense(userId) {
    var saved = readJson(LICENSE_PREFIX + userId);
    return saved && saved.key ? saved : null;
  }

  function saveLicense(userId, info) {
    try {
      localStorage.setItem(LICENSE_PREFIX + userId, JSON.stringify(info));
    } catch (e) {
      /* storage may be unavailable */
    }
  }

  function near(a, b) {
    return a > 0 && b > 0 && Math.abs(a - b) <= 3000;
  }

  function proFields(expiresAt) {
    return {
      subscription_status: "pro",
      subscription_ends_at: expiresAt,
      web_ends_at: expiresAt,
      software_ends_at: expiresAt,
      efficiency_ends_at: expiresAt,
    };
  }

  function fetchWithTimeout(url, options, timeoutMs) {
    var controller = new AbortController();
    var timer = setTimeout(function () {
      controller.abort();
    }, timeoutMs);
    var opts = Object.assign({}, options || {}, { signal: controller.signal });
    return fetch(url, opts).then(
      function (response) {
        clearTimeout(timer);
        return response;
      },
      function (error) {
        clearTimeout(timer);
        throw error;
      },
    );
  }

  function billingJson(path, token, timeoutMs) {
    var headers = { "Content-Type": "application/json" };
    if (token) headers.Authorization = "Bearer " + token;
    return fetchWithTimeout(billingBase() + path, { headers: headers }, timeoutMs).then(
      function (response) {
        return response
          .json()
          .catch(function () {
            return null;
          })
          .then(function (data) {
            if (!response.ok) {
              var error = new Error((data && data.error) || "Request failed");
              error.status = response.status;
              throw error;
            }
            return data;
          });
      },
    );
  }

  function supabaseFetch(path, token, options, timeoutMs) {
    var opts = Object.assign({}, options || {});
    opts.headers = Object.assign(
      {
        apikey: SUPABASE_KEY,
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
      },
      opts.headers || {},
    );
    return fetchWithTimeout(SUPABASE_URL + path, opts, timeoutMs || 12000);
  }

  function fetchProfile(userId, token) {
    var path =
      "/rest/v1/tw_users?id=eq." +
      encodeURIComponent(userId) +
      "&select=id,subscription_status,subscription_ends_at,web_ends_at,software_ends_at,efficiency_ends_at";
    return supabaseFetch(path, token, { method: "GET" })
      .then(function (response) {
        return response.ok ? response.json() : null;
      })
      .then(function (rows) {
        return Array.isArray(rows) && rows[0] ? rows[0] : null;
      })
      .catch(function () {
        return null;
      });
  }

  function patchProfile(userId, token, fields) {
    var path = "/rest/v1/tw_users?id=eq." + encodeURIComponent(userId);
    return supabaseFetch(
      path,
      token,
      {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify(fields),
      },
      15000,
    )
      .then(function (response) {
        return response.ok;
      })
      .catch(function () {
        return false;
      });
  }

  function updateCache(userId, fields) {
    try {
      var cached = readJson(USER_CACHE);
      if (!cached || cached.id !== userId) return;
      localStorage.setItem(USER_CACHE, JSON.stringify(Object.assign({}, cached, fields)));
    } catch (e) {
      /* ignore */
    }
  }

  function notifyApp() {
    try {
      window.dispatchEvent(new CustomEvent(SYNC_EVENT));
    } catch (e) {
      /* ignore */
    }
  }

  async function syncOnce() {
    try {
      if (typeof location !== "undefined" && location.hash.indexOf("#/subscription") === 0) {
        return { changed: false, skipped: "subscription-page" };
      }
      var session = readSession();
      if (!session) return { changed: false, skipped: "signed-out" };
      var token = session.access_token;
      var userId = session.user.id;

      var profile = await fetchProfile(userId, token);
      if (!profile) return { changed: false, skipped: "no-profile" };

      var localExp = profile.subscription_ends_at
        ? new Date(profile.subscription_ends_at).getTime()
        : 0;
      var localProActive = profile.subscription_status === "pro" && localExp > Date.now();
      var saved = readSavedLicense(userId);

      var status = null;
      try {
        status = await billingJson("/api/account/status", token, 30000);
      } catch (e) {
        status = null;
      }
      // Billing unreachable (offline / Render waking): keep the local profile as-is.
      if (!status) return { changed: false, skipped: "billing-unreachable" };

      var desired = null;

      if (status.active && status.plan && status.plan.expires_at) {
        var billExp = new Date(status.plan.expires_at).getTime();
        var licenseKey =
          (status.license && status.license.key) || (saved && saved.key) || null;
        if (licenseKey && status.plan.expires_at) {
          saveLicense(userId, {
            key: licenseKey,
            planName: status.plan.name || null,
            expiresAt: status.plan.expires_at,
          });
        }
        if (billExp > Date.now() && (!localProActive || billExp > localExp + 1500)) {
          desired = {
            fields: proFields(status.plan.expires_at),
            active: true,
            expiresAt: status.plan.expires_at,
            planName: status.plan.name || null,
            licenseKey: licenseKey,
          };
        }
      } else {
        // Billing says there is no active plan for this account. Remove Pro only when
        // the local expiry matches this account's latest plan/license (so a Pro access
        // from another source, like a free-trial reward, is never touched).
        var planExp =
          status.plan && status.plan.expires_at
            ? new Date(status.plan.expires_at).getTime()
            : 0;
        var statusLicenseKey = status.license && status.license.key ? status.license.key : null;
        var savedExp = saved && saved.expiresAt ? new Date(saved.expiresAt).getTime() : 0;
        var ownedByBilling =
          localProActive &&
          (near(localExp, planExp) ||
            (saved && statusLicenseKey && saved.key === statusLicenseKey &&
              (!savedExp || near(localExp, savedExp))));

        if (ownedByBilling) {
          desired = { fields: FREE_FIELDS, active: false };
        } else if (saved && saved.key) {
          // A key activated from the hosted pricing page / key box can be validated
          // directly, even when it does not belong to this billing login.
          var validated;
          try {
            validated = await billingJson(
              "/api/license/validate?key=" + encodeURIComponent(saved.key),
              null,
              15000,
            );
          } catch (e) {
            validated = null;
          }
          if (validated && validated.valid && validated.expires_at) {
            var validatedExp = new Date(validated.expires_at).getTime();
            if (validatedExp > Date.now() && (!localProActive || validatedExp > localExp + 1500)) {
              var validatedKey = validated.key || saved.key;
              desired = {
                fields: proFields(validated.expires_at),
                active: true,
                expiresAt: validated.expires_at,
                planName: validated.plan || saved.planName || null,
                licenseKey: validatedKey,
              };
            }
          } else if (
            validated &&
            validated.valid === false &&
            localProActive &&
            near(localExp, savedExp)
          ) {
            desired = { fields: FREE_FIELDS, active: false };
          }
        }
      }

      if (!desired) return { changed: false };

      var ok = await patchProfile(userId, token, desired.fields);
      if (!ok) return { changed: false, failed: true };

      updateCache(userId, desired.fields);
      if (desired.active && desired.expiresAt && desired.licenseKey) {
        saveLicense(userId, {
          key: desired.licenseKey,
          planName: desired.planName || null,
          expiresAt: desired.expiresAt,
        });
      }
      notifyApp();
      return { changed: true, active: Boolean(desired.active) };
    } catch (e) {
      return { changed: false, error: String((e && e.message) || e) };
    }
  }

  var running = null;
  var lastStarted = 0;

  function run() {
    if (running) return running;
    lastStarted = Date.now();
    running = syncOnce()
      .catch(function () {
        return { changed: false };
      })
      .then(function (result) {
        running = null;
        return result;
      });
    return running;
  }

  function maybeSync() {
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
    if (running) return;
    if (Date.now() - lastStarted < FOCUS_THROTTLE_MS) return;
    run();
  }

  window.addEventListener("focus", maybeSync);
  document.addEventListener("visibilitychange", maybeSync);

  // Exposed for diagnostics and automated checks.
  window.__twBillingSync = run;

  // First check shortly after load: lets Supabase finish restoring/refreshing the
  // session and the React app boot before the background reconcile runs.
  function scheduleFirstSync() {
    setTimeout(function () {
      run();
    }, 1800);
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", scheduleFirstSync);
  } else {
    scheduleFirstSync();
  }
})();
