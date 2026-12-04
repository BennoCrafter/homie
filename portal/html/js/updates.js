/**
 * Updates dashboard on /admin: per app installed/latest version and actions, the update
 * history and the health checks. The server only records requests; homie on the host
 * does the work and writes the results back, which we poll for while something runs.
 */
import { $, escapeHtml } from "./util.js";

const UPDATES_URL = "api/updates";
const POLL_BUSY_MS = 3000;
const POLL_IDLE_MS = 30_000;
const LOG_WAIT_MS = 30_000;

let state = { status: {}, auto: [], log: [], health: null };
// "<action>@<app>" -> server time of the request; done once a newer history entry for it appears
const pending = new Map();
let pollTimer = null;

/** App folder names homie knows about (it writes an entry for each on `homie check`). */
export function knownApps() {
  return Object.keys(state.status);
}

export function installUpdates() {
  document.addEventListener("click", async ({ target }) => {
    const button = target.closest("[data-action]");
    if (!button) return;
    const { action, app } = button.dataset;
    if (action === "stop" && !confirm(`Stop ${app}?`)) return;
    if (action === "self-update" && !confirm("Install the newest homie release? The portal restarts.")) return;
    if (action === "logs") return showLogs(app);
    await request(action, app);
  });
  document.addEventListener("change", async ({ target }) => {
    if (target.classList.contains("auto-input")) {
      await post(`api/autoupdate/${encodeURIComponent(target.dataset.app)}`, { enabled: target.checked });
      refresh();
    }
    if (target.id === "history-filter") renderHistory();
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) refresh();
  });
  refresh();
}

async function refresh() {
  try {
    const response = await fetch(UPDATES_URL, { cache: "no-store" });
    if (response.ok) state = await response.json();
  } catch (error) {
    console.warn("Could not load update status:", error);
  }
  for (const [key, at] of pending) {
    const [action, app] = key.split("@");
    // watch leaves no history entry; it's done once health.json is newer than the request
    if (action === "watch" && state.health?.checkedAt >= at) pending.delete(key);
    if (state.log.some((entry) => entry.action === action && entry.app === app && entry.at >= at && entry.state !== "running")) {
      pending.delete(key);
    }
  }
  render();
  clearTimeout(pollTimer);
  const busy = pending.size > 0 || Object.values(state.status).some((app) => app.state === "running");
  pollTimer = setTimeout(refresh, busy ? POLL_BUSY_MS : POLL_IDLE_MS);
}

async function request(action, app) {
  const result = await post(`api/${action}/${encodeURIComponent(app)}`);
  if (result) pending.set(`${action}@${app}`, result.at);
  else alert(`Could not request ${action} for ${app}.`);
  refresh();
}

async function post(url, body = {}) {
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Portal": "1" },
      body: JSON.stringify(body),
    });
    return response.ok ? response.json() : null;
  } catch {
    return null;
  }
}

function busy(action, app) {
  return pending.has(`${action}@${app}`) || (action === "update" && state.status[app]?.state === "running");
}

function render() {
  renderHealth();
  renderApps();
  renderHistory();
}

function renderHealth() {
  const health = state.health;
  const box = $("#health");
  box.hidden = !health;
  if (!health) return;
  const newer = isNewer(health.latestVersion, health.version);
  $("#host-version").textContent = `homie ${health.version || "?"}${newer ? ` · ${health.latestVersion} available` : ""}`;
  box.innerHTML = `
    <div class="panel-head">
      <h2>Health</h2>
      <span class="muted">checked ${timeAgo(health.checkedAt)}</span>
      ${actionButton("watch", "all", busy("watch", "all") ? "Checking…" : "Check again")}
      ${newer ? actionButton("self-update", "homie", `Install homie ${escapeHtml(health.latestVersion)}`, "primary") : ""}
    </div>
    <ul class="checks">
      ${(health.checks || [])
        .map(
          (check) => `
        <li class="check-item ${check.ok ? "ok" : "bad"}" title="${escapeHtml(check.hint || "")}">
          <span class="status-dot ${check.ok ? "up" : "down"}"></span>
          <span class="check-name">${escapeHtml(check.name)}</span>
          <span class="muted">${escapeHtml(check.detail || "")}</span>
          ${!check.ok && check.hint ? `<span class="check-hint">${escapeHtml(check.hint)}</span>` : ""}
        </li>`,
        )
        .join("")}
    </ul>`;
}

/** "0.1.10" > "0.1.9"; a missing version is never newer. */
function isNewer(version, than) {
  if (!version || !than) return false;
  const a = version.split(".").map(Number);
  const b = than.split(".").map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
  }
  return false;
}

function renderApps() {
  const apps = Object.entries(state.status).sort(([a], [b]) => a.localeCompare(b));
  const checked = Math.max(0, ...apps.map(([, app]) => app.checkedAt || 0));
  $("#checked-at").textContent = checked ? `checked ${timeAgo(checked)}` : "";
  const checkButton = $('[data-action="check"][data-app="all"]');
  checkButton.disabled = busy("check", "all");
  checkButton.textContent = checkButton.disabled ? "Checking…" : "Check now";

  $("#apps").innerHTML = apps.length
    ? `<ul class="app-list">${apps.map(([name, app]) => appHtml(name, app)).join("")}</ul>`
    : `<p class="message">No apps reported yet. Run <code>homie check</code> on the host.</p>`;
}

