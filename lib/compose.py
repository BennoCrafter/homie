"""Compose apps: apps/<app>/compose.yml with data in data/<app>. A compose.vpn.yml next to it
(written by lib/vpn.py) is added on top."""
import json
import os
import subprocess
import sys

from common import APPS_DIR, DATA_DIR, TZ

COMPOSE_NAMES = ("compose.yaml", "compose.yml", "docker-compose.yaml", "docker-compose.yml")
VPN_OVERRIDE = "compose.vpn.yml"


def compose_file(name):
    for file in COMPOSE_NAMES:
        path = APPS_DIR / name / file
        if path.is_file():
            return path
    return None


def file_args(name, base=False):
    """-f arguments for docker compose: the app's file, plus its VPN override unless base."""
    file = compose_file(name)
    override = file.parent / VPN_OVERRIDE
    return ["-f", str(file), *(["-f", str(override)] if override.is_file() and not base else [])]


def apps():
    if not APPS_DIR.is_dir():
        return []
    return [d.name for d in sorted(APPS_DIR.iterdir()) if d.is_dir() and compose_file(d.name)]


def compose(name, *args, capture=False):
    """docker compose for one app. capture=True returns (ok, output) and still prints the output."""
    file = compose_file(name)
    if not file:
        print(f"No compose file in {APPS_DIR / name}", file=sys.stderr)
        return (False, "") if capture else False
    (DATA_DIR / name).mkdir(parents=True, exist_ok=True)
    print(f"── {name}: docker compose {' '.join(args)}", flush=True)
    command = ["docker", "compose", *file_args(name), *args]
    env = {**os.environ, "DATA": str(DATA_DIR / name), "TZ": TZ}
    if not capture:
        return subprocess.run(command, cwd=file.parent, env=env).returncode == 0
    process = subprocess.Popen(command, cwd=file.parent, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    output = []
    for line in process.stdout:
        print(line, end="")
        output.append(line)
    return process.wait() == 0, "".join(output)


def query(name, *args, base=False):
    """Quiet docker compose call whose stdout we parse; None if it fails."""
    file = compose_file(name)
    env = {**os.environ, "DATA": str(DATA_DIR / name), "TZ": TZ}
    result = subprocess.run(["docker", "compose", *file_args(name, base), *args], cwd=file.parent, env=env, capture_output=True, text=True)
    return result.stdout if result.returncode == 0 else None


def containers(name):
    """[{Service, State, Health, Image, …}] for every container of the app, running or not."""
    out = query(name, "ps", "-a", "--format", "json") or ""
    out = out.strip()
    if out.startswith("["):  # older compose prints one array, newer one object per line
        return json.loads(out)
    return [json.loads(line) for line in out.splitlines() if line.strip()]


def services(name, base=False):
    """{service: {image, ports, build, …}} from the resolved compose file (base: without the VPN override)."""
    out = query(name, "config", "--format", "json", base=base)
    return json.loads(out).get("services", {}) if out else {}
