"""Runs automations: a scheduler ticking every minute, a listener on events, and the runs themselves.

One run per automation at a time. Each run has a stop flag: the Stop button and the timeout set it, and the action's
commands are killed with it (custom Python runs in its own process, so it can always be stopped).
"""

import logging
import secrets
import threading
import time
import traceback
from concurrent.futures import ThreadPoolExecutor

from homie import events, notifiers, plugins
from homie.automations import Context, Failed, Stopped, triggers
from homie.core import db, settings
from homie.stacks.actions import Run

log = logging.getLogger("homie.automations")

_pool = ThreadPoolExecutor(4, thread_name_prefix="automation")
_lock = threading.Lock()
_running: dict[str, tuple[int, threading.Event]] = {}  # automation id → (run id, stop flag)

DEFAULTS = [
    ("Back up apps", "schedule", {"when": "03:00"}, "backup", {}, "failure"),
    ("Copy backups offsite", "schedule", {"when": "03:30"}, "offsite", {}, "failure"),
    ("Auto-update", "schedule", {"when": "04:00"}, "update", {}, "failure"),
    ("Check for updates", "schedule", {"when": "05:00"}, "check", {}, "never"),
    ("Remove unused images", "schedule", {"when": "sun 05:30"}, "prune", {}, "failure"),
    (
        "Container down",
        "event",
        {"events": ["container.down", "container.unhealthy", "container.recovered"]},
        "message",
        {},
        "always",
    ),
    ("Updates available", "event", {"events": ["update.available", "update.failed"]}, "message", {}, "always"),
    (
        "Host problems",
        "event",
        {"events": ["host.disk", "host.cpu", "host.memory", "backup.old", "timemachine.missing"]},
        "message",
        {},
        "always",
    ),
]


def ensure_defaults() -> None:
    """First start: today's built-in jobs and alerts as automations you can see, change and turn off."""
    if settings.stored("automations"):
        return
    settings.update(
        {
            "automations": [
                {
                    "id": secrets.token_hex(4),
                    "name": name,
                    "enabled": True,
                    "trigger": {"type": t, "options": t_opts},
                    "action": {"type": a, "options": a_opts},
                    "outputs": None,
                    "notify_on": notify_on,
                    "timeout_min": 60,
                }
                for name, t, t_opts, a, a_opts, notify_on in DEFAULTS
            ]
        },
        "Automations: the built-in ones",
    )


def all_() -> list[dict]:
    return settings.load()["automations"]


def find(automation_id: str) -> dict:
    for a in all_():
        if a["id"] == automation_id:
            return a
    raise ValueError(f"no automation {automation_id!r}")


def instance(a: dict, part: str):
    """The trigger or action plugin of an automation, with its options (and secrets) filled in."""
    kind = "trigger" if part == "trigger" else "action"
    cls = plugins.get(kind, a[part]["type"])
    return cls(settings.values(cls, a[part].get("options", {}), f"automation.{a['id']}.{part}"))


def running() -> dict[str, int]:
    """{automation id: run id} of the runs going on now."""
    with _lock:
        return {aid: rid for aid, (rid, _) in _running.items()}


def start(automation_id: str, source: str, event: dict | None = None, dry_run: bool = False) -> bool:
    """Queue a run; False if this automation is already running."""
    a = find(automation_id)
    with _lock:
        if automation_id in _running:
            return False
        stop = threading.Event()
        _running[automation_id] = (0, stop)
    _pool.submit(_run, a, source, event or {}, dry_run, stop)
    return True


def trial(action_type: str, options: dict, dry_run: bool = True) -> str:
    """Run an action once without an automation (the code editor's Try button); its runs have target "try:<type>"."""
    a = {
        "id": f"try:{action_type}",
        "name": f"Try {action_type}",
        "action": {"type": action_type, "options": options},
        "notify_on": "never",
        "timeout_min": 10,
    }
    plugins.get("action", action_type)  # raises for an unknown one
    with _lock:
        if a["id"] in _running:
            raise ValueError("It is running already")
        stop_flag = threading.Event()
        _running[a["id"]] = (0, stop_flag)
    _pool.submit(_run, a, "portal", {}, dry_run, stop_flag)
    return a["id"]


def stop(run_id: int) -> bool:
    with _lock:
        for rid, flag in _running.values():
            if rid == run_id:
                flag.set()
                return True
    return False


def run_now(
    automation_id: str, source: str = "cli", event: dict | None = None, dry_run: bool = False, echo=None
) -> bool:
    """Run in this thread (the CLI); True if it worked."""
    a = find(automation_id)
    stop_flag = threading.Event()
    with _lock:
        if automation_id in _running:
            raise ValueError(f"{a['name']} is running already")
        _running[automation_id] = (0, stop_flag)
    return _run(a, source, event or {}, dry_run, stop_flag, echo)


