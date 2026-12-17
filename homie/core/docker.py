"""Everything homie asks Docker, behind one small interface, so `homie serve --demo` and the tests can swap in
a fake. backend() picks: the real CLI, or Fake when HOMIE_DEMO is set."""

import json
import os
import re
import subprocess
import time
from collections.abc import Callable, Iterator
from typing import Protocol

from homie.core import paths

VERSION_LABEL = "org.opencontainers.image.version"
SOURCE_LABEL = "org.opencontainers.image.source"
COMPOSE_NAMES = ("compose.yaml", "compose.yml", "docker-compose.yaml", "docker-compose.yml")


def image_version(image: str, config: dict) -> str | None:
    """The version an image says it is: its version label, else the env var official images set (PG_VERSION in
    postgres, VALKEY_VERSION in valkey), trimmed to the number ("18.7-1.pgdg13+5" → "18.7")."""
    if version := (config.get("Labels") or {}).get(VERSION_LABEL):
        return version
    name = image.split("@")[0].rsplit("/", 1)[-1].split(":")[0].lower()
    for entry in config.get("Env") or []:
        key, _, value = entry.partition("=")
        prefix = key.removesuffix("_VERSION").lower()
        # the env var names the image: VALKEY_ for valkey, PG_ for postgres (its letters in order, same start)
        if key.endswith("_VERSION") and prefix and name[0] == prefix[0] and re.search(".*".join(prefix), name):
            if m := re.match(r"v?\d+(?:\.\d+)*", value):
                return m[0]
    return None


class Docker(Protocol):
    def config(self, stack: str) -> dict:
        """The resolved compose file: {services: {name: {image, ports, build, network_mode, …}}, …}; {} if broken."""

    def containers(self) -> list[dict]:
        """Every compose container: {stack, service, name, state, health, image, status}."""

    def compose(self, stack: str, args: list[str], on_line: Callable[[str], None]) -> bool:
        """Run `docker compose <args>` for a stack, streaming its output; True if it worked."""

    def logs(self, stack: str, services: list[str], tail: int, follow: bool) -> subprocess.Popen:
        """A process whose stdout is the stack's log lines (with timestamps)."""

    def events(self) -> Iterator[dict]:
        """Container events as they happen (blocks): {stack, service, action}."""

    def local_image(self, image: str) -> tuple[str | None, list[str]]:
        """(version, repo digests) of the image as pulled; version falls back to a short image id."""

    def remote_image(self, image: str) -> tuple[str | None, str | None, str | None]:
        """(version, digest, source repo URL) the registry serves for this tag right now; Nones if unknown."""

    def ready(self) -> bool: ...


def compose_file(stack: str):
    for name in COMPOSE_NAMES:
        if (path := paths.APPS / stack / name).is_file():
            return path
    return None


def stack_env(stack: str) -> dict:
    from homie.core import settings

    return {**os.environ, "DATA": str(paths.DATA / stack), "TZ": settings.section("server")["timezone"]}


def _json(*args: str):
    r = subprocess.run(["docker", *args], capture_output=True, text=True)
    try:
        return json.loads(r.stdout) if r.returncode == 0 else None
    except ValueError:
        return None


def _lines(text: str) -> list[dict]:
    text = text.strip()
    if text.startswith("["):  # older docker prints one array, newer one object per line
        return json.loads(text)
    return [json.loads(line) for line in text.splitlines() if line.strip()]


def _stack_of(labels: dict) -> str | None:
    """The stack a container belongs to: the folder its compose project runs from (project names can differ)."""
    wd = labels.get("com.docker.compose.project.working_dir", "")
    return os.path.basename(wd) if wd.startswith(str(paths.APPS)) else None


