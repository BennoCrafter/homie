"""Things that happened, for automations to react to: emit("container.down", stack=…, service=…).

Names: container.down, container.unhealthy, container.recovered, update.available, update.done, update.failed,
host.disk, host.cpu, host.memory, backup.old, timemachine.missing. Handlers run in the emitter's thread and
must not raise; automations queue their runs instead of running inline.
"""

import logging
from collections.abc import Callable

log = logging.getLogger("homie.events")
_handlers: list[Callable[[str, dict], None]] = []


def on(handler: Callable[[str, dict], None]) -> None:
    _handlers.append(handler)


def emit(name: str, **data) -> None:
    for h in list(_handlers):
        try:
            h(name, data)
        except Exception:
            log.exception("event handler for %s failed", name)
