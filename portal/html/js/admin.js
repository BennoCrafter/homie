/**
 * /admin: service editor (add, edit, delete, drag to reorder) on top of config.json,
 * plus the updates dashboard from updates.js. Every change is saved right away.
 */
import { fetchConfigText } from "./config.js";
import { installIconFallback, serviceIconHtml } from "./icons.js";
import { pickIcon } from "./iconpicker.js";
import { addressLabel, groupServices, serviceUrl } from "./portal.js";
import { installUpdates, knownApps } from "./updates.js";
import { $, escapeHtml } from "./util.js";

const RELOAD_INTERVAL_MS = 15_000;
// Optional fields that are dropped from config.json when left empty
const TEXT_FIELDS = ["desc", "group", "url", "icon", "app", "host", "protocol", "path"];

let config = null;
let lastConfigText = "";
let dragIndex = null;

async function reload() {
  if (document.querySelector("dialog[open]")) return; // don't swap data under an open form
  try {
    const text = await fetchConfigText();
    if (text === lastConfigText) return;
    config = JSON.parse(text);
    lastConfigText = text;
    // Store services in the order they're shown (grouped), so dragging maps 1:1 to the array
    config.services = groupServices(config.services || []).flatMap((group) => group.items);
    render();
  } catch (error) {
    if (!config) $("#editor").innerHTML = `<p class="message error">${escapeHtml(error.message)}</p>`;
  }
}

async function save() {
  const text = JSON.stringify(config, null, 2);
  const response = await fetch("api/config", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Portal": "1" },
    body: text,
  });
  if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || `HTTP ${response.status}`);
  lastConfigText = ""; // next reload picks up the file as written
  render();
}

function render() {
  let index = 0;
  const groups = groupServices(config.services);
  $("#editor").innerHTML = groups.length
    ? groups
        .map(
          ({ name, items }) => `
      <section class="group">
        <h3 class="group-title">${escapeHtml(name || "No group")}</h3>
        <ul class="edit-list">${items.map((service) => rowHtml(service, index++)).join("")}</ul>
      </section>`,
        )
        .join("")
    : `<p class="message">No services yet.</p>`;
  $("#group-names").innerHTML = groups.filter((g) => g.name).map((g) => `<option value="${escapeHtml(g.name)}">`).join("");
}

function rowHtml(service, index) {
  const tags = [service.app && `app: ${service.app}`, service.hidden && "hidden"].filter(Boolean);
  return `
    <li class="edit-row${service.hidden ? " is-hidden" : ""}" draggable="true" data-index="${index}">
      <span class="drag-handle" aria-hidden="true">⠿</span>
      <div class="icon">${serviceIconHtml(service, index)}</div>
      <div class="service-text">
        <div class="service-name">${escapeHtml(service.name)}</div>
        <div class="service-desc">${escapeHtml(addressLabel(service, serviceUrl(service)))}${tags.map((t) => ` · ${escapeHtml(t)}`).join("")}</div>
      </div>
      <button type="button" class="small" data-move="-1" aria-label="Move ${escapeHtml(service.name)} up" ${index === 0 ? "disabled" : ""}>↑</button>
      <button type="button" class="small" data-move="1" aria-label="Move ${escapeHtml(service.name)} down" ${index === config.services.length - 1 ? "disabled" : ""}>↓</button>
      <button type="button" class="small" data-edit>Edit</button>
    </li>`;
}

/** Move a service to position `to`; it joins the group of the service it lands next to. */
function move(from, to) {
  if (from === to || to < 0 || to >= config.services.length) return;
  const neighbour = config.services[to];
  const [service] = config.services.splice(from, 1);
  setOptional(service, "group", neighbour.group);
  config.services.splice(to, 0, service);
  save().catch(showSaveError);
}

function setOptional(object, key, value) {
  if (value === "" || value === undefined || value === null || value === false) delete object[key];
  else object[key] = value;
}

function showSaveError(error) {
  alert(`Could not save: ${error.message}`);
  lastConfigText = "";
  reload();
}

// ---- Service dialog ----

let editingIndex = null;

function openServiceDialog(index) {
  editingIndex = index;
  const service = index === null ? {} : config.services[index];
  const form = $("#service-form");
  form.reset();
  for (const field of [...TEXT_FIELDS, "name", "port"]) form.elements[field].value = service[field] ?? "";
  form.elements.newTab.checked = !!service.newTab;
  form.elements.hidden.checked = !!service.hidden;
  const apps = [...new Set([...knownApps(), service.app].filter(Boolean))].sort();
  $("#app-select").innerHTML =
    `<option value="">— none —</option>` + apps.map((app) => `<option>${escapeHtml(app)}</option>`).join("");
  form.elements.app.value = service.app ?? "";
  $("#service-dialog-title").textContent = index === null ? "Add service" : `Edit ${service.name}`;
  $("#delete-service").hidden = index === null;
  $("#service-error").hidden = true;
  updateIconPreview();
  $("#service-dialog").showModal();
}

function updateIconPreview() {
  const form = $("#service-form");
  $("#icon-preview").innerHTML = serviceIconHtml({ icon: form.elements.icon.value, name: form.elements.name.value });
}