function appHtml(name, app) {
  const version = app.version ? escapeHtml(app.version) : "unknown version";
  const latest = app.updateAvailable
    ? ` → <strong>${escapeHtml(app.latest || "newer image")}</strong> <span class="badge">new</span>`
    : "";
  const last = app.state === "running" ? "Updating…" : app.at ? `${app.state === "failed" ? "Failed" : "Updated"} ${timeAgo(app.at)}` : "";
  const updating = busy("update", name);
  return `
    <li class="app-row">
      <div class="service-text">
        <div class="service-name">${escapeHtml(name)}</div>
        <div class="service-desc"><span class="mono">${version}</span>${latest}</div>
      </div>
      <span class="update-state${app.state === "failed" ? " failed" : ""}">${escapeHtml(last)}</span>
      <label class="auto-toggle" title="Update automatically every night">
        <input type="checkbox" class="auto-input" data-app="${escapeHtml(name)}" ${state.auto.includes(name) ? "checked" : ""}> Auto
      </label>
      <div class="app-actions">
        ${actionButton("update", name, updating ? "Updating…" : "Update", app.updateAvailable ? "primary" : "", updating)}
        ${actionButton("restart", name, busy("restart", name) ? "Restarting…" : "Restart")}
        ${actionButton(app.running === false ? "start" : "stop", name, app.running === false ? "Start" : "Stop")}
        ${actionButton("logs", name, "Logs")}
      </div>
    </li>`;
}

function actionButton(action, app, label, variant = "", disabled = busy(action, app)) {
  return `<button type="button" class="small ${variant}" data-action="${action}" data-app="${escapeHtml(app)}" ${disabled ? "disabled" : ""}>${label}</button>`;
}

function renderHistory() {
  const filter = $("#history-filter");
  const selected = filter.value;
  const apps = [...new Set(state.log.map((entry) => entry.app))].sort();
  filter.innerHTML = `<option value="">All apps</option>` + apps.map((app) => `<option>${escapeHtml(app)}</option>`).join("");
  filter.value = apps.includes(selected) ? selected : "";

  const entries = state.log.filter((entry) => !filter.value || entry.app === filter.value);
  $("#history").innerHTML = entries.length
    ? `<ul class="history">${entries.map(historyHtml).join("")}</ul>`
    : `<p class="message">Nothing yet.</p>`;
}

function historyHtml(entry) {
  const versions = entry.from || entry.to ? `<span class="mono">${escapeHtml(entry.from || "?")} → ${escapeHtml(entry.to || "?")}</span>` : "";
  const output = entry.output ? `<details><summary>Output</summary><pre class="log-output">${escapeHtml(entry.output)}</pre></details>` : "";
  return `
    <li class="history-item ${entry.state === "failed" ? "failed" : ""}">
      <span class="status-dot ${entry.state === "failed" ? "down" : "up"}"></span>
      <span class="history-what">${historyLabel(entry)}${entry.state === "failed" ? " failed" : ""}</span>
      ${versions}
      <span class="muted" title="${new Date(entry.at * 1000).toLocaleString()}">${timeAgo(entry.at)}${entry.source ? ` · ${escapeHtml(entry.source)}` : ""}</span>
      ${output}
    </li>`;
}

function historyLabel({ app, action }) {
  if (action === "check") return app === "all" ? "Checked all apps for updates" : `Checked <strong>${escapeHtml(app)}</strong>`;
  if (action === "self-update") return "Updated <strong>homie</strong>";
  return `<strong>${escapeHtml(app)}</strong> ${escapeHtml(action)}`;
}

/** Ask homie for the latest log lines, then wait for logs/<app>.log to be (re)written. */
async function showLogs(app) {
  $("#logs-title").textContent = `Logs: ${app}`;
  $("#logs-output").textContent = "Requesting logs…";
  $("#logs-dialog").showModal();
  const result = await post(`api/logs/${encodeURIComponent(app)}`);
  if (!result) {
    $("#logs-output").textContent = "Could not request logs.";
    return;
  }
  const deadline = Date.now() + LOG_WAIT_MS;
  while (Date.now() < deadline && $("#logs-dialog").open) {
    try {
      const response = await fetch(`data/logs/${encodeURIComponent(app)}.log`, { cache: "no-store" });
      // homie writes the time it took the logs as the first line
      const text = response.ok ? await response.text() : "";
      const [first, ...rest] = text.split("\n");
      if (Number(first) >= result.at) {
        $("#logs-output").textContent = rest.join("\n") || "(no output)";
        return;
      }
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  if ($("#logs-dialog").open) $("#logs-output").textContent = "No answer from homie on the host. Is it running?";
}

function timeAgo(seconds) {
  const at = typeof seconds === "string" ? Date.parse(seconds) / 1000 : seconds;
  const diff = Math.round(at - Date.now() / 1000);
  const format = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
  for (const [unit, size] of [["day", 86400], ["hour", 3600], ["minute", 60]]) {
    if (Math.abs(diff) >= size) return format.format(Math.round(diff / size), unit);
  }
  return "just now";
}
