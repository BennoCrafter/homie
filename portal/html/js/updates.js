/**
 * /admin data views: app cards, an app's detail page (versions, release notes or new commits,
 * actions, live logs, history), health, backups and history, all from /api/updates. The server only records
 * requests; homie on the host does the work and writes the results back, which we poll for.
 * A card is a unit: an app, or "<app>/<service>" for a service given its own card (x-homie split in compose.yml).
 */
import { ask } from "./confirm.js";
import { enhanceSelect } from "./menu.js";
import { lucideGlyph, serviceIconHtml } from "./icons.js";
import { serviceUrl } from "./portal.js";
import { $, escapeHtml } from "./util.js";

const UPDATES_URL = "api/updates";
const POLL_BUSY_MS = 3000;
const POLL_IDLE_MS = 30_000;
const LOG_WAIT_MS = 30_000;
const LOG_FOLLOW_MS = 5000;
// Lucide glyph shown on each action's button
const ACTION_GLYPHS = {
  check: "refresh-cw", update: "download", restart: "rotate-ccw", stop: "square", start: "play",
  watch: "refresh-cw", "self-update": "download", backup: "play", offsite: "play", timemachine: "play",
};
// Done once backups.json is newer than the request
const BACKUP_ACTIONS = ["backup", "offsite", "timemachine"];
const BACKUPS_SHOWN = 10;

// Actions that ask first
const CONFIRMS = {
  stop: (name) => ({ title: `Stop ${name}?`, message: "It stays offline until you start it again.", confirm: "Stop", danger: true }),
  restart: (name) => ({ title: `Restart ${name}?`, message: "It's unavailable for a few seconds.", confirm: "Restart" }),
  "self-update": () => ({ title: "Install the newest homie release?", message: "The portal restarts and is gone for a moment.", confirm: "Install" }),
};

let state = { status: {}, auto: [], log: [], health: null, backups: null, timeMachineRegistered: false };
let services = [];
// "<action>@<app>" -> server time of the request; done once a newer history entry for it appears
const pending = new Map();
let pollTimer = null;
let wasBackingUp = false;
let detailApp = null; // app whose detail page is shown
let logsRun = 0; // bumped to stop a running log follower
let detailKey = ""; // what the detail page was last rendered from
let logsUnit = null; // the Logs tab shown: the unit itself or "<app>/<service>" of one of its containers

export function setServices(list) {
  services = list.map((service, index) => ({ ...service, index }));
  if (state.status) render();
}

export function installUpdates() {
  document.addEventListener("click", async ({ target }) => {
    const register = target.closest("[data-tm-register]");
    if (register) {
      await post("api/timemachine-register/all", { enabled: register.dataset.tmRegister === "true" });
      return request("watch", "all"); // the health check appears or goes right away
    }
    const tab = target.closest("[data-logs-unit]");
    if (tab) {
      logsUnit = tab.dataset.logsUnit;
      for (const each of document.querySelectorAll("[data-logs-unit]")) each.setAttribute("aria-pressed", String(each === tab));
      $("#logs-output").textContent = "Requesting logs…";
      return followLogs(detailApp);
    }
    const button = target.closest("[data-action]");
    if (!button) return;
    const { action, app } = button.dataset;
    const question = CONFIRMS[action]?.(appName(app));
    if (question && !(await ask(question))) return;
    await request(action, app);
  });
  document.addEventListener("change", async ({ target }) => {
    if (target.classList.contains("auto-input")) {
      await post(`api/autoupdate/${unitPath(target.dataset.app)}`, { enabled: target.checked });
      refresh();
    }
    // A container's own-card switch: homie edits x-homie in compose.yml and logs it as "split" of the app
    if (target.classList.contains("split-input")) {
      await request(target.checked ? "split" : "unsplit", target.dataset.unit, `split@${target.dataset.unit.split("/")[0]}`);
    }
    if (target.id === "history-filter") renderHistory();
    if (target.id === "logs-follow" && target.checked && detailApp) followLogs(detailApp);
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) refresh();
  });
  window.addEventListener("hashchange", loadServiceStatus);
  enhanceSelect($("#history-filter"), { icon: (app) => `<span class="icon">${app ? entryIcon(app) : lucideGlyph("layers")}</span>` });
  refresh();
}

