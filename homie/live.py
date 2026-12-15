"""What the browser sees change: one SSE stream (/api/live) of topic snapshots.

Anything can `publish(topic, data)` from any thread. Every subscriber gets the latest data per topic on connect,
then each change. Topics: "host" (stats), "stacks" (containers and updates), "runs" (automation and action runs),
"run:<id>" (a run's output while it runs).
"""

import asyncio
import json
import threading
from collections.abc import AsyncIterator, Callable
from typing import Any

_lock = threading.Lock()
_latest: dict[str, Any] = {}
_subscribers: set[tuple[asyncio.AbstractEventLoop, asyncio.Queue]] = set()
# kept for new subscribers; output topics are only for whoever is watching right now
_TRANSIENT = ("run:", "chat:")


def publish(topic: str, data: Any) -> None:
    with _lock:
        if not topic.startswith(_TRANSIENT):
            _latest[topic] = data
        targets = list(_subscribers)
    for loop, queue in targets:
        loop.call_soon_threadsafe(queue.put_nowait, (topic, data))


def latest(topic: str, default: Any = None) -> Any:
    with _lock:
        return _latest.get(topic, default)


def watching() -> int:
    return len(_subscribers)


async def subscribe(allowed: Callable[[str], bool] = lambda topic: True) -> AsyncIterator[str]:
    """SSE lines: the current state of every topic this viewer may see, then changes as they happen."""
    queue: asyncio.Queue = asyncio.Queue()
    me = (asyncio.get_running_loop(), queue)
    with _lock:
        _subscribers.add(me)
        snapshot = list(_latest.items())
    try:
        for topic, data in snapshot:
            if allowed(topic):
                yield _event(topic, data)
        while True:
            try:
                topic, data = await asyncio.wait_for(queue.get(), timeout=15)
                if allowed(topic):
                    yield _event(topic, data)
            except TimeoutError:
                yield ": ping\n\n"  # keeps proxies from closing an idle stream
    finally:
        with _lock:
            _subscribers.discard(me)


def _event(topic: str, data: Any) -> str:
    return f"data: {json.dumps({'topic': topic, 'data': data}, separators=(',', ':'))}\n\n"
