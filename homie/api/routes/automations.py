import hmac
import threading
from typing import Any, Literal

from fastapi import APIRouter, Header, HTTPException, Request
from pydantic import BaseModel

from homie import plugins
from homie.automations import engine
from homie.core import db, settings

router = APIRouter(tags=["automations"])


class Part(BaseModel):
    type: str
    options: dict[str, Any] = {}


class AutomationIn(BaseModel):
    id: str = ""
    name: str
    enabled: bool = True
    trigger: Part
    action: Part
    outputs: list[str] | None = None  # None: every channel
    notify_on: Literal["failure", "always", "never"] = "failure"
    timeout_min: int = 60


class Automation(AutomationIn):
    when: str  # the trigger in words
    running: int | None  # the run going on now
    last: float | None


def view(a: dict) -> Automation:
    def public(part: str, kind: str) -> dict:
        cls = plugins.get(kind, a[part]["type"])
        return {
            "type": a[part]["type"],
            "options": settings.public(cls, a[part].get("options", {}), f"automation.{a['id']}.{part}"),
        }

    return Automation(
        **a | {"trigger": public("trigger", "trigger"), "action": public("action", "action")},
        when=engine.describe(a),
        running=engine.running().get(a["id"]),
        last=db.get(f"last:{a['id']}"),
    )


@router.get("/automations")
def automations() -> list[Automation]:
    return [view(a) for a in engine.all_()]


@router.put("/automations")
def save(a: AutomationIn) -> list[Automation]:
    """Create (no id) or replace one automation."""
    prepared = engine.prepare(a.model_dump())
    rest = [x for x in engine.all_() if x["id"] != prepared["id"]]
    existing = [x["id"] for x in engine.all_()]
    ordered = (
        [prepared if x["id"] == prepared["id"] else x for x in engine.all_()]
        if prepared["id"] in existing
        else [*rest, prepared]
    )
    settings.update({"automations": ordered}, f"Automation: {prepared['name']}")
    return automations()


@router.delete("/automations/{automation_id}")
def delete(automation_id: str) -> list[Automation]:
    a = engine.find(automation_id)
    settings.update(
        {"automations": [x for x in engine.all_() if x["id"] != automation_id]}, f"Automation removed: {a['name']}"
    )
    for part in ("trigger", "action"):
        settings.forget(f"automation.{automation_id}.{part}")
    return automations()


@router.post("/automations/{automation_id}/run")
def run(automation_id: str, dry: bool = False) -> dict[str, bool]:
    if not engine.start(automation_id, "portal", dry_run=dry):
        raise HTTPException(409, "It is running already")
    return {"started": True}


@router.post("/runs/{run_id}/stop")
def stop(run_id: int) -> dict[str, bool]:
    if not engine.stop(run_id):
        raise HTTPException(404, "That run isn't going on")
    return {"stopping": True}


@router.post("/hooks/{automation_id}")
async def hook(automation_id: str, request: Request, token: str = "", x_token: str = Header("")) -> dict[str, bool]:
    """Start a webhook automation from outside (no login; the token is the key)."""
    try:
        a = engine.find(automation_id)
    except ValueError:
        raise HTTPException(404, "no such hook") from None
    stored = settings.secrets().get(f"automation.{automation_id}.trigger", {}).get("token", "")
    given = token or x_token
    if (
        a["trigger"]["type"] != "webhook"
        or not a.get("enabled")
        or not stored
        or not hmac.compare_digest(stored, given)
    ):
        raise HTTPException(404, "no such hook")
    try:
        body = await request.json()
    except ValueError:
        body = {}
    event = {"name": "webhook", **(body if isinstance(body, dict) else {"body": body})}
    threading.Thread(target=engine.start, args=(automation_id, "webhook", event), daemon=True).start()
    return {"started": True}
