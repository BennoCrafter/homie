---
name: write-automation
description: Write or fix a custom homie automation action in ~/srv/automations/<name>.py. Use when the user wants homie to do something on a schedule or event that no built-in action does, or a custom action fails.
---

# Write a custom automation action

A custom action is one Python file in `~/srv/automations/<name>.py` (name: lowercase, digits, `_`). homie lists it as the
action "<label>"; an automation (Automations page) then decides when it runs and who hears about it. Don't put the
schedule in the file.

## The file

```python
"""One line: what it does."""

from homie import Failed, Option, automation, host, notify, stacks


@automation(
    label="Restart Jellyfin when slow",  # plain literals: homie reads these without running the file
    description="Pings Jellyfin; restarts it when it answers slower than the limit.",
    options=[Option("max_ms", "Slowest answer (ms)", 2000, "Restart above this.")],
)
def run(ctx):
    ms = host.ping_ms("http://localhost:8096/health")
    ctx.log(f"Jellyfin answered in {ms:.0f} ms")
    if ms <= ctx.options["max_ms"]:
        return "fast enough"
    if ctx.dry_run:
        return "would restart"
    if not stacks.restart("jellyfin"):
        raise Failed("restart failed")
    return f"restarted (was {ms:.0f} ms)"
```

- `Option(key, label, default, hint)`: the default's type is the option's type (bool, int, float, str, list[str]);
  `choices=[("a", "A"), ...]` for a fixed pick. The user fills them in the automation editor.
- `ctx.options`, `ctx.event` (what triggered it: `{"name": "container.down", "stack": ..., "service": ...}` or `{}`),
  `ctx.log(text)`, `ctx.sh("cmd", "arg")` (output logged, False on failure), `ctx.dry_run`.
- Return a one-line summary: it is what notifications say. Raise `Failed("why")` when it didn't work.
- `stacks`: `ls()`, `get(name)`, `start/stop/restart/update(target)` → bool, `check()`, `logs(target, tail)`.
  A target is `stack` or `stack/service`.
- `host`: `stats()`, `disk_percent()`, `ping_ms(url)`. `notify(message, title=..., channels=None)` sends right away.
  `setting(section, key)` reads homie's settings.
- Each run is its own process with a timeout; Stop kills it. Standard library only (no pip installs).
- Honour `ctx.dry_run`: change nothing, log what you would do.

## Steps

1. Look first: `list_stacks`, `list_automations` (maybe a built-in action already does it: backup, update, restart,
   message, script…).
2. Write the file with the Write tool.
3. `try_automation_code` with `dry_run: true`, read the output, fix until it works; then once for real if the user agrees.
4. Tell the user to add an automation with this action on the Automations page (or say which built-in trigger fits:
   a schedule like `03:00`/`every 15m`, or an event like `container.unhealthy`).
