/* Shared chrome interactions: System/Light/Dark theme toggle + All pages menu. */
(function () {
  var KEY = "ls.theme";
  var ORDER = ["system", "light", "dark"];
  function getPref() {
    try {
      var v = localStorage.getItem(KEY);
      return v === "light" || v === "dark" ? v : "system";
    } catch (_) { return "system"; }
  }
  function effective(pref) {
    if (pref === "light" || pref === "dark") return pref;
    return window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
  }
  function apply(pref, instant) {
    var root = document.documentElement;
    if (instant) {
      root.classList.add("theme-switching");
      void root.offsetWidth;
    }
    if (pref === "light" || pref === "dark") root.dataset.theme = pref;
    else delete root.dataset.theme;
    var mode = effective(pref);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", mode === "light" ? "#f6f3ec" : "#0e1014");
    var btn = document.getElementById("ls-theme-btn");
    if (btn) {
      var label = pref === "system" ? "Auto" : (pref === "light" ? "Light" : "Dark");
      var next = ORDER[(ORDER.indexOf(pref) + 1) % ORDER.length];
      btn.setAttribute("data-mode", pref);
      btn.setAttribute("aria-label", "Theme: " + label + " (switch to " + next + ")");
      btn.setAttribute("title", "Theme: " + label + " — click for " + next);
      var span = btn.querySelector("span");
      if (span) span.textContent = label;
    }
    if (instant) {
      void root.offsetWidth;
      root.classList.remove("theme-switching");
    }
    try { window.dispatchEvent(new CustomEvent("ls-theme-change", { detail: { pref: pref, mode: mode } })); } catch (_) {}
  }
  var btn = document.getElementById("ls-theme-btn");
  if (btn) {
    btn.addEventListener("click", function () {
      var cur = getPref();
      var next = ORDER[(ORDER.indexOf(cur) + 1) % ORDER.length];
      try {
        if (next === "system") localStorage.removeItem(KEY);
        else localStorage.setItem(KEY, next);
      } catch (_) {}
      apply(next, true);
    });
  }
  if (window.matchMedia) {
    try {
      window.matchMedia("(prefers-color-scheme: light)").addEventListener("change", function () { apply(getPref(), true); });
    } catch (_) {}
  }
  window.addEventListener("storage", function (ev) { if (ev.key === KEY) apply(getPref(), true); });
  apply(getPref(), false);

  function closeMenus() {
    document.querySelectorAll(".ls-more[open]").forEach(function (d) { d.removeAttribute("open"); });
  }
  document.addEventListener("keydown", function (ev) { if (ev.key === "Escape") closeMenus(); });
  document.addEventListener("click", function (ev) {
    document.querySelectorAll(".ls-more[open]").forEach(function (d) {
      if (!d.contains(ev.target)) d.removeAttribute("open");
    });
  });
  window.addEventListener("hashchange", closeMenus);
})();
