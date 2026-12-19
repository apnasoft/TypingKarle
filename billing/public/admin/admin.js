const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const state = {
  view: "dashboard",
  config: null,
  settings: {},
  plans: [],
  customers: [],
  subscriptions: [],
  payments: [],
  licenses: [],
  subFilter: "",
  licFilter: "",
  payFilter: "",
  customerQuery: "",
  selectedPlan: null,
};

const inr = (paise) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format((Number(paise) || 0) / 100);

const date = (iso) =>
  iso
    ? new Date(iso).toLocaleDateString("en-IN", {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : "—";

const dateTime = (iso) =>
  iso
    ? new Date(iso).toLocaleString("en-IN", {
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "numeric",
        minute: "2-digit",
      })
    : "—";

const daysLeft = (iso) =>
  Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 86400000));

const esc = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char],
  );

function badge(status) {
  const tone = {
    active: "green",
    paid: "green",
    success: "green",
    expired: "amber",
    inactive: "amber",
    pending: "amber",
    created: "gray",
    cancelled: "red",
    revoked: "red",
    failed: "red",
    test: "amber",
    manual: "gray",
    free: "gray",
  };
  return `<span class="badge ${tone[status] || "gray"}">${esc(status)}</span>`;
}

function toast(message, type = "success") {
  const el = $("#toast");
  el.textContent = message;
  el.className = `toast ${type}`;
  el.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => {
    el.hidden = true;
  }, 3200);
}

async function api(path, options = {}) {
  const headers = {
    "X-Requested-With": "fetch",
    ...(options.body ? { "Content-Type": "application/json" } : {}),
    ...(options.headers || {}),
  };
  const response = await fetch(`/api/admin${path}`, {
    credentials: "same-origin",
    method: options.method || "GET",
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });

  let data = null;
  try {
    data = await response.json();
  } catch {
    /* non-JSON error */
  }

  if (response.status === 401) {
    showLogin();
    throw new Error("Please sign in again");
  }
  if (!response.ok) {
    throw new Error(data?.error || `Request failed (${response.status})`);
  }
  return data;
}

async function runTask(task, successMessage) {
  try {
    const result = await task();
    if (successMessage) toast(successMessage);
    return result;
  } catch (error) {
    toast(error?.message || "Something went wrong", "error");
    return undefined;
  }
}

function showLogin() {
  $("#app").hidden = true;
  $("#login").hidden = false;
  $("#login-error").hidden = true;
  $("#login-password").value = "";
  closeModal();
  setTimeout(() => $("#login-password").focus(), 50);
}

function showApp() {
  $("#login").hidden = true;
  $("#app").hidden = false;
}

