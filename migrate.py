"""One-off: move a homie 0.x server (~/srv with homie.toml, the portal container, apps/ as the git repo) to homie 1.0.
Throwaway: delete this file once minibob runs 1.0. Run with homie 1.0's Python, on the server:

    ~/.local/share/homie/venv-1.0.0/bin/python migrate.py --dry-run   # shows what it would do
    ~/.local/share/homie/venv-1.0.0/bin/python migrate.py
    HOMIE_ROOT=/tmp/srv-copy … migrate.py --trial                         # on a copy, old homie keeps running

Nothing is deleted: homie.toml, ~/srv/.homie and the old portal data move to ~/srv/data/homie/v0/.
"""

import json
import re
import shutil
import subprocess
import sys
import tomllib
from collections import Counter
from pathlib import Path

from homie.automations import engine
from homie.core import db, gitops, paths, settings
from homie.stacks import model

DRY = "--dry-run" in sys.argv
TRIAL = "--trial" in sys.argv  # on a copy of ~/srv: leaves the running old homie and ~/Library alone
OLD_PORTAL = paths.DATA / "portal"
V0 = paths.STATE / "v0"
HOME = Path.home()


def do(text: str, fn=None, *args) -> None:
    print(("would " if DRY else "") + text)
    if not DRY and fn:
        fn(*args)


def read(path: Path, default):
    try:
        return json.loads(path.read_text()) if path.suffix == ".json" else tomllib.loads(path.read_text())
    except (OSError, ValueError):
        return default


toml = read(paths.SRV / "homie.toml", {})
portal = read(OLD_PORTAL / "config.json", {})
auth = read(OLD_PORTAL / "auth.json", {})
stopped = read(paths.SRV / ".homie" / "stopped.json", [])
auto = read(OLD_PORTAL / "autoupdate.json", [])
if not toml:
    sys.exit("No ~/srv/homie.toml: nothing to migrate (or it ran already).")


# ---- 1. stop the old homie: its daemon (with the chat server) and the portal container ----
uid = subprocess.run(["id", "-u"], capture_output=True, text=True).stdout.strip()
for label in () if TRIAL else ("com.homie.daemon", "com.homie.ha-vm-create"):
    plist = HOME / "Library/LaunchAgents" / f"{label}.plist"
    if plist.exists():
        do(
            f"stop and remove {label}",
            lambda p=plist: (subprocess.run(["launchctl", "bootout", f"gui/{uid}", str(p)]), p.unlink()),
        )
if (paths.APPS / "portal").is_dir() and not TRIAL:
    do(
        "take down the portal container",
        subprocess.run,
        ["docker", "compose", "-f", str(paths.APPS / "portal/compose.yml"), "down"],
    )


# ---- 2. one git repo for ~/srv: apps/.git moves up, history kept (git sees the files as moved into apps/) ----
def move_git() -> None:
    shutil.move(str(paths.APPS / ".git"), str(paths.SRV / ".git"))
    ignore = paths.SRV / ".gitignore"
    ignore.write_text(gitops.GITIGNORE + "/docs/\n/vm/\nhomie.toml*\n.homie/\n")


if (paths.APPS / ".git").is_dir() and not (paths.SRV / ".git").exists():
    do("move apps/.git to ~/srv/.git", move_git)


# ---- 3. settings ----
notify, sched = toml.get("notify", {}), toml.get("schedule", {})
sections = {
    "server": {"name": toml.get("name", "homeserver"), "timezone": toml.get("timezone", "Europe/Berlin")},
    "mac": {
        "display_sleep_min": toml.get("display_sleep_min", 15),
        "casks": toml.get("casks", []),
        "formulas": toml.get("formulas", []),
        "homeassistant": (HOME / "Library/LaunchAgents/com.homie.ha-vm.plist").exists(),
    },
    "caddy": toml.get("caddy", {}),
    "docs": toml.get("docs", {}),
    "git": {"remote": toml.get("git", {}).get("remote", "")},
    "health": {
        "disk_percent": notify.get("disk_percent", 85),
        "backup_max_age_hours": notify.get("backup_max_age_hours", 36),
    },
    "backups": {
        "offsite_remote": toml.get("offsite", {}).get("remote", ""),
        "offsite_data": toml.get("offsite", {}).get("data", []),
    },
}

channels, secrets = [], {}
if notify.get("ha_url"):
    token_file = Path(notify.get("ha_token_file", "")).expanduser()
    channels.append(
        {
            "id": "ha",
            "type": "homeassistant",
            "name": "Home Assistant (phone)",
            "options": {"url": notify["ha_url"], "service": notify.get("push") or "persistent_notification"},
        }
    )
    if token_file.is_file():
        secrets["channel.ha"] = {"token": token_file.read_text().strip()}
if (paths.APPS / "pigeon").is_dir():
    channels.append(
        {
            "id": "pigeon",
            "type": "pigeon",
            "name": "Discord (pigeon)",
            "options": {"url": "http://localhost:8015", "prefix": "homie-"},
        }
    )
if auth.get("password"):
    secrets["auth"] = {"password": auth["password"]}  # same PBKDF2 format: the portal password stays the same

# the built-in automations, at the times homie.toml had
times = {"backup": "backup", "offsite": "offsite", "update": "auto_update", "check": "check", "prune": "prune"}


