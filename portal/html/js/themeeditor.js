/**
 * Theme controls, used by Admin › Appearance and the Theme panel of the dashboard's edit mode.
 * `get()` returns { theme, customThemes } from the config; `set()` gets them back after every change
 * (the caller applies and saves; `{ now: true }` asks to save without waiting for more changes). Overrides equal to the preset's value are left out of the theme.
 *
 * Built-in presets stay as they are: the first change to one makes the user's own copy ("My Nord"),
 * named in `theme.name` and kept in customThemes; later changes update that copy.
 */
import { ask } from "./confirm.js";
import { pickIcon } from "./iconpicker.js";
import { BACKGROUNDS, CARD_STYLES, COLOR_KEYS, DENSITIES, FONTS, PRESETS, resolveTheme } from "./theme.js";
import { $, escapeHtml } from "./util.js";

const COLOR_NAMES = { bg: "Background", card: "Cards", fg: "Text", muted: "Secondary text", line: "Borders", accent: "Accent" };
const OVERRIDES = ["card", "radius", "iconSize", "background", "image", "blur", "dim", "font", "density", "css"];
const capital = (word) => word[0].toUpperCase() + word.slice(1);

export function installThemeEditor(container, { get, set }) {
  let { theme = {}, customThemes = [] } = get();

  // Changing anything on a built-in preset starts the user's own copy of it
  const own = () => {
    if (!theme.name) addTheme(`My ${PRESETS[theme.preset]?.name || "theme"}`);
  };
  // A new theme of the user's, starting from `look` (the current one unless given)
  const addTheme = (base, from = theme) => {
    let name = base;
    for (let i = 2; customThemes.some((custom) => custom.name === name); i++) name = `${base} ${i}`;
    const { name: _, mode: __, ...look } = from;
    const { mode } = theme;
    customThemes.push({ name, theme: structuredClone(look) });
    theme = { ...look, name, ...(mode && { mode }) };
  };

  const emit = (options = {}) => {
    const preset = resolveTheme({ preset: theme.preset });
    for (const key of OVERRIDES) if (theme[key] === undefined || theme[key] === preset[key]) delete theme[key];
    for (const scheme of ["light", "dark"]) {
      const colors = theme.colors?.[scheme] || {};
      for (const key of Object.keys(colors)) if (colors[key].toLowerCase() === preset[scheme][key]) delete colors[key];
      if (theme.colors && !Object.keys(colors).length) delete theme.colors[scheme];
    }
    if (theme.colors && !Object.keys(theme.colors).length) delete theme.colors;
    if (!theme.css && !PRESETS[theme.preset]?.css) delete theme.css; // "" stays when it clears a preset's CSS
    if (theme.name) {
      const { mode, name, ...look } = theme;
      const custom = customThemes.find((c) => c.name === name);
      if (custom) custom.theme = look;
    }
    set({ theme: structuredClone(theme), customThemes: structuredClone(customThemes) }, options);
  };

  const segmented = (key, values, labels = {}) => `
    <div class="segmented" role="group">
      ${values.map((value) => `<button type="button" data-set="${key}" data-value="${value}">${escapeHtml(labels[value] || capital(value))}</button>`).join("")}
    </div>`;
  const range = (key, label, min, max, unit = "px") => `
    <label class="te-range">${label} <input type="range" data-key="${key}" min="${min}" max="${max}"> <output data-out="${key}"></output><span class="muted">${unit}</span></label>`;

  container.innerHTML = `
    <section>
      <h3>Presets</h3>
      <div class="preset-grid"></div>
      <p class="muted te-hint" data-builtin-hint>Change anything below to make your own copy of this preset.</p>
      <div class="te-own">
        <label>Name <input data-rename maxlength="40" autocomplete="off"></label>
        <button type="button" class="small danger" data-delete-own>Delete</button>
      </div>
    </section>
    <section>
      <h3>Light or dark</h3>
      ${segmented("mode", ["auto", "light", "dark"], { auto: "Like the device" })}
    </section>
    <section>
      <h3>Colors <button type="button" class="small" data-reset-colors>Reset to preset</button></h3>
      <div class="te-colors">
        ${["light", "dark"]
          .map(
            (scheme) => `
          <div><h4>${capital(scheme)}</h4>
            ${COLOR_KEYS.map((key) => `<label class="te-color"><input type="color" data-color="${scheme}.${key}"> ${COLOR_NAMES[key]}</label>`).join("")}
          </div>`,
          )
          .join("")}
      </div>
    </section>
    <section>
      <h3>Cards</h3>
      ${segmented("card", CARD_STYLES)}
      ${range("radius", "Corners", 0, 28)}
      ${range("iconSize", "Icon size", 24, 64)}
    </section>
    <section>
      <h3>Background</h3>
      ${segmented("background", BACKGROUNDS)}
      <div class="te-image">
        <span class="icon-input"><input data-key="image" placeholder="Image URL or data/icons/…"><button type="button" data-browse-image>Browse…</button></span>
        ${range("blur", "Blur", 0, 30)}
        ${range("dim", "Darken", 0, 80, "%")}
      </div>
    </section>
    <section>
      <h3>Text</h3>
      ${segmented("font", Object.keys(FONTS), FONTS)}
      ${segmented("density", DENSITIES)}
    </section>
    <section>
      <h3>Custom CSS <label class="button small">Load .css file… <input type="file" accept=".css,text/css" data-css-file hidden></label></h3>
      <textarea data-key="css" rows="8" spellcheck="false" placeholder=".service-name { letter-spacing: .02em; }"></textarea>
      <p class="muted te-hint">Restyles anything, also inside the tiles. Applies on every page; scope it with <code>[data-page="dashboard"]</code>, <code>admin</code> or <code>status</code>. Open a page with <code>?nocss</code> to see it without.</p>
    </section>`;

  // Show the current values
  const fill = () => {
    const t = resolveTheme(theme);
    const scheme = t.mode === "auto" ? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light") : t.mode;
    $(".preset-grid", container).innerHTML =
      Object.entries(PRESETS)
        .map(([id, preset]) => presetHtml(`data-preset="${id}"`, preset.name, resolveTheme({ preset: id }), scheme, !theme.name && (theme.preset || "default") === id))
        .join("") +
      customThemes
        .map((custom, i) => presetHtml(`data-custom="${i}"`, custom.name, resolveTheme(custom.theme), scheme, custom.name === theme.name, true))
        .join("") +
      `<button type="button" class="preset-new" data-new-theme><span aria-hidden="true">+</span>New theme</button>`;
    for (const button of container.querySelectorAll("[data-set]")) {
      button.setAttribute("aria-pressed", String(String(t[button.dataset.set]) === button.dataset.value));
    }
    for (const input of container.querySelectorAll("[data-color]")) {
      const [s, key] = input.dataset.color.split(".");
      input.value = t[s][key];
    }
    for (const input of container.querySelectorAll("[data-key]")) {
      if (document.activeElement !== input) input.value = t[input.dataset.key] ?? "";
      const out = $(`[data-out="${input.dataset.key}"]`, container);
      if (out) out.textContent = input.value;
    }
    $(".te-image", container).hidden = t.background !== "image";
    $("[data-reset-colors]", container).hidden = !theme.colors;
    $("[data-builtin-hint]", container).hidden = !!theme.name;
    $(".te-own", container).hidden = !theme.name;
    if (document.activeElement !== $("[data-rename]", container)) $("[data-rename]", container).value = theme.name || "";
  };

  // Back to the plain preset the deleted copy was made from
  const forget = (name) => {
    customThemes = customThemes.filter((custom) => custom.name !== name);
    if (theme.name === name) theme = { preset: theme.preset, ...(theme.mode && { mode: theme.mode }) };
  };

  container.addEventListener("click", async ({ target }) => {
    const preset = target.closest("[data-preset]");
    const custom = target.closest("[data-custom]");
    const remove = target.closest("[data-remove]");
    const choice = target.closest("[data-set]");
    const doomed = remove ? customThemes[Number(remove.dataset.remove)].name : target.closest("[data-delete-own]") && theme.name;
    if (doomed) {
      if (!(await ask({ title: `Delete ${doomed}?`, message: "Your theme and its custom CSS are gone for good.", confirm: "Delete", danger: true }))) return;
      forget(doomed);
    } else if (target.closest("[data-new-theme]")) {
      addTheme("New theme", { preset: "default" });
      setTimeout(() => $("[data-rename]", container).select()); // name it right away
    } else if (preset) {
      theme = { preset: preset.dataset.preset, ...(theme.mode && { mode: theme.mode }) };
    } else if (custom) {
      const { name, theme: look } = customThemes[Number(custom.dataset.custom)];
      theme = { ...structuredClone(look), name, ...(theme.mode && { mode: theme.mode }) };
    } else if (choice?.dataset.set === "mode") {
      // Light or dark is how you view it, not part of the preset
      theme.mode = choice.dataset.value;
      if (theme.mode === "auto") delete theme.mode;
    } else if (choice) {
      own();
      theme[choice.dataset.set] = choice.dataset.value;
    } else if (target.closest("[data-reset-colors]")) {
      own();
      delete theme.colors;
    } else if (target.closest("[data-browse-image]")) {
      const image = await pickIcon("");
      if (image === null) return;
      own();
      theme.image = image;
    } else return;
    fill();
    emit();
  });
  container.addEventListener("input", ({ target }) => {
    if (target.dataset.rename !== undefined) {
      const name = target.value.trim();
      if (!name || customThemes.some((custom) => custom.name === name)) return;
      customThemes.find((custom) => custom.name === theme.name).name = name;
      theme.name = name;
    } else if (target.dataset.color) {
      own();
      const [scheme, key] = target.dataset.color.split(".");
      theme.colors = { ...theme.colors, [scheme]: { ...theme.colors?.[scheme], [key]: target.value } };
    } else if (target.dataset.key) {
      own();
      theme[target.dataset.key] = target.type === "range" ? Number(target.value) : target.value.trim();
    } else return;
    fill();
    emit();
  });
  $("[data-css-file]", container).addEventListener("change", async ({ target }) => {
    const file = target.files[0];
    target.value = "";
    if (!file) return;
    own();
    // Replaces the CSS (also when the field has focus, which fill() would skip) and saves right away
    theme.css = await file.text();
    $("[data-key=css]", container).value = theme.css;
    fill();
    emit({ now: true });
  });

  fill();
  // The config changed elsewhere (another tab, a save that reloaded it)
  return {
    reload() {
      ({ theme = {}, customThemes = [] } = get());
      fill();
    },
  };
}

