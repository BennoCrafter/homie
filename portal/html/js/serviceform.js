/**
 * Service editor dialog (add, edit, delete one service in config.services), used by the dashboard's
 * edit mode and an app's page in /admin. editService() resolves with true once config.json was saved.
 */
import { saveConfig } from "./config.js";
import { ask } from "./confirm.js";
import { pickIcon } from "./iconpicker.js";
import { lucideGlyph, serviceIconHtml } from "./icons.js";
import { enhanceSelect } from "./menu.js";
import { groupServices, serviceUrl } from "./portal.js";
import { $, escapeHtml } from "./util.js";

// Optional fields that are dropped from config.json when left empty (host and protocol, only set by
// hand in config.json, are kept as they are)
const TEXT_FIELDS = ["desc", "group", "url", "icon", "app", "service", "path"];

const dialog = document.createElement("dialog");
dialog.className = "service-dialog";
dialog.innerHTML = `
  <form method="dialog">
    <div class="dialog-title">
      <span class="icon icon-preview"></span>
      <h2></h2>
    </div>
    <div class="form-grid">
      <label>Name <input name="name" required></label>
      <label>Group <input name="group" list="group-names" placeholder="none"></label>
      <label class="wide">Description <input name="desc" placeholder="optional"></label>

      <fieldset class="wide address">
        <legend>Address</legend>
        <div class="segmented" role="group" aria-label="Address type">
          <button type="button" data-mode="port" aria-pressed="true">Port on this server</button>
          <button type="button" data-mode="url" aria-pressed="false">Other address (URL)</button>
        </div>
        <div class="mode-port form-grid">
          <label>Port <input name="port" type="number" min="1" max="65535" placeholder="8080"></label>
          <label>Path <input name="path" placeholder="/"></label>
        </div>
        <div class="mode-url">
          <label>URL <input name="url" placeholder="https://cloud.example.com, nas.local:5000 or /grafana/"></label>
        </div>
        <p class="muted address-preview"></p>
      </fieldset>

      <label class="wide">Icon
        <span class="icon-input">
          <input name="icon" placeholder="empty = app logo or the service's favicon">
          <button type="button" data-browse>Browse…</button>
        </span>
      </label>
      <label>App <select name="app"><option value="">none</option></select>
        <span class="muted">links it to its updates in Admin</span></label>
      <label class="service-field">Service <select name="service"><option value="">whole app</option></select>
        <span class="muted">the container it opens, for a service with its own card</span></label>
      <div class="checks-col">
        <label class="check"><input type="checkbox" name="newTab"> Open in new tab</label>
        <label class="check"><input type="checkbox" name="hidden"> Hidden <span class="muted">· only shown while editing</span></label>
      </div>
    </div>
    <p class="message error" hidden></p>
    <div class="dialog-actions">
      <button type="button" class="danger" data-delete>Delete</button>
      <span class="spacer"></span>
      <button value="cancel" formnovalidate>Cancel</button>
      <button value="save" class="primary">Save</button>
    </div>
  </form>
  <datalist id="group-names"></datalist>`;
document.body.append(dialog);

const form = $("form", dialog);
let current = null; // { config, index, done }
let appServices = {}; // app -> its compose services, from updates.json
enhanceSelect(form.elements.app, {
  icon: (app) => {
    const service = current?.config.services.find((s) => s.app === app);
    return `<span class="icon">${app ? serviceIconHtml(service || { name: app, icon: "lucide:box" }) : lucideGlyph("circle-off")}</span>`;
  },
});
enhanceSelect(form.elements.service, { icon: (name) => `<span class="icon">${lucideGlyph(name ? "container" : "layers")}</span>` });

/** `defaults` prefill a new service (index null), e.g. { name, app } from an app's page in /admin. */
export function editService(config, index, defaults = {}) {
  const service = index === null ? defaults : config.services[index];
  form.reset();
  for (const field of [...TEXT_FIELDS, "name", "port"]) form.elements[field].value = service[field] ?? "";
  form.elements.newTab.checked = !!service.newTab;
  form.elements.hidden.checked = !!service.hidden;
  setMode(service.url ? "url" : "port");
  $("h2", dialog).textContent = index !== null ? `Edit ${service.name}` : service.app ? `Add ${service.name} to the dashboard` : "Add service";
  $("[data-delete]", dialog).hidden = index === null;
  $(".message", dialog).hidden = true;
  $("#group-names").innerHTML = [...new Set(config.services.map((s) => s.group).filter(Boolean))]
    .map((group) => `<option value="${escapeHtml(group)}">`)
    .join("");
  loadApps(service.app, service.service);
  preview();
  dialog.showModal();
  return new Promise((done) => (current = { config, index, done }));
}

