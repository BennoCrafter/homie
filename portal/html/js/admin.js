/**
 * /admin: one section at a time, picked by the URL hash (#apps, #app/<name>, #health, #history,
 * #chat/<id>, #server, #settings). Apps, health and history come from updates.js; this file adds the routing, the
 * dashboard settings and editing an app's dashboard services from its page (also possible on /?edit).
 */
import { showChat } from "./chat.js";
import { fetchConfigText, saveConfig } from "./config.js";
import { pickIcon } from "./iconpicker.js";
import { installIconFallback, lucideGlyph, serviceIconHtml } from "./icons.js";
import { applyCachedTheme, applyTheme } from "./theme.js";
import { installThemeEditor } from "./themeeditor.js";
import { installUpdates, renderDetail, setServices } from "./updates.js";
import { editService } from "./serviceform.js";
import { showStats } from "./stats.js";
import { $, escapeHtml } from "./util.js";

const RELOAD_INTERVAL_MS = 15_000;

let lastConfigText = "";

function route() {
  const [section, app] = (location.hash.slice(1) || "apps").split("/");
  const shown = document.querySelector(`.admin-main > [data-section="${section}"]`) ? section : "apps";
  for (const element of document.querySelectorAll(".admin-main > [data-section]")) element.hidden = element.dataset.section !== shown;
  for (const link of document.querySelectorAll(".side-nav a")) {
    link.classList.toggle("active", link.dataset.section === (shown === "app" ? "apps" : shown));
  }
  if (shown === "app") renderDetail(decodeURIComponent(app || ""));
  if (shown === "chat") showChat(app || "");
  if (shown === "server") showStats();
  if (shown === "settings") fillSettings();
  if (shown === "appearance") showAppearance();
  window.scrollTo(0, 0);
}

/** Services from config.json, for app icons and the "on the dashboard" list. */
async function loadConfig() {
  try {
    const text = await fetchConfigText();
    if (text === lastConfigText) return;
    lastConfigText = text;
    const config = JSON.parse(text);
    // Changed in another tab: show that theme, unless a change made here is still waiting to be saved
    if (themeEditor && !themeTimer) {
      appearance = { theme: config.theme, customThemes: config.customThemes };
      themeEditor.reload();
    }
    setServices(config.services || []);
    applyTheme(config.theme, { full: false });
    // Same logo and title as the dashboard's header
    $("#brand-title").textContent = config.title || "homie";
    if (config.titleImage) $("#brand-image").innerHTML = serviceIconHtml({ icon: config.titleImage, name: config.title || "" });
  } catch (error) {
    console.warn("Could not load config.json:", error);
  }
}

// ---- Settings ----

/**
 * Dashboard settings, one entry per top-level key of config.json. type: text (default), bool, icon
 * (text + picker), size (a number means pixels). A key left empty, or a bool at its default, is dropped.
 */
const SETTINGS = [
  { key: "title", label: "Title", help: "At the top of the dashboard and in the browser tab.", placeholder: "Portal" },
  { key: "subtitle", label: "Subtitle", help: "A line under the title.", placeholder: "optional" },
  { key: "titleImage", label: "Logo", help: "Next to the title: an image URL, a file like data/logo.png, or an icon.", type: "icon" },
  { key: "titleImageSize", label: "Logo height", help: "Pixels (40) or any CSS length (3rem).", placeholder: "40", type: "size" },
  { key: "statusCheck", label: "Status dots", help: "Show on each tile whether the service answers.", type: "bool", default: true },
];
const SAVE_DELAY_MS = 600;

let saveTimer = null;

async function fillSettings() {
  const config = JSON.parse(await fetchConfigText());
  $("#settings").innerHTML = SETTINGS.map((setting) => {
    const value = config[setting.key] ?? setting.default ?? "";
    const id = `setting-${setting.key}`;
    const input =
      setting.type === "bool"
        ? `<label class="switch"><input type="checkbox" id="${id}" data-key="${setting.key}" ${value ? "checked" : ""}><span></span></label>`
        : `<input id="${id}" data-key="${setting.key}" value="${escapeHtml(value)}" placeholder="${escapeHtml(setting.placeholder || "")}" autocomplete="off">`;
    const control =
      setting.type === "icon"
        ? `<span class="icon-input"><span class="icon" data-preview="${setting.key}"></span>${input}<button type="button" data-browse="${setting.key}">Browse…</button></span>`
        : input;
    return `
      <div class="field">
        <label for="${id}"><span class="field-name">${escapeHtml(setting.label)}</span><span class="muted">${escapeHtml(setting.help || "")}</span></label>
        <div class="field-control${setting.type === "size" ? " short" : ""}">${control}</div>
      </div>`;
  }).join("");
  $("#settings-saved").textContent = "";
  previewIcons();
}

