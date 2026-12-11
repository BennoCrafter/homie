"""What homie tells the outside world: the portal's data files and Home Assistant notifications.

The portal (no Docker access) shows these files on /admin:
  updates.json        per unit (an app, or "<app>/<service>" split off with x-homie in compose.yml): state, at,
                      version, latest, updateAvailable, running, containers, checkedAt, source, port, and services:
                      per service version, latest, updateAvailable, source, releases (GitHub release notes) or
                      commits + recentCommits (built from the app's clone or a git URL)
  updates-log.jsonl   history, one JSON object per line: app, action, state, at, source, from, to, output
  health.json         checks from `homie watch`
  backups.json        app backups, the offsite copy and Time Machine, from `homie watch` and after a Run now
  logs/<unit>.log     first line: unix time taken, then `docker compose logs` ("/" in a unit written as "+")
and drops requests/<action>@<unit> files ("+" for "/" again) that `homie process-requests` handles. It also writes
timemachine.json ({"registered": bool}): whether homie shows and watches this Mac's Time Machine.
"""
import fcntl
import json
import os
import time
import urllib.request
from contextlib import contextmanager
from pathlib import Path

from common import CONFIG, DATA_DIR, SRV_ROOT, warn

PORTAL_DATA = DATA_DIR / "portal"
STATUS_PATH = PORTAL_DATA / "updates.json"
LOG_PATH = PORTAL_DATA / "updates-log.jsonl"
HEALTH_PATH = PORTAL_DATA / "health.json"
AUTO_PATH = PORTAL_DATA / "autoupdate.json"
BACKUPS_PATH = PORTAL_DATA / "backups.json"
TIMEMACHINE_PATH = PORTAL_DATA / "timemachine.json"
LOGS_DIR = PORTAL_DATA / "logs"
REQUESTS_DIR = PORTAL_DATA / "requests"
# homie's own bookkeeping (watch state, last offsite sync, …)
STATE_DIR = SRV_ROOT / ".homie"
LOG_KEEP = 500
OUTPUT_KEEP = 4000  # characters of command output kept for a failed action


def read_json(path, default):
    try:
        return json.loads(Path(path).read_text())
    except (OSError, ValueError):
        return default


def write_json(path, value):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(value, indent=2))
    tmp.replace(path)


@contextmanager
def locked():
    """Jobs run from several LaunchAgents at once; serialize read-modify-write of the shared files."""
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    with open(STATE_DIR / "lock", "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        yield


def set_status(app, **fields):
    with locked():
        status = read_json(STATUS_PATH, {})
        status[app] = {**status.get(app, {}), **fields}
        write_json(STATUS_PATH, status)


def log(app, action, state, **extra):
    # Who asked: the daemon sets HOMIE_SOURCE for its jobs ("portal" for buttons, "schedule"); anything else is a terminal
    source = os.environ.get("HOMIE_SOURCE", "cli")
    entry = {"app": app, "action": action, "state": state, "at": int(time.time()), "source": source, **extra}
    if entry.get("output"):
        entry["output"] = entry["output"][-OUTPUT_KEEP:]
    with locked():
        try:
            lines = LOG_PATH.read_text().splitlines()[-(LOG_KEEP - 1):]
        except OSError:
            lines = []
        LOG_PATH.parent.mkdir(parents=True, exist_ok=True)
        tmp = LOG_PATH.with_name(LOG_PATH.name + ".tmp")
        tmp.write_text("\n".join([*lines, json.dumps(entry)]) + "\n")
        tmp.replace(LOG_PATH)


def notify(title, message, push=False):
    """Home Assistant: `push` goes to the phone (notify.<push>), everything else to the HA panel only."""
    config = CONFIG["notify"]
    print(f"[notify] {title}: {message}")
    if not config["ha_url"] or not config["ha_token_file"]:
        return
    service = config["push"] if push and config["push"] else "persistent_notification"
    try:
        token = Path(config["ha_token_file"]).expanduser().read_text().strip()
        request = urllib.request.Request(
            f"{config['ha_url'].rstrip('/')}/api/services/notify/{service}",
            data=json.dumps({"title": title, "message": message}).encode(),
            headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
        )
        urllib.request.urlopen(request, timeout=10).close()
    except Exception as error:  # a broken notification must never break the job that sent it
        warn(f"Home Assistant notification failed: {error}")
