"""When automations run: on a schedule, on an event, or when called from outside (webhook)."""

import re
import secrets
import time

from homie.automations import Trigger
from homie.plugins import Option, register

DAYS = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
EVENTS = (
    ("container.down", "A container stopped or crashed"),
    ("container.unhealthy", "A container's health check fails"),
    ("container.recovered", "A container is fine again"),
    ("update.available", "A newer version is out"),
    ("update.done", "An update worked"),
    ("update.failed", "An update failed"),
    ("host.disk", "The disk is fuller than the limit"),
    ("host.cpu", "CPU stays above the limit"),
    ("host.memory", "Memory stays above the limit"),
    ("backup.old", "App backups are too old"),
    ("timemachine.missing", "The Time Machine disk is gone or its backup too old"),
)


def parse_when(when: str) -> tuple[str, int | None, tuple[int, int] | None]:
    """ "03:00" → daily, "sun 05:30" → weekly, "every 15m" / "every 2h" → interval in seconds."""
    when = when.strip().lower()
    if m := re.fullmatch(r"every\s+(\d+)\s*(m|min|h)", when):
        return "every", int(m[1]) * (3600 if m[2] == "h" else 60), None
    if m := re.fullmatch(r"(?:(mon|tue|wed|thu|fri|sat|sun)\w*\s+)?(\d{1,2}):(\d{2})", when):
        hour, minute = int(m[2]), int(m[3])
        if hour < 24 and minute < 60:
            return ("weekly" if m[1] else "daily"), DAYS.index(m[1]) if m[1] else None, (hour, minute)
    raise ValueError(f"{when!r}: use 03:00, sun 05:30 or every 15m")


@register
class Schedule(Trigger):
    name = "schedule"
    label = "On a schedule"
    description = "Daily, weekly or every few minutes."
    options = (Option("when", "When", "03:00", "03:00 (daily), sun 05:30 (weekly), every 15m or every 2h."),)

    def describe(self) -> str:
        kind, day, clock = parse_when(self.values["when"])
        if kind == "every":
            return f"Every {day // 3600} h" if day % 3600 == 0 else f"Every {day // 60} min"
        at = f"{clock[0]:02d}:{clock[1]:02d}"
        return f"Daily at {at}" if kind == "daily" else f"{DAYS[day].title()}days at {at}"

    def due(self, now: time.struct_time, last: float) -> bool:
        kind, day, clock = parse_when(self.values["when"])
        if kind == "every":
            return time.mktime(now) - last >= day - 30  # the scheduler ticks once a minute; allow some drift
        if kind == "weekly" and now.tm_wday != day:
            return False
        started_this_minute = last >= time.mktime(now) - now.tm_sec
        return (now.tm_hour, now.tm_min) == clock and not started_this_minute


@register
class Event(Trigger):
    name = "event"
    label = "When something happens"
    description = "Containers going down, updates, a full disk, old backups…"
    options = (
        Option("events", "Events", ["container.down"], "Runs on any of these.", choices=EVENTS),
        Option("stacks", "Only for stacks", [], "Empty: any stack. Stack names, one per line."),
    )

    def describe(self) -> str:
        names = [e.replace(".", " ").replace("host ", "") for e in self.values["events"]]
        return "On " + (
            ", ".join(names[:2]) + (f" +{len(names) - 2}" if len(names) > 2 else "") if names else "nothing"
        )

    def matches(self, event: str, data: dict) -> bool:
        stacks = self.values["stacks"]
        return event in self.values["events"] and (not stacks or data.get("stack") in stacks)


@register
class Webhook(Trigger):
    name = "webhook"
    label = "When called (webhook)"
    description = (
        "POST /api/hooks/<automation id> with the token, e.g. from Home Assistant. The JSON body becomes the event."
    )
    options = (
        Option(
            "token", "Token", "", "Sent as ?token= or the X-Token header. Leave empty to get a new one.", secret=True
        ),
    )

    def describe(self) -> str:
        return "When called"


def new_token() -> str:
    return secrets.token_urlsafe(24)
