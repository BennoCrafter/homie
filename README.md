# homie

Your Mac home server's buddy. homie runs your Docker Compose stacks, updates and backs them up, watches them, runs
your automations, and gives you a portal with a dashboard, live stats and Claude to ask.

```sh
brew tap bennocrafter/homie https://github.com/BennoCrafter/homie
brew install bennocrafter/homie/homie
homie setup             # orbstack, uv, rclone, power, hostname, SSH, ~/srv, and `homie serve` at login
```

Then open `http://<this mac>:8000` and make the admin account. Without a login people see the dashboard and can ask the
chat (which can only look); users also see stacks, logs and stats; admins can change everything.

## How it works

One process, `homie serve`, runs on the Mac (not in a container): the portal and its API, the automations, the health
checks and the chat. It talks to Docker directly, so buttons act at once, and pushes changes to the browser over one
live stream.

```
~/srv/                       one git repo; homie commits every change it makes
  apps/<stack>/compose.yml   a stack: its services are the compose services. Data: ${DATA} = data/<stack>
  apps/<stack>/backup.sh     optional; run by the "Back up apps" automation with $DATA and $BACKUP
  automations/<name>.py      your own automation actions (Python, `from homie import …`)
  settings.json              settings, notification channels, automations, how stacks show on the dashboard
  secrets.json               tokens and the password hash (not in git)
  data/  backups/            app data and backups (not in git); data/homie/homie.db: runs, history, chats
```

- **Stacks**: a stack card is the compose file (media-stack, paperless-ngx); its services sit inside with their own
  state, version, update, restart and logs. The dashboard is laid out like a phone's home screen: groups of app icons, links and widgets (host, updates, runs, a stack's status), arranged in place.
- **Automations**: a trigger (schedule, an event like "container down" or "update available", a webhook) runs an
  action (back up, update, restart, prune, a message, a command, or your own Python) and tells channels you pick
  (pigeon/Discord, Home Assistant). The nightly jobs and alerts are automations you can change.
- **Chat**: Claude Code on the Mac, in a drawer on every page, with what you're looking at attached. It can read logs,
  act on stacks and write automations (and try them) for you.

## Commands

```
homie serve [--demo]                                   the portal and everything else (the login agent runs this)
homie stack ls | up | stop | restart | update | check [stack[/service]] | logs <target> [-f] | new <name> <port>
homie auto ls | run <name> [--dry] | new <name>
homie route add <name> <port>                         Caddy: <name>.<domain> → port
homie config get | set section.option value
homie setup [step] [--homeassistant]                  make this Mac a home server (safe to run again)
homie host doctor | stats | timemachine | self-update
```

## Developing

```sh
uv sync && uv run pytest -q                  # Python: settings, stacks, automations, chat, API
uv run ruff check homie tests && uv run ruff format homie tests
uv run homie serve --demo --port 8000        # fake stacks and stats in a temp ~/srv, any machine
cd web && pnpm install && pnpm dev           # the UI on :5173, API proxied to :8000
pnpm gen                                     # TypeScript types from the API's models (after changing them)
pnpm test && pnpm e2e                        # vitest; Playwright against the demo server
```

The backend is the `homie/` package: `core/` (paths, settings, SQLite, Docker, git), `stacks/`, `automations/`
(engine, triggers, actions, custom Python), `notifiers/`, `host/` (stats, health, Time Machine, setup), `chat/`,
`api/` (FastAPI routes), `cli/`, and `sdk.py` (what custom automations import). The UI is Solid + TypeScript +
Tailwind in `web/` and builds into `homie/web`. How to add things: `.claude/skills/extend-homie/SKILL.md`.