function bindLogin() {
  $("#login-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = event.target.querySelector("button[type=submit]");
    const errorEl = $("#login-error");
    button.disabled = true;
    errorEl.hidden = true;
    try {
      const response = await fetch("/api/admin/login", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", "X-Requested-With": "fetch" },
        body: JSON.stringify({ password: $("#login-password").value }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Login failed");
      await enterApp();
    } catch (error) {
      errorEl.textContent = error.message;
      errorEl.hidden = false;
    } finally {
      button.disabled = false;
    }
  });

  $("#logout-btn").addEventListener("click", async () => {
    await runTask(() => api("/logout", { method: "POST" }));
    showLogin();
  });

  $("#menu-btn").addEventListener("click", () => {
    $("#sidebar").classList.toggle("open");
  });
}

async function boot() {
  bindLogin();

  $$(".nav-item").forEach((button) => {
    button.addEventListener("click", () => {
      navigate(button.dataset.view);
      $("#sidebar").classList.remove("open");
    });
  });

  document.addEventListener("click", (event) => {
    const target = event.target.closest("[data-copy]");
    if (!target) return;
    navigator.clipboard
      .writeText(target.dataset.copy || "")
      .then(() => toast("Copied"))
      .catch(() => toast("Could not copy", "error"));
  });

  try {
    await api("/session");
    await enterApp();
  } catch {
    showLogin();
  }
}

async function enterApp() {
  showApp();
  try {
    state.config = await api("/config");
    const { settings } = await api("/settings");
    state.settings = settings;
    $("#test-mode-badge").hidden = !state.config.test_mode;
  } catch (error) {
    toast(error.message, "error");
  }
  await navigate("dashboard");
}

const TITLES = {
  dashboard: ["Dashboard", "A quick look at revenue, customers and renewals."],
  plans: ["Plans & prices", "Set your own monthly, quarterly and yearly prices."],
  customers: ["Customers", "Everyone who has bought or been given a license."],
  subscriptions: ["Subscriptions", "Active, expired and cancelled plans."],
  payments: ["Payments", "Razorpay and manually recorded payments."],
  licenses: ["Licenses", "Keys that unlock Pro on a customer's PC."],
  settings: ["Settings", "Support details and integration information."],
};

async function navigate(view) {
  state.view = view;
  $$(".nav-item").forEach((button) => {
    button.classList.toggle("active", button.dataset.view === view);
  });
  const [title, subtitle] = TITLES[view] || ["", ""];
  $("#page-title").textContent = title;
  $("#page-subtitle").textContent = subtitle;

  $$(".view").forEach((section) => {
    section.hidden = section.id !== `view-${view}`;
  });

  const container = $(`#view-${view}`);
  container.innerHTML = `<div class="loading">Loading…</div>`;

  try {
    if (view === "dashboard") await loadDashboard(container);
    if (view === "plans") await loadPlans(container);
    if (view === "customers") await loadCustomers(container);
    if (view === "subscriptions") await loadSubscriptions(container);
    if (view === "payments") await loadPayments(container);
    if (view === "licenses") await loadLicenses(container);
    if (view === "settings") await loadSettings(container);
  } catch (error) {
    container.innerHTML = `<div class="empty">${esc(error.message)}</div>`;
  }
}

/* ------------------------------------------------------------------ dashboard */

async function loadDashboard(container) {
  const data = await api("/overview");
  const { stats, recent_payments, expiring, revenue_series } = data;
  const max = Math.max(...revenue_series.map((item) => item.amount_paise), 1);

  const bars = revenue_series
    .map(
      (item) => `
        <div class="bar-col" title="${esc(inr(item.amount_paise))}">
          <div class="bar-track">
            <div class="bar-fill" style="height:${Math.max(3, Math.round((item.amount_paise / max) * 100))}%"></div>
          </div>
          <span class="bar-value">${item.amount_paise ? esc(inr(item.amount_paise)) : ""}</span>
          <span class="bar-label">${esc(item.label)}</span>
        </div>`,
    )
    .join("");

  container.innerHTML = `
    <div class="stats">
      <div class="stat">
        <div class="label">Total revenue</div>
        <div class="value">${esc(inr(stats.revenue_paise))}</div>
        <div class="sub good">${esc(inr(stats.month_revenue_paise))} this month</div>
      </div>
      <div class="stat">
        <div class="label">Active subscriptions</div>
        <div class="value">${stats.active_subscriptions}</div>
        <div class="sub ${stats.expiring_7_days ? "warn" : ""}">${stats.expiring_7_days} expiring in 7 days</div>
      </div>
      <div class="stat">
        <div class="label">Customers</div>
        <div class="value">${stats.customers}</div>
        <div class="sub">Lifetime buyers and manual entries</div>
      </div>
      <div class="stat">
        <div class="label">Active licenses</div>
        <div class="value">${stats.active_licenses}</div>
        <div class="sub">Keys valid right now</div>
      </div>
    </div>

    <div class="grid-2">
      <div class="card">
        <div class="card-head"><h2>Revenue — last 6 months</h2></div>
        <div class="bars">${bars}</div>
      </div>
      <div class="card">
        <div class="card-head"><h2>Expiring soon</h2><a class="right small" href="#subscriptions" data-goto="subscriptions">View all</a></div>
        ${
          expiring.length
            ? `<div class="list">${expiring
                .map(
                  (item) => `
                <div class="list-row">
                  <div class="grow">
                    <div class="name">${esc(item.customer_name)}</div>
                    <div class="sub">${esc(item.plan_name)} · ${esc(date(item.expires_at))}</div>
                  </div>
                  <span class="badge amber">${daysLeft(item.expires_at)} days</span>
                </div>`,
                )
                .join("")}</div>`
            : `<div class="empty">Nothing expiring in the next 14 days.</div>`
        }
      </div>
    </div>

    <div class="card">
      <div class="card-head"><h2>Recent payments</h2><a class="right small" href="#payments" data-goto="payments">View all</a></div>
      ${
        recent_payments.length
          ? `<div class="table-wrap"><table>
              <thead><tr><th>Date</th><th>Customer</th><th>Plan</th><th>Method</th><th>Status</th><th class="right">Amount</th></tr></thead>
              <tbody>${recent_payments
                .map(
                  (payment) => `<tr>
                    <td class="nowrap">${esc(dateTime(payment.paid_at || payment.created_at))}</td>
                    <td>${esc(payment.customer_name || "—")}</td>
                    <td>${esc(payment.plan_name || "—")}</td>
                    <td>${esc(payment.method || "—")}</td>
                    <td>${badge(payment.status)}</td>
                    <td class="right strong">${esc(inr(payment.amount_paise))}</td>
                  </tr>`,
                )
                .join("")}</tbody>
            </table></div>`
          : `<div class="empty">No payments yet. Share your pricing page to get started.</div>`
      }
    </div>`;

  $$("[data-goto]", container).forEach((link) => {
    link.addEventListener("click", (event) => {
      event.preventDefault();
      navigate(link.dataset.goto);
    });
  });
}

/* ---------------------------------------------------------------------- plans */

async function loadPlans(container) {
  const { plans } = await api("/plans");
  state.plans = plans;

  container.innerHTML = `
    <div class="toolbar">
      <p class="muted" style="margin:0">These plans appear on your public pricing page. Change a price any time.</p>
      <div class="spacer"></div>
      <button class="btn primary" id="add-plan">+ Add plan</button>
    </div>
    <div class="plan-grid">
      ${plans
        .map(
          (plan) => `
        <article class="plan-card ${plan.active ? "" : "inactive"}">
          ${plan.popular ? '<span class="popular">Popular</span>' : ""}
          <span class="plan-days">${plan.duration_days} days</span>
          <h3>${esc(plan.name)}</h3>
          <p class="tagline">${esc(plan.tagline || "")}</p>
          <p class="plan-price">${esc(inr(plan.price_paise))}<small>one-time</small></p>
          <ul>${plan.features.map((feature) => `<li>${esc(feature)}</li>`).join("")}</ul>
          <div class="plan-actions">
            <button class="btn ghost small" data-edit="${plan.id}">Edit</button>
            <button class="btn ${plan.active ? "danger" : "ghost"} small" data-toggle="${plan.id}">
              ${plan.active ? "Deactivate" : "Activate"}
            </button>
            <span class="badge ${plan.active ? "green" : "gray"}" style="margin-left:auto">${plan.active ? "Live" : "Hidden"}</span>
          </div>
        </article>`,
        )
        .join("")}
    </div>`;

  $("#add-plan", container).addEventListener("click", () => openPlanModal(null));

  $$("[data-edit]", container).forEach((button) => {
    button.addEventListener("click", () => {
      const plan = state.plans.find((item) => String(item.id) === button.dataset.edit);
      openPlanModal(plan);
    });
  });

  $$("[data-toggle]", container).forEach((button) => {
    button.addEventListener("click", async () => {
      const plan = state.plans.find((item) => String(item.id) === button.dataset.toggle);
      if (!plan) return;
      await runTask(
        () => api(`/plans/${plan.id}`, { method: "PUT", body: { active: !plan.active } }),
        plan.active ? "Plan hidden" : "Plan activated",
      );
      await loadPlans(container);
    });
  });
}

function openPlanModal(plan) {
  const title = plan ? `Edit ${plan.name}` : "New plan";
  showModal(
    title,
    `
    <form id="plan-form">
      <div class="form-grid">
        <label class="field"><span>Plan name</span>
          <input name="name" required maxlength="60" value="${esc(plan?.name || "")}" placeholder="Monthly">
        </label>
        <label class="field"><span>Duration (days)</span>
          <input name="duration_days" type="number" min="1" max="3650" required value="${plan?.duration_days ?? 30}">
        </label>
        <label class="field"><span>Price (₹)</span>
          <input name="price" type="number" min="0" step="1" required value="${plan ? Math.round(plan.price_paise / 100) : ""}" placeholder="149">
        </label>
        <label class="field"><span>Sort order</span>
          <input name="sort_order" type="number" value="${plan?.sort_order ?? 0}">
        </label>
      </div>
      <label class="field"><span>Short tagline</span>
        <input name="tagline" maxlength="100" value="${esc(plan?.tagline || "")}" placeholder="Full access for 30 days">
      </label>
      <label class="field"><span>Features (one per line)</span>
        <textarea name="features" rows="5">${esc((plan?.features || []).join("\n"))}</textarea>
      </label>
      <div class="check-row">
        <label><input type="checkbox" name="active" ${plan?.active === false ? "" : "checked"}> Active (show on pricing page)</label>
        <label><input type="checkbox" name="popular" ${plan?.popular ? "checked" : ""}> Mark as popular</label>
      </div>
      <div class="modal-actions">
        <button type="button" class="btn ghost" data-close-modal>Cancel</button>
        <button type="submit" class="btn primary">${plan ? "Save changes" : "Create plan"}</button>
      </div>
    </form>`,
  );

  $("#plan-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.target;
    const data = new FormData(form);
    const payload = {
      name: data.get("name"),
      tagline: data.get("tagline"),
      duration_days: Number(data.get("duration_days")),
      price_paise: Math.round(Number(data.get("price")) * 100),
      features: String(data.get("features") || "").split("\n"),
      active: data.get("active") === "on",
      popular: data.get("popular") === "on",
      sort_order: Number(data.get("sort_order") || 0),
    };
    const button = form.querySelector("button[type=submit]");
    button.disabled = true;
    try {
      await api(plan ? `/plans/${plan.id}` : "/plans", {
        method: plan ? "PUT" : "POST",
        body: payload,
      });
      closeModal();
      toast(plan ? "Plan updated" : "Plan created");
      if (state.view === "plans") await navigate("plans");
      if (state.view === "dashboard") await navigate("dashboard");
    } catch (error) {
      toast(error.message, "error");
    } finally {
      button.disabled = false;
    }
  });
}