async function refresh() {
  try {
    const response = await fetch(UPDATES_URL, { cache: "no-store" });
    const version = state.health?.version;
    if (response.ok) state = await response.json();
    // homie was updated: this page is the old portal's, load the new one
    if (version && state.health?.version && state.health.version !== version) return location.reload();
  } catch (error) {
    console.warn("Could not load update status:", error);
  }
  for (const [key, at] of pending) {
    const [action, app] = key.split("@");
    // watch leaves no history entry; it's done once health.json is newer than the request
    if (action === "watch" && state.health?.checkedAt >= at) pending.delete(key);
    if (BACKUP_ACTIONS.includes(action) && state.backups?.checkedAt >= at) pending.delete(key);
    if (state.log.some((entry) => entry.action === action && entry.app === app && entry.at >= at && entry.state !== "running")) {
      pending.delete(key);
    }
  }
  render();
  loadServiceStatus();
  clearTimeout(pollTimer);
  // Live Time Machine progress: have homie rewrite backups.json while its page is looked at
  const backingUp = state.backups?.timeMachine.running && !document.hidden && !document.querySelector("[data-section=backups]").hidden;
  if (backingUp) post("api/backup-status/all");
  // Just finished: once more a little later, when macOS has added the new backup to its list
  if (wasBackingUp && !state.backups?.timeMachine.running) setTimeout(() => post("api/backup-status/all"), 5000);
  wasBackingUp = Boolean(state.backups?.timeMachine.running);
  const busy = backingUp || pending.size > 0 || Object.values(state.status).some((app) => app.state === "running");
  pollTimer = setTimeout(refresh, busy ? POLL_BUSY_MS : POLL_IDLE_MS);
}

/** `key`: what the pending request waits for, "<action>@<unit>" as homie logs it. */
async function request(action, app, key = `${action}@${app}`) {
  const result = await post(`api/${action}/${unitPath(app)}`);
  if (result) pending.set(key, result.at);
  else ask({ title: `Could not request ${action} for ${app}.`, message: "Is the portal still running?" });
  refresh();
}

/** A unit as the server's URLs and homie's files spell it: "app/svc" -> "app+svc". */
function unitPath(unit) {
  return unit.split("/").map(encodeURIComponent).join("+");
}

async function post(url, body = {}) {
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Portal": "1" },
      body: JSON.stringify(body),
    });
    if (response.status === 401) location.reload(); // session ended: show the login form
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
  renderBackups();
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

let lastBanner = "";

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
  $("#host-version").textContent = health ? `homie ${health.version || "?"}` : "";
  const updating = busy("self-update", "homie");
  const banner = !newer && !updating ? "" : `
    <button type="button" class="update-banner" data-action="self-update" data-app="homie" ${updating ? "disabled" : ""}>
      ${lucideGlyph("download")}
      <span><strong>${updating ? "Updating homie…" : `homie ${escapeHtml(health.latestVersion)} is available`}</strong>
        <span class="muted">${updating ? "The portal restarts in a moment" : "Click to install"}</span></span>
    </button>`;
  if (banner !== lastBanner) $("#host-update").innerHTML = lastBanner = banner;
}

// ---- Apps ----

/** Dashboard entries of a unit: for "app/svc" the ones naming that service, for "app" the rest of the app's. */
function entriesOf(unit, { hidden = false } = {}) {
  const [app, service] = unit.split("/");
  return services.filter(
    (entry) => entry.app === app && (hidden || !entry.hidden) && (service ? entry.service === service : !entry.service || !state.status[`${app}/${entry.service}`]),
  );
}

/** The dashboard entry of a unit, for its icon and name; none for a stack with several. */
function serviceOf(unit) {
  const entries = entriesOf(unit);
  return entries.length === 1 ? entries[0] : undefined;
}

/** Its dashboard entry's name, else the service name of a split-off one, else the app name. */
function appName(unit) {
  return serviceOf(unit)?.name || unit.split("/")[1] || unit;
}

function appIcon(name) {
  const service = serviceOf(name);
  if (service) return serviceIconHtml(service, service.index);
  const glyph = name.includes("/") ? "container" : entriesOf(name).length > 1 ? "layers" : "box";
  return serviceIconHtml({ name, icon: `lucide:${glyph}` });
}

/** One-line state of an app: [text, tone] with tone ok, update, busy or bad. */
function appState(name, app) {
  if (busy("update", name)) return ["Updating…", "busy"];
  // A check of all apps writes each one as it's done
  const checkAt = pending.get(`check@${name}`) ?? pending.get("check@all");
  if (checkAt && !(app.checkedAt >= checkAt)) return ["Checking…", "busy"];
  if (app.state === "failed") return [`Update failed ${timeAgo(app.at)}`, "bad"];
  if (app.running === false) {
    const down = app.containers?.filter((c) => c.state !== "running").length;
    return [down && down < app.containers.length ? `${down} of ${app.containers.length} stopped` : "Stopped", "bad"];
  }
  if (app.updateAvailable) {
    const count = (app.services || []).reduce((sum, service) => sum + (service.commits?.length || 0), 0);
    return [count ? `${count} new ${count === 1 ? "commit" : "commits"}` : `${app.latest || "New version"} available`, "update"];
  }
  return ["Up to date", "ok"];
}

