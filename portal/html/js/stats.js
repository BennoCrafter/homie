/**
 * /admin#server: how busy the Mac is (CPU, load, memory, disk, network), from GET /api/stats. Polling it
 * has `homie daemon` on the host write fresh numbers (lib/stats.py), so the first answer may be "waiting".
 */
import { $, escapeHtml } from "./util.js";

const POLL_MS = 3000;

let pollTimer = null;

export async function showStats() {
  clearTimeout(pollTimer);
  if (document.querySelector("[data-section=server]").hidden || document.hidden) return;
  try {
    const response = await fetch("api/stats", { cache: "no-store" });
    if (response.status === 401) return location.reload();
    const stats = await response.json();
    if (!response.ok) throw new Error(stats.error || `HTTP ${response.status}`);
    if (stats.waiting) $("#stats").innerHTML = `<p class="message">Waiting for homie on the server… (it runs with <code>homie daemon</code>)</p>`;
    else render(stats);
  } catch (error) {
    $("#stats").innerHTML = `<p class="message error">${escapeHtml(error.message)}</p>`;
  }
  pollTimer = setTimeout(showStats, POLL_MS);
}

function render({ cpu, cores, load, memory, disk, network, bootedAt, at }) {
  const days = (Date.now() / 1000 - bootedAt) / 86400;
  $("#stats").innerHTML = [
    tile("CPU", `${Math.round(cpu)}%`, `${cores} cores`, cpu),
    tile("Load", load[0].toFixed(2), `5 min ${load[1].toFixed(2)} · 15 min ${load[2].toFixed(2)}`, (load[0] / cores) * 100),
    tile("Memory", bytes(memory.used), `of ${bytes(memory.total)}`, (memory.used / memory.total) * 100),
    tile("Disk", `${bytes(disk.total - disk.used)} free`, `${bytes(disk.used)} of ${bytes(disk.total)} used`, (disk.used / disk.total) * 100),
    tile("Network", `↓ ${bytes(network.rx)}/s`, `↑ ${bytes(network.tx)}/s`),
    tile("Uptime", days >= 1 ? `${Math.floor(days)} d` : `${Math.floor(days * 24)} h`, `since ${new Date(bootedAt * 1000).toLocaleDateString()}`),
  ].join("");
  $("#stats-at").textContent = `updated ${new Date(at * 1000).toLocaleTimeString()}`;
}

function tile(title, value, detail, percent) {
  const meter = percent === undefined ? "" : `<progress max="100" value="${Math.min(100, percent)}" class="${percent >= 90 ? "high" : ""}"></progress>`;
  return `<div class="card stat"><h2>${title}</h2><div class="stat-value">${value}</div>${meter}<div class="muted">${detail}</div></div>`;
}

function bytes(count) {
  const units = ["B", "KB", "MB", "GB", "TB"];
  const power = Math.min(units.length - 1, Math.floor(Math.log(Math.max(count, 1)) / Math.log(1024)));
  return `${(count / 1024 ** power).toFixed(power > 2 ? 1 : 0)} ${units[power]}`;
}

document.addEventListener("visibilitychange", showStats);