/* ------------------------------------------------------------------ customers */

async function loadCustomers(container) {
  container.innerHTML = `
    <div class="toolbar">
      <div class="search">
        <span class="muted">⌕</span>
        <input id="customer-search" type="search" placeholder="Search name, email or phone">
      </div>
      <div class="spacer"></div>
      <button class="btn primary" id="add-customer">+ Add customer</button>
    </div>
    <div id="customers-table"><div class="loading">Loading…</div></div>`;

  $("#add-customer", container).addEventListener("click", openCustomerModal);

  let timer = null;
  $("#customer-search", container).addEventListener("input", (event) => {
    clearTimeout(timer);
    const value = event.target.value.trim();
    timer = setTimeout(() => refreshCustomersTable(value), 250);
  });

  await refreshCustomersTable("");
}

async function refreshCustomersTable(query = "") {
  state.customerQuery = query;
  const box = $("#customers-table");
  if (!box) return;
  try {
    const { customers } = await api(`/customers${query ? `?q=${encodeURIComponent(query)}` : ""}`);
    state.customers = customers;

    box.innerHTML = customers.length
      ? `<div class="table-wrap"><table>
          <thead><tr><th>Customer</th><th>Plan</th><th>Access</th><th>Active until</th><th>Licenses</th><th class="right">Paid</th><th></th></tr></thead>
          <tbody>${customers
            .map(
              (customer) => `<tr>
                <td><div class="cell-main">
                  <span class="strong">${esc(customer.name)}</span>
                  <span class="sub">${esc(customer.email || customer.phone || "No contact saved")}</span>
                </div></td>
                <td>${customer.current_plan_name ? esc(customer.current_plan_name) : '<span class="muted">—</span>'}</td>
                <td>${badge(customer.access_status || "free")}</td>
                <td class="nowrap">${customer.current_expires_at ? esc(date(customer.current_expires_at)) : '<span class="muted">—</span>'}</td>
                <td>${customer.active_licenses || 0}</td>
                <td class="right strong">${esc(inr(customer.paid_paise))}</td>
                <td class="right nowrap">
                  ${
                    customer.toggle_subscription_id
                      ? `<button class="btn ${customer.toggle_active ? "ghost" : "primary"} small" data-toggle-sub="${customer.toggle_subscription_id}" data-toggle-active="${customer.toggle_active ? "1" : "0"}">${customer.toggle_active ? "Deactivate" : "Activate"}</button>`
                      : ""
                  }
                  <button class="btn ghost small" data-view-customer="${customer.id}">View</button>
                </td>
              </tr>`,
            )
            .join("")}</tbody>
        </table></div>`
      : `<div class="empty">No customers found. Add one or wait for a Razorpay payment.</div>`;

    $$("[data-view-customer]", box).forEach((button) => {
      button.addEventListener("click", () => openCustomerDetail(button.dataset.viewCustomer));
    });

    $$("[data-toggle-sub]", box).forEach((button) => {
      button.addEventListener("click", async () => {
        const customer = state.customers.find(
          (item) => String(item.toggle_subscription_id) === button.dataset.toggleSub,
        );
        const sub = {
          id: button.dataset.toggleSub,
          customer_name: customer?.name,
          plan_name: customer?.current_plan_name,
        };
        const changed = await setSubscriptionActive(sub, button.dataset.toggleActive !== "1");
        if (changed) await refreshCustomersTable(state.customerQuery);
      });
    });
  } catch (error) {
    box.innerHTML = `<div class="empty">${esc(error.message)}</div>`;
  }
}

