// Theme per browser: system, light or dark.
export type Theme = "system" | "light" | "dark";

export function theme(): Theme {
  try {
    return (localStorage.getItem("theme") as Theme) || "system";
  } catch {
    return "system";
  }
}

export function applyTheme(t: Theme = theme()) {
  try {
    localStorage.setItem("theme", t);
  } catch {
    // private mode: the choice lasts for this page only
  }
  if (t === "system") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = t;
}
