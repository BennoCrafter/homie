"""`homie setup`: make this Mac a home server. Every step is safe to run again."""

import os
import re
import shutil
import socket
import subprocess
import time
from collections.abc import Callable
from pathlib import Path

from homie.core import paths, settings

AGENTS = Path.home() / "Library/LaunchAgents"
LOGS = Path.home() / "Library/Logs"
OLD_AGENTS = ("com.homie.daemon", "com.homie.chat-server", "com.homie.ha-vm-create")  # homie before 1.0
SCRIPTS = paths.PACKAGE / "host" / "scripts"
CASKS = ("orbstack",)  # Docker
FORMULAS = ("uv", "rclone", "socat")  # homie runs on uv; rclone: offsite copies; socat: the Zigbee bridge
DISPLAY_SLEEP_MIN = 15  # the Mac never sleeps; its screen does
LAUNCHER = Path.home() / ".local/share/homie/homie-serve"  # Full Disk Access is granted to this file


def stable(path: Path) -> Path:
    """Brew installs into a versioned Cellar folder that goes away on upgrade; opt/homie always points at the current
    one, so a LaunchAgent uses that."""
    return Path(re.sub(r"/Cellar/homie/[^/]+/", "/opt/homie/", str(path)))


def sudo(*argv: str) -> bool:
    return subprocess.run(["sudo", *argv]).returncode == 0


def homebrew(say: Callable[[str], None], **_) -> None:
    if not shutil.which("brew"):
        raise RuntimeError("Homebrew is missing: https://brew.sh")
    listed = set(subprocess.run(["brew", "list", "-1"], capture_output=True, text=True).stdout.split())
    for kind, names in (("--cask", CASKS), ("--formula", FORMULAS)):
        for name in names:
            if name in listed:
                say(f"{name}: installed")
            elif subprocess.run(["brew", "install", kind, name]).returncode == 0:
                say(f"{name}: installed now")
            else:
                say(f"! {name}: brew install failed")


def power(say: Callable[[str], None], **_) -> None:
    sudo(
        "pmset",
        "-a",
        "sleep",
        "0",
        "disksleep",
        "0",
        "displaysleep",
        str(DISPLAY_SLEEP_MIN),
        "powernap",
        "0",
        "womp",
        "1",
        "autorestart",
        "1",
        "tcpkeepalive",
        "1",
    )
    subprocess.run(["sudo", "systemsetup", "-setrestartfreeze", "on"], capture_output=True)
    say(f"never sleeps, display sleep {DISPLAY_SLEEP_MIN} min, wake-on-LAN, restarts after a power failure")


def hostname(say: Callable[[str], None], **_) -> None:
    name = settings.section("server")["name"]
    current = subprocess.run(["scutil", "--get", "LocalHostName"], capture_output=True, text=True).stdout.strip()
    if not name or name == current:
        return say(f"{current}.local")
    for key in ("ComputerName", "HostName", "LocalHostName"):
        sudo("scutil", "--set", key, name)
    say(f"reachable as {name}.local")


def ssh(say: Callable[[str], None], **_) -> None:
    def on() -> bool:
        try:
            with socket.create_connection(("localhost", 22), timeout=1):
                return True
        except OSError:
            return False

    if on():
        return say("on")
    subprocess.run(["sudo", "systemsetup", "-setremotelogin", "on"], capture_output=True)
    time.sleep(1)
    say("on" if on() else "! macOS blocked it: System Settings › General › Sharing › Remote Login")


def folders(say: Callable[[str], None], **_) -> None:
    """~/srv, its git repo and the built-in automations."""
    from homie.automations import engine
    from homie.core import gitops

    for folder in (paths.APPS, paths.DATA, paths.BACKUPS, paths.AUTOMATIONS):
        folder.mkdir(parents=True, exist_ok=True)
    gitops.ensure_repo()
    engine.ensure_defaults()
    say(f"{paths.SRV}: stacks go in apps/<name>/compose.yml (or `homie stack new <name> <port>`)")


