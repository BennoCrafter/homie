#!/usr/bin/env python3
# desc: One LaunchAgent running `homie daemon` (starts apps, portal requests, scheduled jobs, watchdog)
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "lib"))
from common import DATA_DIR, HOMIE_BIN, install_agent, remove_agent, step  # noqa: E402

step("Background jobs")
(DATA_DIR / "portal" / "requests").mkdir(parents=True, exist_ok=True)
# Times come from [schedule] in homie.toml and are read when the daemon starts
install_agent("daemon", [HOMIE_BIN, "daemon"], "<key>RunAtLoad</key><true/><key>KeepAlive</key><true/><key>ThrottleInterval</key><integer>10</integer>")

# One agent per job (homie 0.1) and from before homie was packaged
for old in ("up", "requests", "backup", "offsite", "auto-update", "check", "prune", "watch"):
    remove_agent(f"com.homie.{old}")
for old in ("srv-up", "srv-requests", "srv-backup", "srv-auto-update"):
    remove_agent(f"com.homeserver.{old}")
