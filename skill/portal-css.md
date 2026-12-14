# Portal custom CSS

Use this when the user wants the portal to look different in a way the theme controls (Admin › Appearance) don't cover: layout inside the tiles, other fonts, effects, a whole new look.

A theme can carry its own stylesheet in `theme.css` (in `~/srv/data/portal/config.json`). The portal puts it after its own styles on every page, so plain selectors win over the defaults without `!important`.

## What you can style

`<html>` carries:
- `data-page`: `dashboard`, `admin` or `status`. **Scope everything to `[data-page="dashboard"]`** unless the user asks for admin or status too. A broken admin page is hard to fix from the browser.
- `data-card`: `bordered | flat | glass | elevated | minimal`; `data-density`: `compact | normal | roomy`; `data-background`: `solid | gradient | image`. These are only set on the dashboard.

`<body>` has `data-view="grid"` or `"list"` (the visitor's choice; style both). In edit mode (`/?edit`) it also has the class `editing`; leave that alone.

Variables, set from the theme (light and dark values already applied):
`--bg --card --fg --muted --line --accent` (colors), `--up --down` (status dots), `--radius`, `--icon-size`, `--font`, `--density` (0.65 / 1 / 1.45, multiplies paddings and gaps), `--bg-image`, `--bg-blur`, `--bg-dim`. Build on these instead of hard-coding colors, so light and dark both keep working.

Dashboard structure:

```
main
  header
    .title-image > img            logo (optional)
    .titles > h1#title, p.subtitle
    nav.toolbar > a (Status, Admin with .badge), .view-toggle > button[aria-pressed]
  #services
    section.group[data-group="<name or empty>"]
      h2.group-title              only for named groups
      .service-list               flex column (list) or grid (grid view)
        .service[data-index]      the tile (.is-hidden in edit mode)
          a.service-link          the whole tile is this link
            .icon > img | svg | text (first letter)
            .service-text > .service-name, .service-desc (two lines at most)
            .service-address      ":8001" or a host
            .status-dot.up|.down  only when status dots are on
          a.service-docs          "docs" link next to the tile link, only with [docs] url and an app
```

Admin uses `.sidebar`, `.side-nav`, `.admin-main`, `.card`, `.app-card`, `.pill.tone-ok|update|bad|busy`. Status uses the same `.service` rows as the list view.

## Write it

- Start from what the user describes; keep it short and readable, grouped by part of the page, with a comment per block.
- Use the variables; don't set `background` on `body` (the theme's background lives on `body::before`).
- Keep hover and focus states visible, and text readable on both light and dark (`@media (prefers-color-scheme: dark)` or the variables).
- Don't hide `.status-dot` or the toolbar's Admin link unless asked; don't use `@import` from other sites.

Examples:

```css
/* Grid tiles: icon left of the name, address under it */
[data-page="dashboard"] body[data-view="grid"] .service-link {
  display: grid;
  grid-template-columns: auto 1fr;
  column-gap: 12px;
}
[data-page="dashboard"] body[data-view="grid"] .service-address { grid-column: 2; }

/* Accent bar along the top of each tile */
[data-page="dashboard"] .service { border-top: 3px solid var(--accent); }
```

## Install it

Easiest for the user: paste it under *Custom CSS* in Admin › Appearance (or *Load .css file…*). That makes their own copy of the current preset if needed and saves it.

From the terminal, as its own theme (keeps the current look, adds the CSS, and selects it):

```sh
scp portal.css <user>@<server>.local:/tmp/portal.css
ssh <user>@<server>.local python3 - <<'EOF'
import json, pathlib
path = pathlib.Path.home() / "srv/data/portal/config.json"
config = json.loads(path.read_text())
name = "Claude"  # the user's own theme to create or replace
current = config.get("theme", {})
look = {k: v for k, v in current.items() if k not in ("mode", "name")}
look["css"] = pathlib.Path("/tmp/portal.css").read_text()
config["customThemes"] = [t for t in config.get("customThemes", []) if t["name"] != name] + [{"name": name, "theme": look}]
config["theme"] = {**look, "name": name, **({"mode": current["mode"]} if "mode" in current else {})}
tmp = path.with_suffix(".tmp")
tmp.write_text(json.dumps(config, indent=2))
tmp.replace(path)
EOF
```

Open pages pick it up within 15 seconds. To see a page without the custom CSS, add `?nocss` to its URL (e.g. `http://<server>/admin?nocss`); to remove it, clear the field in Appearance or pick a built-in preset.
