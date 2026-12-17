"""Automations: a trigger (when), an action (what) and outputs (which channels hear about it).

An automation in settings.json:
  {id, name, enabled, trigger: {type, options}, action: {type, options}, outputs: [channel id] | null (all),
   notify_on: "failure" | "always" | "never", timeout_min}
After a run, its summary (or what went wrong) goes to the outputs as notify_on says.
How to write a trigger or action: skills/extend-homie/SKILL.md
"""

import os
import signal
import subprocess
import threading
import time
from collections.abc import Callable
from typing import Any

from homie import plugins


class Stopped(Exception):
    """The run was stopped (by a person or its timeout)."""


class Failed(Exception):
    """The action ran but didn't succeed; the message is what people read."""


class Context:
    """What an action gets: its options, the event that triggered it, and ways to log and run commands."""

    def __init__(
        self,
        name: str,
        options: dict,
        event: dict,
        log: Callable[[str], None],
        stop: threading.Event,
        dry_run: bool = False,
    ) -> None:
        self.name = name
        self.options = options
        self.event = event  # {"name": "container.down", "stack": …} for event triggers, {} otherwise
        self.dry_run = dry_run
        self.stop = stop
        self.log = log
        self.card: dict | None = None  # the notification laid out (see homie.notifiers), if the action makes one

    def check(self) -> None:
        """Raise Stopped if the run should end; long loops call it between steps."""
        if self.stop.is_set():
            raise Stopped("stopped")

    def sh(self, *cmd: str, cwd: str | None = None, env: dict | None = None) -> bool:
        """Run a command, its output into the log; killed (with its children) when the run stops."""
        self.check()
        self.log(f"$ {' '.join(cmd)}")
        if self.dry_run:
            return True
        p = subprocess.Popen(
            cmd,
            cwd=cwd,
            env={**os.environ, **(env or {})},
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            start_new_session=True,
        )
        reader = threading.Thread(target=lambda: [self.log(line.rstrip("\n")) for line in p.stdout], daemon=True)
        reader.start()
        while p.poll() is None:
            if self.stop.wait(0.2):
                os.killpg(p.pid, signal.SIGTERM)
                try:
                    p.wait(5)
                except subprocess.TimeoutExpired:
                    os.killpg(p.pid, signal.SIGKILL)
                raise Stopped("stopped")
        reader.join(2)
        return p.returncode == 0


class Trigger(plugins.Plugin):
    kind = "trigger"

    def describe(self) -> str:
        """When it runs, in a few words: "Daily at 03:00"."""
        return self.label

    def due(self, now: time.struct_time, last: float) -> bool:
        """Schedule-like triggers: should it run this minute? `last` is the unix time it last started."""
        return False

    def matches(self, event: str, data: dict) -> bool:
        """Event triggers: does this event start a run?"""
        return False


class Action(plugins.Plugin):
    kind = "action"

    def run(self, ctx: Context) -> str:
        """Do it; return a one-line summary for the run list and notifications. Raise Failed when it didn't work."""
        raise NotImplementedError


def format_message(template: str, data: dict[str, Any]) -> str:
    """`{stack} is down` with the event's fields; unknown fields stay as written, empty ones are "?"."""

    class Keep(dict):
        def __missing__(self, key: str) -> str:
            return "{" + key + "}"

    return template.format_map(Keep({k: "?" if v is None else v for k, v in data.items()}))
