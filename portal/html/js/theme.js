/**
 * Themes: config.json's `theme` picks a preset and overrides parts of it:
 *   { preset, mode: auto|light|dark, colors: { light: {...}, dark: {...} }, card, radius, iconSize,
 *     background: solid|gradient|image, image, blur, dim, font, density, css, name }
 * `css` is the user's own stylesheet, `name` the customThemes entry the theme belongs to (js/themeeditor.js).
 * applyTheme() turns that into CSS variables plus data-* attributes on <html> (see "Themes" in style.css).
 * Admin and status only take colors and font (`full: false`); cards and background are the dashboard's.
 */

export const COLOR_KEYS = ["bg", "card", "fg", "muted", "line", "accent"];
export const CARD_STYLES = ["bordered", "flat", "glass", "elevated", "minimal"];
export const BACKGROUNDS = ["solid", "gradient", "image"];
export const FONTS = { system: "System", rounded: "Rounded", serif: "Serif", mono: "Mono" };
export const DENSITIES = ["compact", "normal", "roomy"];

const ROUNDED_FONT_URL = "https://fonts.googleapis.com/css2?family=Nunito:wght@400;500;600;700&display=swap";

const FONT_STACKS = {
  system: `system-ui, -apple-system, "Segoe UI", sans-serif`,
  rounded: `ui-rounded, "Nunito", "SF Pro Rounded", system-ui, sans-serif`,
  serif: `ui-serif, "New York", "Iowan Old Style", Georgia, serif`,
  mono: `ui-monospace, "SF Mono", Menlo, Consolas, monospace`,
};

const BASE = { card: "bordered", radius: 10, iconSize: 36, background: "solid", image: "", blur: 0, dim: 0, font: "system", density: "normal", css: "" };

// Grid tiles with the icon in the middle and the text centered under it
const CENTERED_CSS = `/* Tile content stacked and centered (grid view) */
[data-page="dashboard"] body[data-view="grid"] .service-link {
  align-items: center;
  text-align: center;
  padding-top: 4px;
}

/* The icon a bit larger than in a list, as the tile's centerpiece */
[data-page="dashboard"] body[data-view="grid"] .service .icon {
  width: calc(var(--icon-size, 36px) * 1.3);
  height: calc(var(--icon-size, 36px) * 1.3);
  margin-bottom: 2px;
  border-radius: calc(var(--radius) + 2px);
}

[data-page="dashboard"] body[data-view="grid"] .service-text {
  text-align: center;
}

[data-page="dashboard"] body[data-view="grid"] .service-address {
  align-self: center;
  opacity: 0.8;
}
`;

export const PRESETS = {
  default: {
    name: "Default",
    light: { bg: "#f5f5f4", card: "#ffffff", fg: "#1c1c1e", muted: "#6b6b70", line: "#e2e2df", accent: "#2f6f4f" },
    dark: { bg: "#161617", card: "#1f1f21", fg: "#f2f2f2", muted: "#9a9aa0", line: "#2e2e31", accent: "#6fc59a" },
  },
  midnight: {
    name: "Midnight",
    light: { bg: "#e9edf7", card: "#ffffff", fg: "#141a2e", muted: "#5d6683", line: "#d6dcec", accent: "#3b5bdb" },
    dark: { bg: "#0b1020", card: "#18203a", fg: "#e8ecf8", muted: "#8f9abb", line: "#28314f", accent: "#7c9cff" },
    card: "glass", radius: 14, background: "gradient",
  },
  nord: {
    name: "Nord",
    light: { bg: "#eceff4", card: "#ffffff", fg: "#2e3440", muted: "#4c566a", line: "#d8dee9", accent: "#5e81ac" },
    dark: { bg: "#2e3440", card: "#3b4252", fg: "#eceff4", muted: "#a3adc2", line: "#434c5e", accent: "#88c0d0" },
    card: "flat", radius: 8,
  },
  solarized: {
    name: "Solarized",
    light: { bg: "#fdf6e3", card: "#fffbee", fg: "#073642", muted: "#657b83", line: "#eee8d5", accent: "#268bd2" },
    dark: { bg: "#002b36", card: "#073642", fg: "#eee8d5", muted: "#93a1a1", line: "#0d4552", accent: "#2aa198" },
    radius: 6, font: "mono", density: "compact",
  },
  paper: {
    name: "Paper",
    light: { bg: "#f4efe6", card: "#fbf8f2", fg: "#2b2620", muted: "#7a6f62", line: "#e4dccd", accent: "#b3541e" },
    dark: { bg: "#1d1a16", card: "#26221d", fg: "#efe8dc", muted: "#a89c8a", line: "#383128", accent: "#e0874f" },
    card: "minimal", font: "serif", density: "roomy", iconSize: 44,
  },
  centered: {
    name: "Centered",
    light: { bg: "#f5f5f4", card: "#ffffff", fg: "#1c1c1e", muted: "#6b6b70", line: "#e2e2df", accent: "#2f6f4f" },
    dark: { bg: "#161617", card: "#1f1f21", fg: "#f2f2f2", muted: "#9a9aa0", line: "#2e2e31", accent: "#6fc59a" },
    radius: 14, font: "rounded", css: CENTERED_CSS,
  },
  neon: {
    name: "Neon",
    light: { bg: "#f6f4ff", card: "#ffffff", fg: "#18122b", muted: "#6a6290", line: "#e4e0f7", accent: "#d6249f" },
    dark: { bg: "#0d0b14", card: "#17141f", fg: "#f3f0ff", muted: "#9b94b8", line: "#2a2538", accent: "#ff3ec9" },
    card: "elevated", radius: 16, background: "gradient", font: "rounded",
  },
};