def agent(name: str, argv: list[str], keep_alive: bool = True) -> None:
    """(Re)load LaunchAgent com.homie.<name>, started at login, logging to ~/Library/Logs/homie-<name>.log."""
    label = f"com.homie.{name}"
    plist = AGENTS / f"{label}.plist"
    log = LOGS / f"homie-{name}.log"
    AGENTS.mkdir(parents=True, exist_ok=True)
    LOGS.mkdir(parents=True, exist_ok=True)
    program = "".join(f"<string>{a}</string>" for a in argv)
    path = f"{Path.home()}/.orbstack/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
    plist.write_text(f"""<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>{label}</string>
  <key>ProgramArguments</key><array>{program}</array>
  <key>RunAtLoad</key><true/>
  {"<key>KeepAlive</key><true/>" if keep_alive else ""}
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>{path}</string><key>HOMIE_ROOT</key><string>{paths.SRV}</string></dict>
  <key>StandardOutPath</key><string>{log}</string>
  <key>StandardErrorPath</key><string>{log}</string>
</dict>
</plist>
""")
    uid = os.getuid()
    subprocess.run(["launchctl", "bootout", f"gui/{uid}", str(plist)], capture_output=True)
    subprocess.run(["launchctl", "bootstrap", f"gui/{uid}", str(plist)], check=True)


def launcher() -> Path:
    """Build homie-serve.c into LAUNCHER, only when the source changed: a new build is a new binary for macOS, and
    its Full Disk Access would have to be granted again."""
    source = SCRIPTS / "homie-serve.c"
    built = LAUNCHER.with_suffix(".c")
    if not LAUNCHER.exists() or not built.exists() or built.read_bytes() != source.read_bytes():
        LAUNCHER.parent.mkdir(parents=True, exist_ok=True)
        subprocess.run(["cc", "-O2", "-o", str(LAUNCHER), str(source)], check=True)
        shutil.copyfile(source, built)
    return LAUNCHER


def remove_agent(label: str) -> bool:
    plist = AGENTS / f"{label}.plist"
    if not plist.exists():
        return False
    subprocess.run(["launchctl", "bootout", f"gui/{os.getuid()}", str(plist)], capture_output=True)
    plist.unlink()
    return True


def jobs(say: Callable[[str], None], homeassistant: bool = False) -> None:
    """homie serve at login, restarted when it stops; with --homeassistant the HA VM and the Zigbee bridge too.
    Without the flag HA agents that are there stay (they were set up on purpose)."""
    for old in OLD_AGENTS:
        if remove_agent(old):
            say(f"removed {old}")
    homie = shutil.which("homie") or "/opt/homebrew/bin/homie"
    agent("serve", [str(launcher()), homie, "serve"])
    say(
        f"homie serve runs at login (log: ~/Library/Logs/homie-serve.log), portal on port {settings.section('server')['port']}"
    )
    say(f"Give {LAUNCHER} Full Disk Access (System Settings → Privacy & Security), so the chat can reach /Volumes")
    if homeassistant:
        agent("ha-vm", [str(stable(SCRIPTS / "ha-vm")), "start"], keep_alive=False)
        agent("zigbee-bridge", [str(stable(SCRIPTS / "zigbee-bridge"))])
        say(
            "Home Assistant VM starts at login, Zigbee bridge on :6638 (new Mac: run `ha-vm create` once at the screen)"
        )


STEPS: dict[str, tuple[str, Callable[..., None]]] = {
    "homebrew": (f"Homebrew: {', '.join(CASKS + FORMULAS)}", homebrew),
    "power": ("Never sleep, wake-on-LAN, restart after a power failure", power),
    "hostname": ("Hostname from Settings → Advanced → Name", hostname),
    "ssh": ("Remote Login (SSH)", ssh),
    "folders": ("~/srv, its git repo and the built-in automations", folders),
    "jobs": ("homie serve as a login agent (--homeassistant: the HA VM too)", jobs),
}
