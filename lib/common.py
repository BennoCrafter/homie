"""Shared helpers and config, imported by bin/homie, setup.py and every step. macOS only."""
import os
import platform
import re
import shutil
import subprocess
import sys
import threading
import time
import tomllib
from pathlib import Path

SETUP_DIR = Path(__file__).resolve().parent.parent
VERSION = (SETUP_DIR / "VERSION").read_text().strip()
# Brew installs into a versioned Cellar folder that goes away on upgrade; opt/homie always points at
# the current one, so anything that outlives this run (LaunchAgents, the portal mount) uses this
STABLE_DIR = Path(re.sub(r"/Cellar/homie/[^/]+/", "/opt/homie/", str(SETUP_DIR)))

# The server folder: homie.toml, apps/, data/, backups/
SRV_ROOT = Path(os.environ.get("HOMIE_ROOT", "~/srv")).expanduser()
CONFIG_PATH = SRV_ROOT / "homie.toml"
CONFIG_EXAMPLE = SETUP_DIR / "homie.example.toml"


def load_config():
    """homie.toml merged over the example's defaults, so a missing key never breaks a command."""
    with CONFIG_EXAMPLE.open("rb") as f:
        config = tomllib.load(f)
    if CONFIG_PATH.is_file():
        with CONFIG_PATH.open("rb") as f:
            for key, value in tomllib.load(f).items():
                config[key] = {**config[key], **value} if isinstance(value, dict) and key in config else value
    return config


CONFIG = load_config()
SERVER_NAME = CONFIG["name"]
TZ = CONFIG["timezone"]
DISPLAY_SLEEP_MIN = CONFIG["display_sleep_min"]
CASK_APPS = CONFIG["casks"]
BREW_FORMULAS = CONFIG["formulas"]

APPS_DIR = SRV_ROOT / "apps"
DATA_DIR = SRV_ROOT / "data"
BACKUP_DIR = SRV_ROOT / "backups"
BACKUP_KEEP_DAYS = 14
# Installed by Homebrew: this path stays the same across upgrades, so LaunchAgents point here
HOMIE_BIN = Path(shutil.which("homie") or "/opt/homebrew/bin/homie")

# /usr/sbin: netstat and sysctl (stats.py); LaunchAgents start without it
os.environ["PATH"] = f"{Path.home()}/.orbstack/bin:/opt/homebrew/bin:/usr/local/bin:" + os.environ.get("PATH", "") + ":/usr/sbin:/sbin"

BLUE, YEL, RED, GRN, OFF = "\033[1;34m", "\033[1;33m", "\033[1;31m", "\033[1;32m", "\033[0m"


def step(msg):
    print(f"\n{BLUE}==>{OFF} {msg}")


def ok(msg):
    print(f"{GRN}  ✓{OFF} {msg}")


def warn(msg):
    print(f"{YEL}  ! {msg}{OFF}")


def die(msg):
    print(f"{RED}[error]{OFF} {msg}", file=sys.stderr)
    sys.exit(1)


if platform.system() != "Darwin":
    die("This is for macOS only.")
if os.geteuid() == 0:
    die("Run as your normal user (not with sudo). You'll be asked for your password when needed.")

_sudo_keepalive_started = False


def ensure_sudo():
    """Ask for the password once; a background thread keeps sudo alive for all steps."""
    global _sudo_keepalive_started
    subprocess.run(["sudo", "-v"], check=True)
    if _sudo_keepalive_started:
        return

    def keepalive():
        while True:
            time.sleep(50)
            if subprocess.run(["sudo", "-n", "true"], capture_output=True).returncode != 0:
                return

    threading.Thread(target=keepalive, daemon=True).start()
    _sudo_keepalive_started = True


def install_agent(name, argv, trigger):
    """(Re)load LaunchAgent com.homie.<name> running argv; trigger is plist XML (when to run)."""
    label = f"{AGENT_PREFIX}{name}"
    plist = Path.home() / "Library/LaunchAgents" / f"{label}.plist"
    log = Path.home() / "Library/Logs" / f"{name}.log"
    plist.parent.mkdir(parents=True, exist_ok=True)
    log.parent.mkdir(parents=True, exist_ok=True)
    program = "".join(f"<string>{a}</string>" for a in argv)
    plist.write_text(f"""<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>{label}</string>
  <key>ProgramArguments</key>
  <array>{program}</array>
  {trigger}
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>{Path.home()}/.orbstack/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string></dict>
  <key>StandardOutPath</key><string>{log}</string>
  <key>StandardErrorPath</key><string>{log}</string>
</dict>
</plist>
""")
    uid = os.getuid()
    subprocess.run(["launchctl", "bootout", f"gui/{uid}", str(plist)], capture_output=True)
    subprocess.run(["launchctl", "bootstrap", f"gui/{uid}", str(plist)], check=True)
    ok(f"{label} (log: ~/Library/Logs/{name}.log)")


AGENT_PREFIX = "com.homie."


def remove_agent(label):
    plist = Path.home() / "Library/LaunchAgents" / f"{label}.plist"
    if plist.exists():
        subprocess.run(["launchctl", "bootout", f"gui/{os.getuid()}", str(plist)], capture_output=True)
        plist.unlink()
        ok(f"removed old {label}")


def calendar(when):
    """launchd trigger for "HH:MM" (daily) or "sun 05:30" (weekly)."""
    *day, clock = when.split()
    hour, minute = (int(part) for part in clock.split(":"))
    weekday = f"<key>Weekday</key><integer>{['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].index(day[0][:3].lower())}</integer>" if day else ""
    return f"<key>StartCalendarInterval</key><dict>{weekday}<key>Hour</key><integer>{hour}</integer><key>Minute</key><integer>{minute}</integer></dict>"


def every(minutes):
    return f"<key>StartInterval</key><integer>{minutes * 60}</integer>"


def docker_ready():
    return subprocess.run(["docker", "info"], capture_output=True).returncode == 0


def wait_docker(seconds=300):
    for i in range(seconds // 2):
        if docker_ready():
            return True
        if i == 0:
            subprocess.run(["open", "-ga", "OrbStack"], capture_output=True)
        time.sleep(2)
    return False
