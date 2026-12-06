/**
 * Dashboard edit mode (/?edit, opened from /admin): drag tiles to reorder them (the others make room
 * while dragging; dragging into another group moves the service there), drag a group's heading to move
 * the whole group, click a tile to edit it, "+ Add service" for a new one.
 * Every change is saved to config.json right away. "Theme" opens the theme controls in a side panel.
 */
import { ask } from "./confirm.js";
import { saveConfig } from "./config.js";
import { groupServices } from "./portal.js";
import { applyTheme } from "./theme.js";
import { installThemeEditor } from "./themeeditor.js";
import { editService } from "./serviceform.js";
import { $ } from "./util.js";

const SAVE_DELAY_MS = 600;

/** `state.config` is the loaded config; `reload()` re-reads and re-renders it. */
export function installEditMode(state, reload) {
  document.body.classList.add("editing");
  $(".toolbar").innerHTML = `
    <span class="muted">Drag tiles or group names to reorder · click to edit</span>
    <button type="button" class="small" data-theme>Theme</button>
    <button type="button" class="small" data-add>+ Add service</button>
    <a class="button primary" href="./">Done</a>`;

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

  let themeTimer = null;
  const panel = document.createElement("aside");
  panel.className = "theme-panel";
  panel.hidden = true;
  panel.innerHTML = `<div class="theme-panel-head"><h2>Theme</h2><span class="spacer"></span><button type="button" class="small" data-theme>Close</button></div><div class="theme-editor"></div>`;
  document.body.append(panel);
  let themeEditor = null;
  const toggleTheme = () => {
    panel.hidden = !panel.hidden;
    document.body.classList.toggle("theming", !panel.hidden);
    if (panel.hidden) return;
    if (themeEditor) return themeEditor.reload();
    themeEditor = installThemeEditor($(".theme-editor", panel), {
      get: () => ({ theme: state.config.theme, customThemes: state.config.customThemes }),
      set: ({ theme, customThemes }, { now }) => {
        state.config.theme = theme;
        state.config.customThemes = customThemes;
        if (!Object.keys(theme).length) delete state.config.theme;
        if (!customThemes.length) delete state.config.customThemes;
        applyTheme(theme);
        clearTimeout(themeTimer);
        themeTimer = setTimeout(async () => {
          await save();
          themeTimer = null;
        }, now ? 0 : SAVE_DELAY_MS);
      },
    });
  };

  // config.json changed in another tab: show its theme, unless a change made here waits to be saved
  document.addEventListener("configchange", () => {
    if (themeEditor && !themeTimer) themeEditor.reload();
  });

  document.addEventListener("click", async ({ target }) => {
    if (target.closest("[data-theme]")) return toggleTheme();
    const tile = target.closest("#services .service");
    const add = target.closest("[data-add]");
    if (!tile && !add) return;
    if (await editService(normalized(), add ? null : Number(tile.dataset.index))) reload(true);
  });

  // Dragging moves the tile in the page as the pointer goes, the others slide aside; the order is
  // saved on drop, and a cancelled drag (Esc, dropped outside) re-renders the saved one
  let dragged = null;
  let dropped = false;

  services.addEventListener("dragstart", ({ target, dataTransfer }) => {
    normalized();
    dragged = target.closest(".service") || target.closest(".group"); // a tile, or a group by its heading
    dropped = false;
    dataTransfer.effectAllowed = "move";
    // After the browser took its picture of the tile, it turns into the empty slot it will land in
    setTimeout(() => dragged?.classList.add("dragging"));
  });

  services.addEventListener("dragover", (event) => {
    if (!dragged) return;
    event.preventDefault();
    if (dragged.matches(".group")) {
      // Above or below the group under the pointer, by its upper or lower half
      const group = event.target.closest(".group");
      if (!group || group === dragged) return;
      const { top, height } = group.getBoundingClientRect();
      const next = event.clientY < top + height / 2 ? group : group.nextElementSibling;
      if (next !== dragged && dragged.nextElementSibling !== next) slide(() => services.insertBefore(dragged, next));
      return;
    }
    const tile = event.target.closest(".service");
    const list = event.target.closest(".service-list");
    if (tile === dragged || (tile && tile.getAnimations().length)) return; // a sliding tile's box is still moving
    if (tile) {
      // Grid: left or right half of the tile; list: top or bottom half
      const { left, top, width, height } = tile.getBoundingClientRect();
      const before = document.body.dataset.view === "grid" ? event.clientX < left + width / 2 : event.clientY < top + height / 2;
      const next = before ? tile : tile.nextElementSibling;
      if (next !== dragged && dragged.nextElementSibling !== next) slide(() => tile.parentElement.insertBefore(dragged, next));
    } else if (list && !list.contains(dragged)) {
      slide(() => list.append(dragged)); // empty space in another group
    }
  });

  services.addEventListener("drop", (event) => {
    if (!dragged) return;
    event.preventDefault();
    dropped = true;
    // The page order is the new order; each tile takes the group it ended up in
    const list = state.config.services;
    state.config.services = [...services.querySelectorAll(".group")].flatMap((group) =>
      [...group.querySelectorAll(".service")].map((tile) => {
        const service = list[tile.dataset.index];
        if (group.dataset.group) service.group = group.dataset.group;
        else delete service.group;
        return service;
      }),
    );
    save();
  });

  services.addEventListener("dragend", () => {
    dragged?.classList.remove("dragging");
    dragged = null;
    if (!dropped) reload(true);
  });
}

/** Run `move` (which changes the DOM) and animate the tiles from their old places to the new ones. */
function slide(move) {
  const tiles = [...document.querySelectorAll("#services .service")];
  const before = new Map(tiles.map((tile) => [tile, tile.getBoundingClientRect()]));
  move();
  for (const tile of tiles) {
    const from = before.get(tile);
    const to = tile.getBoundingClientRect();
    const dx = from.left - to.left;
    const dy = from.top - to.top;
    if (dx || dy) tile.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], { duration: 160, easing: "ease-out" });
  }
}
