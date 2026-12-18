const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const state = {
  plans: [],
  selectedId: null,
  settings: {},
  config: null,
  busy: false,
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

const esc = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char],
  );

function toast(message, type = "") {
  const el = $("#toast");
  el.textContent = message;
  el.className = `toast ${type}`;
  el.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => {
    el.hidden = true;
  }, 3600);
}

async function load() {
  try {
    const [plansResponse, settingsResponse] = await Promise.all([
      fetch("/api/plans"),
      fetch("/api/public/settings"),
    ]);
    const plansData = await plansResponse.json();
    const settingsData = await settingsResponse.json();

    state.plans = plansData.plans || [];
    state.settings = settingsData.settings || {};
    state.config = settingsData;

    applyBranding();
    renderPlans();
    updateCheckout();

    if (settingsData.test_mode) $("#test-banner").hidden = false;
    if (!settingsData.razorpay_configured && !settingsData.test_mode) {
      const banner = $("#config-banner");
      banner.textContent =
        "Online payments are being set up. Please contact support to buy a plan.";
      banner.hidden = false;
      $("#pay-btn").disabled = true;
    }
  } catch (error) {
    $("#plans").innerHTML =
      '<div class="banner warn" style="grid-column:1/-1">Could not load plans. Please refresh the page.</div>';
  }
}

function applyBranding() {
  const brand = state.settings.brand_name || "TypingKarle";
  document.title = `${brand} — Plans & Pricing`;
  $("#brand-name").textContent = brand;
  $("#footer-brand").textContent = brand;

  const contact = [];
  if (state.settings.support_email) {
    contact.push(
      `<a href="mailto:${esc(state.settings.support_email)}">${esc(state.settings.support_email)}</a>`,
    );
  }
  if (state.settings.support_phone) contact.push(esc(state.settings.support_phone));
  $("#footer-contact").innerHTML = contact.join(" · ");

  if (state.settings.support_whatsapp) {
    const link = $("#support-link");
    link.href = `https://wa.me/${String(state.settings.support_whatsapp).replace(/\D/g, "")}`;
    link.hidden = false;
  }

  if (state.settings.checkout_note) {
    $("#checkout-note").textContent = state.settings.checkout_note;
  }
}

function renderPlans() {
  const container = $("#plans");
  if (!state.plans.length) {
    container.innerHTML =
      '<div class="banner warn" style="grid-column:1/-1">No plans are available right now. Please check back soon.</div>';
    return;
  }

  container.innerHTML = state.plans
    .map(
      (plan) => `
      <article class="plan ${plan.id === state.selectedId ? "selected" : ""}" data-plan="${plan.id}" role="button" tabindex="0">
        ${plan.popular ? '<span class="popular">Popular</span>' : ""}
        <span class="plan-days">${plan.duration_days} days</span>
        <h3>${esc(plan.name)}</h3>
        <p class="tagline">${esc(plan.tagline || "")}</p>
        <p class="price">${esc(inr(plan.price_paise))}<small>one-time</small></p>
        <ul>${plan.features.map((feature) => `<li>${esc(feature)}</li>`).join("")}</ul>
        <button class="choose" type="button" data-choose="${plan.id}">
          ${plan.id === state.selectedId ? "Selected ✓" : "Choose plan"}
        </button>
      </article>`,
    )
    .join("");

  $$("[data-plan]").forEach((card) => {
    card.addEventListener("click", () => selectPlan(Number(card.dataset.plan)));
    card.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        selectPlan(Number(card.dataset.plan));
      }
    });
  });
}

function selectPlan(planId) {
  state.selectedId = planId;
  renderPlans();
  updateCheckout();
  if (window.matchMedia("(max-width: 980px)").matches) {
    $("#checkout").scrollIntoView({ behavior: "smooth", block: "start" });
  }
}

function selectedPlan() {
  return state.plans.find((plan) => plan.id === state.selectedId) || null;
}

function updateCheckout() {
  const plan = selectedPlan();
  const box = $("#selected-plan");
  const button = $("#pay-btn");
  if (!box || !button) return;

  if (!plan) {
    box.className = "selected-plan muted";
    box.textContent = "Select a plan to continue";
    button.disabled = true;
    button.textContent = "Select a plan";
    return;
  }

  box.className = "selected-plan";
  box.innerHTML = `
    <div class="row">
      <strong>${esc(plan.name)}</strong>
      <span class="amount">${esc(inr(plan.price_paise))}</span>
    </div>
    <span class="muted small">${plan.duration_days} days · one-time payment</span>`;

  button.disabled = state.busy || (!state.config?.razorpay_configured && !state.config?.test_mode);
  button.textContent = plan.price_paise === 0 ? "Get free access" : `Pay ${inr(plan.price_paise)}`;
}

function loadRazorpayScript() {
  if (window.Razorpay) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.onload = resolve;
    script.onerror = () => reject(new Error("Could not load Razorpay. Check your internet."));
    document.head.appendChild(script);
  });
}

function showPayError(message) {
  const el = $("#pay-error");
  if (!message) {
    el.hidden = true;
    return;
  }
  el.textContent = message;
  el.hidden = false;
}

