"""What a stack is made of and how the portal shows it: services, their containers and versions, and links."""

import re
import threading
from pathlib import Path

from homie.core import db, docker, icons, paths, settings

_lock = threading.Lock()
_configs: dict[str, tuple[tuple, dict]] = {}


def names() -> list[str]:
    if not paths.APPS.is_dir():
        return []
    return [d.name for d in sorted(paths.APPS.iterdir()) if d.is_dir() and docker.compose_file(d.name)]


def config(stack: str) -> dict:
    """The resolved compose file, cached until the compose file or .env changes (resolving takes ~0.3 s)."""
    file = docker.compose_file(stack)
    if not file:
        return {}
    env = file.parent / ".env"
    key = (file.stat().st_mtime, env.stat().st_mtime if env.exists() else 0)
    with _lock:
        if stack in _configs and _configs[stack][0] == key:
            return _configs[stack][1]
    resolved = docker.backend().config(stack)
    with _lock:
        _configs[stack] = (key, resolved)
    return resolved


def services(stack: str) -> dict[str, dict]:
    return config(stack).get("services", {})


def require(target: str) -> tuple[str, str | None]:
    """(stack, service) of a target that exists; raises ValueError naming what does."""
    stack, _, service = target.partition("/")
    if stack not in names():
        raise ValueError(f"no stack {stack!r}. Stacks: {', '.join(names())}")
    if service and service not in services(stack):
        raise ValueError(f"{stack} has no service {service!r}. Services: {', '.join(services(stack))}")
    return stack, service or None


def published_ports(spec: dict) -> list[int]:
    return [
        int(p["published"])
        for p in spec.get("ports") or []
        if isinstance(p, dict) and str(p.get("published", "")).isdigit()
    ]


def routes() -> dict[int, str]:
    """{host port: https://<name>.<domain>} from the Caddyfile: a `@m host H` matcher whose `handle @m { … }`
    proxies to a port (`import proxy 8096` or `reverse_proxy host:8096`)."""
    file = settings.section("caddy")["file"]
    path = Path(file).expanduser() if file else None
    if not path or not path.is_file():
        return {}
    text = path.read_text()
    scheme = "https" if settings.section("caddy")["https"] else "http"
    out = {}
    for matcher, host in re.findall(r"@(\S+)\s+host\s+(\S+)", text):
        block = re.search(rf"handle\s+@{re.escape(matcher)}\s*\{{([^}}]*)\}}", text)
        port = block and re.search(r"(?:import\s+proxy\s+|reverse_proxy\s+\S*?:)(\d+)", block[1])
        if port:
            out[int(port[1])] = f"{scheme}://{host}"
    return out


def view() -> list[dict]:
    """Every stack as the portal shows it. Per stack: its own label/icon/description, services with their container
    and version facts, and links (one per published port, named in stack settings)."""
    containers: dict[tuple[str, str], dict] = {}
    for c in docker.backend().containers():
        containers[(c["stack"], c["service"])] = c
    versions = db.get("versions", {})
    stopped = set(db.get("stopped", []))
    custom = settings.load()["stacks"]
    route = routes()
    out = []
    for stack in names():
        mine = custom.get(stack, {})
        svcs = []
        links = []
        for name, spec in services(stack).items():
            c = containers.get((stack, name), {})
            v = versions.get(f"{stack}/{name}", {})
            svcs.append(
                {
                    "name": name,
                    "image": spec.get("image") or ("built" if spec.get("build") else ""),
                    "state": c.get("state") or "missing",
                    "health": c.get("health"),
                    "status": c.get("status", ""),
                    "stopped": f"{stack}/{name}" in stopped or stack in stopped,
                    "version": v.get("version"),
                    "latest": v.get("latest"),
                    "update": bool(v.get("update")),
                    "source": v.get("source"),
                    "notes": v.get("notes", []),
                }
            )
            ports = published_ports(spec)
            for port in ports:
                link = mine.get("links", {}).get(str(port), {})
                default = name if len(ports) == 1 else f"{name} :{port}"
                if not link.get("hidden"):
                    links.append(
                        {"port": port, "label": link.get("label") or default, "url": route.get(port), "service": name}
                    )
        running = sum(s["state"] == "running" for s in svcs)
        out.append(
            {
                "name": stack,
                "label": mine.get("label") or stack,
                "icon": icons.resolve(mine.get("icon", ""), stack),
                "description": mine.get("description", ""),
                "group": mine.get("group", ""),
                "dashboard": mine.get("dashboard", True) and bool(links),
                "auto_update": mine.get("auto_update", False),
                "services": svcs,
                "links": links,
                "running": running,
                "updates": sum(s["update"] for s in svcs),
                "checked": db.get(f"checked:{stack}"),
            }
        )
    return out
