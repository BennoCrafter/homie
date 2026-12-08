"""Proton VPN through gluetun (apps/vpn, made by `homie setup vpn`) and which apps use it.

The portal's VPN panel writes PORTAL_DATA/vpn.json:
  {"enabled": bool, "apps": {"<app>": {"route": bool, "off": "direct" | "pause"}}}
and asks for `vpn@all`, which runs apply() here. An app routed through the VPN gets
apps/<app>/compose.vpn.yml, which compose() adds after its compose file: every service joins
gluetun's network (network_mode container:gluetun) and its published ports move to gluetun
(apps/vpn/compose.vpn.yml). VPN off stops gluetun; an app set to "direct" then loses the
override and runs without VPN, one set to "pause" keeps it and is stopped, so it never goes
online without the tunnel. `vpn-status@all` writes vpn-status.json (traffic from docker stats).

shortcut: all services of a routed app share gluetun's network, so they reach each other on
localhost, not by service name, and two routed apps can't listen on the same port. Fine for
single-container apps (downloaders); split an app if it needs more.
"""
import json
import subprocess
import time

from common import APPS_DIR
from compose import apps, compose, services
from report import PORTAL_DATA, STATE_DIR, log, read_json, write_json

APP = "vpn"
CONTAINER = "gluetun"
STATE_PATH = PORTAL_DATA / "vpn.json"
STATUS_PATH = PORTAL_DATA / "vpn-status.json"
OVERRIDE = "compose.vpn.yml"
HEADER = "# Written by homie from the VPN panel in /admin: don't edit, change it there.\n"


def read_state():
    """vpn.json with every value checked: it comes from the LAN-facing portal."""
    state = read_json(STATE_PATH, {})
    state = state if isinstance(state, dict) else {}
    routes = state.get("apps") if isinstance(state.get("apps"), dict) else {}
    return {
        "enabled": state.get("enabled") is True,
        "apps": {app: {"route": route.get("route") is True, "off": "pause" if route.get("off") == "pause" else "direct"}
                 for app, route in routes.items() if isinstance(route, dict)},
    }


def port_spec(port):
    """A port from `docker compose config --format json` back in short syntax: "127.0.0.1:8080:80/tcp"."""
    host_ip = f"{port['host_ip']}:" if port.get("host_ip") else ""
    published = f"{port['published']}:" if port.get("published") else ""
    return f"{host_ip}{published}{port['target']}/{port.get('protocol', 'tcp')}"


def app_override(app_services):
    """compose.vpn.yml for a routed app. `!reset` drops what Docker refuses next to network_mode container:."""
    lines = [HEADER, "services:\n"]
    for name in app_services:
        lines.append(f"  {json.dumps(name)}:\n    network_mode: \"container:{CONTAINER}\"\n")
        lines.append("    ports: !reset []\n    networks: !reset null\n    hostname: !reset null\n"
                     "    extra_hosts: !reset []\n    dns: !reset []\n    mac_address: !reset null\n")
    return "".join(lines)


def gluetun_override(ports):
    """apps/vpn/compose.vpn.yml: the routed apps' ports, published by gluetun (added to its own)."""
    return HEADER + f"services:\n  {CONTAINER}:\n    ports:\n" + "".join(f"      - {json.dumps(p)}\n" for p in ports)


def write_if_changed(path, text):
    """Write text, or remove the file for None; True if anything changed."""
    old = path.read_text() if path.exists() else None
    if old == text:
        return False
    if text is None:
        path.unlink()
    else:
        path.write_text(text)
    return True


def paused(state):
    """Apps that stay stopped while the VPN is off (with gluetun itself)."""
    if state["enabled"]:
        return set()
    return {APP} | {app for app, route in state["apps"].items() if route["route"] and route["off"] == "pause"}


def apply():
    """Bring overrides, gluetun and the routed apps in line with vpn.json."""
    state = read_state()
    if APP not in apps():
        log(APP, "vpn", "failed", output="No VPN set up: run `homie setup vpn` on the server")
        return False
    routed = [app for app in apps() if app not in (APP, "portal") and state["apps"].get(app, {}).get("route")]
    stopped_path = STATE_DIR / "stopped.json"
    # Stopped on purpose, minus what an earlier apply paused (always an app with an override)
    attached = {app for app in apps() if (APPS_DIR / app / OVERRIDE).exists()}
    stopped = set(read_json(stopped_path, [])) - {APP, *routed, *attached}
    ports, changed = [], []
    for app in apps():
        if app == APP:
            continue
        attach = app in routed and (state["enabled"] or state["apps"][app]["off"] == "pause")
        base = services(app, base=True) if attach else {}
        ports += [port_spec(p) for spec in base.values() for p in spec.get("ports") or []]
        if write_if_changed(APPS_DIR / app / OVERRIDE, app_override(base) if attach else None):
            changed.append(app)
    write_if_changed(APPS_DIR / APP / OVERRIDE, gluetun_override(ports) if ports else None)

    results = []
    if state["enabled"]:
        results.append(compose(APP, "up", "-d", capture=True))
        # gluetun may have been recreated: the routed apps have to join its new network
        results += [compose(app, "up", "-d", "--force-recreate", capture=True) for app in routed]
    else:
        results.append(compose(APP, "stop", capture=True))
        for app in routed:
            pause = state["apps"][app]["off"] == "pause"
            results.append(compose(app, "stop", capture=True) if pause else compose(app, "up", "-d", capture=True))
    # Routing turned off for these: back on their own network
    results += [compose(app, "up", "-d", capture=True) for app in changed if app not in routed and app not in stopped]
    # watch doesn't alert about what is stopped on purpose
    write_json(stopped_path, sorted(stopped | paused(state)))
    good = all(done for done, _ in results)
    log(APP, "vpn", "ok" if good else "failed", output="" if good else "".join(output for done, output in results if not done))
    write_status()
    return good


def write_status():
    """vpn-status.json for the portal: is gluetun running, its traffic since it started, and the apps it can route."""
    inspect = subprocess.run(["docker", "inspect", "-f", "{{.State.Running}}", CONTAINER], capture_output=True, text=True)
    running = inspect.stdout.strip() == "true"
    traffic = None
    if running:
        stats = subprocess.run(["docker", "stats", "--no-stream", "--format", "{{.NetIO}}", CONTAINER], capture_output=True, text=True)
        received, _, sent = stats.stdout.strip().partition(" / ")
        traffic = {"received": received, "sent": sent} if sent else None
    others = [app for app in apps() if app not in (APP, "portal")]  # the portal must stay reachable to turn the VPN back on
    write_json(STATUS_PATH, {"checkedAt": int(time.time()), "running": running, "traffic": traffic, "apps": others})