/** App folders homie reports, for the App select ("app/svc" units are services of "app"). */
async function loadApps(selected = "", service = "") {
  appServices = {};
  try {
    const status = (await (await fetch("api/updates", { cache: "no-store" })).json()).status;
    for (const [unit, info] of Object.entries(status)) {
      const app = unit.split("/")[0];
      appServices[app] = [...(appServices[app] || []), ...(info.services || []).map((s) => s.service)];
    }
  } catch {}
  const apps = [...new Set([...Object.keys(appServices), selected].filter(Boolean))].sort();
  form.elements.app.innerHTML = `<option value="">none</option>` + apps.map((app) => `<option>${escapeHtml(app)}</option>`).join("");
  form.elements.app.value = selected;
  loadServices(service);
}

/** The app's services, for the Service select; hidden for an app with just one. */
function loadServices(selected = "") {
  const names = [...new Set([...(appServices[form.elements.app.value] || []), selected].filter(Boolean))];
  form.elements.service.innerHTML = `<option value="">whole app</option>` + names.map((name) => `<option>${escapeHtml(name)}</option>`).join("");
  form.elements.service.value = selected;
  $(".service-field", dialog).hidden = names.length < 2;
}

function setMode(mode) {
  dialog.dataset.mode = mode;
  for (const button of dialog.querySelectorAll("[data-mode]")) button.setAttribute("aria-pressed", String(button.dataset.mode === mode));
  preview();
}

/** The service as the form currently describes it. */
function formService() {
  const service = current && current.index !== null ? { ...current.config.services[current.index] } : {};
  service.name = form.elements.name.value.trim();
  for (const field of TEXT_FIELDS) setOptional(service, field, form.elements[field].value.trim());
  setOptional(service, "port", form.elements.port.value ? Number(form.elements.port.value) : "");
  // Only one kind of address is kept
  if (dialog.dataset.mode === "url") ["port", "path"].forEach((key) => delete service[key]);
  else delete service.url;
  setOptional(service, "newTab", form.elements.newTab.checked);
  setOptional(service, "hidden", form.elements.hidden.checked);
  return service;
}

function preview() {
  const service = formService();
  $(".icon-preview", dialog).innerHTML = serviceIconHtml(service, current?.index ?? undefined);
  const hasAddress = service.url || service.port;
  $(".address-preview", dialog).innerHTML = hasAddress
    ? `Opens <span class="mono">${escapeHtml(serviceUrl(service))}</span>`
    : dialog.dataset.mode === "url" ? "Enter an address." : "Enter the port the app publishes.";
}

function setOptional(object, key, value) {
  if (value === "" || value === undefined || value === null || value === false) delete object[key];
  else object[key] = value;
}

async function store(services) {
  const { config } = current;
  const before = config.services;
  // Keep services stored in the order they're shown (grouped), so positions map 1:1 to the array
  config.services = groupServices(services).flatMap((group) => group.items);
  try {
    await saveConfig(config);
    current.done(true); // a promise settles once: the close event's done(false) is then ignored
    dialog.close();
  } catch (error) {
    config.services = before;
    $(".message", dialog).textContent = `Could not save: ${error.message}`;
    $(".message", dialog).hidden = false;
  }
}

form.addEventListener("submit", (event) => {
  if (event.submitter?.value !== "save") return;
  event.preventDefault(); // keep the dialog open until the save went through
  const { config, index } = current;
  const service = formService();
  const services = config.services.slice();
  if (index === null) {
    // New services go to the end of their group (or the end of the list)
    const lastInGroup = services.findLastIndex((s) => (s.group || "") === (service.group || ""));
    services.splice(lastInGroup === -1 ? services.length : lastInGroup + 1, 0, service);
  } else {
    services[index] = service;
  }
  store(services);
});

dialog.addEventListener("close", () => current?.done(false)); // after a save, done() already ran
dialog.addEventListener("input", preview);
form.elements.app.addEventListener("change", () => loadServices());
dialog.addEventListener("click", async ({ target }) => {
  const mode = target.closest("button[data-mode]")?.dataset.mode; // the dialog itself carries data-mode too
  if (mode) {
    setMode(mode);
    form.elements[mode].focus();
  }
  if (target.closest("[data-browse]")) {
    const icon = await pickIcon(form.elements.icon.value || form.elements.name.value);
    if (icon !== null) form.elements.icon.value = icon;
    preview();
  }
  if (target.closest("[data-delete]")) {
    const { config, index } = current;
    const name = config.services[index].name;
    if (!(await ask({ title: `Delete ${name}?`, message: "It's removed from the dashboard. The app itself keeps running.", confirm: "Delete", danger: true }))) return;
    store(config.services.filter((_, i) => i !== index));
  }
});
