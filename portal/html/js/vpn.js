/**
 * /admin#vpn: Proton VPN through gluetun (`homie setup vpn`). Turn the tunnel on and off, see its
 * public IP next to this server's own, and pick the apps that go through it, each either going
 * direct or pausing while the VPN is off. Changes are stored with POST /api/vpn; homie on the host
 * applies them (compose overrides, recreating apps) and logs a "vpn" entry when done.
 */
import { $, escapeHtml } from "./util.js";

const POLL_BUSY_MS = 2000;
const POLL_IDLE_MS = 15_000;

let data = null;
let lastText = "";
let appliedAt = 0; // server time of the last change sent; busy until homie logged an apply after it
let pollTimer = null;
let installed = false;

export function showVpn() {
  if (!installed) install();
  post("api/vpn-status/all", {}); // fresh traffic numbers
  refresh();
}

async function post(url, body) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Portal": "1" },
    body: JSON.stringify(body),
  }).catch(() => null);
  if (response?.status === 401) location.reload();
  return response?.ok ? response.json() : null;
}

async function refresh() {
  clearTimeout(pollTimer);
  if (document.querySelector("[data-section=vpn]").hidden) return;
  try {
    const response = await fetch("api/vpn", { cache: "no-store" });
    if (response.status === 401) return location.reload();
    const text = await response.text();
    // re-rendering replaces the selects, which closes one that is open: only when something changed
    const choosing = $("#vpn").contains(document.activeElement) && document.activeElement.tagName === "SELECT";
    if (text !== lastText && !choosing) {
      lastText = text;
      data = JSON.parse(text);
      render();
    }
  } catch (error) {
    $("#vpn").innerHTML = `<p class="message error">Could not load the VPN state: ${escapeHtml(error.message)}</p>`;
  }
  pollTimer = setTimeout(refresh, busy() ? POLL_BUSY_MS : POLL_IDLE_MS);
}

function busy() {
  return appliedAt > 0 && !(data?.applied?.at >= appliedAt);
}

function place(info) {
  if (!info || info.error) return `<span class="muted">${escapeHtml(info?.error || "unknown")}</span>`;
  const where = [info.city, info.country].filter(Boolean).join(", ");
  return `<span class="mono">${escapeHtml(info.ip || "?")}</span>${where ? ` <span class="muted">${escapeHtml(where)}</span>` : ""}`;
}

function render() {
  const { state, status, applied, tunnel, direct } = data;
  if (!status) {
    $("#vpn").innerHTML = `<div class="card"><p>No VPN set up yet. On the server, run <code>homie setup vpn</code>: it creates <code>apps/vpn</code> (gluetun with Proton VPN's free servers) and asks for your WireGuard key.</p></div>`;
    return;
  }
  const connected = tunnel.status === "running" && tunnel.ip;
  const tunnelLine = !state.enabled ? "Off" : connected ? `Connected: ${place(tunnel)}` : tunnel.error ? `Not answering <span class="muted">(${escapeHtml(tunnel.error)})</span>` : "Connecting…";
  const traffic = status.traffic ? `<span class="mono">↓ ${escapeHtml(status.traffic.received)} ↑ ${escapeHtml(status.traffic.sent)}</span> <span class="muted">since gluetun started, all routed apps together</span>` : `<span class="muted">—</span>`;
  const failed = applied?.state === "failed" && !busy();
  $("#vpn-applied").textContent = busy() ? "Applying…" : applied ? `Applied ${new Date(applied.at * 1000).toLocaleString()}` : "";
  const apps = status.apps || [];
  $("#vpn").innerHTML = `
    <div class="card vpn-card">
      <div class="card-head"><h2>Proton VPN</h2><span class="spacer"></span>
        <label class="switch" title="VPN on/off"><input type="checkbox" id="vpn-enabled" ${state.enabled ? "checked" : ""} ${busy() ? "disabled" : ""}><span></span></label>
      </div>
      <dl class="vpn-facts">
        <dt>Tunnel</dt><dd><span class="status-dot ${connected ? "up" : state.enabled ? "down" : ""}"></span>${tunnelLine}</dd>
        <dt>Without VPN</dt><dd>${place(direct)}</dd>
        <dt>Traffic</dt><dd>${traffic}</dd>
      </dl>
      ${failed ? `<pre class="log-output">${escapeHtml(applied.output || "failed")}</pre>` : ""}
    </div>
    <div class="card vpn-card">
      <h2>Apps</h2>
      ${apps.length ? `<table class="vpn-apps"><thead><tr><th>App</th><th>Through the VPN</th><th>When the VPN is off</th></tr></thead><tbody>
        ${apps.map((app) => {
          const route = state.apps?.[app] || {};
          return `<tr data-app="${escapeHtml(app)}">
            <td>${escapeHtml(app)}</td>
            <td><input type="checkbox" class="vpn-route" aria-label="Route ${escapeHtml(app)} through the VPN" ${route.route ? "checked" : ""} ${busy() ? "disabled" : ""}></td>
            <td><select class="vpn-off" aria-label="${escapeHtml(app)} when the VPN is off" ${busy() ? "disabled" : ""}>
              <option value="direct" ${route.off !== "pause" ? "selected" : ""}>Go direct</option>
              <option value="pause" ${route.off === "pause" ? "selected" : ""}>Pause the app</option>
            </select></td>
          </tr>`;
        }).join("")}
      </tbody></table>` : `<p class="muted">No other apps yet.</p>`}
      <p class="muted">A routed app's network and published ports move to gluetun, so its services reach each other on <code>localhost</code> and two routed apps can't use the same port. Check one with <code>docker exec &lt;container&gt; wget -qO- https://ipinfo.io</code>.</p>
    </div>`;
}

/** The panel's choices as vpn.json. */
function collect() {
  const apps = {};
  for (const row of document.querySelectorAll(".vpn-apps tr[data-app]")) {
    apps[row.dataset.app] = { route: $(".vpn-route", row).checked, off: $(".vpn-off", row).value };
  }
  return { enabled: $("#vpn-enabled").checked, apps: { ...data.state.apps, ...apps } };
}

function install() {
  installed = true;
  $("#vpn").addEventListener("change", async () => {
    const result = await post("api/vpn", collect());
    if (!result) return refresh();
    appliedAt = result.at;
    data.state = { enabled: result.enabled, apps: result.apps };
    lastText = "";
    render();
    clearTimeout(pollTimer);
    pollTimer = setTimeout(refresh, POLL_BUSY_MS);
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) refresh();
  });
}