// Shared Activate/Deactivate action used by Customers, Subscriptions and the customer modal.
async function setSubscriptionActive(subscription, activate) {
  const customerName = subscription.customer_name || "this customer";
  const planName = subscription.plan_name || "subscription";
  if (!activate) {
    const ok = confirm(
      `Deactivate ${customerName}'s ${planName} subscription?\n\nThe customer's Pro access will be paused and their license key revoked. You can activate it again later.`,
    );
    if (!ok) return false;
  }
  try {
    if (activate) {
      const result = await api(`/subscriptions/${subscription.id}/activate`, { method: "POST" });
      toast(
        result?.extended
          ? `Subscription activated — new expiry ${date(result.expires_at)}`
          : "Subscription activated",
      );
    } else {
      await api(`/subscriptions/${subscription.id}/deactivate`, { method: "POST" });
      toast("Subscription deactivated");
    }
    return true;
  } catch (error) {
    toast(error.message, "error");
    return false;
  }
}

function openCustomerModal() {
  showModal(
    "Add customer",
    `
    <form id="customer-form">
      <label class="field"><span>Full name</span><input name="name" required maxlength="80"></label>
      <div class="form-grid">
        <label class="field"><span>Email</span><input name="email" type="email" maxlength="120"></label>
        <label class="field"><span>Phone (10 digits)</span><input name="phone" inputmode="numeric" maxlength="15"></label>
      </div>
      <label class="field"><span>Notes</span><textarea name="notes" rows="3" maxlength="1000"></textarea></label>
      <p class="form-hint">Email or phone is required so the customer can be identified later.</p>
      <div class="modal-actions">
        <button type="button" class="btn ghost" data-close-modal>Cancel</button>
        <button type="submit" class="btn primary">Add customer</button>
      </div>
    </form>`,
  );

  $("#customer-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.target;
    const data = new FormData(form);
    const button = form.querySelector("button[type=submit]");
    button.disabled = true;
    try {
      await api("/customers", {
        method: "POST",
        body: {
          name: data.get("name"),
          email: data.get("email"),
          phone: data.get("phone"),
          notes: data.get("notes"),
        },
      });
      closeModal();
      toast("Customer added");
      if (state.view === "customers") await refreshCustomersTable("");
    } catch (error) {
      toast(error.message, "error");
    } finally {
      button.disabled = false;
    }
  });
}

async function openCustomerDetail(customerId) {
  try {
    const data = await api(`/customers/${customerId}`);
    const { customer, subscriptions, payments, licenses } = data;

    showModal(
      customer.name,
      `
      <div class="toolbar" style="margin-bottom:16px">
        <div>
          <div class="muted small">${esc(customer.email || "No email")} ${customer.phone ? `· ${esc(customer.phone)}` : ""}</div>
          <div class="muted small">Customer since ${esc(date(customer.created_at))}</div>
        </div>
        <div class="spacer"></div>
        <button class="btn ghost small" data-new-sub>+ Subscription</button>
        <button class="btn ghost small" data-new-lic>+ License</button>
      </div>

      <h2 style="margin:0 0 8px">Subscriptions</h2>
      ${
        subscriptions.length
          ? `<div class="table-wrap"><table>
              <thead><tr><th>Plan</th><th>Period</th><th>Status</th><th class="right">Amount</th><th></th></tr></thead>
              <tbody>${subscriptions
                .map((sub) => {
                  const status =
                    sub.computed_status ||
                    (sub.status !== "active"
                      ? sub.status
                      : new Date(sub.expires_at) < new Date()
                        ? "expired"
                        : "active");
                  return `<tr>
                    <td>${esc(sub.plan_name)}</td>
                    <td class="nowrap">${esc(date(sub.starts_at))} – ${esc(date(sub.expires_at))}</td>
                    <td>${badge(status)}</td>
                    <td class="right">${esc(inr(sub.price_paise))}</td>
                    <td class="right nowrap">
                      <button class="btn ${status === "active" ? "ghost" : "primary"} small" data-sub-toggle="${sub.id}" data-sub-active="${status === "active" ? "1" : "0"}">${status === "active" ? "Deactivate" : "Activate"}</button>
                    </td>
                  </tr>`;
                })
                .join("")}</tbody>
            </table></div>`
          : '<div class="empty" style="padding:20px">No subscriptions yet.</div>'
      }

      <h2 style="margin:20px 0 8px">Licenses</h2>
      ${
        licenses.length
          ? `<div class="table-wrap"><table>
              <thead><tr><th>Key</th><th>Expires</th><th>Machine</th><th>Status</th></tr></thead>
              <tbody>${licenses
                .map(
                  (license) => `<tr>
                    <td><code>${esc(license.key)}</code> <button class="btn ghost small" data-copy="${esc(license.key)}" title="Copy">Copy</button></td>
                    <td class="nowrap">${esc(date(license.expires_at))}</td>
                    <td class="mono small">${license.machine_id ? esc(license.machine_id.slice(0, 10)) + "…" : '<span class="muted">Not activated</span>'}</td>
                    <td>${badge(license.effective_status)}</td>
                  </tr>`,
                )
                .join("")}</tbody>
            </table></div>`
          : '<div class="empty" style="padding:20px">No license keys yet.</div>'
      }

      <h2 style="margin:20px 0 8px">Payments</h2>
      ${
        payments.length
          ? `<div class="table-wrap"><table>
              <thead><tr><th>Date</th><th>Method</th><th>Status</th><th class="right">Amount</th></tr></thead>
              <tbody>${payments
                .map(
                  (payment) => `<tr>
                    <td class="nowrap">${esc(dateTime(payment.paid_at || payment.created_at))}</td>
                    <td>${esc(payment.method || "—")}</td>
                    <td>${badge(payment.status)}</td>
                    <td class="right">${esc(inr(payment.amount_paise))}</td>
                  </tr>`,
                )
                .join("")}</tbody>
            </table></div>`
          : '<div class="empty" style="padding:20px">No payments recorded.</div>'
      }`,
      { wide: true },
    );

    $("[data-new-sub]").addEventListener("click", () => openSubscriptionModal(customer.id));
    $("[data-new-lic]").addEventListener("click", () => openLicenseModal(customer.id));

    $$("[data-sub-toggle]", document).forEach((button) => {
      button.addEventListener("click", async () => {
        const sub = subscriptions.find((item) => String(item.id) === button.dataset.subToggle);
        if (!sub) return;
        const status =
          sub.computed_status ||
          (sub.status !== "active"
            ? sub.status
            : new Date(sub.expires_at) < new Date()
              ? "expired"
              : "active");
        const changed = await setSubscriptionActive(
          {
            id: sub.id,
            customer_name: customer.name,
            plan_name: sub.plan_name,
          },
          status !== "active",
        );
        if (changed) {
          closeModal();
          await openCustomerDetail(customerId);
          if (state.view === "customers") await refreshCustomersTable(state.customerQuery);
          if (state.view === "subscriptions") await navigate("subscriptions");
          if (state.view === "dashboard") await navigate("dashboard");
        }
      });
    });
  } catch (error) {
    toast(error.message, "error");
  }
}