def _run(a: dict, source: str, event: dict, dry_run: bool, stop_flag: threading.Event, echo=None) -> bool:
    run = Run("automation", a["id"], source, echo)
    with _lock:
        _running[a["id"]] = (run.id, stop_flag)
    timer = threading.Timer(a.get("timeout_min", 60) * 60, stop_flag.set)
    timer.daemon = True
    timer.start()
    ok, summary, ctx = False, "", None
    try:
        if dry_run:
            run.line("dry run: commands are shown, not run")
        action = instance(a, "action")
        ctx = Context(a["name"], action.values, event, run.line, stop_flag, dry_run)
        summary = action.run(ctx) or ""
        ok = True
    except Stopped:
        summary = "stopped" if not timer.finished.is_set() else f"stopped after {a.get('timeout_min', 60)} min"
    except Failed as error:
        summary = str(error)
    except Exception as error:  # a bug in an action must not take the engine down; its traceback is in the output
        run.line(traceback.format_exc())
        summary = f"{type(error).__name__}: {error}"
    finally:
        timer.cancel()
        with _lock:
            _running.pop(a["id"], None)
    run.end(ok, summary)
    db.put(f"last:{a['id']}", time.time())
    if not dry_run and (a.get("notify_on") == "always" or (a.get("notify_on", "failure") == "failure" and not ok)):
        channels = [c["id"] for c in settings.load()["channels"]] if a.get("outputs") is None else a["outputs"]
        body = summary if ok else f"Failed: {summary}\n" + "\n".join(run.lines[-8:])
        notifiers.send(channels, a["name"], body, source=a["name"], card=card(a["name"], ok, summary, run, ctx))
    return ok


def card(name: str, ok: bool, summary: str, run: Run, ctx: Context | None) -> dict:
    """The notification laid out: the action's own card when it worked and made one, else the summary."""
    if ok and ctx and ctx.card:
        return ctx.card
    if ok:
        return {"status": "ok", "title": name, "text": summary or "done"}
    output = "\n".join(run.lines[-12:]).replace("```", "'''")
    return {
        "status": "failed",
        "title": f"{name} failed",
        "text": summary,
        "sections": [{"heading": "Last output", "text": f"```\n{output}\n```"}] if output.strip() else [],
    }


def on_event(name: str, data: dict) -> None:
    for a in all_():
        if not a.get("enabled") or a["trigger"]["type"] in ("schedule", "webhook"):
            continue
        try:
            if instance(a, "trigger").matches(name, data):
                start(a["id"], "event", {"name": name, **data})
        except Exception:
            log.exception("automation %s: trigger failed", a.get("name"))


def scheduler(stop_flag: threading.Event) -> None:
    """Every minute: start the scheduled automations that are due."""
    ensure_defaults()
    events.on(on_event)
    while not stop_flag.is_set():
        now = time.localtime()
        for a in all_():
            if not a.get("enabled") or a["trigger"]["type"] != "schedule":
                continue
            try:
                if instance(a, "trigger").due(now, db.get(f"last:{a['id']}", 0)):
                    start(a["id"], "schedule")
            except Exception:
                log.exception("automation %s: schedule failed", a.get("name"))
        stop_flag.wait(60 - time.localtime().tm_sec + 1)


def describe(a: dict) -> str:
    try:
        return instance(a, "trigger").describe()
    except Exception as error:
        return f"broken trigger: {error}"


def prepare(a: dict) -> dict:
    """A new or edited automation from the browser, checked and with its secrets split off. A webhook gets a token."""
    aid = a.get("id") or secrets.token_hex(4)
    trigger_cls = plugins.get("trigger", a["trigger"]["type"])
    action_cls = plugins.get("action", a["action"]["type"])
    t_opts = dict(a["trigger"].get("options", {}))
    if (
        trigger_cls is triggers.Webhook
        and not t_opts.get("token")
        and not settings.secrets().get(f"automation.{aid}.trigger")
    ):
        t_opts["token"] = triggers.new_token()
    out = {
        "id": aid,
        "name": a["name"].strip() or action_cls.label,
        "enabled": bool(a.get("enabled", True)),
        "trigger": {
            "type": trigger_cls.name,
            "options": settings.split(trigger_cls, t_opts, f"automation.{aid}.trigger"),
        },
        "action": {
            "type": action_cls.name,
            "options": settings.split(action_cls, a["action"].get("options", {}), f"automation.{aid}.action"),
        },
        "outputs": a.get("outputs"),
        "notify_on": a.get("notify_on", "failure")
        if a.get("notify_on") in ("failure", "always", "never")
        else "failure",
        "timeout_min": max(1, int(a.get("timeout_min", 60))),
    }
    if out["trigger"]["type"] == "schedule":
        triggers.parse_when(out["trigger"]["options"].get("when", "03:00"))  # raises with a hint when it can't be read
    return out
