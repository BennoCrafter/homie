import hmac
import threading
from typing import Any, Literal

from fastapi import APIRouter, Header, HTTPException, Request
from pydantic import BaseModel

from homie import plugins
from homie.automations import custom, engine
from homie.core import db, gitops, paths, settings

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


class CodeFile(BaseModel):
    name: str
    label: str
    error: str | None  # why it can't be used, e.g. a syntax error


class Source(BaseModel):
    source: str
    exists: bool = True  # False: a template for a new file, not saved yet


@router.get("/automations/code")
def code_files() -> list[CodeFile]:
    """The custom actions in ~/srv/automations."""
    actions = plugins.registry().get("action", {})
    files = sorted(paths.AUTOMATIONS.glob("*.py")) if paths.AUTOMATIONS.is_dir() else []
    return [
        CodeFile(
            name=f.stem,
            label=getattr(actions.get(f"custom.{f.stem}"), "label", f.stem),
            error=custom.errors.get(f.stem),
        )
        for f in files
    ]


@router.get("/automations/code/{name}")
def read_code(name: str) -> Source:
    file = custom.path_of(name)
    if file.exists():
        return Source(source=file.read_text())
    label = name.replace("_", " ").capitalize()
    return Source(source=custom.TEMPLATE.format(label=label, description="What it does, in a sentence."), exists=False)


@router.put("/automations/code/{name}")
def save_code(name: str, body: Source) -> list[CodeFile]:
    """Save a custom action. It must parse and have an @automation function; a broken file isn't saved."""
    file = custom.path_of(name)
    try:
        compile(body.source, file.name, "exec")
        custom.read_meta(body.source)
    except SyntaxError as error:
        raise HTTPException(400, f"Line {error.lineno}: {error.msg}") from None
    file.parent.mkdir(parents=True, exist_ok=True)
    file.write_text(body.source)
    gitops.commit(f"Automation code: {name}", settings.section("git")["remote"])
    return code_files()


@router.delete("/automations/code/{name}")
def delete_code(name: str) -> list[CodeFile]:
    used = [a["name"] for a in engine.all_() if a["action"]["type"] == f"custom.{name}"]
    if used:
        raise HTTPException(409, f"Used by {', '.join(used)}: change or delete those first")
    custom.path_of(name).unlink(missing_ok=True)
    gitops.commit(f"Automation code removed: {name}", settings.section("git")["remote"])
    return code_files()


@router.post("/automations/code/{name}/try")
def try_code(name: str, dry: bool = True) -> dict[str, str]:
    """Run the saved file once with its default options; watch the run with target "try:custom.<name>"."""
    return {"target": engine.trial(f"custom.{name}", {}, dry)}
