# portal
Quick overview for local ports in one place, plus `/admin` to edit it and manage updates. Ships with homie.

## Run
```sh
homie portal install   # writes ~/srv/apps/portal/compose.yml
homie up portal
```
A tiny Python server (`server.py`, stdlib only) serves the app from `html/` and your data from `~/srv/data/portal`. `homie self-update` updates it together with homie.

## Configure
Use *Edit dashboard* in `/admin` (opens `/?edit`: drag tiles to reorder, the others make room as you drag, also into another group; drag a group's name to move the whole group; click a tile to edit it; *+ Add service*; *Theme*), or edit `config.json` in the data folder. Open pages pick up changes automatically. 

```json
{
  "title": "homeserver",
  "subtitle": "",
  "services": [
    { "name": "Sample service 1", "desc": "Service description 1", "port": 8001, "icon": "lucide:server" },
    { "name": "NAS", "url": "nas.local:5000", "icon": "synology" }
  ]
}
```

| Field      | Meaning |
|------------|---------|
| `name`     | Title (required) |
| `desc`     | Short description |
| `port`     | Port on the current host; use this or `url` (link = `<current protocol>://<current host>:<port><path>`) |
| `path`     | Optional path, default `/` |
| `host` / `protocol` | Override host or protocol (e.g. `"protocol": "https"`) |
| `url`      | Instead of `port`: any address — `"https://cloud.example.com"`, `"nas.local:5000"` (protocol optional, defaults to the current one) or a path on this host like `"/grafana/"`. Overrides port/host/path |
| `icon`     | See below. Empty = guess from the name |
| `group`    | Optional section heading; services without a group are listed without one |
| `newTab`   | `true` to open in a new tab |
| `hidden`   | `true` to hide without deleting |
| `app`      | Folder name of the app in `~/srv/apps` (e.g. `"paperless-ngx"`); links the service to its updates on `/admin` |

Top-level `titleImage` shows an image next to the title (a logo URL, a file in the data folder like `"data/logo.png"`, or any value an `icon` accepts — see below). `titleImageSize` sets its height: a number in pixels (`40`) or any CSS length (`"3rem"`); default 2.5rem. Top-level `statusCheck: false` hides the green/red reachability dot.

### Status
`/status` shows whether each service answers, `/api/status` returns the same as JSON (`checkedAt`, `summary` with `total`/`up`/`down`, and per service `name`, `group`, `url`, `status` `"up"`/`"down"`, `httpStatus`, `latencyMs`, `error`); `/api/status?i=<n>` returns only the n-th visible service, which `/status` uses to fill in each row as soon as it answers. The server makes the checks itself; any HTTP response counts as up. Port-based services are checked on `STATUS_HOST` (set to the Docker host by `homie portal install`), otherwise on the host the portal was opened with.

### Admin
`/admin` has a sidebar with one section at a time (the URL hash picks it, so links and Back work):
- **Apps**: a card per app with its version and whether an update waits. A card opens the app's page (`#app/<name>`): installed and latest version, what's new (GitHub release notes back to the installed version, found via the image's `org.opencontainers.image.source` label, or the new commits for an app built from its own git clone), Check for updates / Update, Restart / Stop, the nightly Auto toggle, live logs, its history, and the dashboard services linked to it (edit them or add one right there).
- **Health**: what `homie watch` last reported (every 5 min); *Check again* runs it right away.
- **History**: updates and actions by day, newest first, with where they came from (`portal`, `schedule`, or `cli` for a terminal, SSH or an agent); filter by kind or app, click a failed one for its output.
- **Chat**: Claude Code running on the server, as its admin: it works in `~/srv` without permission prompts and uses the homie skill. Answers stream in, tool steps fold open to show their input and result, conversations are kept on the left (`chat/` in the data folder), pasted images are passed to Claude, *Stop* ends the run, and the picker chooses Opus, Sonnet or Haiku. The portal can't start processes on the Mac, so `homie chat-server` (started by `homie daemon`, on `127.0.0.1:[chat] port`, default 8790) runs `claude -p --resume …` and the portal forwards `/api/chat/*` to it after the password check, with the secret from `chat-secret` in the data folder. Needs Claude Code installed and logged in for the user homie runs as. If the chat says the server is not reachable, see `~/Library/Logs/chat-server.log`.
- **VPN** (after `homie setup vpn`): the tunnel on/off, whether it's connected with its public IP and country (from gluetun's control server, `VPN_CONTROL_URL`, default `host.docker.internal:8012`) next to the server's own (ipinfo.io), traffic since gluetun started, and per app *Through the VPN* and *When the VPN is off: Go direct / Pause the app*. Saved in `vpn.json`; `POST /api/vpn` drops `requests/vpn@all` and homie applies it (see the main README). The portal itself can't be routed, so you can always turn the VPN back on.
- **Server**: how busy the Mac is: CPU, load, memory (counted like Activity Monitor), free space on the disk with `~/srv`, network traffic per second and uptime, refreshed every few seconds. The portal can't see the host: `GET /api/stats` touches `stats-wanted` in the data folder, and while that is recent `homie daemon` writes `stats.json` there every few seconds.
- **Appearance**: the theme, with a live preview of the dashboard. Seven presets (Default, Midnight, Nord, Solarized, Paper, Centered with the icon in the middle of each tile, Neon), light/dark or like the device, colors for both, card style (bordered, flat, glass, elevated, minimal), corners, icon size, background (solid, gradient, image with blur and darken), font and density. Built-in presets stay as they are: changing one makes your own copy ("My Nord") that you can rename or delete; *+ New theme* starts one from Default. *Custom CSS* (paste or load a `.css` file) can restyle anything, also inside the tiles; pages carry `data-page="dashboard|admin|status"` to scope it, and `?nocss` on any URL shows a page without it. The agent skill knows the page structure: ask Claude for a look and it writes and installs the CSS ([skill/portal-css.md](../skill/portal-css.md)). Stored as `theme` and `customThemes` in `config.json` (see `js/theme.js`). Admin and status take the colors and font; cards and background only change the dashboard. The same controls are under *Theme* in `/?edit`.
- **Settings**: title, subtitle, logo and status dots of the dashboard, saved as you type. A new setting is one entry in `SETTINGS` in `js/admin.js`.
- **Edit dashboard** opens `/?edit` to add, edit and reorder services.

**Password**: the first visit to `/admin` asks you to set the admin password; afterwards it shows a login form (*Log out* at the bottom of the sidebar). It protects `/admin`, the chat, every `POST` to `/api/` and `/data/logs/`; the dashboard and `/status` stay open. Only a salted PBKDF2 hash and the sessions (a random cookie, valid 30 days) are stored, in `auth.json` in the data folder, which is never served. After 5 wrong passwords a browser waits 5 minutes. Forgot it: delete `~/srv/data/portal/auth.json` on the server and set a new one. The portal is plain http, so still keep it on your LAN or Tailscale.

The portal has no Docker access. Buttons `POST` to `/api/<action>/<app>`, which only drops `requests/<action>@<app>` into the data folder; homie on the host picks it up, does the work and writes back `updates.json`, `updates-log.jsonl`, `health.json` and `logs/<app>.log`. `GET /api/updates` returns all of it. POSTs need an `X-Portal: 1` header so other websites can't trigger them. The main page shows a badge next to *Admin* when updates are waiting or something failed. Grid/list layout is remembered per browser.

### Icons
- App logos from [dashboard-icons](https://dashboardicons.com): `"paperless-ngx"`, `"jellyfin"`, `"home-assistant"`, …
- Generic icons from [Lucide](https://lucide.dev/icons): `"lucide:server"`, `"lucide:database"`, …
- An emoji (`"📄"`) or an image URL.
- Your own image: *Browse…* in the service editor uploads it to `icons/` in the data folder (`"data/icons/logo.png"`).

*Browse…* also searches all dashboard-icons logos and Lucide glyphs. With no icon set, the portal tries a dashboard-icons logo matching the name, then the service's own favicon (fetched by the portal server via `/api/favicon?i=<n>`), then shows the first letter of the name. Logos and glyphs load from the jsDelivr CDN.

## Development
No build step: plain HTML, CSS and native ES modules.

```
auth.py              admin password: hash, sessions in DATA_DIR/auth.json, login rate limit
server.py            static file server: html/ at /, DATA_DIR at /data/, /api/status, /api/config, host actions (stdlib only)
default_config.json  template copied to DATA_DIR/config.json on first start
html/
  index.html         page skeleton
  status.html        /status page
  favicon.svg        tab icon
  admin.html         /admin page
  login.html         served at /admin without a session
  css/style.css      all styles (theme variables at the top)
  js/
    main.js          entry point: loads config, polls for changes
    editmode.js      /?edit: drag to reorder, click to edit, add, theme panel
    theme.js         presets and applying a theme (CSS variables + data-* on <html>)
    themeeditor.js   theme controls (Admin › Appearance, edit mode's Theme panel)
    menu.js          styled dropdown for a <select>
    confirm.js       styled confirm/alert dialogs
    serviceform.js   service editor dialog
    portal.js        renders the service list + online check
    login.js         /admin without a session: set the password or log in (login.html)
    chat.js          /admin chat with Claude Code on the host, via /api/chat/ (homie chat-server)
    markdown.js      small escaped Markdown renderer for chat answers
    vpn.js           /admin VPN panel: tunnel on/off and status, apps routed through it
    admin.js         /admin entry point: sections by URL hash, dashboard settings, editing an app's services
    updates.js       /admin apps, app page (release notes, live logs), health and history from /api/updates
    status.js        renders /status from /api/status
    icons.js         icon resolution (dashboard-icons, Lucide, emoji, URLs, favicon) + fallbacks
    iconpicker.js    searchable icon grid + upload
    config.js        loads config.json
    util.js          small helpers ($, escapeHtml, slugify)
```

Run locally without Docker: `PORT=8080 python3 server.py` (uses `./data`, ignored by git), then open http://localhost:8080.