/* -------------------------------------------------------------- subscriptions */

async function loadSubscriptions(container) {
  container.innerHTML = `
    <div class="toolbar">
      <div class="segmented" id="sub-filters">
        ${["", "active", "inactive", "expired", "cancelled"]
          .map(
            (value) => `<button class="btn small ${state.subFilter === value ? "primary" : "ghost"}" data-filter="${value}">${value ? value[0].toUpperCase() + value.slice(1) : "All"}</button>`,
          )
          .join("")}
      </div>
      <div class="spacer"></div>
      <button class="btn primary" id="add-subscription">+ New subscription</button>
    </div>
    <div id="subscriptions-table"><div class="loading">Loading…</div></div>`;

  $$("[data-filter]", container).forEach((button) => {
    button.addEventListener("click", async () => {
      state.subFilter = button.dataset.filter;
      await loadSubscriptions(container);
    });
  });

  $("#add-subscription", container).addEventListener("click", () => openSubscriptionModal(null));

  const { subscriptions } = await api(
    `/subscriptions${state.subFilter ? `?status=${encodeURIComponent(state.subFilter)}` : ""}`,
  );
  state.subscriptions = subscriptions;

  const box = $("#subscriptions-table", container);
  box.innerHTML = subscriptions.length
    ? `<div class="table-wrap"><table>
        <thead><tr><th>Customer</th><th>Plan</th><th>Period</th><th>Status</th><th class="right">Amount</th><th></th></tr></thead>
        <tbody>${subscriptions
          .map(
            (sub) => `<tr>
              <td><div class="cell-main"><span class="strong">${esc(sub.customer_name)}</span><span class="sub">${esc(sub.customer_email || sub.customer_phone || "")}</span></div></td>
              <td>${esc(sub.plan_name)}</td>
              <td class="nowrap">${esc(date(sub.starts_at))} – ${esc(date(sub.expires_at))}</td>
              <td>${badge(sub.computed_status)}</td>
              <td class="right strong">${esc(inr(sub.price_paise))}</td>
              <td class="right nowrap">
                ${sub.computed_status === "active" || sub.computed_status === "expired" ? `<button class="btn ghost small" data-extend="${sub.id}">Extend</button>` : ""}
                ${
                  sub.computed_status === "active"
                    ? `<button class="btn danger small" data-set-sub="${sub.id}" data-activate="0">Deactivate</button>`
                    : `<button class="btn primary small" data-set-sub="${sub.id}" data-activate="1">Activate</button>`
                }
              </td>
            </tr>`,
          )
          .join("")}</tbody>
      </table></div>`
    : `<div class="empty">No ${state.subFilter || ""} subscriptions.</div>`;

  $$("[data-extend]", box).forEach((button) => {
    button.addEventListener("click", () => {
      const sub = state.subscriptions.find((item) => String(item.id) === button.dataset.extend);
      openExtendModal(sub);
    });
  });

  $$("[data-set-sub]", box).forEach((button) => {
    button.addEventListener("click", async () => {
      const sub = state.subscriptions.find((item) => String(item.id) === button.dataset.setSub);
      if (!sub) return;
      button.disabled = true;
      const changed = await setSubscriptionActive(sub, button.dataset.activate === "1");
      if (changed) await navigate("subscriptions");
      else button.disabled = false;
    });
  });
}

