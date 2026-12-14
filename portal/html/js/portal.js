/** Renders the service list. */
import { serviceIconHtml } from "./icons.js";
import { $, escapeHtml } from "./util.js";

const STATUS_TIMEOUT_MS = 4000;
let docsUrl = ""; // [docs] url from homie.toml, via health.json: a "docs" link on tiles of an app

/** Re-renders `config` when the docs site's URL changed. */
export function setDocsUrl(url, config) {
  if ((url || "") === docsUrl) return;
  docsUrl = url || "";
  if (config) renderPortal(config);
}

/** In edit mode (body.editing, see editmode.js) hidden services show too, as draggable tiles without status checks. */
export function renderPortal(config) {
  const editing = document.body.classList.contains("editing");
  const title = config.title || "Portal";
  document.title = title;
  $("#title").textContent = title;
  $("#subtitle").textContent = config.subtitle || "";
  renderTitleImage(config.titleImage, config.titleImageSize, title);

  // Remember each service's place in config.services: the favicon fallback asks the server by index
  const visible = (config.services || []).map((service, index) => ({ ...service, index })).filter((service) => editing || !service.hidden);
  const container = $("#services");
  const dots = config.statusCheck !== false && !editing;

  container.innerHTML = visible.length
    ? groupServices(visible).map((group) => groupHtml(group, dots)).join("")
    : `<p class="message">No services yet.${editing ? "" : ` Add some with <a href="?edit">Edit</a>.`}</p>`;
  if (editing) container.insertAdjacentHTML("beforeend", `<button type="button" class="add-tile" data-add>+ Add service</button>`);

  if (dots) checkReachability(container);
}

/**
 * Optional image next to the title. Accepts the same values as a service icon, but is never guessed.
 * `size` is its height: a number means pixels, a string any CSS length ("3rem").
 */
function renderTitleImage(titleImage, size, title) {
  const box = $("#title-image");
  const value = String(titleImage ?? "").trim();
  box.hidden = !value;
  box.innerHTML = value ? serviceIconHtml({ icon: value, name: title }) : "";

  const length = typeof size === "number" ? `${size}px` : String(size ?? "").trim();
  if (length && CSS.supports("height", length)) box.style.setProperty("--title-image-size", length);
  else box.style.removeProperty("--title-image-size");
}

export function renderError(message) {
  $("#services").innerHTML = `<p class="message error">${escapeHtml(message)}</p>`;
}

/**
 * Grouping is optional: services without a `group` end up in an unnamed group,
 * which is rendered without a heading. Groups keep the order of first appearance.
 */
export function groupServices(services) {
  const groups = new Map();
  for (const service of services) {
    const name = service.group || "";
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(service);
  }
  return [...groups].map(([name, items]) => ({ name, items }));
}

function groupHtml({ name, items }, dots) {
  // In edit mode a group is moved by dragging its heading
  const draggable = document.body.classList.contains("editing") ? ` draggable="true"` : "";
  const heading = name ? `<h2 class="group-title"${draggable}>${escapeHtml(name)}</h2>` : "";
  return `
    <section class="group" data-group="${escapeHtml(name)}">
      ${heading}
      <div class="service-list">${items.map((service) => serviceHtml(service, dots)).join("")}</div>
    </section>`;
}

function serviceHtml(service, dots) {
  const url = serviceUrl(service);
  const target = service.newTab ? ` target="_blank" rel="noopener"` : "";
  const description = service.desc ? `<div class="service-desc">${escapeHtml(service.desc)}</div>` : "";
  // In edit mode a tile is dragged and clicked to edit, so it's no link
  const editing = document.body.classList.contains("editing");
  const tag = editing ? "div" : "a";
  return `
    <div class="service${service.hidden ? " is-hidden" : ""}" data-index="${service.index}"${editing ? ` draggable="true"` : ""}>
      <${tag} class="service-link"${editing ? "" : ` href="${escapeHtml(url)}"${target}`}>
        <div class="icon">${serviceIconHtml(service, service.index)}</div>
        <div class="service-text">
          <div class="service-name">${escapeHtml(service.name)}</div>
          ${description}
        </div>
        <span class="service-address">${escapeHtml(addressLabel(service, url))}</span>
        ${dots ? `<span class="status-dot" title="Checking…"></span>` : ""}
      </${tag}>
      ${docsUrl && service.app && !editing ? `<a class="service-docs" href="${escapeHtml(`${docsUrl}/apps/${encodeURIComponent(service.app)}/`)}" target="_blank" rel="noopener" title="${escapeHtml(service.name)} in the docs">docs</a>` : ""}
    </div>`;
}

/**
 * `url` wins; otherwise build one from port/path on the host the portal itself was opened with.
 * `url` may leave out the protocol ("nas.local:5000") or be a path on this host ("/grafana/").
 */
export function serviceUrl(service) {
  const protocol = service.protocol || location.protocol.replace(":", "");
  const url = String(service.url ?? "").trim();
  if (url) return url.startsWith("/") || /^[a-z][a-z0-9+.-]*:\/\//i.test(url) ? url : `${protocol}://${url}`;
  const host = service.host || location.hostname;
  const port = service.port ? `:${service.port}` : "";
  return `${protocol}://${host}${port}${service.path || "/"}`;
}

/** Short label on the right: ":8001/path" for port-based services, the host for full URLs. */
export function addressLabel(service, url) {
  if (service.port) {
    const path = service.path && service.path !== "/" ? service.path : "";
    return `:${service.port}${path}`;
  }
  try {
    const parsed = new URL(url, location.href);
    return parsed.host === location.host ? parsed.pathname : parsed.host;
  } catch {
    return "";
  }
}

/**
 * Best-effort online check. A `no-cors` request gives an opaque response we can't read,
 * but it resolves if *anything* answers and rejects if the connection is refused.
 */
function checkReachability(container) {
  for (const link of container.querySelectorAll("a.service-link")) {
    const dot = $(".status-dot", link);
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), STATUS_TIMEOUT_MS);

    fetch(link.href, { mode: "no-cors", cache: "no-store", signal: abort.signal })
      .then(() => setStatus(dot, "up", "Reachable"))
      .catch(() => setStatus(dot, "down", "Not reachable"))
      .finally(() => clearTimeout(timer));
  }
}

function setStatus(dot, state, label) {
  dot.className = `status-dot ${state}`;
  dot.title = label;
}