/** The full theme: preset, then the overrides in `theme`. */
export function resolveTheme(theme = {}) {
  const preset = PRESETS[theme.preset] || PRESETS.default;
  const { colors = {}, preset: _, ...rest } = theme;
  return {
    ...BASE,
    ...preset,
    ...rest,
    mode: theme.mode || "auto",
    light: { ...preset.light, ...colors.light },
    dark: { ...preset.dark, ...colors.dark },
  };
}

let style = null;

export function applyTheme(theme, { full = true } = {}) {
  const t = resolveTheme(theme);
  const root = document.documentElement;
  const colors = (scheme) =>
    COLOR_KEYS.filter((key) => CSS.supports("color", t[scheme][key] || "")).map((key) => `--${key}: ${t[scheme][key]};`).join(" ") +
    ` color-scheme: ${scheme};`;
  const vars = [`--font: ${FONT_STACKS[t.font] || FONT_STACKS.system};`];
  if (full) {
    vars.push(`--radius: ${Number(t.radius) || 0}px;`, `--icon-size: ${Number(t.iconSize) || 36}px;`);
    vars.push(`--bg-blur: ${Number(t.blur) || 0}px;`, `--bg-dim: ${(Number(t.dim) || 0) / 100};`);
    // Absolute: a relative url() in a variable resolves against css/style.css, where it's used
    if (t.image) vars.push(`--bg-image: url(${JSON.stringify(new URL(String(t.image), location.href).href)});`);
  }
  const css =
    t.mode === "auto"
      ? `:root { ${vars.join(" ")} ${colors("light")} } @media (prefers-color-scheme: dark) { :root { ${colors("dark")} } }`
      : `:root { ${vars.join(" ")} ${colors(t.mode)} }`;
  if (!style) {
    style = document.createElement("style");
    style.id = "theme";
    document.head.append(style);
  }
  // Custom CSS goes on every page (<html data-page> tells them apart); ?nocss leaves it out to rescue a broken one
  const custom = t.css && !new URLSearchParams(location.search).has("nocss") ? `\n/* custom */\n${t.css}` : "";
  style.textContent = css + custom;
  // Only Safari has a rounded system font; elsewhere it comes from Google Fonts (icons come from a CDN too)
  if (t.font === "rounded" && !document.querySelector("#rounded-font")) {
    document.head.insertAdjacentHTML("beforeend", `<link id="rounded-font" rel="stylesheet" href="${ROUNDED_FONT_URL}">`);
  }
  for (const [key, value] of Object.entries({ card: t.card, density: t.density, background: t.image || t.background !== "image" ? t.background : "solid" })) {
    if (full) root.dataset[key] = value;
    else delete root.dataset[key];
  }
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(theme || {}));
  } catch {}
}

// The last theme, applied before config.json arrives so the page doesn't flash the default look
const CACHE_KEY = "portal.theme";

export function applyCachedTheme(options) {
  try {
    const cached = localStorage.getItem(CACHE_KEY);
    if (cached) applyTheme(JSON.parse(cached), options);
  } catch {}
}
