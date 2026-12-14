/**
 * Entry point: loads config.json, renders the portal and keeps it in sync
 * with the file (polling + reload when the tab becomes visible again).
 */
import { fetchConfigText } from "./config.js";
import { installIconFallback } from "./icons.js";
import { renderError, renderPortal, setDocsUrl } from "./portal.js";
import { applyCachedTheme, applyTheme } from "./theme.js";
import { $ } from "./util.js";

const RELOAD_INTERVAL_MS = 15_000;
const VIEW_KEY = "portal.view";

const state = { config: null };
let lastConfigText = "";

/** `force` re-renders even when the file didn't change (edit mode, after a failed save). */
async function reload(force = false) {
  if (document.querySelector("dialog[open]")) return; // don't swap data under an open form
  try {
    const text = await fetchConfigText();
    if (text === lastConfigText && !force) return;
    state.config = JSON.parse(text);
    lastConfigText = text;
    applyTheme(state.config.theme);
    renderPortal(state.config);
    document.dispatchEvent(new Event("configchange")); // edit mode's Theme panel follows it
  } catch (error) {
    // Keep showing the last good config if a later reload fails (e.g. file mid-edit).
    if (state.config) console.warn("Config reload failed, keeping last good version:", error);
    else renderError(error.message);
  }
}

/** Badge next to the Admin link: failed updates and health problems first, else waiting updates. */
async function refreshAdminBadge() {
  try {
    const response = await fetch("api/updates", { cache: "no-store" });
    if (!response.ok) return;
    const { status, health } = await response.json();
    setDocsUrl(health?.docsUrl, document.body.classList.contains("editing") ? null : state.config);
    const apps = Object.values(status);
    const updates = apps.filter((app) => app.updateAvailable).length;
    const problems = apps.filter((app) => app.state === "failed").length + (health?.checks || []).filter((check) => !check.ok).length;
    const badge = $("#admin-badge");
    badge.hidden = !updates && !problems;
    badge.textContent = problems ? `${problems} ${problems === 1 ? "problem" : "problems"}` : `${updates} ${updates === 1 ? "update" : "updates"}`;
    badge.classList.toggle("problem", problems > 0);
  } catch {}
}

/** Grid or list layout, remembered per browser (storage can be unavailable, e.g. private windows). */
function setView(view) {
  document.body.dataset.view = view;
  for (const button of document.querySelectorAll("[data-view]:is(button)")) {
    button.setAttribute("aria-pressed", String(button.dataset.view === view));
  }
  try {
    localStorage.setItem(VIEW_KEY, view);
  } catch {}
}

function savedView() {
  try {
    return localStorage.getItem(VIEW_KEY) === "list" ? "list" : "grid";
  } catch {
    return "grid";
  }
}

applyCachedTheme();
installIconFallback();
// Admin › Appearance shows this page in a frame and sends the theme being edited; there it's a picture, not links
if (window.parent !== window) document.addEventListener("click", (event) => event.preventDefault(), true);
window.addEventListener("message", ({ origin, data }) => {
  if (origin === location.origin && data?.theme) applyTheme(data.theme);
});
if (new URLSearchParams(location.search).has("edit")) {
  const { installEditMode } = await import("./editmode.js");
  installEditMode(state, reload);
}
setView(savedView());
document.querySelector(".view-toggle")?.addEventListener("click", ({ target }) => {
  if (target.dataset.view) setView(target.dataset.view);
});

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) reload().then(refreshAdminBadge);
});
setInterval(() => {
  if (!document.hidden) reload().then(refreshAdminBadge);
}, RELOAD_INTERVAL_MS);

reload().then(refreshAdminBadge);