function renderApps() {
  const apps = Object.entries(state.status).sort(([a], [b]) => a.localeCompare(b));
  const checked = Math.max(0, ...apps.map(([, app]) => app.checkedAt || 0));
  const checking = busy("check", "all");
  $("#checked-at").textContent = checking ? "" : checked ? `checked ${timeAgo(checked)}` : "";
  $("#apps-check").innerHTML = actionButton("check", "all", checking ? "Checking…" : "Check for updates");

  $("#apps").innerHTML = apps.length
    ? `<div class="app-grid">${apps.map(([name, app]) => appCardHtml(name, app)).join("")}</div>`
    : `<p class="message">No apps reported yet. Run <code>homie check</code> on the host.</p>`;
}

function appCardHtml(name, app) {
  const [label, tone] = appState(name, app);
  return `
    <a class="app-card tone-${tone}" href="#app/${encodeURIComponent(name)}">
      <div class="icon">${appIcon(name)}</div>
      <div class="app-card-text">
        <div class="service-name">${escapeHtml(appName(name))}</div>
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
    // A card just joined its stack again (or the stack's last service got its own): show the stack
    const [stack, service] = name.split("/");
    const moved = service ? state.status[stack] && stack : Object.keys(state.status).find((unit) => unit.startsWith(`${name}/`));
    if (moved) {
      location.hash = `#app/${encodeURIComponent(moved)}`;
      return;
    }
    box.innerHTML = `<a class="back" href="#apps">← Apps</a><p class="message">${Object.keys(state.status).length ? `No app named ${escapeHtml(name)}.` : "Loading…"}</p>`;
    return;
  }
  if (switched) logsUnit = name;
  const logs = keepLogs && !switched ? $("#logs-output")?.textContent : null;
  const following = $("#logs-follow")?.checked ?? true;
  const [label, tone] = appState(name, app);
  const updating = busy("update", name);
  const linked = entriesOf(name, { hidden: true });
  const [appFolder, ownService] = name.split("/");
  box.innerHTML = `
    <a class="back" href="#apps">← Apps</a>
    <div class="detail-head">
      <div class="icon icon-large">${appIcon(name)}</div>
      <div class="titles">
        <h1>${escapeHtml(appName(name))}</h1>
        <p class="muted"><span class="mono">${escapeHtml(name)}</span>${app.source ? ` · <a href="${escapeHtml(safeUrl(app.source))}" target="_blank" rel="noopener">source</a>` : ""}${state.health?.docsUrl ? ` · <a href="${escapeHtml(`${state.health.docsUrl}/apps/${encodeURIComponent(appFolder)}/`)}" target="_blank" rel="noopener">docs</a>` : ""}</p>
      </div>
      <span class="pill tone-${tone}">${escapeHtml(label)}</span>
    </div>

    <div class="action-bar">
      <div class="button-group" aria-label="Updates">
        ${actionButton("check", name, busy("check", name) ? "Checking…" : "Check for updates")}
        ${actionButton("update", name, updating ? "Updating…" : app.updateAvailable ? `Update${app.latest ? ` to ${escapeHtml(app.latest)}` : ""}` : "Update", app.updateAvailable ? "primary" : "", updating)}
      </div>
      <div class="button-group" aria-label="Container">
        ${actionButton("restart", name, busy("restart", name) ? "Restarting…" : "Restart")}
        ${app.running === false ? actionButton("start", name, "Start") : actionButton("stop", name, "Stop", "danger")}
      </div>
      <span class="spacer"></span>
      <label class="auto-toggle" title="Update automatically every night">
        <input type="checkbox" class="auto-input" data-app="${escapeHtml(name)}" ${state.auto.includes(name) ? "checked" : ""}> Update automatically every night
      </label>
    </div>

    ${cliHtml([
      [`homie update ${name}`, "pull the newest version and recreate"],
      [`homie restart ${name}`, "restart its containers"],
      [`homie down ${name}`, `stop it (start again: homie up ${name})`],
      [`homie logs ${name}`, "follow its logs"],
      [`homie split ${appFolder} <service>..`, "give services their own card (--off: one card again)"],
      [`nano ~/srv/apps/${appFolder}/compose.yml`, `change it, then: homie up ${appFolder}`],
    ])}

    <div class="detail-grid">
      <div class="card">
        <h2>Version</h2>
        ${versionHtml(app)}
      </div>
      <div class="card">
        <h2>On the dashboard</h2>
        ${linked.length
          ? `<ul class="linked">${linked
              .map(
                (service) => `
            <li>
              <span class="icon">${serviceIconHtml(service, service.index)}</span>
              <span class="linked-text"><a href="${escapeHtml(serviceUrl(service))}" target="_blank" rel="noopener">${escapeHtml(service.name)}</a>
                <span class="muted">${escapeHtml(service.desc || "")}</span></span>
              <button type="button" class="small" data-edit-service="${service.index}">Edit</button>
            </li>`,
              )
              .join("")}</ul>`
          : `<p class="muted">Not on the dashboard yet.</p>
             <button type="button" class="small" data-add-service="${escapeHtml(appFolder)}" data-service="${escapeHtml(ownService || "")}" data-port="${app.port || ""}">+ Add to dashboard…</button>`}
      </div>
    </div>

    ${containersHtml(name, app)}

    <div class="card">
      <h2>${app.updateAvailable ? "What's new" : "Release notes"}</h2>
      ${(app.services || []).length > 1 ? servicesChangesHtml(app) : changesHtml(app.services?.[0] || {})}
    </div>

    <div class="card">
      <div class="card-head">
        <h2>Logs</h2>
        <span class="spacer"></span>
        <label class="auto-toggle"><input type="checkbox" id="logs-follow" ${following ? "checked" : ""}> Live</label>
      </div>
      ${logTabsHtml(name, app)}
      <pre class="log-output" id="logs-output">${escapeHtml(logs ?? "Requesting logs…")}</pre>
    </div>

    <div class="card">
      <h2>History</h2>
      ${historyListHtml(state.log.filter((entry) => entry.app === name))}
    </div>`;
  if (switched || logs == null) followLogs(name); // also when the page first rendered before the data came in
}