async function openSubscriptionModal(customerId = null) {
  try {
    const [{ customers }, { plans }] = await Promise.all([api("/customers"), api("/plans")]);
    const activePlans = plans.filter((plan) => plan.active);
    if (!customers.length) {
      toast("Add a customer first", "error");
      return;
    }
    if (!activePlans.length) {
      toast("Create an active plan first", "error");
      return;
    }

    showModal(
      "New subscription",
      `
      <form id="subscription-form">
        <label class="field"><span>Customer</span>
          <select name="customer_id" required>
            ${customers
              .map(
                (customer) =>
                  `<option value="${customer.id}" ${String(customer.id) === String(customerId) ? "selected" : ""}>${esc(customer.name)}${customer.phone ? ` · ${esc(customer.phone)}` : ""}</option>`,
              )
              .join("")}
          </select>
        </label>
        <label class="field"><span>Plan</span>
          <select name="plan_id" required>
            ${activePlans
              .map(
                (plan) =>
                  `<option value="${plan.id}" data-days="${plan.duration_days}" data-price="${plan.price_paise}">${esc(plan.name)} — ${esc(inr(plan.price_paise))} / ${plan.duration_days} days</option>`,
              )
              .join("")}
          </select>
        </label>
        <div class="form-grid">
          <label class="field"><span>Days (override)</span><input name="days" type="number" min="1" max="3650" required></label>
          <label class="field"><span>Amount received (₹)</span><input name="price" type="number" min="0" step="1" required></label>
        </div>
        <label class="field"><span>Note</span><input name="note" maxlength="200" placeholder="Cash / UPI ref / institute"></label>
        <div class="check-row">
          <label><input type="checkbox" name="record_payment" checked> Record this as a paid payment</label>
        </div>
        <div class="modal-actions">
          <button type="button" class="btn ghost" data-close-modal>Cancel</button>
          <button type="submit" class="btn primary">Create subscription</button>
        </div>
      </form>`,
    );

    const form = $("#subscription-form");
    const planSelect = form.querySelector("[name=plan_id]");
    const daysInput = form.querySelector("[name=days]");
    const priceInput = form.querySelector("[name=price]");

    const applyPlan = () => {
      const option = planSelect.selectedOptions[0];
      daysInput.value = option.dataset.days;
      priceInput.value = Math.round(Number(option.dataset.price) / 100);
    };
    applyPlan();
    planSelect.addEventListener("change", applyPlan);

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const data = new FormData(form);
      const button = form.querySelector("button[type=submit]");
      button.disabled = true;
      try {
        const result = await api("/subscriptions", {
          method: "POST",
          body: {
            customer_id: Number(data.get("customer_id")),
            plan_id: Number(data.get("plan_id")),
            days: Number(data.get("days")),
            price_paise: Math.round(Number(data.get("price")) * 100),
            record_payment: data.get("record_payment") === "on",
            note: data.get("note"),
          },
        });
        closeModal();
        toast("Subscription created");
        showKeyModal("License created", result.subscription.licenseKey, {
          Plan: result.plan.name,
          Customer: result.customer.name,
          Expires: date(result.subscription.expiresAt),
        });
        if (state.view === "subscriptions") await navigate("subscriptions");
        if (state.view === "customers") await refreshCustomersTable("");
      } catch (error) {
        toast(error.message, "error");
      } finally {
        button.disabled = false;
      }
    });
  } catch (error) {
    toast(error.message, "error");
  }
}

function openExtendModal(subscription) {
  showModal(
    `Extend — ${subscription.customer_name}`,
    `
    <form id="extend-form">
      <p class="muted" style="margin-top:0">Current expiry: <strong>${esc(date(subscription.expires_at))}</strong></p>
      <label class="field"><span>Add days</span>
        <input name="days" type="number" min="1" max="3650" value="30" required>
      </label>
      <div class="modal-actions">
        <button type="button" class="btn ghost" data-close-modal>Cancel</button>
        <button type="submit" class="btn primary">Extend</button>
      </div>
    </form>`,
  );

  $("#extend-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = new FormData(event.target);
    const button = event.target.querySelector("button[type=submit]");
    button.disabled = true;
    try {
      const result = await api(`/subscriptions/${subscription.id}/extend`, {
        method: "POST",
        body: { days: Number(data.get("days")) },
      });
      closeModal();
      toast(`Extended until ${date(result.expires_at)}`);
      if (state.view === "subscriptions") await navigate("subscriptions");
      if (state.view === "dashboard") await navigate("dashboard");
    } catch (error) {
      toast(error.message, "error");
    } finally {
      button.disabled = false;
    }
  });
}

/* ------------------------------------------------------------------- payments */

async function loadPayments(container) {
  const { payments } = await api("/payments");
  state.payments = payments;
  const total = payments.filter((p) => p.status === "paid").reduce((sum, p) => sum + p.amount_paise, 0);

  container.innerHTML = `
    <div class="toolbar">
      <p class="muted" style="margin:0">Total collected: <strong>${esc(inr(total))}</strong> · ${payments.length} records</p>
    </div>
    ${
      payments.length
        ? `<div class="table-wrap"><table>
            <thead><tr><th>Date</th><th>Customer</th><th>Plan</th><th>Method</th><th>Status</th><th>Razorpay IDs</th><th class="right">Amount</th></tr></thead>
            <tbody>${payments
              .map(
                (payment) => `<tr>
                  <td class="nowrap">${esc(dateTime(payment.paid_at || payment.created_at))}</td>
                  <td><div class="cell-main"><span class="strong">${esc(payment.customer_name || "—")}</span><span class="sub">${esc(payment.customer_email || "")}</span></div></td>
                  <td>${esc(payment.plan_name || "—")}</td>
                  <td>${payment.method ? badge(payment.method) : "—"}</td>
                  <td>${badge(payment.status)}</td>
                  <td class="mono small">${payment.razorpay_payment_id ? esc(payment.razorpay_payment_id) : '<span class="muted">—</span>'}</td>
                  <td class="right strong">${esc(inr(payment.amount_paise))}</td>
                </tr>`,
              )
              .join("")}</tbody>
          </table></div>`
        : `<div class="empty">No payments yet.</div>`
    }`;
}

/* ------------------------------------------------------------------ licenses */

