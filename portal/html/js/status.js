/**
 * Status page: shows the server-side reachability check from /api/status
 * and refreshes it periodically while the tab is visible.
 */
import { fetchConfigText } from "./config.js";
import { serviceUrl } from "./portal.js";
import { applyCachedTheme, applyTheme } from "./theme.js";
import { $, escapeHtml } from "./util.js";

applyCachedTheme({ full: false });

const STATUS_URL = "api/status";
const REFRESH_INTERVAL_MS = 15_000;

/**
 * Rows appear at once from config.json; each service is then checked with its own request
 * so one slow or unreachable service doesn't hold up the rest.
 */
let refreshing = false;

async function refresh() {
  if (refreshing) return; // rows of a running refresh would be replaced under it
  refreshing = true;
  try {
    const config = JSON.parse(await fetchConfigText());
    applyTheme(config.theme, { full: false });
    const services = (config.services || []).filter((service) => !service.hidden);
    if (!$("#services .service-list") || $("#services .service-list").children.length !== services.length) {
      $("#services").innerHTML = services.length
        ? `<div class="service-list">${services.map((service) => serviceHtml({ ...service, url: serviceUrl(service) })).join("")}</div>`
        : `<p class="message">No services yet. Add some in config.json.</p>`;
    }
    const rows = [...document.querySelectorAll("#services .service")];
    const results = await Promise.all(services.map((_, index) => check(index, rows[index])));
    const up = results.filter((result) => result?.status === "up").length;
    $("#summary").textContent = `${up} of ${services.length} up · checked ${new Date().toLocaleTimeString()}`;
  } catch (error) {
    $("#summary").textContent = "Status unavailable";
    $("#services").innerHTML = `<p class="message error">${escapeHtml(error.message)}</p>`;
  } finally {
    refreshing = false;
  }
}

async function check(index, row) {
  try {
    const response = await fetch(`${STATUS_URL}?i=${index}`, { cache: "no-store" });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || `HTTP ${response.status}`);
    row.outerHTML = serviceHtml(result);
    return result;
  } catch (error) {
    row.outerHTML = serviceHtml({ ...row.dataset, status: "down", error: error.message });
    return null;
  }
}

function serviceHtml(service) {
  const detail = !service.status
    ? "Checking…"
    : service.status === "up"
      ? `HTTP ${service.httpStatus} · ${service.latencyMs} ms`
      : service.error || "Not reachable";
  const group = service.group ? `<span class="status-group">${escapeHtml(service.group)}</span>` : "";

  return `
    <a class="service" href="${escapeHtml(service.url)}" data-name="${escapeHtml(service.name)}" data-group="${escapeHtml(service.group || "")}" data-url="${escapeHtml(service.url)}">
      <span class="status-dot ${service.status || ""}"></span>
      <div class="service-text">
        <div class="service-name">${escapeHtml(service.name)} ${group}</div>
        <div class="service-desc">${escapeHtml(service.url)}</div>
      </div>
      <span class="service-address status-detail ${service.status}">${escapeHtml(detail)}</span>
    </a>`;
}

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) refresh();
});
setInterval(() => {
  if (!document.hidden) refresh();
}, REFRESH_INTERVAL_MS);

refresh();
