/**
 * Service icons. The `icon` field of a service can be:
 *   "paperless-ngx"   app logo from dashboard-icons (https://dashboardicons.com)
 *   "lucide:server"   generic icon from Lucide (https://lucide.dev/icons)
 *   "📄"              emoji / any short text
 *   "https://…"       image URL (also "/…", "./…", "data:…", or a file name like "logo.png")
 *   (empty)           a dashboard-icons logo matching the service name, else the service's own
 *                     favicon (fetched by the portal server, needs the service's index in config.services)
 * If an image fails to load, the first letter of the service name is shown instead.
 */
import { escapeHtml, slugify } from "./util.js";

const DASHBOARD_ICONS = "https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons";
const LUCIDE = "https://cdn.jsdelivr.net/npm/lucide-static@latest";

const LUCIDE_PREFIX = "lucide:";
const IMAGE_URL = /^(https?:|\/|\.\/|data:)/;
const IMAGE_FILE = /\.(png|jpe?g|gif|svg|webp|avif|ico)$/i;
const PLAIN_NAME = /^[\w .-]+$/;

export function lucideUrl(name) {
  return `${LUCIDE}/icons/${slugify(name)}.svg`;
}

/** Lucide icon rendered as a CSS mask, so it inherits the text color. */
export function lucideGlyph(name) {
  return `<span class="glyph" style="--src: url('${lucideUrl(name)}')"></span>`;
}

/** Inner HTML for a service's `.icon` box; `index` is its position in config.services, for the favicon fallback. */
export function serviceIconHtml(service, index) {
  const icon = String(service.icon ?? "").trim();
  const fallbackLetter = escapeHtml((service.name || "?").trim().charAt(0).toUpperCase() || "?");

  if (icon.startsWith(LUCIDE_PREFIX)) {
    return lucideGlyph(icon.slice(LUCIDE_PREFIX.length));
  }
  if (IMAGE_URL.test(icon) || IMAGE_FILE.test(icon)) {
    return imageTag(icon, { fallbackLetter });
  }
  if (icon && !PLAIN_NAME.test(icon)) {
    return escapeHtml(icon); // emoji or other text
  }

  const slug = slugify(icon || service.name);
  if (!slug) return fallbackLetter;

  // Most dashboard-icons exist as SVG, some only as PNG — try both, then the service's favicon.
  // The name in the favicon URL only busts the browser cache when services are reordered.
  const retry = [`${DASHBOARD_ICONS}/png/${slug}.png`];
  if (!icon && index !== undefined) retry.push(`api/favicon?i=${index}&n=${encodeURIComponent(slug)}`);
  return imageTag(`${DASHBOARD_ICONS}/svg/${slug}.svg`, { retry, fallbackLetter });
}

/** Image URL for a logo name from dashboard-icons, for the icon picker. */
export function logoUrl(name) {
  return `${DASHBOARD_ICONS}/png/${name}.png`;
}

export const ICON_LISTS = {
  logos: `${DASHBOARD_ICONS}/tree.json`,
  lucide: `${LUCIDE}/tags.json`,
};

function imageTag(src, { retry = [], fallbackLetter }) {
  const urls = retry.length ? ` data-retry="${escapeHtml(retry.join(" "))}"` : "";
  return `<img class="service-icon" src="${escapeHtml(src)}" alt=""${urls} data-fallback="${fallbackLetter}">`;
}

/**
 * Handle broken icon images anywhere on the page: try the retry URLs in turn,
 * then replace the image with the fallback letter. Image errors don't bubble,
 * hence the capture listener.
 */
export function installIconFallback() {
  document.addEventListener(
    "error",
    ({ target }) => {
      if (!(target instanceof HTMLImageElement) || !target.classList.contains("service-icon")) return;
      const [next, ...rest] = (target.dataset.retry || "").split(" ").filter(Boolean);
      if (next) {
        target.dataset.retry = rest.join(" ");
        target.src = next;
      } else {
        target.replaceWith(target.dataset.fallback || "?");
      }
    },
    true,
  );
}
