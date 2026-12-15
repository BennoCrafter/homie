"""`homie host setup`: make this Mac a home server. Every step is safe to run again."""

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


def stable(path: Path) -> Path:
    """Brew installs into a versioned Cellar folder that goes away on upgrade; opt/homie always points at the current
    one, so a LaunchAgent uses that."""
    return Path(re.sub(r"/Cellar/homie/[^/]+/", "/opt/homie/", str(path)))


def sudo(*argv: str) -> bool:
    return subprocess.run(["sudo", *argv]).returncode == 0


def homebrew(say: Callable[[str], None]) -> None:
    mac = settings.section("mac")
    if not shutil.which("brew"):
        raise RuntimeError("Homebrew is missing: https://brew.sh")
    listed = set(subprocess.run(["brew", "list", "-1"], capture_output=True, text=True).stdout.split())
    for kind, names in (("--cask", mac["casks"]), ("--formula", mac["formulas"])):
        for name in names:
            if name.split("/")[-1] in listed:
                say(f"{name}: installed")
            elif subprocess.run(["brew", "install", kind, name]).returncode == 0:
                say(f"{name}: installed now")
            else:
                say(f"! {name}: brew install failed")


def power(say: Callable[[str], None]) -> None:
    minutes = str(settings.section("mac")["display_sleep_min"])
    sudo(
        "pmset",
        "-a",
        "sleep",
        "0",
        "disksleep",
        "0",
        "displaysleep",
        minutes,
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
    say(f"never sleeps, display sleep {minutes} min, wake-on-LAN, restarts after a power failure")


def hostname(say: Callable[[str], None]) -> None:
    name = settings.section("server")["name"]
    current = subprocess.run(["scutil", "--get", "LocalHostName"], capture_output=True, text=True).stdout.strip()
    if not name or name == current:
        return say(f"{current}.local")
    for key in ("ComputerName", "HostName", "LocalHostName"):
        sudo("scutil", "--set", key, name)
    say(f"reachable as {name}.local")


def ssh(say: Callable[[str], None]) -> None:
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


def remove_agent(label: str) -> bool:
    plist = AGENTS / f"{label}.plist"
    if not plist.exists():
        return False
    subprocess.run(["launchctl", "bootout", f"gui/{os.getuid()}", str(plist)], capture_output=True)
    plist.unlink()
    return True


def jobs(say: Callable[[str], None]) -> None:
    """homie serve at login, restarted when it stops. Agents of older homie versions go."""
    for old in OLD_AGENTS:
        if remove_agent(old):
            say(f"removed {old}")
    homie = shutil.which("homie") or "/opt/homebrew/bin/homie"
    agent("serve", [homie, "serve"])
    say(
        f"homie serve runs at login (log: ~/Library/Logs/homie-serve.log), portal on port {settings.section('server')['port']}"
    )
    if settings.section("mac")["homeassistant"]:
        agent("ha-vm", [str(stable(SCRIPTS / "ha-vm")), "start"], keep_alive=False)
        agent("zigbee-bridge", [str(stable(SCRIPTS / "zigbee-bridge"))])
        say("Home Assistant VM starts at login, Zigbee bridge on :6638")
    else:
        for label in ("com.homie.ha-vm", "com.homie.zigbee-bridge"):
            remove_agent(label)


def folders(say: Callable[[str], None]) -> None:
    from homie.cli.init import init

    init()


STEPS: dict[str, tuple[str, Callable[[Callable[[str], None]], None]]] = {
    "homebrew": ("Homebrew apps and tools from Settings → This Mac", homebrew),
    "power": ("Never sleep, wake-on-LAN, restart after power failure", power),
    "hostname": ("Hostname from Settings → Server → Name", hostname),
    "ssh": ("Remote Login (SSH)", ssh),
    "folders": ("~/srv, its git repo and the built-in automations", folders),
    "jobs": ("homie serve as a login agent (and the HA VM if turned on)", jobs),
}
