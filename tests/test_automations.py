import threading
import time

import pytest

from homie import events, notify, plugins
from homie.automations import Action, Context, Failed, Stopped, engine, triggers
from homie.core import settings
from homie.host.health import Alerts
from homie.plugins import Option, register


def at(clock: str, wday: int = 0) -> time.struct_time:
    h, m = map(int, clock.split(":"))
    return time.struct_time((2026, 12, 14 + wday, h, m, 5, wday, 348, 0))  # 2026-12-14 is a Monday


def test_schedule_parsing_and_due():
    assert triggers.parse_when("03:00") == ("daily", None, (3, 0))
    assert triggers.parse_when("Sun 05:30") == ("weekly", 6, (5, 30))
    assert triggers.parse_when("every 15m")[1] == 900
    with pytest.raises(ValueError):
        triggers.parse_when("tomorrow")
    daily = triggers.Schedule({"when": "03:00"})
    assert daily.describe() == "Daily at 03:00"
    assert daily.due(at("03:00"), last=0)
    assert not daily.due(at("03:00"), last=time.mktime(at("03:00")))  # started this minute already
    assert not daily.due(at("03:01"), last=0)
    weekly = triggers.Schedule({"when": "sun 05:30"})
    assert weekly.due(at("05:30", 6), 0) and not weekly.due(at("05:30", 0), 0)
    every = triggers.Schedule({"when": "every 15m"})
    assert every.due(at("10:00"), last=time.mktime(at("09:45"))) and not every.due(
        at("10:00"), last=time.mktime(at("09:55"))
    )


def test_event_trigger_filters_by_stack():
    t = triggers.Event({"events": ["container.down"], "stacks": ["jellyfin"]})
    assert t.matches("container.down", {"stack": "jellyfin"})
    assert not t.matches("container.down", {"stack": "caddy"})
    assert not t.matches("update.done", {"stack": "jellyfin"})
    with pytest.raises(ValueError):
        plugins.clean(triggers.Event, {"events": ["made.up"]})


sent: list[tuple] = []


@register
class Recorder(notify.Notifier):
    name = "recorder"
    label = "Recorder"

    def send(self, title, message, source):
        sent.append((title, message, source))


@register
class Flaky(Action):
    name = "flaky"
    label = "Flaky"
    options = (Option("fail", "Fail", False),)

    def run(self, ctx: Context) -> str:
        ctx.log("working")
        if self.values["fail"]:
            raise Failed("it broke")
        return "fine"


@register
class Sleeper(Action):
    name = "sleeper"
    label = "Sleeper"

    def run(self, ctx: Context) -> str:
        ctx.sh("sleep", "30")
        return "woke up"


def add(name: str, action: str, options: dict | None = None, **extra) -> str:
    a = engine.prepare(
        {
            "name": name,
            "trigger": {"type": "event", "options": {"events": ["update.failed"]}},
            "action": {"type": action, "options": options or {}},
            **extra,
        }
    )
    settings.update({"automations": [*engine.all_(), a]})
    return a["id"]


def test_failed_run_notifies_its_channels():
    settings.update({"channels": [{"id": "rec", "type": "recorder", "name": "Rec", "options": {}}]})
    sent.clear()
    assert not engine.run_now(add("Flaky one", "flaky", {"fail": True}))
    assert sent and sent[0][0] == "Flaky one" and "it broke" in sent[0][1] and sent[0][2] == "flaky-one"
    sent.clear()
    assert engine.run_now(add("Quiet one", "flaky", notify_on="failure"))
    assert not sent  # success with notify_on=failure stays quiet


def test_events_start_matching_automations():
    sent.clear()
    aid = add("Alert", "message", notify_on="always", outputs=["rec"])
    engine.on_event("update.failed", {"stack": "jellyfin", "target": "jellyfin"})
    for _ in range(50):
        if aid not in engine.running() and sent:
            break
        time.sleep(0.05)
    assert ("Alert", "Updating jellyfin failed", "alert") in sent


def test_stop_kills_a_hanging_command():
    aid = add("Sleepy", "sleeper", notify_on="never")
    result = {}
    t = threading.Thread(target=lambda: result.setdefault("ok", engine.run_now(aid)))
    t.start()
    for _ in range(50):
        if engine.running().get(aid):
            break
        time.sleep(0.05)
    start = time.time()
    assert engine.stop(engine.running()[aid])
    t.join(10)
    assert result["ok"] is False and time.time() - start < 6


def test_context_check_raises_when_stopped():
    stop = threading.Event()
    stop.set()
    with pytest.raises(Stopped):
        Context("x", {}, {}, print, stop).check()


def test_webhook_needs_its_token(client):
    r = client.put(
        "/api/automations", json={"name": "Hook", "trigger": {"type": "webhook"}, "action": {"type": "message"}}
    )
    hook = next(a for a in r.json() if a["name"] == "Hook")
    assert hook["trigger"]["options"]["token"] == ""  # never shown
    token = settings.secrets()[f"automation.{hook['id']}.trigger"]["token"]
    anon = client.__class__(client.app)
    assert anon.post(f"/api/hooks/{hook['id']}?token=wrong").status_code == 404
    assert anon.post(f"/api/hooks/{hook['id']}", headers={"X-Token": token}, json={"stack": "x"}).status_code == 200


def test_alerts_fire_once_and_recover():
    seen = []
    events.on(lambda n, d: seen.append(n))
    a = Alerts()
    for bad in (True, True, True, False, False):
        a.update("c:x", bad, "container.down", "container.recovered", ticks=2, stack="x")
    assert seen.count("container.down") == 1 and seen.count("container.recovered") == 1


def test_defaults_seeded_once():
    settings.update({"automations": []})
    engine.ensure_defaults()
    assert engine.all_() == []  # an empty list is a choice, not a missing key