function previewIcons() {
  for (const box of document.querySelectorAll("#settings [data-preview]")) {
    const value = $(`#setting-${box.dataset.preview}`).value.trim();
    box.innerHTML = serviceIconHtml({ icon: value || "lucide:image", name: $("#setting-title")?.value || "" });
  }
}

function settingValue(setting) {
  const input = $(`#setting-${setting.key}`);
  if (setting.type === "bool") return input.checked;
  const value = input.value.trim();
  return setting.type === "size" && /^\d+$/.test(value) ? Number(value) : value;
}

async function saveSettings() {
  clearTimeout(saveTimer);
  $("#settings-saved").textContent = "Saving…";
  try {
    // Read the file again right before saving, so services edited meanwhile are kept
    const config = JSON.parse(await fetchConfigText());
    for (const setting of SETTINGS) {
      const value = settingValue(setting);
      if (value === "" || value === (setting.default ?? "")) delete config[setting.key];
      else config[setting.key] = value;
    }
    await saveConfig(config);
    $("#settings-saved").textContent = "Saved";
  } catch (error) {
    $("#settings-saved").textContent = `Could not save: ${error.message}`;
  }
}

$("#settings").addEventListener("input", ({ target }) => {
  previewIcons();
  clearTimeout(saveTimer);
  // Checkboxes save at once, typing once it pauses
  if (target.type === "checkbox") saveSettings();
  else saveTimer = setTimeout(saveSettings, SAVE_DELAY_MS);
});
$("#settings").addEventListener("click", async ({ target }) => {
  const key = target.closest("[data-browse]")?.dataset.browse;
  if (!key) return;
  const input = $(`#setting-${key}`);
  const icon = await pickIcon(input.value || $("#setting-title")?.value || "");
  if (icon === null) return;
  input.value = icon;
  previewIcons();
  saveSettings();
});

// ---- Appearance ----

let themeEditor = null;
let themeTimer = null;
let appearance = {}; // { theme, customThemes } being edited

async function showAppearance() {
  const config = JSON.parse(await fetchConfigText());
  appearance = { theme: config.theme, customThemes: config.customThemes };
  const frame = $("#theme-preview");
  if (!frame.src) frame.src = "./";
  if (themeEditor) return themeEditor.reload();
  themeEditor = installThemeEditor($("#theme-editor"), {
    get: () => appearance,
    set: (changed, { now }) => {
      appearance = changed;
      applyTheme(changed.theme, { full: false });
      frame.contentWindow?.postMessage({ theme: changed.theme }, location.origin);
      clearTimeout(themeTimer);
      $("#appearance-saved").textContent = "";
      themeTimer = setTimeout(() => saveTheme(changed), now ? 0 : SAVE_DELAY_MS);
    },
  });
}

async function saveTheme({ theme, customThemes }) {
  $("#appearance-saved").textContent = "Saving…";
  try {
    // Read the file again right before saving, so services edited meanwhile are kept
    const config = JSON.parse(await fetchConfigText());
    config.theme = theme;
    config.customThemes = customThemes;
    if (!Object.keys(theme).length) delete config.theme;
    if (!customThemes.length) delete config.customThemes;
    await saveConfig(config);
    themeTimer = null;
    $("#appearance-saved").textContent = "Saved";
  } catch (error) {
    $("#appearance-saved").textContent = `Could not save: ${error.message}`;
  }
}

// ---- Services of an app, edited from its page ----

document.addEventListener("click", async ({ target }) => {
  const edit = target.closest("[data-edit-service]");
  const add = target.closest("[data-add-service]");
  if (!edit && !add) return;
  const config = JSON.parse(await fetchConfigText());
  const app = add?.dataset.addService;
  const saved = edit
    ? await editService(config, Number(edit.dataset.editService))
    : await editService(config, null, {
        name: add.dataset.service || app, app,
        ...(add.dataset.service && { service: add.dataset.service }),
        ...(add.dataset.port && { port: Number(add.dataset.port) }),
      });
  if (saved) await loadConfig();
});

$("#logout").addEventListener("click", async () => {
  await fetch("api/auth/logout", { method: "POST", headers: { "X-Portal": "1" } }).catch(() => null);
  location.reload();
});

$("#edit-dashboard").insertAdjacentHTML("afterbegin", lucideGlyph("pencil"));
applyCachedTheme({ full: false });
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
