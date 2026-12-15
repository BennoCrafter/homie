"""What custom automations (~/srv/automations/*.py) use: `from homie import automation, Option, stacks, notify, host`.

    @automation(label="Restart Jellyfin when slow", options=[Option("max_ms", "Max response time (ms)", 2000)])
    def run(ctx):
        if host.ping_ms("http://localhost:8096") > ctx.options["max_ms"]:
            stacks.restart("jellyfin")
            return "restarted"
        return "fine"

ctx: ctx.options (your options), ctx.event (what triggered it), ctx.log(text), ctx.sh(*cmd), ctx.dry_run.
Return a one-line summary; raise Failed("why") when it didn't work. Full guide: skills/write-automation/SKILL.md
"""

import time
import urllib.request
from collections.abc import Callable
from typing import Any

from homie.automations import Failed  # noqa: F401  (re-exported for automations)
from homie.plugins import Option  # noqa: F401


def automation(label: str = "", description: str = "", options: list | tuple = ()) -> Callable:
    """Mark the function an automation runs. homie reads label, description and options from the file without running
    it, so write them as plain values."""

    def mark(fn: Callable) -> Callable:
        fn.__homie__ = {"label": label, "description": description, "options": tuple(options)}
        return fn

    return mark


class Stacks:
    """The stacks in ~/srv/apps. A target is "stack" or "stack/service"."""

    def ls(self) -> list[dict]:
        """Every stack: name, label, running, updates, services [{name, state, health, version, latest, update}], links."""
        from homie.stacks import model

        return model.view()

    def get(self, name: str) -> dict:
        found = next((s for s in self.ls() if s["name"] == name), None)
        if not found:
            raise ValueError(f"no stack {name!r}")
        return found

    def _act(self, action: str, target: str) -> bool:
        from homie.stacks import actions

        return actions.act(action, target, "automation", echo=print)

    def start(self, target: str) -> bool:
        return self._act("start", target)

    def stop(self, target: str) -> bool:
        return self._act("stop", target)

    def restart(self, target: str) -> bool:
        return self._act("restart", target)

    def update(self, target: str) -> bool:
        return self._act("update", target)

    def check(self, names: list[str] | None = None) -> dict[str, dict]:
        """{"stack/service": {version, latest, update}} after asking the registries."""
        from homie.stacks import versions

        return versions.check(names)

    def logs(self, target: str, tail: int = 100) -> str:
        from homie.core import docker
        from homie.stacks import model

        stack, service = model.require(target)
        p = docker.backend().logs(stack, [service] if service else [], tail, False)
        out, _ = p.communicate(timeout=60)
        return out


class Host:
    """This Mac."""

    def stats(self) -> dict:
        """cpu (%), load, memory {used, total}, disk {used, total}, network {rx, tx} bytes/s."""
        from homie.host import stats

        return stats.sample()

    def disk_percent(self) -> int:
        from homie.host import health

        return health.disk_percent()

    def ping_ms(self, url: str, timeout: float = 10) -> float:
        """How long `url` takes to answer, in ms; infinity when it doesn't answer."""
        start = time.monotonic()
        try:
            urllib.request.urlopen(url, timeout=timeout).close()
        except urllib.error.HTTPError:
            pass  # it answered, with an error status
        except Exception:
            return float("inf")
        return (time.monotonic() - start) * 1000


def notify(message: str, title: str = "homie", channels: list[str] | None = None) -> list[str]:
    """Send a message now (besides the automation's own result message). channels: ids, default every channel.
    Returns the errors, if any."""
    from homie import notifiers as n
    from homie.core import settings

    ids = channels if channels is not None else [c["id"] for c in settings.load()["channels"]]
    return n.send(ids, title, message, source=title)


def setting(section: str, key: str) -> Any:
    """One of homie's settings, e.g. setting("caddy", "domain")."""
    from homie.core import settings

    return settings.section(section)[key]


stacks = Stacks()
host = Host()
