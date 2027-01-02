// TypingKarle responsive helper: fits fixed-width widgets (e.g. the on-screen
// keyboard) into their container using CSS zoom, so they scale cleanly on
// phones, tablets and small windows without breaking their internal layout.
(function () {
  var timer = 0;

  function fit(el, force) {
    var parent = el.parentElement;
    if (!parent) return;
    var cs = getComputedStyle(parent);
    var avail = parent.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
    if (!(avail > 0)) return;
    var key = String(Math.round(avail));
    if (!force && el.getAttribute("data-tk-fit-w") === key) {
      // React re-renders can drop our inline zoom; re-apply the cached value.
      var cached = el.getAttribute("data-tk-fit-z") || "";
      if (cached && el.style.zoom !== cached) el.style.zoom = cached;
      return;
    }
    el.style.zoom = "";
    var w = el.getBoundingClientRect().width;
    if (!(w > 0)) return;
    var zoom = w > avail + 1 ? String(Math.max(0.2, avail / w)) : "";
    el.style.zoom = zoom;
    el.setAttribute("data-tk-fit-w", key);
    el.setAttribute("data-tk-fit-z", zoom);
  }

  function run(force) {
    timer = 0;
    var list = document.querySelectorAll("[data-tk-fit]");
    for (var i = 0; i < list.length; i++) fit(list[i], force);
  }

  function schedule() {
    if (timer) return;
    timer = setTimeout(function () { run(false); }, 60);
  }

  window.addEventListener("resize", function () { run(true); });
  window.addEventListener("orientationchange", function () { setTimeout(function () { run(true); }, 150); });
  window.addEventListener("load", function () { run(true); });

  function start() {
    schedule();
    var mo = new MutationObserver(schedule);
    mo.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
    if (window.ResizeObserver) {
      var lastW = window.innerWidth;
      new ResizeObserver(function () {
        if (window.innerWidth !== lastW) { lastW = window.innerWidth; run(true); }
      }).observe(document.documentElement);
    }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