async function loadLicenses(container) {
  container.innerHTML = `
    <div class="toolbar">
      <div class="segmented">
        ${["", "active", "expired", "revoked"]
          .map(
            (value) => `<button class="btn small ${state.licFilter === value ? "primary" : "ghost"}" data-filter="${value}">${value ? value[0].toUpperCase() + value.slice(1) : "All"}</button>`,
          )
          .join("")}
      </div>
      <div class="spacer"></div>
      <button class="btn primary" id="add-license">+ Generate license</button>
    </div>
    <div id="licenses-table"><div class="loading">Loading…</div></div>`;

  $$("[data-filter]", container).forEach((button) => {
    button.addEventListener("click", async () => {
      state.licFilter = button.dataset.filter;
      await loadLicenses(container);
    });
  });

  $("#add-license", container).addEventListener("click", () => openLicenseModal(null));

  const { licenses } = await api(
    `/licenses${state.licFilter ? `?status=${encodeURIComponent(state.licFilter)}` : ""}`,
  );
  state.licenses = licenses;
  const box = $("#licenses-table", container);

  box.innerHTML = licenses.length
    ? `<div class="table-wrap"><table>
        <thead><tr><th>License key</th><th>Customer</th><th>Plan</th><th>Expires</th><th>Machine</th><th>Status</th><th></th></tr></thead>
        <tbody>${licenses
          .map(
            (license) => `<tr>
              <td><div style="display:flex;align-items:center;gap:7px"><code>${esc(license.key)}</code><button class="btn ghost small" data-copy="${esc(license.key)}">Copy</button></div></td>
              <td>${esc(license.customer_name || "—")}</td>
              <td>${esc(license.plan_name || "—")}</td>
              <td class="nowrap">${esc(date(license.expires_at))}</td>
              <td class="mono small">${license.machine_id ? esc(license.machine_id.slice(0, 12)) + "…" : '<span class="muted">Not activated</span>'}</td>
              <td>${badge(license.computed_status)}</td>
              <td class="right nowrap">
                ${license.machine_id ? `<button class="btn ghost small" data-reset="${license.id}">Reset PC</button>` : ""}
                ${license.computed_status === "active" ? `<button class="btn danger small" data-revoke="${license.id}">Revoke</button>` : ""}
              </td>
            </tr>`,
          )
          .join("")}</tbody>
      </table></div>`
    : `<div class="empty">No licenses found.</div>`;

  $$("[data-revoke]", box).forEach((button) => {
    button.addEventListener("click", async () => {
      if (!confirm("Revoke this license? The customer will lose Pro access.")) return;
      await runTask(() => api(`/licenses/${button.dataset.revoke}/revoke`, { method: "POST" }), "License revoked");
      await navigate("licenses");
    });
  });

  $$("[data-reset]", box).forEach((button) => {
    button.addEventListener("click", async () => {
      if (!confirm("Remove the PC binding so the customer can activate on a new PC?")) return;
      await runTask(
        () => api(`/licenses/${button.dataset.reset}/reset-machine`, { method: "POST" }),
        "Machine reset — key can be activated again",
      );
      await navigate("licenses");
    });
  });
}

async function openLicenseModal(customerId = null) {
  try {
    const [{ customers }, { plans }] = await Promise.all([api("/customers"), api("/plans")]);
    if (!customers.length) {
      toast("Add a customer first", "error");
      return;
    }

    showModal(
      "Generate license",
      `
      <form id="license-form">
        <label class="field"><span>Customer</span>
          <select name="customer_id" required>
            ${customers
              .map(
                (customer) =>
                  `<option value="${customer.id}" ${String(customer.id) === String(customerId) ? "selected" : ""}>${esc(customer.name)}${customer.phone ? ` · ${esc(customer.phone)}` : ""}</option>`,
              )
              .join("")}
          </select>
        </label>
        <label class="field"><span>Plan (optional)</span>
          <select name="plan_id">
            <option value="">No plan — custom license</option>
            ${plans
              .map(
                (plan) => `<option value="${plan.id}" data-days="${plan.duration_days}">${esc(plan.name)} (${plan.duration_days} days)</option>`,
              )
              .join("")}
          </select>
        </label>
        <div class="form-grid">
          <label class="field"><span>Valid for (days)</span><input name="days" type="number" min="1" max="3650" value="30" required></label>
          <label class="field"><span>Or expiry date</span><input name="expires_at" type="date"></label>
        </div>
        <p class="form-hint">If an expiry date is chosen it overrides the days field.</p>
        <div class="modal-actions">
          <button type="button" class="btn ghost" data-close-modal>Cancel</button>
          <button type="submit" class="btn primary">Generate key</button>
        </div>
      </form>`,
    );

    const form = $("#license-form");
    form.querySelector("[name=plan_id]").addEventListener("change", (event) => {
      const option = event.target.selectedOptions[0];
      if (option?.dataset.days) form.querySelector("[name=days]").value = option.dataset.days;
    });

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const data = new FormData(form);
      const button = form.querySelector("button[type=submit]");
      button.disabled = true;
      try {
        const payload = {
          customer_id: Number(data.get("customer_id")),
          plan_id: data.get("plan_id") ? Number(data.get("plan_id")) : null,
          days: Number(data.get("days")),
        };
        if (data.get("expires_at")) payload.expires_at = data.get("expires_at");
        const result = await api("/licenses", { method: "POST", body: payload });
        closeModal();
        toast("License generated");
        showKeyModal("License created", result.license.key, {
          Customer: customers.find((customer) => String(customer.id) === String(payload.customer_id))?.name || "",
          Expires: date(result.license.expires_at),
        });
        if (state.view === "licenses") await navigate("licenses");
        if (state.view === "customers") await refreshCustomersTable("");
      } catch (error) {
        toast(error.message, "error");
      } finally {
        button.disabled = false;
      }
    });
  } catch (error) {
    toast(error.message, "error");
  }
}

function showKeyModal(title, key, details = {}) {
  showModal(
    title,
    `
    <p class="muted" style="margin-top:0">Send this key to the customer. It is shown again any time on the Licenses page.</p>
    <div class="key-box">
      <code>${esc(key)}</code>
      <button class="btn primary small" data-copy="${esc(key)}">Copy</button>
    </div>
    <dl class="kv">
      ${Object.entries(details)
        .map(([label, value]) => `<dt>${esc(label)}</dt><dd>${esc(value)}</dd>`)
        .join("")}
    </dl>
    <div class="modal-actions">
      <button type="button" class="btn primary" data-close-modal>Done</button>
    </div>`,
  );
}