class Real:
    def ready(self) -> bool:
        return subprocess.run(["docker", "info"], capture_output=True).returncode == 0

    def config(self, stack: str) -> dict:
        file = compose_file(stack)
        if not file:
            return {}
        r = subprocess.run(
            ["docker", "compose", "-f", str(file), "config", "--format", "json"],
            cwd=file.parent,
            env=stack_env(stack),
            capture_output=True,
            text=True,
        )
        return json.loads(r.stdout) if r.returncode == 0 and r.stdout.strip() else {}

    def containers(self) -> list[dict]:
        r = subprocess.run(
            [
                "docker",
                "ps",
                "-a",
                "--filter",
                "label=com.docker.compose.project",
                "--format",
                "{{json .}}",
                "--no-trunc",
            ],
            capture_output=True,
            text=True,
        )
        out = []
        for c in _lines(r.stdout) if r.returncode == 0 else []:
            labels = dict(kv.split("=", 1) for kv in c.get("Labels", "").split(",") if "=" in kv)
            if stack := _stack_of(labels):
                status = c.get("Status", "")
                health = next(
                    (h for h in ("unhealthy", "healthy", "starting") if f"({h}" in status or f"health: {h}" in status),
                    None,
                )
                out.append(
                    {
                        "stack": stack,
                        "service": labels.get("com.docker.compose.service", ""),
                        "name": c.get("Names", ""),
                        "state": c.get("State", ""),
                        "health": health,
                        "image": c.get("Image", ""),
                        "status": status,
                    }
                )
        return out

    def compose(self, stack: str, args: list[str], on_line: Callable[[str], None]) -> bool:
        file = compose_file(stack)
        if not file:
            on_line(f"No compose file in {paths.APPS / stack}")
            return False
        (paths.DATA / stack).mkdir(parents=True, exist_ok=True)
        p = subprocess.Popen(
            ["docker", "compose", "-f", str(file), *args],
            cwd=file.parent,
            env=stack_env(stack),
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
        )
        for line in p.stdout:
            on_line(line.rstrip("\n"))
        return p.wait() == 0

    def logs(self, stack: str, services: list[str], tail: int, follow: bool) -> subprocess.Popen:
        file = compose_file(stack)
        args = ["logs", "--no-color", "--timestamps", "--tail", str(tail), *(["-f"] if follow else []), *services]
        return subprocess.Popen(
            ["docker", "compose", "-f", str(file), *args],
            cwd=file.parent,
            env=stack_env(stack),
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
        )

    def events(self) -> Iterator[dict]:
        p = subprocess.Popen(
            ["docker", "events", "--filter", "type=container", "--format", "{{json .}}"],
            stdout=subprocess.PIPE,
            text=True,
        )
        for line in p.stdout:
            try:
                e = json.loads(line)
            except ValueError:
                continue
            attrs = e.get("Actor", {}).get("Attributes", {})
            if stack := _stack_of(attrs):
                yield {
                    "stack": stack,
                    "service": attrs.get("com.docker.compose.service", ""),
                    "action": e.get("Action", ""),
                }

    def local_image(self, image: str) -> tuple[str | None, list[str]]:
        info = _json("image", "inspect", image, "--format", "{{json .}}")
        if not info:
            return None, []
        digests = [d.split("@", 1)[1] for d in info.get("RepoDigests") or [] if "@" in d]
        return image_version(image, info.get("Config") or {}) or info["Id"].split(":")[-1][:12], digests

    def remote_image(self, image: str) -> tuple[str | None, str | None, str | None]:
        info = _json("buildx", "imagetools", "inspect", image, "--format", "{{json .}}")
        if not info:
            return None, None, None
        digest = (info.get("manifest") or info.get("Manifest") or {}).get("digest")
        config = info.get("image") or info.get("Image") or {}
        if "config" not in config:  # multi-platform: one config per platform, labels are the same
            config = next(iter(config.values()), {}) if config else {}
        config = config.get("config") or {}
        return image_version(image, config), digest, (config.get("Labels") or {}).get(SOURCE_LABEL)


