#!/usr/bin/env python3
# desc: LaunchAgents for every homie job (start at login, backups, updates, checks, watchdog)
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "lib"))
from common import CONFIG, DATA_DIR, HOMIE_BIN, calendar, every, install_agent, remove_agent, step  # noqa: E402

schedule = CONFIG["schedule"]
requests = DATA_DIR / "portal" / "requests"

# name -> (homie command, launchd trigger). Times come from [schedule] in homie.toml.
JOBS = {
    "up": ("up", "<key>RunAtLoad</key><true/>"),
    "requests": ("process-requests", f"<key>WatchPaths</key><array><string>{requests}</string></array>"),
    "backup": ("backup", calendar(schedule["backup"])),
    "offsite": ("offsite", calendar(schedule["offsite"])),
    "auto-update": ("auto-update", calendar(schedule["auto_update"])),
    "check": ("check", calendar(schedule["check"])),
    "prune": ("prune", calendar(schedule["prune"])),
    "watch": ("watch", every(schedule["watch_minutes"])),
}

step("Background jobs")
requests.mkdir(parents=True, exist_ok=True)
for name, (command, trigger) in JOBS.items():
    install_agent(name, [HOMIE_BIN, command], trigger)

# Agents from before homie was packaged (srv in a git checkout)
for old in ("srv-up", "srv-requests", "srv-backup", "srv-auto-update"):
    remove_agent(f"com.homeserver.{old}")
