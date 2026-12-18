"""Doing things to stacks: start, stop, restart, update. Each is a run in SQLite whose output streams live."""

import subprocess
import threading
from collections.abc import Callable

from homie import events, live
from homie.core import db, docker, paths, settings
from homie.stacks import model, versions

ACTIONS = ("start", "stop", "restart", "update", "down")
_locks: dict[str, threading.Lock] = {}


def publish_runs() -> None:
    rows = db.rows(
        "SELECT id, kind, target, source, state, started, ended, summary FROM runs ORDER BY id DESC LIMIT 50"
    )
    live.publish("runs", rows)
    # what the dashboard shows (guests too): no summaries, no sources; an automation by its name, not its id
    names = {a["id"]: a["name"] for a in settings.load()["automations"] if "id" in a and "name" in a}
    brief = [{k: r[k] for k in ("id", "kind", "target", "state", "ended")} for r in rows[:10]]
    live.publish("runs_brief", [b | {"target": names.get(b["target"], b["target"])} for b in brief])


def publish_stacks() -> None:
    live.publish("stacks", model.view())


class Run:
    """A run of anything (stack action, automation): output collected, streamed on "run:<id>", stored at the end."""

    def __init__(self, kind: str, target: str, source: str, echo: Callable[[str], None] | None = None) -> None:
        self.id = db.start_run(kind, target, source)
        self.lines: list[str] = []
        self.echo = echo
        publish_runs()

    def line(self, text: str) -> None:
        self.lines.append(text)
        live.publish(f"run:{self.id}", text)
        if self.echo:
            self.echo(text)

    def end(self, ok: bool, summary: str = "") -> None:
        db.end_run(self.id, "ok" if ok else "failed", summary, "\n".join(self.lines))
        live.publish(f"run:{self.id}", None)  # end of output
        publish_runs()


def act(action: str, target: str, source: str = "cli", echo: Callable[[str], None] | None = print) -> bool:
    """Run one action on a stack or one of its services; one action per stack at a time."""
    if action not in ACTIONS:
        raise ValueError(f"unknown action {action!r}")
    stack, service = model.require(target)
    lock = _locks.setdefault(stack, threading.Lock())
    if not lock.acquire(blocking=False):
        raise ValueError(f"{stack} is busy with another action")
    try:
        run = Run(action, target, source, echo)
        members = [service] if service else []
        if action == "update":
            ok, summary = _update(stack, members, run)
        else:
            args = {"start": ["up", "-d"], "stop": ["stop"], "restart": ["restart"], "down": ["down"]}[action]
            ok = docker.backend().compose(stack, [*args, *members], run.line)
            summary = ""
            if ok:
                _remember_stopped(target, action in ("stop", "down"))
        run.end(ok, summary)
        publish_stacks()
        return ok
    finally:
        lock.release()


def _update(stack: str, members: list[str], run: Run) -> tuple[bool, str]:
    """Pull and recreate. A stack that is its own git clone is pulled with git and rebuilt from that source."""
    target = f"{stack}/{members[0]}" if members else stack
    before = db.get("versions", {})
    d = docker.backend()
    ok = True
    if versions.is_clone(stack):
        r = subprocess.run(["git", "-C", str(paths.APPS / stack), "pull", "--ff-only"], capture_output=True, text=True)
        for line in (r.stdout + r.stderr).splitlines():
            run.line(line)
        ok = r.returncode == 0
    ok = ok and d.compose(stack, ["pull", "--ignore-buildable", *members], run.line)
    ok = ok and d.compose(
        stack, ["up", "-d", "--build", *([] if members else ["--remove-orphans"]), *members], run.line
    )
    if not ok:
        events.emit("update.failed", stack=stack, target=target, output="\n".join(run.lines[-20:]))
        return False, "failed"
    versions.record_builds(stack, members)
    after = versions.check([stack])
    changed = []
    for k, v in after.items():
        was = before.get(k, {})
        if members and k.split("/", 1)[1] not in members:
            continue
        if was.get("version") != v["version"]:
            changed.append(f"{k.split('/', 1)[1]} {was.get('version') or '?'} → {v['version']}")
        elif was.get("update") and not v["update"]:  # same version, newer image: a rebuild
            changed.append(f"{k.split('/', 1)[1]} {v['version']} (new build)")
    summary = ", ".join(changed) or "already up to date"
    events.emit("update.done", stack=stack, target=target, summary=summary)
    return True, summary


def _remember_stopped(target: str, stopped: bool) -> None:
    """Stopped on purpose: the health checks don't alert about it."""
    current = set(db.get("stopped", []))
    db.put("stopped", sorted(current | {target} if stopped else current - {target}))


def watch(stop: threading.Event) -> None:
    """Keep the "stacks" topic fresh: on every container event (debounced), and every 30 s for anything missed."""
    pending = threading.Event()

    def listen():
        while not stop.is_set():
            try:
                for _ in docker.backend().events():
                    pending.set()
            except Exception:
                stop.wait(5)

    if not docker.backend().ready():  # after a restart: OrbStack provides Docker and may not be open yet
        subprocess.run(["open", "-ga", "OrbStack"], capture_output=True)
    threading.Thread(target=listen, daemon=True, name="docker-events").start()
    live.publish("homie", versions.homie_info())
    if not db.get("versions"):  # first start: know the versions without waiting for the nightly check
        threading.Thread(target=lambda: (versions.check(), publish_stacks()), daemon=True).start()
    while not stop.is_set():
        try:
            publish_stacks()
            publish_runs()
        except Exception as error:  # Docker not up yet: say so and keep trying
            live.publish("stacks_error", str(error))
        pending.wait(30)
        pending.clear()
        stop.wait(0.5)  # a compose up fires many events: wait for them to settle