/* ------------------------------------------------------------------ settings */

async function loadSettings(container) {
  const [{ settings }, config] = await Promise.all([api("/settings"), api("/config")]);
  state.settings = settings;
  state.config = config;

  container.innerHTML = `
    <div class="card">
      <div class="card-head"><h2>Business &amp; support</h2></div>
      <form id="settings-form">
        <div class="form-grid">
          <label class="field"><span>Brand name</span><input name="brand_name" maxlength="60" value="${esc(settings.brand_name || "TypingKarle")}"></label>
          <label class="field"><span>Support email</span><input name="support_email" type="email" maxlength="120" value="${esc(settings.support_email || "")}" placeholder="support@example.com"></label>
          <label class="field"><span>Support phone</span><input name="support_phone" maxlength="20" value="${esc(settings.support_phone || "")}" placeholder="+91 98765 43210"></label>
          <label class="field"><span>WhatsApp number</span><input name="support_whatsapp" maxlength="20" value="${esc(settings.support_whatsapp || "")}" placeholder="919876543210"></label>
        </div>
        <label class="field"><span>Checkout note</span><textarea name="checkout_note" rows="3" maxlength="500">${esc(settings.checkout_note || "")}</textarea></label>
        <div class="modal-actions" style="justify-content:flex-start">
          <button type="submit" class="btn primary">Save settings</button>
        </div>
      </form>
    </div>

    <div class="card">
      <div class="card-head"><h2>Payments &amp; integration</h2></div>
      ${
        config.razorpay_configured
          ? '<div class="ok-box">Razorpay is connected. Checkout will collect real payments.</div>'
          : '<div class="warn-box">Razorpay is not connected. Set <code>RAZORPAY_KEY_ID</code>, <code>RAZORPAY_KEY_SECRET</code> and <code>RAZORPAY_WEBHOOK_SECRET</code> in the server environment, then restart.</div>'
      }
      ${config.test_mode ? '<div class="warn-box">Test mode is ON — checkout simulates successful payments. Turn off <code>PAYMENTS_TEST_MODE</code> before selling.</div>' : ""}
      <dl class="kv">
        <dt>Pricing page</dt>
        <dd><a href="${esc(config.pricing_url)}" target="_blank" rel="noopener">${esc(config.pricing_url)}</a></dd>
        <dt>Razorpay webhook URL</dt>
        <dd><code>${esc(config.webhook_url)}</code><button class="btn ghost small" data-copy="${esc(config.webhook_url)}">Copy</button></dd>
        <dt>Mode</dt>
        <dd>${config.test_mode ? badge("test") : badge("active")} ${config.razorpay_configured ? "Razorpay connected" : "Razorpay missing"}</dd>
      </dl>
    </div>

    <div class="card">
      <div class="card-head"><h2>License API (for the desktop app)</h2></div>
      <p class="muted" style="margin-top:0">Use these endpoints when you connect the typing app to this billing server.</p>
      <div class="endpoint">
        <code>POST ${esc(config.public_base_url)}/api/license/activate</code>
        <button class="btn ghost small" data-copy="POST ${esc(config.public_base_url)}/api/license/activate">Copy</button>
      </div>
      <div class="endpoint">
        <code>GET ${esc(config.public_base_url)}/api/license/validate?key=TK-XXXX-XXXX-XXXX&amp;machine_id=...</code>
        <button class="btn ghost small" data-copy="GET ${esc(config.public_base_url)}/api/license/validate?key=TK-XXXX-XXXX-XXXX&machine_id=...">Copy</button>
      </div>
      <div class="endpoint">
        <code>GET ${esc(config.public_base_url)}/api/plans</code>
        <button class="btn ghost small" data-copy="GET ${esc(config.public_base_url)}/api/plans">Copy</button>
      </div>
      <p class="form-hint" style="margin-top:12px">Activation body: <code>{ "key": "TK-...", "machine_id": "..." }</code>. First activation binds the key to that PC; later calls must use the same machine id.</p>
    </div>`;

  $("#settings-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.target;
    const data = new FormData(form);
    const button = form.querySelector("button[type=submit]");
    button.disabled = true;
    try {
      const result = await api("/settings", {
        method: "PUT",
        body: {
          brand_name: data.get("brand_name"),
          support_email: data.get("support_email"),
          support_phone: data.get("support_phone"),
          support_whatsapp: data.get("support_whatsapp"),
          checkout_note: data.get("checkout_note"),
        },
      });
      state.settings = result.settings;
      toast("Settings saved");
    } catch (error) {
      toast(error.message, "error");
    } finally {
      button.disabled = false;
    }
  });
}

/* --------------------------------------------------------------------- modal */

let modalEscHandler = null;

function showModal(title, bodyHtml, options = {}) {
  const root = $("#modal-root");
  root.innerHTML = `
    <div class="modal-overlay" data-overlay>
      <div class="modal-card ${options.wide ? "wide" : ""}" role="dialog" aria-modal="true">
        <div class="modal-head">
          <h2>${esc(title)}</h2>
          <button type="button" class="icon-btn" data-close-modal aria-label="Close">×</button>
        </div>
        <div class="modal-body">${bodyHtml}</div>
      </div>
    </div>`;
  root.hidden = false;

  const overlay = root.querySelector("[data-overlay]");
  overlay.addEventListener("mousedown", (event) => {
    if (event.target === overlay) closeModal();
  });
  $$("[data-close-modal]", root).forEach((button) => {
    button.addEventListener("click", closeModal);
  });

  modalEscHandler = (event) => {
    if (event.key === "Escape") closeModal();
  };
  document.addEventListener("keydown", modalEscHandler);
}

function closeModal() {
  const root = $("#modal-root");
  root.hidden = true;
  root.innerHTML = "";
  if (modalEscHandler) {
    document.removeEventListener("keydown", modalEscHandler);
    modalEscHandler = null;
  }
}

document.addEventListener("DOMContentLoaded", boot);
