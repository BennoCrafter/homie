---
name: extend-homie
description: Add to homie's code: a setting, a notifier, a trigger, an automation action, an API route, a page, a chat tool. Use when changing homie itself (this repo), not when operating a server.
---

# Extending homie

Everything configurable is a plugin (`homie/plugins.py`): a class with `kind`, `name`, `label`, `description` and
`options` (`Option(key, label, default, hint, secret=…, choices=…)`; the default's type is the type). Settings and the
automation editor draw their forms from the options, so a new plugin needs no UI code. Register built-ins in
`plugins.BUILTINS`.

| Add | Where | Base class | Implement |
|---|---|---|---|
| A setting | `homie/core/sections.py` | `Section` | options; read with `settings.section(name)[key]` |
| A notifier | `homie/notifiers/<name>.py` | `Notifier` | `send(title, message, source)`; raise on failure |
| A trigger | `homie/automations/triggers.py` | `Trigger` | `describe()`, and `due(now, last)` or `matches(event, data)` |
| An action | `homie/automations/actions/<area>.py` | `Action` | `run(ctx) -> summary`; `ctx.sh(...)` for commands (Stop kills them), `raise Failed(...)` |
| An event | emit with `events.emit("area.what", **data)` | | add it to `triggers.EVENTS` and a sentence to `actions/basic.py` `DEFAULT_MESSAGES` |

- Secret options go to `secrets.json` automatically (`settings.split`); the browser sees them blank.
- An API route: a module in `homie/api/routes/`, pydantic models for request and response, include it in
  `api/app.py`. Then `pnpm gen` in `web/` so `web/src/lib/schema.ts` has the types; call it from `web/src/lib/api.ts`.
- Live data: `live.publish(topic, data)` from any thread; the UI reads `live[topic]` (`web/src/lib/live.ts`).
  Transient topics (`run:<id>`, `chat:<id>`) aren't kept for new subscribers.
- A page: `web/src/pages/<Name>.tsx`, a `<Match>` in `App.tsx`, an entry in `NAV` (`components/Shell.tsx`). Use the
  components in `components/ui/` (Button, Field, Select, Switch, Modal, Menu, toast, confirm) and the colour tokens in
  `styles.css` (`bg-panel`, `text-muted`, `border-line`, `text-primary`, `.card`).
- A chat tool: `@tool` in `homie/chat/tools.py`, add it to `TOOLS`. Something custom automations should reach: a
  method on `Stacks`/`Host` in `homie/sdk.py`, and a line in `homie/skills/write-automation/SKILL.md`.
- Docker goes through `core/docker.py` (`Real`, and `Fake` for `--demo` and tests). Tests: `tests/`, run with
  `HOMIE_ROOT` in a temp dir (conftest does it).
