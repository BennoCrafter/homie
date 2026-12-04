/**
 * /admin: one section at a time, picked by the URL hash (#apps, #app/<name>, #health, #history,
 * #settings). Apps, health and history come from updates.js; this file adds the routing and the
 * dashboard settings. Services are edited on the dashboard itself (/?edit).
 */
import { fetchConfigText, saveConfig } from "./config.js";
import { pickIcon } from "./iconpicker.js";
import { installIconFallback, serviceIconHtml } from "./icons.js";
import { installUpdates, renderDetail, setServices } from "./updates.js";
import { $ } from "./util.js";

const RELOAD_INTERVAL_MS = 15_000;
const PAGE_FIELDS = ["title", "subtitle", "titleImage", "titleImageSize"];

let lastConfigText = "";

function route() {
  const [section, app] = (location.hash.slice(1) || "apps").split("/");
  const shown = document.querySelector(`.admin-main > [data-section="${section}"]`) ? section : "apps";
  for (const element of document.querySelectorAll(".admin-main > [data-section]")) element.hidden = element.dataset.section !== shown;
  for (const link of document.querySelectorAll(".side-nav a")) {
    link.classList.toggle("active", link.dataset.section === (shown === "app" ? "apps" : shown));
  }
  if (shown === "app") renderDetail(decodeURIComponent(app || ""));
  if (shown === "settings") fillSettings();
  window.scrollTo(0, 0);
}

/** Services from config.json, for app icons and the "on the dashboard" list. */
async function loadConfig() {
  try {
    const text = await fetchConfigText();
    if (text === lastConfigText) return;
    lastConfigText = text;
    setServices(JSON.parse(text).services || []);
  } catch (error) {
    console.warn("Could not load config.json:", error);
  }
}

// ---- Settings ----

async function fillSettings() {
  const config = JSON.parse(await fetchConfigText());
  const form = $("#page-form");
  for (const field of PAGE_FIELDS) form.elements[field].value = config[field] ?? "";
  form.elements.statusCheck.checked = config.statusCheck !== false;
  $("#settings-saved").textContent = "";
  previewTitleImage();
}

function previewTitleImage() {
  const form = $("#page-form");
  $("#title-image-preview").innerHTML = serviceIconHtml({ icon: form.elements.titleImage.value.trim() || "lucide:image", name: form.elements.title.value });
}

async function saveSettings() {
  const form = $("#page-form");
  // Read the file again right before saving, so services edited meanwhile are kept
  const config = JSON.parse(await fetchConfigText());
  for (const field of PAGE_FIELDS) {
    const value = form.elements[field].value.trim();
    if (!value) delete config[field];
    else config[field] = field === "titleImageSize" && /^\d+$/.test(value) ? Number(value) : value;
  }
  if (form.elements.statusCheck.checked) delete config.statusCheck;
  else config.statusCheck = false;
  try {
    await saveConfig(config);
    $("#settings-saved").textContent = "Saved.";
  } catch (error) {
    $("#settings-saved").textContent = `Could not save: ${error.message}`;
  }
}

$("#page-form").addEventListener("submit", (event) => {
  event.preventDefault();
  saveSettings();
});
$("#page-form").addEventListener("input", () => {
  $("#settings-saved").textContent = "";
  previewTitleImage();
});
$("#browse-title-image").addEventListener("click", async () => {
  const form = $("#page-form");
  const icon = await pickIcon(form.elements.titleImage.value || form.elements.title.value);
  if (icon === null) return;
  form.elements.titleImage.value = icon;
  previewTitleImage();
});

installIconFallback();
window.addEventListener("hashchange", route);
await loadConfig();
installUpdates();
route();
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) loadConfig();
});
setInterval(() => {
  if (!document.hidden) loadConfig();
}, RELOAD_INTERVAL_MS);