/** Every service of the app the unit belongs to, across all its cards. */
function appServiceNames(unit) {
  const app = unit.split("/")[0];
  return Object.entries(state.status)
    .filter(([each]) => each.split("/")[0] === app)
    .flatMap(([, info]) => (info.services || []).map((service) => service.service));
}

/** The unit's containers, each with a switch giving it its own card (for apps with more than one service). */
function containersHtml(unit, app) {
  if (!app.containers?.length) return "";
  const folder = unit.split("/")[0];
  const splittable = appServiceNames(unit).length > 1;
  return `
    <div class="card">
      <h2>Containers</h2>
      <ul class="linked">${app.containers
        .map((c) => {
          const ok = c.state === "running" && c.health !== "unhealthy";
          const own = `${folder}/${c.service}`;
          const splitting = pending.has(`split@${folder}`);
          return `
        <li>
          <span class="linked-text mono">${escapeHtml(c.service)}</span>
          ${splittable ? `<label class="auto-toggle" title="Show ${escapeHtml(c.service)} as its own card under Apps"><input type="checkbox" class="split-input" data-unit="${escapeHtml(own)}" ${state.status[own] ? "checked" : ""} ${splitting ? "disabled" : ""}> Own card</label>` : ""}
          <span class="pill tone-${ok ? "ok" : "bad"}">${escapeHtml(c.health ? `${c.state}, ${c.health}` : c.state)}</span>
        </li>`;
        })
        .join("")}</ul>
    </div>`;
}

/** Installed vs latest: facts for one service, a row per service for a stack. */
function versionHtml(app) {
  const list = app.services || [];
  const when = `
    <dt>Checked</dt><dd>${app.checkedAt ? timeAgo(app.checkedAt) : "never"}</dd>
    <dt>Last update</dt><dd>${app.at ? `${app.state === "failed" ? "failed" : "done"} ${timeAgo(app.at)}` : "—"}</dd>`;
  if (list.length > 1) {
    return `<dl class="facts">${list
      .map((s) => `<dt class="mono">${escapeHtml(s.service)}</dt><dd class="mono">${escapeHtml(s.version || "unknown")}${s.updateAvailable ? ` → ${escapeHtml(s.latest || "newer")}` : ""}</dd>`)
      .join("")}${when}</dl>`;
  }
  const one = list[0] || app;
  return `<dl class="facts">
    <dt>Installed</dt><dd class="mono">${escapeHtml(one.version || "unknown")}${one.recentCommits?.[0] && !one.commits?.length ? ` <span class="muted">${escapeHtml(one.recentCommits[0].subject)}</span>` : ""}</dd>
    <dt>Latest</dt><dd class="mono">${one.updateAvailable ? escapeHtml(one.latest || "newer image") : "same"}</dd>${when}</dl>`;
}

