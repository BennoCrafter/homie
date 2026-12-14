---
name: homie
description: Operate a home server managed by homie (compose apps in ~/srv on a Mac). Use when adding, updating, debugging or backing up self-hosted apps, editing the portal or its look (themes, custom CSS), or when the user mentions homie, their home server, minibob, srv or the portal.
---

# homie

homie runs Docker Compose apps on a Mac home server (OrbStack). Everything lives in one folder, `~/srv` on the server:

```
~/srv/homie.toml          config: schedules, Home Assistant notifications, offsite remote
~/srv/apps/<app>/compose.yml   one folder per app; apps/ is a git repo homie auto-commits
~/srv/apps/<app>/.env     secrets (git-ignored, backed up offsite by `homie offsite`)
~/srv/apps/<app>/backup.sh     optional, run nightly with $DATA and $BACKUP set
~/srv/data/<app>/         app data; ~/srv/data/portal/config.json is the portal's service list
~/srv/backups/<app>/      nightly backups, kept 14 days
```

If you are not on the server, run commands over SSH (`ssh <user>@<server>.local 'homie status --json'`). Ask the user for the host if you don't know it.

## Look before you change

- Docs: when `[docs] repo` in `~/srv/homie.toml` is set, that clone holds the server's documentation (Markdown under `src/content/docs/`, one page per app named like its folder). Read the page about what you're working on first, and update it after changing how something is set up.
- `homie status --json`: apps, containers up, version, update available, last update, backup age.
- Backups of all kinds (app `backup.sh`, offsite, Time Machine): `~/srv/data/portal/backups.json`, rewritten by `homie watch`. Time Machine is only watched when `timemachine.json` there says `registered`.
- `homie doctor --json`: health checks with `hint` telling how to fix each failing one.
- `homie logs <app>` follows logs (interrupt it); for a snapshot use `docker compose -f ~/srv/apps/<app>/compose.yml logs --tail 100`.
- History of updates and actions: `~/srv/data/portal/updates-log.jsonl`. History of compose changes: `git -C ~/srv/apps log`.

## Add an app

1. `homie new <app> <host-port>` creates `apps/<app>/compose.yml` from a template, `data/<app>/`, a portal entry and a git commit. Pick a free host port (`homie status`, existing compose files).
2. Edit the compose file. Conventions:
   - bind mounts under `${DATA}` (e.g. `${DATA}/db:/var/lib/postgresql`), never absolute `/Users/...` paths;
   - `TZ=${TZ}`; `restart: unless-stopped`; pin a major version tag where the project offers one;
   - secrets go in `apps/<app>/.env` (commit a `.env.example` without values instead).
3. If the app has a database, add `backup.sh` that dumps it into `$BACKUP` (see existing apps for examples).
4. `homie up <app>`, then check `homie status` and the app's URL.
5. Adjust the portal entry (name, description, icon, group) on `http://<server>/?edit` or in `data/portal/config.json`.

## Change how the portal looks

Themes (presets, colors, card style, background, font) are set in `/admin#appearance` or with *Theme* in `/?edit`. For anything beyond that, such as the layout inside the tiles or a whole new look, write custom CSS for the theme: see [portal-css.md](portal-css.md).

## Update, restart, roll back

- `homie check` looks for new images without pulling; `homie update <app>` pulls and recreates; the portal's /admin has the same buttons plus a nightly Auto toggle.
- Private images (e.g. `ghcr.io`): the user runs `homie login <registry> <user>` once (it prompts for the token; never ask them to paste it into the chat). `check` and `update` then work as for public images.
- A bad update: find the previous image in `updates-log.jsonl` (`from`), pin that tag in compose.yml, `homie up <app>`.
- A bad compose change: `git -C ~/srv/apps log -p <app>` and revert it, then `homie up <app>`.

## Stacks: one card or several

An app with several services shows as one card in /admin. `homie split <app> <service>..` gives services their own card (it writes `x-homie: {split: [..]}` at the top of compose.yml, links dashboard entries to them via their `service` field and commits); `homie split <app> --off` joins them again. `<app>/<service>` works wherever an app goes (`homie update|logs|restart media-stack/prowlarr`); `homie update <app>` updates all of an app's cards.

## Don't

- Don't run `homie down` without an app name: it stops every app, including the portal.
- Don't delete anything under `~/srv/data` or `~/srv/backups` without the user's explicit OK.
- Don't print or commit `.env` contents or `ha_token_file`.
- Don't run `homie setup timemachine` yourself: it asks questions and needs sudo; give the user the command.
- Don't edit LaunchAgents by hand; change `[schedule]` in homie.toml and run `homie setup jobs` (restarts `homie daemon`). Job output is in `~/Library/Logs/<job>.log`.