/** A button that looks like a tiny dashboard in the preset's colors and card style. */
function presetHtml(attribute, name, t, scheme, active, removable = false) {
  const c = t[scheme];
  const card = t.card === "minimal" ? "transparent" : c.card;
  const border = ["bordered", "glass"].includes(t.card) ? c.line : "transparent";
  const background = t.background === "gradient" ? `linear-gradient(150deg, ${c.bg} 20%, color-mix(in srgb, ${c.accent} 28%, ${c.bg}))` : c.bg;
  const tile = `<i style="${escapeHtml(`background:${card};border-color:${border};border-radius:${Math.min(Number(t.radius) || 0, 8)}px${t.card === "elevated" ? ";box-shadow:0 2px 6px rgb(0 0 0 / .15)" : ""}`)}"><b style="${escapeHtml(`background:${c.accent}`)}"></b></i>`;
  return `
    <span class="preset${active ? " active" : ""}">
      <button type="button" ${attribute} aria-pressed="${active}">
        <span class="preset-look" style="${escapeHtml(`background:${background}`)}">${tile.repeat(3)}</span>
        <span>${escapeHtml(name)}</span>
      </button>
      ${removable ? `<button type="button" class="preset-remove" data-remove="${attribute.match(/\d+/)[0]}" aria-label="Remove ${escapeHtml(name)}">×</button>` : ""}
    </span>`;
}