/** A collapsible section per service, the ones with an update first and open. */
function servicesChangesHtml(app) {
  return [...app.services]
    .sort((a, b) => Number(b.updateAvailable) - Number(a.updateAvailable))
    .map(
      (service) => `
      <details class="release" ${service.updateAvailable ? "open" : ""}>
        <summary>
          <strong class="mono">${escapeHtml(service.service)}</strong>
          <span class="muted mono">${escapeHtml(service.version || "unknown")}</span>
          ${service.updateAvailable ? `<span class="pill tone-update">${escapeHtml(service.latest || "new version")}</span>` : ""}
          ${service.source ? `<a href="${escapeHtml(safeUrl(service.source))}" target="_blank" rel="noopener">source</a>` : ""}
        </summary>
        <div class="notes">${changesHtml(service)}</div>
      </details>`,
    )
    .join("");
}

/** "All" plus a tab per container, when the unit has more than one. */
function logTabsHtml(unit, app) {
  const containers = app.containers || [];
  if (containers.length < 2) return "";
  const folder = unit.split("/")[0];
  const tabs = [[unit, "All"], ...containers.map((c) => [`${folder}/${c.service}`, c.service])];
  return `<div class="segmented log-tabs" role="group" aria-label="Logs of">${tabs
    .map(([each, label]) => `<button type="button" data-logs-unit="${escapeHtml(each)}" aria-pressed="${each === logsUnit}">${escapeHtml(label)}</button>`)
    .join("")}</div>`;
}