async function startCheckout(event) {
  event.preventDefault();
  if (state.busy) return;

  const plan = selectedPlan();
  if (!plan) {
    toast("Please select a plan first", "error");
    return;
  }

  const form = event.target;
  const data = new FormData(form);
  const payload = {
    plan_id: plan.id,
    name: data.get("name"),
    email: data.get("email"),
    phone: data.get("phone"),
  };

  if (!payload.name || String(payload.name).trim().length < 2) {
    showPayError("Please enter your full name.");
    return;
  }
  if (!String(payload.email || "").trim() && !String(payload.phone || "").trim()) {
    showPayError("Please enter an email or phone number so we can deliver your license.");
    return;
  }

  const button = $("#pay-btn");
  state.busy = true;
  button.disabled = true;
  button.textContent = "Starting payment…";
  showPayError("");

  try {
    const response = await fetch("/api/checkout/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const result = await response.json();

    if (!response.ok) throw new Error(result.error || "Could not start payment");

    if (result.paid) {
      showSuccess(result);
      return;
    }

    await loadRazorpayScript();
    openRazorpay(result, plan);
  } catch (error) {
    showPayError(error.message);
    toast(error.message, "error");
  } finally {
    state.busy = false;
    updateCheckout();
  }
}

function openRazorpay(order, plan) {
  const options = {
    key: order.key_id,
    amount: order.amount,
    currency: order.currency,
    name: state.settings.brand_name || "TypingKarle",
    description: `${plan.name} — ${plan.duration_days} days`,
    order_id: order.order_id,
    prefill: order.prefill || {},
    theme: { color: "#1a56db" },
    modal: {
      ondismiss() {
        toast("Payment cancelled. You can try again whenever you are ready.", "error");
        state.busy = false;
        updateCheckout();
      },
    },
    handler: async (response) => {
      await verifyPayment(response);
    },
  };

  const razorpay = new window.Razorpay(options);
  razorpay.on("payment.failed", (response) => {
    const message =
      response?.error?.description || "Payment failed. Please try again or use another method.";
    showPayError(message);
    toast(message, "error");
    state.busy = false;
    updateCheckout();
  });
  razorpay.open();
}

async function verifyPayment(response) {
  const button = $("#pay-btn");
  button.disabled = true;
  button.textContent = "Confirming payment…";

  try {
    const verifyResponse = await fetch("/api/checkout/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(response),
    });
    const result = await verifyResponse.json();
    if (!verifyResponse.ok) throw new Error(result.error || "Payment verification failed");

    showSuccess(result);
  } catch (error) {
    showPayError(
      `${error.message}. If money was deducted, contact support with your payment id: ${
        response.razorpay_payment_id || ""
      }`,
    );
    toast("Could not confirm payment", "error");
    state.busy = false;
    updateCheckout();
  }
}

function showSuccess(result) {
  const message = encodeURIComponent(
    `Hi, I paid ${inr(result.amountPaise)} for the ${result.planName || "TypingKarle"} plan. My license key is ${
      result.licenseKey || ""
    }`,
  );
  const whatsapp = String(state.settings.support_whatsapp || "").replace(/\D/g, "");
  const supportLink = whatsapp
    ? `<a class="btn ghost" href="https://wa.me/${whatsapp}?text=${message}" target="_blank" rel="noopener">Message support</a>`
    : state.settings.support_email
      ? `<a class="btn ghost" href="mailto:${esc(state.settings.support_email)}?subject=${encodeURIComponent(
          "TypingKarle license",
        )}&body=${message}">Email support</a>`
      : "";

  document.title = "Payment successful — TypingKarle";
  $("#main-content").innerHTML = `
    <div class="success-wrap">
      <div class="success-card">
        <div class="check-circle">✓</div>
        <h1>Payment successful!</h1>
        <p class="sub">Your license key is ready. Save it — you will need it to unlock Pro.</p>

        <div class="key-box">
          <code>${esc(result.licenseKey || "—")}</code>
          <button class="btn primary" data-copy="${esc(result.licenseKey || "")}">Copy</button>
        </div>

        <div class="details">
          <div class="row"><span class="label">Customer</span><span class="value">${esc(
            result.customerName || "",
          )}</span></div>
          <div class="row"><span class="label">Plan</span><span class="value">${esc(
            result.planName || "",
          )}</span></div>
          <div class="row"><span class="label">Valid until</span><span class="value">${esc(
            date(result.expiresAt),
          )}</span></div>
          <div class="row"><span class="label">Paid</span><span class="value">${esc(
            inr(result.amountPaise),
          )}</span></div>
        </div>

        <div class="success-note">
          Open the TypingKarle app, go to the subscription page and paste this key to activate.
          The key works on one PC. Need help? Contact support with your key.
        </div>

        <div class="success-actions">
          <a class="btn primary" href="/pricing">Buy another plan</a>
          ${supportLink}
        </div>
      </div>
    </div>`;

  $$("[data-copy]").forEach((button) => {
    button.addEventListener("click", () => {
      navigator.clipboard
        .writeText(button.dataset.copy || "")
        .then(() => toast("License key copied"))
        .catch(() => toast("Could not copy — please select and copy manually", "error"));
    });
  });

  window.scrollTo({ top: 0, behavior: "smooth" });
}

document.addEventListener("DOMContentLoaded", () => {
  $("#checkout-form").addEventListener("submit", startCheckout);
  load();
});
