"""Built-in health checks. The monitor runs every minute and emits events when something goes wrong and when it is
fine again; automations decide who hears about it. `homie host doctor` and the Host page show the same checks."""

import shutil
import threading
import time
from pathlib import Path

from homie import events, live
from homie.core import db, docker, gitops, paths, settings
from homie.host import setup, timemachine
from homie.stacks import model

CONTAINER_TICKS = 2  # a container must look broken twice in a row: restarts and blips don't page you
SUSTAINED_TICKS = 10  # CPU and memory: minutes above the limit


def newest_age_hours(folder) -> float | None:
    files = [f for f in folder.rglob("*") if f.is_file()] if folder.is_dir() else []
    return (time.time() - max(f.stat().st_mtime for f in files)) / 3600 if files else None


def disk_percent() -> int:
    u = shutil.disk_usage(paths.SRV if paths.SRV.exists() else "/")
    return round(u.used / u.total * 100)


def stale_backups(limit_hours: float) -> list[str]:
    out = []
    for stack in model.names():
        if (paths.APPS / stack / "backup.sh").is_file():
            age = newest_age_hours(paths.BACKUPS / stack)
            if age is None or age > limit_hours:
                out.append(f"{stack} ({'none' if age is None else f'{age:.0f}h old'})")
    return out


def broken_containers() -> dict[str, dict]:
    """{"stack/service": {event, state}} for containers that should run but don't, or run unhealthy."""
    stopped = set(db.get("stopped", []))
    out = {}
    for c in docker.backend().containers():
        target = f"{c['stack']}/{c['service']}"
        if target in stopped or c["stack"] in stopped:
            continue
        if c["state"] != "running":
            out[target] = {"event": "container.down", "state": c["state"]}
        elif c["health"] == "unhealthy":
            out[target] = {"event": "container.unhealthy", "state": "unhealthy"}
    return out


def checks() -> list[dict]:
    """Every check as {name, ok, detail, hint}."""
    h = settings.section("health")
    out = []

    def add(name: str, ok: bool, detail: str, hint: str = "") -> None:
        out.append({"name": name, "ok": bool(ok), "detail": detail, "hint": "" if ok else hint})

    ready = docker.backend().ready()
    add("Docker", ready, "engine running" if ready else "not running", "Open OrbStack")
    if ready:
        broken = broken_containers()
        add(
            "Containers",
            not broken,
            ", ".join(f"{t} ({b['state']})" for t, b in broken.items()) or "all running",
            "Look at the logs on the Stacks page, then start or restart it",
        )
    pct = disk_percent()
    add("Disk", pct < h["disk_percent"], f"{pct}% used", "Remove unused images, or old backups")
    stale = stale_backups(h["backup_max_age_hours"])
    add("Backups", not stale, ", ".join(stale) or "fresh", "Run the “Back up apps” automation and look at its output")
    offsite = settings.section("backups")["offsite_remote"]
    if offsite:
        at = db.get("offsite", {}).get("at")
        age = (time.time() - at) / 3600 if at else None
        add(
            "Offsite",
            age is not None and age < h["backup_max_age_hours"],
            "never synced" if age is None else f"synced {age:.0f}h ago",
            "Run “Copy backups offsite”",
        )
    tcc = Path.home() / "Library/Application Support/com.apple.TCC/TCC.db"  # only readable with Full Disk Access
    try:
        tcc.open("rb").close()
        disk_access = True
    except OSError:
        disk_access = False
    add(
        "Disk access",
        disk_access,
        "Full Disk Access" if disk_access else "no Full Disk Access (the chat freezes on /Volumes)",
        f"System Settings › Privacy & Security › Full Disk Access: add {setup.LAUNCHER}, then restart homie",
    )
    tm = timemachine.info()
    if tm["destinations"]:
        ok, detail = timemachine.health(tm, h["backup_max_age_hours"])
        add("Time Machine", ok, detail, "Connect the disk, or look at System Settings › Time Machine")
    return out


class Alerts:
    """Turns "is it broken now?" into events: once when it breaks (after `ticks` in a row), once when it's fine."""

    def __init__(self) -> None:
        self.fails: dict[str, int] = {}
        self.alerted: set[str] = set()

    def update(self, key: str, bad: bool, event: str, recovered: str | None, ticks: int = 1, **data) -> None:
        self.fails[key] = self.fails.get(key, 0) + 1 if bad else 0
        if bad and self.fails[key] >= ticks and key not in self.alerted:
            self.alerted.add(key)
            events.emit(event, **data)
        elif not bad and key in self.alerted:
            self.alerted.discard(key)
            if recovered:
                events.emit(recovered, **data)


def tick(alerts: Alerts, samples: list[dict]) -> None:
    h = settings.section("health")
    broken = broken_containers()
    for target in set(broken) | {k.removeprefix("c:") for k in alerts.fails if k.startswith("c:")}:
        b = broken.get(target)
        stack, service = target.split("/", 1)
        alerts.update(
            f"c:{target}",
            bool(b),
            b["event"] if b else "container.down",
            "container.recovered",
            CONTAINER_TICKS,
            stack=stack,
            service=service,
            target=target,
            state=b["state"] if b else "running",
        )
    pct = disk_percent()
    alerts.update("disk", pct >= h["disk_percent"], "host.disk", None, percent=pct)
    if (s := live.latest("host")) and "cpu" in s:
        samples.append(s)
        del samples[:-SUSTAINED_TICKS]
        full = len(samples) == SUSTAINED_TICKS
        cpu = min(x["cpu"] for x in samples)
        mem = min(100 * x["memory"]["used"] / x["memory"]["total"] for x in samples)
        alerts.update("cpu", full and cpu >= h["cpu_percent"], "host.cpu", None, percent=round(cpu))
        alerts.update("memory", full and mem >= h["memory_percent"], "host.memory", None, percent=round(mem))
    stale = stale_backups(h["backup_max_age_hours"])
    alerts.update("backups", bool(stale), "backup.old", None, detail=", ".join(stale))
    tm = timemachine.info()
    if tm["destinations"]:
        ok, detail = timemachine.health(tm, h["backup_max_age_hours"])
        alerts.update("timemachine", not ok, "timemachine.missing", None, detail=detail)


def monitor(stop: threading.Event) -> None:
    alerts, samples, n = Alerts(), [], 0
    while not stop.wait(60):
        try:
            tick(alerts, samples)
            if n % 5 == 0:  # hand edits to compose files land in git too
                gitops.commit("Changes made by hand", settings.section("git")["remote"])
            n += 1
        except Exception as error:  # Docker restarting, a disk gone: try again next minute
            live.publish("health_error", str(error))
