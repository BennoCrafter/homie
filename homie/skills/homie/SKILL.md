---
name: homie
description: Operate the home server managed by homie: compose stacks in ~/srv/apps, automations, backups, settings and the portal. Use for anything about apps, updates, backups or this server.
---

# homie

homie runs as one process, `homie serve` (a launchd agent), serving the portal and running automations.

## ~/srv (one git repo; homie commits its own changes)

```
apps/<stack>/compose.yml   a stack; its services are the compose services. Data: ${DATA} = data/<stack>
apps/<stack>/backup.sh     optional, run nightly with $DATA and $BACKUP (= backups/<stack>)
automations/<name>.py      custom actions (write-automation skill)
settings.json              settings, channels, automations, stack portal settings (no secrets)
secrets.json               secrets: never print or commit
data/homie/homie.db        runs, history, chats (SQLite)
```

## Doing things

Prefer the homie tools (list_stacks, stack_logs, stack_action, check_updates, health, recent_runs). On the command line:

```
homie stack ls | up | stop | restart | update | check [stack[/service]] | logs <target> [-f] | new <name> [port]
homie auto ls | run <name> [--dry] | new <name>
homie config get | set section.option value
homie host doctor
homie setup [step]     # the Mac: Homebrew apps, power, hostname, SSH, the homie agent
```

- New app: `homie stack new <name> <port>` writes a compose file from a template (and a Caddy route and docs page when
  those are set up); edit it, then `homie stack up <name>`.
- After editing a compose file by hand: `homie stack up <stack>`; homie commits the change within minutes.
- Ask before stopping, updating or deleting. Secrets go in `apps/<stack>/.env` (not in git).