async function saveService() {
  const form = $("#service-form");
  const service = editingIndex === null ? {} : { ...config.services[editingIndex] };
  service.name = form.elements.name.value.trim();
  for (const field of TEXT_FIELDS) setOptional(service, field, form.elements[field].value.trim());
  setOptional(service, "port", form.elements.port.value ? Number(form.elements.port.value) : "");
  setOptional(service, "newTab", form.elements.newTab.checked);
  setOptional(service, "hidden", form.elements.hidden.checked);

  const before = config.services.slice();
  if (editingIndex === null) {
    // New services go to the end of their group (or the end of the list)
    const lastInGroup = config.services.findLastIndex((s) => (s.group || "") === (service.group || ""));
    config.services.splice(lastInGroup === -1 ? config.services.length : lastInGroup + 1, 0, service);
  } else {
    config.services[editingIndex] = service;
  }
  config.services = groupServices(config.services).flatMap((group) => group.items);
  try {
    await save();
    $("#service-dialog").close();
  } catch (error) {
    config.services = before;
    $("#service-error").textContent = `Could not save: ${error.message}`;
    $("#service-error").hidden = false;
  }
}

// ---- Page settings dialog ----

function openPageDialog() {
  const form = $("#page-form");
  for (const field of ["title", "subtitle", "titleImage", "titleImageSize"]) form.elements[field].value = config[field] ?? "";
  form.elements.statusCheck.checked = config.statusCheck !== false;
  $("#page-dialog").showModal();
}

function savePage() {
  const form = $("#page-form");
  for (const field of ["title", "subtitle", "titleImage"]) setOptional(config, field, form.elements[field].value.trim());
  const size = form.elements.titleImageSize.value.trim();
  setOptional(config, "titleImageSize", /^\d+$/.test(size) ? Number(size) : size);
  if (form.elements.statusCheck.checked) delete config.statusCheck;
  else config.statusCheck = false;
  save().catch(showSaveError);
}

// ---- Events ----

$("#editor").addEventListener("click", ({ target }) => {
  const row = target.closest(".edit-row");
  if (!row) return;
  const index = Number(row.dataset.index);
  if (target.closest("[data-edit]")) openServiceDialog(index);
  const step = target.closest("[data-move]")?.dataset.move;
  if (step) move(index, index + Number(step));
});

$("#editor").addEventListener("dragstart", ({ target, dataTransfer }) => {
  dragIndex = Number(target.closest(".edit-row").dataset.index);
  dataTransfer.effectAllowed = "move";
  target.classList.add("dragging");
});

$("#editor").addEventListener("dragover", (event) => {
  const row = event.target.closest(".edit-row");
  if (!row || dragIndex === null) return;
  event.preventDefault();
  for (const other of document.querySelectorAll(".drop-before, .drop-after")) other.classList.remove("drop-before", "drop-after");
  const { top, height } = row.getBoundingClientRect();
  row.classList.add(event.clientY < top + height / 2 ? "drop-before" : "drop-after");
});

$("#editor").addEventListener("drop", (event) => {
  const row = event.target.closest(".edit-row");
  if (!row || dragIndex === null) return;
  event.preventDefault();
  const target = Number(row.dataset.index);
  const after = row.classList.contains("drop-after");
  // Index in the array once the dragged service has been taken out
  let to = target + (after ? 1 : 0);
  if (dragIndex < to) to -= 1;
  const neighbour = config.services[target];
  const [service] = config.services.splice(dragIndex, 1);
  setOptional(service, "group", neighbour.group);
  config.services.splice(to, 0, service);
  save().catch(showSaveError);
});

$("#editor").addEventListener("dragend", () => {
  dragIndex = null;
  for (const el of document.querySelectorAll(".dragging, .drop-before, .drop-after")) {
    el.classList.remove("dragging", "drop-before", "drop-after");
  }
});

$("#add-service").addEventListener("click", () => openServiceDialog(null));
$("#edit-page").addEventListener("click", openPageDialog);
$("#service-form").elements.icon.addEventListener("input", updateIconPreview);
$("#service-form").elements.name.addEventListener("input", updateIconPreview);
$("#browse-icons").addEventListener("click", async () => {
  const form = $("#service-form");
  const icon = await pickIcon(form.elements.icon.value || form.elements.name.value);
  if (icon === null) return;
  form.elements.icon.value = icon;
  updateIconPreview();
});

$("#service-form").addEventListener("submit", (event) => {
  if (event.submitter?.value !== "save") return;
  event.preventDefault(); // keep the dialog open until the save went through
  saveService();
});

$("#page-form").addEventListener("submit", (event) => {
  if (event.submitter?.value === "save") savePage();
});

$("#delete-service").addEventListener("click", () => {
  const service = config.services[editingIndex];
  if (!confirm(`Delete "${service.name}"?`)) return;
  config.services.splice(editingIndex, 1);
  $("#service-dialog").close();
  save().catch(showSaveError);
});

installIconFallback();
installUpdates();
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) reload();
});
setInterval(() => {
  if (!document.hidden) reload();
}, RELOAD_INTERVAL_MS);
reload();
