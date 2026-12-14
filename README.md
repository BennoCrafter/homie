# homie

Your home server's buddy. homie turns a Mac into a home server and keeps its Docker Compose apps running, updated, backed up and watched, with a web portal to see and manage it all.

```sh
brew tap bennocrafter/homie https://github.com/BennoCrafter/homie
brew install bennocrafter/homie/homie
homie init          # creates ~/srv/homie.toml, folders and the apps git repo
homie setup         # Homebrew apps, power, hostname, SSH, background jobs, …
homie portal install && homie up
```

## The server folder

```
~/srv/homie.toml               config (see homie.example.toml)
~/srv/apps/<app>/compose.yml   one folder per app; homie keeps apps/ in git and commits every change
~/srv/data/<app>/              app data, mounted via ${DATA}
~/srv/backups/<app>/           nightly output of apps/<app>/backup.sh, kept 14 days
```

## Commands

| | |
|---|---|
| `homie status` | apps, containers, versions, updates, last update and backup (`--json` for scripts) |
| `homie up/down/restart [app]`, `homie logs <app>` | run apps |
| `homie new <app> [port]` | new app from a template, with a portal entry and a git commit |
| `homie check` | newer images on the registry (compares digests, no pull) and new homie releases |
| `homie update [app]` | pull and recreate |
| `homie split <app> [service..]` | give services of a stack their own card in the portal (`x-homie: {split: [..]}` in its compose.yml; `--off` for one card); anywhere an app goes, `<app>/<service>` names one service, e.g. `homie update media-stack/prowlarr` |
| `homie login <registry> <user>` | `docker login` for private images, e.g. `ghcr.io` with a token that can read packages (stdin or prompt) |
| `homie backup`, `homie offsite` | run `backup.sh` scripts; rclone backups, `.env` files and chosen data to `[offsite] remote` |
| `homie doctor` | every health check, with a hint how to fix what fails (`--json`) |
| `homie self-update` | `brew upgrade homie` and restart the portal |
| `homie setup [step]` | setup steps; `homie setup --list` |
| `homie setup timemachine` | choose the Time Machine disk (never erased) and schedule; asks, so it only runs when named |
| `homie skill install` | agent skill for Claude Code into `~/.claude/skills/homie` |

## Backups

/admin has a Backups page for all three kinds, each with a button to run it now:

- **App backups**: `apps/<app>/backup.sh`, nightly, for consistent database dumps.
- **Offsite**: `rclone sync` to `[offsite] remote`.
- **Time Machine**: the whole Mac, to an external disk. `homie setup timemachine` sets one up; one that macOS already has shows up with a *Register* button. Once registered, homie shows its backups and `homie doctor` / `watch` alert when the disk is missing or the last backup is too old (hourly and daily: `backup_max_age_hours`, weekly: 8 days, manual: never).

## Background jobs

`homie setup jobs` installs a single LaunchAgent (one "homie" entry in Login Items) running `homie daemon`. The daemon starts each job as its own `homie <job>` process, logging to `~/Library/Logs/<job>.log`; times come from `[schedule]` in homie.toml (run `homie setup jobs` again after changing them).

| Job | When | Does |
|---|---|---|
| up | when the daemon starts (login) | start all apps |
| chat-server | always (restarted with watch if it died) | Claude Code for the chat in /admin, on `127.0.0.1:[chat] port` |
| process-requests | within 2 s of a portal button | Update / Restart / Stop / Logs / Check |
| backup, offsite | nightly | local backups, then the offsite copy |
| auto-update | nightly | update apps with *Auto* on in the portal |
| check | nightly | look for new versions |
| prune | weekly | remove unused images |
| watch | every 5 min | health checks, `health.json` and `backups.json` for the portal, Home Assistant alerts, commit hand edits in apps/ |

## Notifications

With `[notify]` set, homie calls Home Assistant's REST API: failures (update, backup, offsite, a check failing twice in a row) go to `push` (e.g. your phone's `mobile_app_*`), new versions and recoveries to the HA notification panel.

## Docs site

With `[docs]` in homie.toml, homie ties apps to a docs site in an Astro Starlight repo. `repo` is a local clone: `homie new <app>` writes `src/content/docs/apps/<app>.md` from a stub (never over an existing page), then pulls, commits "docs: stub for <app>" and pushes; if that fails it only warns. `url` is the site: every dashboard tile linked to an app, and the app's page in /admin, get a *docs* link to `<url>/apps/<app>/` (it shows after the next `homie watch`).

## Subdomains

With `[caddy]` in homie.toml (`file` = your Caddyfile, `domain` = e.g. `home.example.com` with a wildcard DNS record pointing at the Mac), `homie new <app> <port>` also routes `<app>.<domain>` to that port, and `homie route <name> <port>` does it for anything already running (a second service of a stack, say). The block goes above a `# homie: routes` line if the Caddyfile has one, else above its catch-all `handle {`, in the file's style (`import proxy <port>` when it defines a `(proxy)` snippet, else `reverse_proxy host.docker.internal:<port>`). Caddy is restarted when the Caddyfile sits in an app folder, and apps/ is committed.

## Portal

`portal/` is served by `homie portal install` from the Homebrew install, so it updates with homie. `/` shows your services, `/status` checks them, `/admin` (behind a password you set on the first visit) has a chat with Claude Code on the server and shows each app with its containers, versions and release notes per service, live logs (all or one container), health and history; *Edit dashboard* there (`/?edit`) adds, edits and reorders services, and *Appearance* picks a theme. See [portal/README.md](portal/README.md).

## Releasing

Bump `VERSION`, commit, then `git tag vX.Y.Z && git push --tags`. The release workflow publishes the release and updates `Formula/homie.rb`; servers see the new version on `/admin` and in `homie doctor`.

Tests: `python3 -m unittest discover tests`.