class Fake:
    """In-memory stacks shaped like a real home server, for the demo and the tests. Containers react to compose
    up/down/restart/stop; pulls find "newer" images for a few services."""

    STACKS = {
        "media-stack": {
            "gluetun": {"image": "qmcgaw/gluetun:v3", "ports": [8090, 9696, 8013]},
            "qbittorrent": {"image": "lscr.io/linuxserver/qbittorrent:latest", "network_mode": "service:gluetun"},
            "prowlarr": {"image": "lscr.io/linuxserver/prowlarr:latest", "network_mode": "service:gluetun"},
            "flaresolverr": {"image": "ghcr.io/flaresolverr/flaresolverr:latest", "network_mode": "service:gluetun"},
        },
        "paperless-ngx": {
            "webserver": {"image": "ghcr.io/paperless-ngx/paperless-ngx:latest", "ports": [8001]},
            "db": {"image": "postgres:18"},
            "broker": {"image": "valkey/valkey:9-alpine"},
        },
        "jellyfin": {"jellyfin": {"image": "jellyfin/jellyfin:12", "ports": [8096]}},
        "yamtrack": {
            "yamtrack": {"image": "ghcr.io/fuzzygrim/yamtrack", "ports": [8003]},
            "redis": {"image": "redis:8"},
        },
        "pigeon": {"pigeon": {"image": "ghcr.io/bennocrafter/pigeon:1", "ports": [8015]}},
        "caddy": {"caddy": {"image": "caddy:2", "ports": [80, 443]}},
    }
    VERSIONS = {
        "jellyfin": ("12.4", "12.5"),
        "webserver": ("3.5.1", "3.6.1"),
        "qbittorrent": ("5.1.2", None),
        "gluetun": ("v3.41.3", None),
    }

    def __init__(self) -> None:
        self.state = {(s, svc): "running" for s, svcs in self.STACKS.items() for svc in svcs}
        self.state[("yamtrack", "redis")] = "exited"
        self.pulled: set[str] = set()
        self._events: list[dict] = []

    def ready(self) -> bool:
        return True

    def config(self, stack: str) -> dict:
        svcs = self.STACKS.get(stack, {})
        return {
            "services": {
                n: {**s, "ports": [{"published": str(p), "target": p} for p in s.get("ports", [])]}
                for n, s in svcs.items()
            }
        }

    def containers(self) -> list[dict]:
        return [
            {
                "stack": s,
                "service": svc,
                "name": svc,
                "state": st,
                "health": "healthy" if st == "running" and svc == "jellyfin" else None,
                "image": self.STACKS[s][svc]["image"],
                "status": "Up 3 days" if st == "running" else "Exited (0)",
            }
            for (s, svc), st in self.state.items()
        ]

    def compose(self, stack: str, args: list[str], on_line: Callable[[str], None]) -> bool:
        services = [a for a in args[1:] if not a.startswith("-") and a in self.STACKS.get(stack, {})] or list(
            self.STACKS.get(stack, {})
        )
        verb = args[0]
        for svc in services:
            time.sleep(0.3)
            if verb == "pull":
                on_line(f" {svc} Pulled")
                self.pulled.add(svc)
                continue
            new = {"up": "running", "restart": "running", "start": "running", "stop": "exited", "down": "exited"}.get(
                verb
            )
            if new:
                self.state[(stack, svc)] = new
                on_line(f" Container {svc}  {'Started' if new == 'running' else 'Stopped'}")
                self._events.append({"stack": stack, "service": svc, "action": "start" if new == "running" else "die"})
        return True

    def logs(self, stack: str, services: list[str], tail: int, follow: bool) -> subprocess.Popen:
        script = 'for i in $(seq 1 40); do echo "$(date -u +%FT%TZ) demo log line $i"; done'
        if follow:
            script += '; while true; do sleep 2; echo "$(date -u +%FT%TZ) still running"; done'
        return subprocess.Popen(["sh", "-c", script], stdout=subprocess.PIPE, text=True)

    def events(self) -> Iterator[dict]:
        while True:
            while self._events:
                yield self._events.pop(0)
            time.sleep(0.5)

    def local_image(self, image: str) -> tuple[str | None, list[str]]:
        svc = next((n for s in self.STACKS.values() for n, spec in s.items() if spec["image"] == image), "")
        installed, newer = self.VERSIONS.get(svc, ("latest", None))
        return (newer if svc in self.pulled and newer else installed), [
            f"sha256:{svc}{'-new' if svc in self.pulled else ''}"
        ]

    def remote_image(self, image: str) -> tuple[str | None, str | None, str | None]:
        svc = next((n for s in self.STACKS.values() for n, spec in s.items() if spec["image"] == image), "")
        installed, newer = self.VERSIONS.get(svc, ("latest", None))
        newer_digest = svc in self.VERSIONS and svc != "gluetun"
        return newer or installed, f"sha256:{svc}-new" if newer_digest else f"sha256:{svc}", None


_backend: Docker | None = None


def backend() -> Docker:
    global _backend
    if _backend is None:
        _backend = Fake() if os.environ.get("HOMIE_DEMO") else Real()
    return _backend
