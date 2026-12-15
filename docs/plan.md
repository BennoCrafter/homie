# homie v1

Decided in a grilling session on 2026-12-15. v1 is a rewrite; nothing stays for backwards compatibility.
minibob switches in one go with a throwaway `migrate.py`.

## Runtime

- One native host process, `homie serve`, started by a launchd agent (from the nix-darwin module). It serves the UI
  and API, runs automations and hosts the chat. Docker is called directly (CLI), so buttons act right away.
- Gone: the portal container, the request-file queue, the separate chat-server, the JSON files the UI polled.
- Python package + FastAPI. The OpenAPI schema generates the TypeScript types for the UI.
- Live data: one SSE stream (`/api/live`) fed by `docker events` and a stats sampler.
- State: SQLite at `~/srv/data/homie/homie.db` (automation runs, update history, stats history, chats).
- Config: `~/srv/settings.json` (in git) + `~/srv/secrets.json` (0600, gitignored). Edited in a searchable Settings
  page generated from plugin options (magpie's `Plugin`/`Option` pattern).
- `~/srv` is one git repo: `apps/`, `automations/`, `settings.json`. Every change homie makes is a commit.

## Stacks

- A stack is one `apps/<name>/compose.yml`. Its card shows the stack itself ("media-stack · 5/5 up · 2 updates");
  services are listed inside, each with version, update, restart, logs. `x-homie split` is gone.
- Dashboard: one tile per stack, one link chip per web UI. URL = Caddy route if there is one, else host:port.
  Extra links (not containers) can be added. Per-service settings: hidden from the dashboard, icon, name.

## Automations

- Trigger → action → outputs. Triggers: schedule, container down/unhealthy/recovered, update available/done/failed,
  host thresholds (disk, backup age, Time Machine), webhook/manual.
- Health and update detection are always built in; triggers only decide what happens on their events.
  Today's jobs (backup, offsite, auto-update, check, prune, watch alerts) are default automations.
- Custom actions: `~/srv/automations/<name>.py` using `from homie import …`; editable in the portal, dry run, stop.
- Notifiers are plugins (pigeon, Home Assistant); every automation picks its channels.

## Chat

- Claude Agent SDK inside `homie serve`, homie functions as typed tools, streamed over SSE, real interrupt + timeout.
- Drawer on every page; what you're looking at is attached as removable context. write-automation skill.

## CLI

Noun-first, Typer:

```
homie serve [--demo]
homie stack ls | up | down | restart | update | check [stack[/svc]] | logs stack[/svc] [-f] | new <name> [port]
homie route add <name> <port>
homie auto ls | run <name> [--dry] | new <name>
homie notify test <channel>
homie config get|set <key> [value]
homie backup run|ls
homie setup [step] [--homeassistant]
homie host doctor|stats|timemachine|self-update
```

## Install

Homebrew (decided 2026-12-15, replacing the nix plan: neither Mac has Nix and the setup is small). The release
tarball is the Python package with the built UI and `uv.lock`; the formula depends on `uv`, and `bin/homie` runs
`uv run --frozen` against that lock (one venv per version in ~/.local/share/homie). `homie setup` applies the
Mac's settings (Homebrew apps, power, hostname, SSH, ~/srv, the `homie serve` login agent, the HA VM if on);
`homie host self-update` is `brew upgrade homie` plus a restart.

## Layout

```
homie/          python package (core, stacks, host, plugins, automations, notify, chat, api, cli, sdk.py)
web/            Solid 2 + TS + Vite + Tailwind 4 + Kobalte
skills/         homie, write-automation, extend-homie
tests/          pytest; web has vitest + one playwright smoke test against the fake docker backend
```

## Slices

1. Skeleton: package, settings, plugins, SQLite, FastAPI + SSE, Solid shell, auth, fake docker
2. Stacks: model, CLI, Stacks page, dashboard tiles, live status/stats, logs, update/check
3. Automations: engine, triggers, built-in actions, notifiers, Automations page, run history
4. Custom automations: sdk, `~/srv/automations`, editor, dry run, stop
5. Chat: Agent SDK, homie tools, drawer + context, write-automation skill
6. Host: Homebrew + uv install, `homie host setup`, route/docs stub, ha-vm
7. `migrate.py`, switch minibob, update homelab docs
