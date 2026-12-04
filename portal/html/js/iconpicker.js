/**
 * Icon picker: a searchable grid of dashboard-icons logos, Lucide glyphs and icons uploaded to the
 * portal (data/icons/), plus an upload button. pickIcon() resolves with the chosen `icon` value or null.
 */
import { ICON_LISTS, logoUrl, lucideGlyph } from "./icons.js";
import { $, escapeHtml, slugify } from "./util.js";

const SHOWN = 160; // more than this many matches: refine the search
const lists = {}; // tab -> [{ value, label, search, html }], loaded once

const dialog = document.createElement("dialog");
dialog.className = "icon-picker";
dialog.innerHTML = `
  <div class="picker-head">
    <input type="search" placeholder="Search icons" aria-label="Search icons">
    <div class="segmented" role="tablist">
      <button type="button" data-tab="logos" aria-pressed="true">App logos</button>
      <button type="button" data-tab="lucide" aria-pressed="false">Glyphs</button>
      <button type="button" data-tab="uploads" aria-pressed="false">Uploaded</button>
    </div>
  </div>
  <div class="picker-grid"></div>
  <p class="message error" hidden></p>
  <div class="dialog-actions">
    <label class="button">Upload image… <input type="file" accept="image/*" hidden></label>
    <span class="spacer"></span>
    <button type="button" data-close>Cancel</button>
  </div>`;
document.body.append(dialog);

let tab = "logos";
let resolve = () => {};

export function pickIcon(query = "") {
  $("input[type=search]", dialog).value = slugify(query);
  $(".message", dialog).hidden = true;
  dialog.showModal();
  show();
  return new Promise((done) => (resolve = done));
}

async function load(name) {
  if (lists[name]) return lists[name];
  if (name === "uploads") {
    const response = await fetch("api/icons", { cache: "no-store" });
    // Not cached: a new upload has to show up
    return (await response.json()).map((value) => item(value, value.split("/").pop(), `<img src="${escapeHtml(value)}" alt="">`));
  }
  const data = await (await fetch(ICON_LISTS[name])).json();
  if (name === "logos") {
    const names = [...new Set(data.png.map((file) => file.replace(/\.png$/, "")))];
    lists.logos = names.map((logo) => item(logo, logo, `<img src="${logoUrl(logo)}" alt="" loading="lazy">`));
  } else {
    lists.lucide = Object.entries(data).map(([glyph, tags]) => item(`lucide:${glyph}`, glyph, lucideGlyph(glyph), tags.join(" ")));
  }
  return lists[name];
}

function item(value, label, html, extra = "") {
  return { value, label, html, search: `${label} ${extra}`.toLowerCase() };
}

async function show() {
  for (const button of dialog.querySelectorAll("[data-tab]")) button.setAttribute("aria-pressed", String(button.dataset.tab === tab));
  const grid = $(".picker-grid", dialog);
  const shownTab = tab;
  let items;
  try {
    items = await load(tab);
  } catch (error) {
    grid.innerHTML = `<p class="message error">Could not load icons: ${escapeHtml(error.message)}</p>`;
    return;
  }
  if (shownTab !== tab) return; // switched tabs while loading
  const words = $("input[type=search]", dialog).value.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = items.filter((icon) => words.every((word) => icon.search.includes(word)));
  grid.innerHTML = matches.length
    ? matches
        .slice(0, SHOWN)
        .map((icon) => `<button type="button" class="picker-item" data-icon="${escapeHtml(icon.value)}" title="${escapeHtml(icon.value)}"><span class="icon">${icon.html}</span><span>${escapeHtml(icon.label)}</span></button>`)
        .join("") + (matches.length > SHOWN ? `<p class="muted picker-more">${matches.length - SHOWN} more, refine the search</p>` : "")
    : `<p class="message">${tab === "uploads" && !words.length ? "No uploaded icons yet." : "No icons match."}</p>`;
}

function finish(value) {
  dialog.close();
  resolve(value);
}

async function upload(file) {
  const dot = file.name.lastIndexOf(".");
  const name = `${slugify(file.name.slice(0, dot)) || "icon"}${file.name.slice(dot).toLowerCase()}`;
  const response = await fetch(`api/icon?name=${encodeURIComponent(name)}`, { method: "POST", headers: { "X-Portal": "1" }, body: file });
  const result = await response.json().catch(() => ({}));
  if (response.ok) return finish(result.icon);
  $(".message", dialog).textContent = `Upload failed: ${result.error || `HTTP ${response.status}`}`;
  $(".message", dialog).hidden = false;
}

dialog.addEventListener("click", ({ target }) => {
  const picked = target.closest("[data-icon]");
  if (picked) return finish(picked.dataset.icon);
  if (target.closest("[data-close]")) return finish(null);
  const tabButton = target.closest("[data-tab]");
  if (tabButton) {
    tab = tabButton.dataset.tab;
    show();
  }
});
dialog.addEventListener("cancel", () => resolve(null));
$("input[type=search]", dialog).addEventListener("input", show);
$("input[type=file]", dialog).addEventListener("change", ({ target }) => {
  if (target.files[0]) upload(target.files[0]);
  target.value = "";
});