/** Release notes, or commits for a service built from source: the new upstream ones, else the ones it runs. */
function changesHtml(app) {
  const commits = app.commits?.length ? app.commits : app.recentCommits;
  if (commits?.length) {
    const base = app.source?.startsWith("https://github.com/") ? `${app.source}/commit/` : "";
    return `<ul class="commits">${commits
      .map((commit) => {
        const sha = base ? `<a href="${escapeHtml(base + commit.sha)}" target="_blank" rel="noopener">${escapeHtml(commit.sha)}</a>` : escapeHtml(commit.sha);
        const installed = commit.sha === app.version ? ` <span class="pill tone-ok">installed</span>` : "";
        return `<li><span class="mono">${sha}</span> ${escapeHtml(commit.subject)}${installed} <span class="muted">${timeAgo(commit.at)}</span></li>`;
      })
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
  return `<p class="muted">No release notes found${app.source ? "" : ": the image doesn't name its source repository"}. Run <em>Check for updates</em> to look again.</p>`;
}

/** Keep logs coming while the detail page is open, the tab visible and Live ticked. */
async function followLogs(app) {
  const run = ++logsRun;
  const output = () => $("#logs-output");
  while (run === logsRun && detailApp === app && output()) {
    if (!document.hidden) {
      const text = await fetchLogs(logsUnit || app);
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

/** Ask homie for the latest log lines, then wait for logs/<unit>.log to be (re)written. */
async function fetchLogs(app) {
  const result = await post(`api/logs/${unitPath(app)}`);
  if (!result) return "Could not request logs.";
  const deadline = Date.now() + LOG_WAIT_MS;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`data/logs/${unitPath(app)}.log`, { cache: "no-store" });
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
  $("#health-checked").textContent = `checked ${timeAgo(health.checkedAt)}`;
  $("#health-actions").innerHTML = actionButton("watch", "all", busy("watch", "all") ? "Checking…" : "Check again");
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

/** Under the checks: whether each dashboard service answers (checked by the portal, as on /status). */
async function loadServiceStatus() {
  if (document.hidden || document.querySelector("[data-section=health]").hidden) return;
  let report;
  try {
    report = await (await fetch("api/status", { cache: "no-store" })).json();
  } catch {
    return;
  }
  if (!report.services?.length) return;
  $("#health-services").innerHTML = `
    <div class="card">
      ${cardHead("On the dashboard", `<span class="muted">${report.summary.up} of ${report.summary.total} answer</span>`)}
      <ul class="linked">
        ${report.services
          .map(
            (service) => `
          <li>
            <span class="status-dot ${service.status}"></span>
            <span class="linked-text"><a href="${escapeHtml(safeUrl(service.url))}" target="_blank" rel="noopener">${escapeHtml(service.name)}</a>
              <span class="muted">${escapeHtml(service.url)}</span></span>
            <span class="${service.status === "up" ? "muted" : "tag bad"}">${escapeHtml(service.status === "up" ? `HTTP ${service.httpStatus} · ${service.latencyMs} ms` : service.error || "not reachable")}</span>
          </li>`,
          )
          .join("")}
      </ul>
    </div>`;
}

// ---- Backups ----

let backupsKey = "";

function renderBackups() {
  const backups = state.backups;
  if (!backups) return;
  const tm = backups.timeMachine;
  $("#backups-checked").textContent = `checked ${new Date(backups.checkedAt * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
  // Everything but the progress of a running backup: that is patched in place, because rebuilding the
  // cards restarts their animations and closes an open "From the terminal"
  const steady = { ...backups, checkedAt: 0, timeMachine: { ...tm, percent: 0, bytesDone: 0, bytesTotal: 0, secondsLeft: 0, phase: "" } };
  const key = JSON.stringify([steady, state.timeMachineRegistered, [...pending.keys()], services.map((s) => s.name)]);
  if (key === backupsKey) {
    const bar = $("#backups progress");
    if (!bar) return;
    if (tm.percent != null) bar.value = tm.percent;
    else bar.removeAttribute("value");
    $("#tm-copied").textContent = copiedText(tm);
    $("#tm-pill").textContent = backingUpLabel(tm);
    return;
  }
  backupsKey = key;
  $("#backups").innerHTML = timeMachineHtml(backups.timeMachine) + appBackupsHtml(backups) + offsiteHtml(backups);
}

function cardHead(title, extra = "") {
  return `<div class="card-head"><h2>${title}</h2><span class="spacer"></span>${extra}</div>`;
}

/** The same from a terminal on the server: [[command, what it does], …]. */
function cliHtml(commands) {
  return `<details class="cli"><summary>From the terminal</summary><dl class="facts">${commands
    .map(([command, what]) => `<dt class="mono">${escapeHtml(command)}</dt><dd class="muted">${escapeHtml(what)}</dd>`)
    .join("")}</dl></details>`;
}

const TIME_MACHINE_CLI = [
  ["homie setup timemachine", "choose another disk or schedule"],
  ["tmutil startbackup", "back up now"],
  ["tmutil listbackups", "every backup on the disk"],
  ["tmutil status", "progress of a running backup"],
];

function runButton(action, label = "Run now", running = false) {
  return actionButton(action, "all", busy(action, "all") ? "Running…" : label, "small", running || busy(action, "all"));
}

function timeMachineHtml(tm) {
  if (!tm.destinations.length) {
    return `<div class="card">${cardHead("Time Machine")}<p class="muted">Not set up. Connect an external disk to the server, then run <code>homie setup timemachine</code> there to choose the disk and a schedule.</p></div>`;
  }
  const names = tm.destinations.map((disk) => escapeHtml(disk.name)).join(", ");
  if (!state.timeMachineRegistered) {
    return `<div class="card">
      ${cardHead("Time Machine", `<button type="button" class="small primary" data-tm-register="true">Register</button>`)}
      <p class="muted">Found on this Mac (${names}, ${escapeHtml(tm.schedule)}) but not watched by homie. Register it to see its backups here and get alerts.</p>
    </div>`;
  }
  const last = Math.max(0, ...tm.destinations.map((disk) => disk.lastBackup || 0));
  const away = tm.destinations.some((disk) => disk.kind === "Local" && !disk.mounted);
  const [label, tone] = tm.running
    ? [backingUpLabel(tm), "busy"]
    : away
      ? ["Disk not connected", "bad"]
      : [last ? `Last backup ${timeAgo(last)}` : "No backup yet", last ? "ok" : "bad"];
  const buttons = `<span class="pill tone-${tone}" id="tm-pill">${escapeHtml(label)}</span>
    ${runButton("timemachine", "Back up now", tm.running)}
    <button type="button" class="small" data-tm-register="false">Unregister</button>`;
  return `<div class="card backups-card">
    ${cardHead("Time Machine", buttons)}
    ${tm.running ? progressHtml(tm) : ""}
    ${tm.destinations.map((disk) => diskHtml(disk, tm)).join("")}
    ${cliHtml(TIME_MACHINE_CLI)}
  </div>`;
}

function backingUpLabel(tm) {
  return `Backing up…${tm.percent != null ? ` ${tm.percent}%` : ""}`;
}

function copiedText(tm) {
  const left = tm.secondsLeft > 0 ? ` · about ${Math.ceil(tm.secondsLeft / 60)} min left` : "";
  // No "of <total>": macOS reports the size of everything it looks at there, not of what it will copy
  return tm.bytesDone ? `${fileSize(tm.bytesDone)} copied${left}` : "Preparing…";
}

function progressHtml(tm) {
  return `<progress max="100" ${tm.percent != null ? `value="${tm.percent}"` : ""}></progress><p class="muted" id="tm-copied">${escapeHtml(copiedText(tm))}</p>`;
}

function diskHtml(disk, tm) {
  const total = (disk.bytesUsed || 0) + (disk.bytesAvailable || 0);
  const day = (at) => new Date(at * 1000).toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  return `
    <dl class="facts">
      <dt>Disk</dt><dd>${escapeHtml(disk.name)} <span class="muted">${disk.mounted ? "connected" : "not connected"}${disk.encrypted == null ? "" : disk.encrypted ? " · encrypted" : " · not encrypted"}</span></dd>
      <dt>Schedule</dt><dd>${escapeHtml(tm.schedule)}</dd>
      <dt>Last backup</dt><dd>${disk.lastBackup ? `${day(disk.lastBackup)} <span class="muted">${timeAgo(disk.lastBackup)}</span>` : "none yet"}${disk.lastFailed ? ` <span class="tag bad">LAST RUN FAILED</span>` : ""}</dd>
      ${total ? `<dt>Space</dt><dd>${fileSize(disk.bytesUsed)} used of ${fileSize(total)} <span class="muted">${fileSize(disk.bytesAvailable)} free</span></dd>` : ""}
      <dt>Backups kept</dt><dd>${disk.backups.length}</dd>
    </dl>
    ${disk.backups.length ? `<ul class="commits">${disk.backups.slice(0, BACKUPS_SHOWN).map((at) => `<li>${day(at)} <span class="muted">${timeAgo(at)}</span></li>`).join("")}</ul>` : ""}`;
}

function appBackupsHtml({ apps, schedule, maxAgeHours, dir, keepDays }) {
  const rows = apps.map((row) => {
    const stale = !row.at || Date.now() / 1000 - row.at > maxAgeHours * 3600;
    return `
      <li>
        <span class="icon">${appIcon(row.app)}</span>
        <span class="linked-text"><a href="#app/${encodeURIComponent(row.app)}">${escapeHtml(appName(row.app))}</a>
          <span class="muted">${row.files} ${row.files === 1 ? "file" : "files"} · ${fileSize(row.bytes)}</span></span>
        <span class="pill tone-${stale ? "bad" : "ok"}">${row.at ? timeAgo(row.at) : "never"}</span>
      </li>`;
  });
  return `<div class="card backups-card">
    ${cardHead("App backups", `<span class="muted">nightly at ${escapeHtml(schedule.backup)}</span>${apps.length ? runButton("backup") : ""}`)}
    <p class="muted">Each app's <code>backup.sh</code> writes into <code>${escapeHtml(dir || "~/srv/backups")}/&lt;app&gt;</code> on the server's own disk; files older than ${keepDays || 14} days are removed.</p>
    ${apps.length ? `<ul class="linked">${rows.join("")}</ul>` : `<p class="muted">No app has a <code>backup.sh</code> yet.</p>`}
    ${cliHtml([
      ["homie backup", "back up every app now"],
      ["homie backup <app>", "just one app"],
      [`ls -lh ${dir || "~/srv/backups"}/<app>`, "the files of one app"],
      ["tail ~/Library/Logs/backup.log", "output of the last runs"],
      ["apps/<app>/backup.sh", "add one to back up another app: it gets $DATA and $BACKUP"],
    ])}
  </div>`;
}

function offsiteHtml({ offsite, schedule }) {
  if (!offsite.remote) {
    return `<div class="card backups-card">${cardHead("Offsite")}<p class="muted">Off. Copies the app backups, <code>.env</code> files and chosen data folders to cloud storage every night.</p>
      ${cliHtml([
        ["rclone config", "create a remote (an encrypted one is best)"],
        ["nano ~/srv/homie.toml", 'set [offsite] remote = "name:path"'],
        ["homie offsite", "run the first sync"],
      ])}</div>`;
  }
  return `<div class="card backups-card">
    ${cardHead("Offsite", `<span class="muted">nightly at ${escapeHtml(schedule.offsite)}</span>${runButton("offsite")}`)}
    <dl class="facts">
      <dt>Remote</dt><dd class="mono">${escapeHtml(offsite.remote)}</dd>
      <dt>Last sync</dt><dd>${offsite.at ? timeAgo(offsite.at) : "never"}</dd>
    </dl>
    ${cliHtml([
      ["homie offsite", "sync now"],
      ["tail ~/Library/Logs/offsite.log", "output of the last runs"],
      [`rclone lsd ${offsite.remote}`, "what is on the remote"],
    ])}
  </div>`;
}

function fileSize(bytes) {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes || 0;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit++;
  }
  return `${value.toFixed(unit && value < 10 ? 1 : 0)} ${units[unit]}`;
}

// ---- History ----

const HISTORY_FILTERS = {
  all: () => true,
  updates: (entry) => ["update", "self-update"].includes(entry.action),
  failed: (entry) => entry.state === "failed",
};
let historyFilter = "all";
let historyKey = ""; // what the list was last rendered from, so a poll doesn't close an open output

function renderHistory() {
  const filter = $("#history-filter");
  const selected = filter.value;
  const apps = [...new Set(state.log.map((entry) => entry.app))].sort();
  filter.innerHTML = `<option value="">All apps</option>` + apps.map((app) => `<option value="${escapeHtml(app)}">${escapeHtml(app === "all" ? "Whole server" : appName(app))}</option>`).join("");
  filter.value = apps.includes(selected) ? selected : "";
  const today = state.log.filter((entry) => sameDay(entry.at, Date.now() / 1000)).length;
  $("#history-today").textContent = today ? `${today} today` : "";
  for (const button of document.querySelectorAll("[data-history-filter]")) {
    button.setAttribute("aria-pressed", String(button.dataset.historyFilter === historyFilter));
  }
  const entries = state.log.filter((entry) => (!filter.value || entry.app === filter.value) && HISTORY_FILTERS[historyFilter](entry));
  const key = JSON.stringify([entries, services.map((s) => s.name)]);
  if (key === historyKey) return;
  historyKey = key;
  $("#history").innerHTML = historyListHtml(entries);
}

document.addEventListener("click", ({ target }) => {
  const button = target.closest("[data-history-filter]");
  if (!button) return;
  historyFilter = button.dataset.historyFilter;
  renderHistory();
});

/** Entries under a heading per day, newest first (the log already is). */
function historyListHtml(entries) {
  if (!entries.length) return `<p class="empty">Nothing yet. Updates, restarts and checks show up here, from the portal, the schedule or a terminal.</p>`;
  let day = "";
  let html = "";
  for (const entry of entries) {
    const label = dayLabel(entry.at);
    if (label !== day) {
      html += `${day ? "</ul>" : ""}<h3 class="day">${escapeHtml(label)}</h3><ul class="history">`;
      day = label;
    }
    html += historyHtml(entry);
  }
  return html + "</ul>";
}

function historyHtml(entry) {
  const failed = entry.state === "failed";
  const details = [
    entry.from || entry.to ? `<span class="mono">${escapeHtml(entry.from || "?")} → ${escapeHtml(entry.to || "?")}</span>` : "",
    entry.source ? `via ${escapeHtml(entry.source)}` : "",
    new Date(entry.at * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
  ].filter(Boolean);
  const row = `
    <span class="icon">${entryIcon(entry.app)}</span>
    <span class="event-text">
      <span class="event-what">${historyLabel(entry)}${failed ? ` <span class="tag bad">FAILED</span>` : ""}</span>
      <span class="event-details">${details.join(" · ")}</span>
    </span>`;
  // Rows with command output open to show it
  return entry.output
    ? `<li class="${failed ? "failed" : ""}"><details><summary class="event">${row}<span class="event-more">Output</span></summary><pre class="log-output">${escapeHtml(entry.output)}</pre></details></li>`
    : `<li class="${failed ? "failed" : ""}"><div class="event">${row}</div></li>`;
}

function entryIcon(app) {
  return state.status[app] ? appIcon(app) : lucideGlyph(app === "homie" ? "house" : "server");
}

const FAILED_WORDS = {
  update: "Update of", restart: "Restart of", stop: "Stop of", start: "Start of", up: "Start of", down: "Stop of",
  backup: "Backup of", login: "Login to", "self-update": "Update of",
};
const ACTION_WORDS = {
  update: "Updated", restart: "Restarted", stop: "Stopped", start: "Started", up: "Started", down: "Stopped",
  backup: "Backed up", logs: "Read logs of", login: "Logged in to", split: "Changed the cards of",
};

function historyLabel({ app, action, state: result }) {
  const name = state.status[app] ? `<a href="#app/${encodeURIComponent(app)}">${escapeHtml(appName(app))}</a>` : `<strong>${escapeHtml(app)}</strong>`;
  if (action === "check") return app === "all" ? "Checked all apps for updates" : `Checked ${name} for updates`;
  if (action === "self-update") return `${result === "failed" ? "Update of" : "Updated"} <strong>homie</strong>`;
  if (action === "prune") return "Removed unused images";
  if (action === "offsite") return "Offsite backup";
  if (action === "timemachine") return "Started a Time Machine backup";
  return `${(result === "failed" ? FAILED_WORDS : ACTION_WORDS)[action] || escapeHtml(action)} ${name}`;
}

function sameDay(a, b) {
  return new Date(a * 1000).toDateString() === new Date(b * 1000).toDateString();
}

function dayLabel(seconds) {
  const now = Date.now() / 1000;
  if (sameDay(seconds, now)) return "Today";
  if (sameDay(seconds, now - 86400)) return "Yesterday";
  return new Date(seconds * 1000).toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" });
}

// ---- Helpers ----

function actionButton(action, app, label, variant = "", disabled = busy(action, app)) {
  const glyph = ACTION_GLYPHS[action] ? lucideGlyph(ACTION_GLYPHS[action]) : "";
  return `<button type="button" class="${variant}" data-action="${action}" data-app="${escapeHtml(app)}" ${disabled ? "disabled" : ""}>${glyph}${label}</button>`;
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
