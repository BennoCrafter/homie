/**
 * /admin data views: app cards, an app's detail page (versions, release notes or new commits,
 * actions, live logs, history), health and history, all from /api/updates. The server only records
 * requests; homie on the host does the work and writes the results back, which we poll for.
 */
import { serviceIconHtml } from "./icons.js";
import { serviceUrl } from "./portal.js";
import { $, escapeHtml } from "./util.js";

const UPDATES_URL = "api/updates";
const POLL_BUSY_MS = 3000;
const POLL_IDLE_MS = 30_000;
const LOG_WAIT_MS = 30_000;
const LOG_FOLLOW_MS = 5000;

let state = { status: {}, auto: [], log: [], health: null };
let services = [];
// "<action>@<app>" -> server time of the request; done once a newer history entry for it appears
const pending = new Map();
let pollTimer = null;
let detailApp = null; // app whose detail page is shown
let logsRun = 0; // bumped to stop a running log follower
let detailKey = ""; // what the detail page was last rendered from

export function setServices(list) {
  services = list.map((service, index) => ({ ...service, index }));
  if (state.status) render();
}

export function installUpdates() {
  document.addEventListener("click", async ({ target }) => {
    const button = target.closest("[data-action]");
    if (!button) return;
    const { action, app } = button.dataset;
    if (action === "stop" && !confirm(`Stop ${app}?`)) return;
    if (action === "self-update" && !confirm("Install the newest homie release? The portal restarts.")) return;
    await request(action, app);
  });
  document.addEventListener("change", async ({ target }) => {
    if (target.classList.contains("auto-input")) {
      await post(`api/autoupdate/${encodeURIComponent(target.dataset.app)}`, { enabled: target.checked });
      refresh();
    }
    if (target.id === "history-filter") renderHistory();
    if (target.id === "logs-follow" && target.checked && detailApp) followLogs(detailApp);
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
  renderBadges();
  renderHealth();
  renderApps();
  renderHistory();
  if (detailApp !== null && !document.querySelector("[data-section=app]").hidden) renderDetail(detailApp, { keepLogs: true, ifChanged: true });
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

function renderBadges() {
  const updates = Object.values(state.status).filter((app) => app.updateAvailable).length;
  const failed = Object.values(state.status).filter((app) => app.state === "failed").length;
  const problems = (state.health?.checks || []).filter((check) => !check.ok).length;
  const apps = $("#apps-badge");
  apps.hidden = !updates && !failed;
  apps.textContent = failed || updates;
  apps.classList.toggle("problem", failed > 0);
  $("#health-badge").hidden = !problems;
  $("#health-badge").textContent = problems;
  const health = state.health;
  const newer = health && isNewer(health.latestVersion, health.version);
  $("#host-version").textContent = health ? `homie ${health.version || "?"}${newer ? ` · ${health.latestVersion} available` : ""}` : "";
}

// ---- Apps ----

/** The dashboard service linked to an app, for its icon and name. */
function serviceOf(app) {
  return services.find((service) => service.app === app);
}

function appIcon(name) {
  const service = serviceOf(name);
  return service ? serviceIconHtml(service, service.index) : serviceIconHtml({ name, icon: "lucide:box" });
}

/** One-line state of an app: [text, tone] with tone ok, update, busy or bad. */
function appState(name, app) {
  if (busy("update", name)) return ["Updating…", "busy"];
  if (app.state === "failed") return [`Update failed ${timeAgo(app.at)}`, "bad"];
  if (app.running === false) return ["Stopped", "bad"];
  if (app.updateAvailable) {
    const count = app.commits?.length;
    return [count ? `${count} new ${count === 1 ? "commit" : "commits"}` : `${app.latest || "New version"} available`, "update"];
  }
  return ["Up to date", "ok"];
}

function renderApps() {
  const apps = Object.entries(state.status).sort(([a], [b]) => a.localeCompare(b));
  const checked = Math.max(0, ...apps.map(([, app]) => app.checkedAt || 0));
  $("#checked-at").textContent = checked ? `checked ${timeAgo(checked)}` : "";
  const checkButton = $('[data-action="check"][data-app="all"]');
  checkButton.disabled = busy("check", "all");
  checkButton.textContent = checkButton.disabled ? "Checking…" : "Check for updates";

  $("#apps").innerHTML = apps.length
    ? `<div class="app-grid">${apps.map(([name, app]) => appCardHtml(name, app)).join("")}</div>`
    : `<p class="message">No apps reported yet. Run <code>homie check</code> on the host.</p>`;
}

function appCardHtml(name, app) {
  const [label, tone] = appState(name, app);
  const service = serviceOf(name);
  return `
    <a class="app-card tone-${tone}" href="#app/${encodeURIComponent(name)}">
      <div class="icon">${appIcon(name)}</div>
      <div class="app-card-text">
        <div class="service-name">${escapeHtml(service?.name || name)}</div>
        <div class="muted mono">${escapeHtml(app.version || "unknown version")}</div>
      </div>
      <span class="pill tone-${tone}">${escapeHtml(label)}</span>
    </a>`;
}

// ---- App detail ----

/** `ifChanged`: skip when nothing it shows changed, so open release notes and scrolling stay put. */
export function renderDetail(name, { keepLogs = false, ifChanged = false } = {}) {
  const app = state.status[name];
  const box = $("#app-detail");
  const key = JSON.stringify([name, app, state.auto.includes(name), [...pending.keys()], state.log.filter((e) => e.app === name), services]);
  if (ifChanged && key === detailKey) return;
  detailKey = key;
  const switched = detailApp !== name;
  detailApp = name;
  if (!app) {
    box.innerHTML = `<a class="back" href="#apps">← Apps</a><p class="message">${Object.keys(state.status).length ? `No app named ${escapeHtml(name)}.` : "Loading…"}</p>`;
    return;
  }
  const logs = keepLogs && !switched ? $("#logs-output")?.textContent : null;
  const following = $("#logs-follow")?.checked ?? true;
  const [label, tone] = appState(name, app);
  const updating = busy("update", name);
  const linked = services.filter((service) => service.app === name);
  box.innerHTML = `
    <a class="back" href="#apps">← Apps</a>
    <div class="detail-head">
      <div class="icon icon-large">${appIcon(name)}</div>
      <div class="titles">
        <h1>${escapeHtml(linked[0]?.name || name)}</h1>
        <p class="muted"><span class="mono">${escapeHtml(name)}</span>${app.source ? ` · <a href="${escapeHtml(safeUrl(app.source))}" target="_blank" rel="noopener">source</a>` : ""}</p>
      </div>
      <span class="pill tone-${tone}">${escapeHtml(label)}</span>
    </div>

    <div class="action-bar">
      ${actionButton("update", name, updating ? "Updating…" : app.updateAvailable ? `Update${app.latest ? ` to ${escapeHtml(app.latest)}` : ""}` : "Update", app.updateAvailable ? "primary" : "", updating)}
      ${actionButton("restart", name, busy("restart", name) ? "Restarting…" : "Restart")}
      ${actionButton(app.running === false ? "start" : "stop", name, app.running === false ? "Start" : "Stop")}
      ${actionButton("check", name, busy("check", name) ? "Checking…" : "Check")}
      <span class="spacer"></span>
      <label class="auto-toggle" title="Update automatically every night">
        <input type="checkbox" class="auto-input" data-app="${escapeHtml(name)}" ${state.auto.includes(name) ? "checked" : ""}> Update automatically every night
      </label>
    </div>

    <div class="detail-grid">
      <div class="card">
        <h2>Version</h2>
        <dl class="facts">
          <dt>Installed</dt><dd class="mono">${escapeHtml(app.version || "unknown")}${app.installedCommit ? ` <span class="muted">${escapeHtml(app.installedCommit.subject)}</span>` : ""}</dd>
          <dt>Latest</dt><dd class="mono">${app.updateAvailable ? escapeHtml(app.latest || "newer image") : "same"}</dd>
          <dt>Checked</dt><dd>${app.checkedAt ? timeAgo(app.checkedAt) : "never"}</dd>
          <dt>Last update</dt><dd>${app.at ? `${app.state === "failed" ? "failed" : "done"} ${timeAgo(app.at)}` : "—"}</dd>
        </dl>
      </div>
      <div class="card">
        <h2>On the dashboard</h2>
        ${linked.length
          ? `<ul class="plain">${linked.map((service) => `<li><a href="${escapeHtml(serviceUrl(service))}" target="_blank" rel="noopener">${escapeHtml(service.name)}</a></li>`).join("")}</ul>`
          : `<p class="muted">Not linked. Pick this app in a service's editor on <a href="./?edit">the dashboard</a>.</p>`}
      </div>
    </div>

    <div class="card">
      <h2>${app.updateAvailable ? "What's new" : "Release notes"}</h2>
      ${changesHtml(app)}
    </div>

    <div class="card">
      <div class="card-head">
        <h2>Logs</h2>
        <span class="spacer"></span>
        <label class="auto-toggle"><input type="checkbox" id="logs-follow" ${following ? "checked" : ""}> Live</label>
      </div>
      <pre class="log-output" id="logs-output">${escapeHtml(logs ?? "Requesting logs…")}</pre>
    </div>

    <div class="card">
      <h2>History</h2>
      ${historyListHtml(state.log.filter((entry) => entry.app === name))}
    </div>`;
  if (switched || logs == null) followLogs(name); // also when the page first rendered before the data came in
}

function changesHtml(app) {
  if (app.commits?.length) {
    const base = app.source?.startsWith("https://github.com/") ? `${app.source}/commit/` : "";
    return `<ul class="commits">${app.commits
      .map((commit) => `<li><span class="mono">${base ? `<a href="${escapeHtml(base + commit.sha)}" target="_blank" rel="noopener">${escapeHtml(commit.sha)}</a>` : escapeHtml(commit.sha)}</span> ${escapeHtml(commit.subject)} <span class="muted">${timeAgo(commit.at)}</span></li>`)
      .join("")}</ul>`;
  }
  if (app.releases?.length) {
    return app.releases
      .map((release, i) => {
        const installed = release.tag.replace(/^v/, "") === String(app.version || "").replace(/^v/, "");
        return `
        <details class="release" ${i === 0 ? "open" : ""}>
          <summary>
            <strong>${escapeHtml(release.name)}</strong>
            ${installed ? `<span class="pill tone-ok">installed</span>` : ""}
            <span class="muted">${release.at ? timeAgo(release.at) : ""}</span>
            ${release.url ? `<a href="${escapeHtml(safeUrl(release.url))}" target="_blank" rel="noopener">GitHub</a>` : ""}
          </summary>
          <div class="notes">${markdown(release.notes) || `<p class="muted">No notes.</p>`}</div>
        </details>`;
      })
      .join("");
  }
  if (app.installedCommit) return `<p class="muted">Up to date with its git upstream.</p>`;
  return `<p class="muted">No release notes found${app.source ? "" : ": the image doesn't name its source repository"}. Run <em>Check</em> to look again.</p>`;
}

/** Keep logs coming while the detail page is open, the tab visible and Live ticked. */
async function followLogs(app) {
  const run = ++logsRun;
  const output = () => $("#logs-output");
  while (run === logsRun && detailApp === app && output()) {
    if (!document.hidden) {
      const text = await fetchLogs(app);
      if (run !== logsRun || !output()) return;
      const box = output();
      const atBottom = box.scrollTop + box.clientHeight >= box.scrollHeight - 20;
      box.textContent = text;
      if (atBottom) box.scrollTop = box.scrollHeight;
    }
    if (!$("#logs-follow")?.checked) return;
    await new Promise((resolve) => setTimeout(resolve, LOG_FOLLOW_MS));
  }
}

/** Ask homie for the latest log lines, then wait for logs/<app>.log to be (re)written. */
async function fetchLogs(app) {
  const result = await post(`api/logs/${encodeURIComponent(app)}`);
  if (!result) return "Could not request logs.";
  const deadline = Date.now() + LOG_WAIT_MS;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`data/logs/${encodeURIComponent(app)}.log`, { cache: "no-store" });
      // homie writes the time it took the logs as the first line
      const [first, ...rest] = (response.ok ? await response.text() : "").split("\n");
      if (Number(first) >= result.at) return rest.join("\n") || "(no output)";
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  return "No answer from homie on the host. Is it running?";
}

// ---- Health ----

function renderHealth() {
  const health = state.health;
  if (!health) return;
  const newer = isNewer(health.latestVersion, health.version);
  $("#health-checked").textContent = `checked ${timeAgo(health.checkedAt)}`;
  $("#health-actions").innerHTML = `
    ${newer ? actionButton("self-update", "homie", `Install homie ${escapeHtml(health.latestVersion)}`, "primary") : ""}
    ${actionButton("watch", "all", busy("watch", "all") ? "Checking…" : "Check again")}`;
  $("#health").innerHTML = `
    <ul class="check-grid">
      ${(health.checks || [])
        .map(
          (check) => `
        <li class="card check-card ${check.ok ? "ok" : "bad"}">
          <div class="check-name"><span class="status-dot ${check.ok ? "up" : "down"}"></span>${escapeHtml(check.name)}</div>
          <div class="muted">${escapeHtml(check.detail || "")}</div>
          ${!check.ok && check.hint ? `<div class="check-hint">${escapeHtml(check.hint)}</div>` : ""}
        </li>`,
        )
        .join("")}
    </ul>`;
}

// ---- History ----

function renderHistory() {
  const filter = $("#history-filter");
  const selected = filter.value;
  const apps = [...new Set(state.log.map((entry) => entry.app))].sort();
  filter.innerHTML = `<option value="">All apps</option>` + apps.map((app) => `<option>${escapeHtml(app)}</option>`).join("");
  filter.value = apps.includes(selected) ? selected : "";
  $("#history").innerHTML = historyListHtml(state.log.filter((entry) => !filter.value || entry.app === filter.value));
}

function historyListHtml(entries) {
  return entries.length ? `<ul class="history">${entries.map(historyHtml).join("")}</ul>` : `<p class="muted">Nothing yet.</p>`;
}

function historyHtml(entry) {
  const versions = entry.from || entry.to ? `<span class="mono">${escapeHtml(entry.from || "?")} → ${escapeHtml(entry.to || "?")}</span>` : "";
  const output = entry.output ? `<details><summary>Output</summary><pre class="log-output">${escapeHtml(entry.output)}</pre></details>` : "";
  return `
    <li class="history-item ${entry.state === "failed" ? "failed" : ""}">
      <span class="status-dot ${entry.state === "failed" ? "down" : "up"}"></span>
      <span class="history-what">${historyLabel(entry)}${entry.state === "failed" ? " failed" : ""}</span>
      ${versions}
      ${entry.source ? `<span class="pill">${escapeHtml(entry.source)}</span>` : ""}
      <span class="muted" title="${new Date(entry.at * 1000).toLocaleString()}">${timeAgo(entry.at)}</span>
      ${output}
    </li>`;
}

function historyLabel({ app, action }) {
  if (action === "check") return app === "all" ? "Checked all apps for updates" : `Checked <strong>${escapeHtml(app)}</strong>`;
  if (action === "self-update") return "Updated <strong>homie</strong>";
  const name = state.status[app] ? `<a href="#app/${encodeURIComponent(app)}">${escapeHtml(app)}</a>` : escapeHtml(app);
  return `<strong>${name}</strong> ${escapeHtml(action)}`;
}

// ---- Helpers ----

function actionButton(action, app, label, variant = "", disabled = busy(action, app)) {
  return `<button type="button" class="${variant}" data-action="${action}" data-app="${escapeHtml(app)}" ${disabled ? "disabled" : ""}>${label}</button>`;
}

function safeUrl(url) {
  return /^https?:\/\//i.test(url || "") ? url : "#";
}

/** Just enough Markdown for release notes: headings, lists, bold, inline code and links. */
function markdown(text) {
  const inline = (line) =>
    escapeHtml(line)
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  let html = "";
  let list = false;
  for (const raw of String(text || "").split(/\r?\n/)) {
    // GitHub notes mix in HTML (<details>, <summary>…</summary>) and backslash escapes (set\_actor)
    const line = raw
      .replace(/<summary>(.*?)<\/summary>/gi, "### $1")
      .replace(/<\/?[a-z][^>]*>/gi, "")
      .replace(/\\([\\`*_{}[\]()#+\-.!<>])/g, "$1")
      .trimEnd();
    const item = line.match(/^\s*[-*+]\s+(.*)/);
    if (list && !item) {
      html += "</ul>";
      list = false;
    }
    const heading = line.match(/^#{1,6}\s+(.*)/);
    if (heading) html += `<h3>${inline(heading[1])}</h3>`;
    else if (item) {
      if (!list) html += "<ul>";
      list = true;
      html += `<li>${inline(item[1])}</li>`;
    } else if (line.trim()) html += `<p>${inline(line)}</p>`;
  }
  return html + (list ? "</ul>" : "");
}

function timeAgo(seconds) {
  const at = typeof seconds === "string" ? Date.parse(seconds) / 1000 : seconds;
  const diff = Math.round(at - Date.now() / 1000);
  const format = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
  for (const [unit, size] of [["year", 31536000], ["month", 2592000], ["day", 86400], ["hour", 3600], ["minute", 60]]) {
    if (Math.abs(diff) >= size) return format.format(Math.round(diff / size), unit);
  }
  return "just now";
}