def automations() -> list[dict]:
    out = []
    for name, t, t_opts, a, a_opts, notify_on in engine.DEFAULTS:
        if t == "schedule" and times.get(a) in sched:
            t_opts = {"when": sched[times[a]]}
        out.append(
            engine.prepare(
                {
                    "name": name,
                    "trigger": {"type": t, "options": t_opts},
                    "action": {"type": a, "options": a_opts},
                    "outputs": None,
                    "notify_on": notify_on,
                }
            )
        )
    return out


# ---- 4. the dashboard: old tiles → stack settings and links ----
def icon(value: str) -> str:
    value = (value or "").strip()
    if value.startswith(("./data/icons/", "data/icons/")):
        return "/icons/" + value.rsplit("/", 1)[1]
    if value.startswith(("./data/", "data/")):
        return "/icons/" + value.rsplit("/", 1)[1]
    return value.replace("lucide: ", "lucide:")


host = toml.get("name", "localhost")
stacks, links = {}, []
entries = portal.get("services", [])
for stack in model.names():
    mine = [e for e in entries if e.get("app") == stack]
    ports = {p for spec in model.services(stack).values() for p in model.published_ports(spec)}
    own = [e for e in mine if e.get("port") in ports]
    for e in mine:
        if e not in own and not e.get("hidden"):  # a tile on another stack's or the host's port: a plain link
            links.append(
                {
                    "name": e["name"],
                    "url": f"http://{host}.local:{e['port']}",
                    "icon": icon(e.get("icon", "")),
                    "description": e.get("desc", ""),
                    "group": e.get("group", ""),
                }
            )
    cfg = {
        "dashboard": bool(own),
        "auto_update": stack in auto,
        "links": {str(p): {"hidden": True} for p in ports},  # ports without an old tile aren't web UIs people used
        "group": Counter(e.get("group", "") for e in own).most_common(1)[0][0] if own else "",
    }
    for e in own:
        cfg["links"][str(e["port"])] = {"label": e["name"], "hidden": bool(e.get("hidden"))}
    if len(own) == 1:
        cfg |= {"label": own[0]["name"], "icon": icon(own[0].get("icon", "")), "description": own[0].get("desc", "")}
    stacks[stack] = cfg
for e in entries:
    if not e.get("app") and e.get("url"):
        links.append(
            {
                "name": e["name"],
                "url": e["url"],
                "icon": icon(e.get("icon", "")),
                "description": e.get("desc", ""),
                "group": e.get("group", ""),
            }
        )
appearance = {
    "title": portal.get("title", ""),
    "subtitle": portal.get("subtitle", ""),
    "logo": icon(portal.get("titleImage", "")),
}

print(f"stacks on the dashboard: {', '.join(s for s, c in stacks.items() if c['dashboard'])}")
print(f"extra links: {', '.join(x['name'] for x in links)}")
print(f"channels: {', '.join(c['name'] for c in channels)}; password kept: {'auth' in secrets}")


def write_settings() -> None:
    for name, values in sections.items():
        settings.save_section(name, values)
    settings.update(
        {
            "channels": channels,
            "stacks": stacks,
            "links": links,
            "appearance": appearance,
            "automations": automations(),
        },
        "homie 1.0 settings",
    )
    for scope, value in secrets.items():
        settings.put_secret(scope, value)
    if stopped:
        db.put("stopped", stopped)


do("write settings.json and secrets.json", write_settings)

# ---- 5. icons, compose files, the old portal stack ----
if (OLD_PORTAL / "icons").is_dir() or portal.get("titleImage"):

    def copy_icons() -> None:
        (paths.STATE / "icons").mkdir(parents=True, exist_ok=True)
        for f in (OLD_PORTAL / "icons").glob("*") if (OLD_PORTAL / "icons").is_dir() else []:
            shutil.copy2(f, paths.STATE / "icons" / f.name)
        if (logo := OLD_PORTAL / Path(portal.get("titleImage", "")).name).is_file():
            shutil.copy2(logo, paths.STATE / "icons" / logo.name)

    do("copy the portal's icons to data/homie/icons", copy_icons)

for stack in model.names():
    file = paths.APPS / stack / "compose.yml"
    if file.is_file() and re.search(r"^x-homie:.*\n", file.read_text(), re.M):
        do(
            f"remove x-homie split from {stack}",
            lambda f=file: f.write_text(re.sub(r"^x-homie:.*\n", "", f.read_text(), flags=re.M)),
        )
if (paths.APPS / "portal").is_dir():
    do("remove apps/portal (homie serves the portal itself now)", shutil.rmtree, paths.APPS / "portal")


# ---- 6. old files aside, commit ----
def put_aside() -> None:
    V0.mkdir(parents=True, exist_ok=True)
    for old in [paths.SRV / "homie.toml", *paths.SRV.glob("homie.toml.bak*"), paths.SRV / ".homie", OLD_PORTAL]:
        if old.exists():
            shutil.move(str(old), str(V0 / old.name))
    for log in [] if TRIAL else HOME.glob("Library/Logs/*.log"):
        if log.stem in (
            "srv-auto-update",
            "srv-backup",
            "srv-requests",
            "srv-up",
            "daemon",
            "process-requests",
            "requests",
            "chat-server",
        ):
            log.unlink()


do(f"move homie.toml, .homie and data/portal to {V0}; delete old job logs", put_aside)
do(
    "commit everything",
    gitops.commit,
    "homie 1.0: one repo for ~/srv, settings.json, no portal container",
    sections["git"]["remote"],
)
print("\nNext: homie host setup jobs   (starts homie serve; the HA VM agents too if they were on)")
