"""Compose apps: apps/<app>/compose.yml with data in data/<app>."""
import json
import os
import subprocess
import sys

from common import APPS_DIR, DATA_DIR, TZ

COMPOSE_NAMES = ("compose.yaml", "compose.yml", "docker-compose.yaml", "docker-compose.yml")


def compose_file(name):
    for file in COMPOSE_NAMES:
        path = APPS_DIR / name / file
        if path.is_file():
            return path
    return None


def file_args(name):
    """-f argument for docker compose: the app's file."""
    return ["-f", str(compose_file(name))]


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


def query(name, *args):
    """Quiet docker compose call whose stdout we parse; None if it fails."""
    file = compose_file(name)
    env = {**os.environ, "DATA": str(DATA_DIR / name), "TZ": TZ}
    result = subprocess.run(["docker", "compose", *file_args(name), *args], cwd=file.parent, env=env, capture_output=True, text=True)
    return result.stdout if result.returncode == 0 else None


def containers(name):
    """[{Service, State, Health, Image, …}] for every container of the app, running or not."""
    out = query(name, "ps", "-a", "--format", "json") or ""
    out = out.strip()
    if out.startswith("["):  # older compose prints one array, newer one object per line
        return json.loads(out)
    return [json.loads(line) for line in out.splitlines() if line.strip()]


def config(name):
    """The resolved compose file: {services: {name: {image, ports, build, …}}, "x-homie": {…}, …}."""
    out = query(name, "config", "--format", "json")
    return json.loads(out) if out else {}


def services(name):
    """{service: {image, ports, build, …}} from the resolved compose file."""
    return config(name).get("services", {})


# ---- Units: what the portal shows as one card ----
# An app is one unit, unless its compose file splits services off with `x-homie: {split: [svc, …]}`:
# each of those becomes unit "<app>/<svc>", and the services left over stay unit "<app>".


def split_of(resolved):
    """Services the compose file gives their own card, in compose order."""
    wanted = (resolved.get("x-homie") or {}).get("split") or []
    return [s for s in resolved.get("services", {}) if s in wanted]


def units(name, resolved=None):
    """{unit: [its services]}; "<app>" first, left out once every service is split off."""
    resolved = config(name) if resolved is None else resolved
    split = split_of(resolved)
    rest = [s for s in resolved.get("services", {}) if s not in split]
    own = {f"{name}/{s}": [s] for s in split}
    return {name: rest, **own} if rest or not split else own


def parse_unit(unit):
    """"app/svc" -> ("app", "svc"); "app" -> ("app", None)."""
    app, _, service = unit.partition("/")
    return app, service or None


def unit_services(unit):
    """Services an action on this unit names; [] means the whole app (compose's default)."""
    app, service = parse_unit(unit)
    if service:
        return [service]
    resolved = config(app)
    return units(app, resolved).get(app, []) if split_of(resolved) else []


def unit_file(unit):
    """File-safe form of a unit, for requests/ and logs/: "app/svc" -> "app+svc"."""
    return unit.replace("/", "+")


def set_split(name, wanted):
    """Rewrite the compose file's top-level `x-homie:` block to split off `wanted` (none: remove it).
    Edits text, so the file's comments and layout stay."""
    path = compose_file(name)
    lines = path.read_text().splitlines(keepends=True)
    start = next((i for i, line in enumerate(lines) if line.startswith("x-homie:")), None)
    if start is not None:
        end = start + 1
        while end < len(lines) and lines[end].startswith((" ", "\t")):
            end += 1
        del lines[start:end]
    if wanted:
        block = f"x-homie: {{split: [{', '.join(wanted)}]}}   # services with their own card in the portal\n"
        at = start if start is not None else next((i for i, line in enumerate(lines) if line.startswith("services:")), 0)
        lines.insert(at, block)
    path.write_text("".join(lines))
