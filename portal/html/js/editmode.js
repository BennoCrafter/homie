/**
 * Dashboard edit mode (/?edit, opened from /admin): drag tiles to reorder them (dropping onto a tile in
 * another group moves the service there), click a tile to edit it, "+ Add service" for a new one.
 * Every change is saved to config.json right away.
 */
import { ask } from "./confirm.js";
import { saveConfig } from "./config.js";
import { groupServices } from "./portal.js";
import { editService } from "./serviceform.js";
import { $ } from "./util.js";

/** `state.config` is the loaded config; `reload()` re-reads and re-renders it. */
export function installEditMode(state, reload) {
  document.body.classList.add("editing");
  $(".toolbar").innerHTML = `
    <span class="muted">Drag to reorder · click to edit</span>
    <button type="button" class="small" data-add>+ Add service</button>
    <a class="button primary" href="./">Done</a>`;

  let dragIndex = null;
  const services = $("#services");

  // Positions in the DOM must match config.services, so keep it in the grouped order it's shown in
  const normalized = () => {
    state.config.services = groupServices(state.config.services || []).flatMap((group) => group.items);
    return state.config;
  };

  const save = async () => {
    try {
      await saveConfig(state.config);
    } catch (error) {
      await ask({ title: "Could not save", message: error.message });
    }
    reload(true);
  };

  document.addEventListener("click", async ({ target }) => {
    const tile = target.closest("#services .service");
    const add = target.closest("[data-add]");
    if (!tile && !add) return;
    if (await editService(normalized(), add ? null : Number(tile.dataset.index))) reload(true);
  });

  services.addEventListener("dragstart", ({ target, dataTransfer }) => {
    normalized();
    dragIndex = Number(target.dataset.index);
    dataTransfer.effectAllowed = "move";
    target.classList.add("dragging");
  });

  services.addEventListener("dragover", (event) => {
    const tile = event.target.closest(".service");
    if (!tile || dragIndex === null) return;
    event.preventDefault();
    for (const other of services.querySelectorAll(".drop-before, .drop-after")) other.classList.remove("drop-before", "drop-after");
    // Grid: left or right half of the tile; list: top or bottom half
    const { left, top, width, height } = tile.getBoundingClientRect();
    const before = document.body.dataset.view === "grid" ? event.clientX < left + width / 2 : event.clientY < top + height / 2;
    tile.classList.add(before ? "drop-before" : "drop-after");
  });

  services.addEventListener("drop", (event) => {
    const tile = event.target.closest(".service");
    if (!tile || dragIndex === null) return;
    event.preventDefault();
    const target = Number(tile.dataset.index);
    // Index in the array once the dragged service has been taken out
    let to = target + (tile.classList.contains("drop-after") ? 1 : 0);
    if (dragIndex < to) to -= 1;
    const list = state.config.services;
    const neighbour = list[target];
    const [service] = list.splice(dragIndex, 1);
    if (neighbour.group) service.group = neighbour.group;
    else delete service.group;
    list.splice(to, 0, service);
    save();
  });

  services.addEventListener("dragend", () => {
    dragIndex = null;
    for (const el of services.querySelectorAll(".dragging, .drop-before, .drop-after")) el.classList.remove("dragging", "drop-before", "drop-after");
  });
}
