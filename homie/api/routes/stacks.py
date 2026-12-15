import asyncio
import threading
from typing import Any

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from homie.core import db, docker, settings
from homie.stacks import actions, model, versions

router = APIRouter(tags=["stacks"])


class Note(BaseModel):
    title: str
    url: str | None = None
    body: str = ""
    at: int | None = None


class Service(BaseModel):
    name: str
    image: str
    state: str  # running, exited, restarting, missing, …
    health: str | None
    status: str
    stopped: bool  # stopped on purpose
    version: str | None
    latest: str | None
    update: bool
    source: str | None
    notes: list[Note]


class Link(BaseModel):
    port: int
    label: str
    url: str | None  # the Caddy route; None: http://<host>:<port>
    service: str


class Stack(BaseModel):
    name: str
    label: str
    icon: str
    description: str
    group: str  # dashboard section, "" for the first one
    dashboard: bool
    auto_update: bool
    services: list[Service]
    links: list[Link]
    running: int
    updates: int
    checked: int | None


class LinkSettings(BaseModel):
    label: str = ""
    hidden: bool = False


class StackSettings(BaseModel):
    label: str = ""
    icon: str = ""
    description: str = ""
    group: str = ""
    dashboard: bool = True
    auto_update: bool = False
    links: dict[str, LinkSettings] = {}  # by port


class Run(BaseModel):
    id: int
    kind: str
    target: str
    source: str
    state: str
    started: float
    ended: float | None
    summary: str
    output: str = ""


@router.get("/stacks")
def stacks() -> list[Stack]:
    return [Stack(**s) for s in model.view()]


@router.post("/stacks/check")
def check_all() -> dict[str, bool]:
    _background(lambda: (versions.check(), actions.publish_stacks()))
    return {"started": True}


@router.post("/stacks/update-all")
def update_all() -> dict[str, bool]:
    """Update every stack that has an update, one after the other."""

    def run():
        for s in model.view():
            if s["updates"]:
                actions.act("update", s["name"], "portal", echo=None)

    _background(run)
    return {"started": True}


@router.post("/stacks/{target:path}/check")
def check(target: str) -> dict[str, bool]:
    stack, _ = model.require(target)
    _background(lambda: (versions.check([stack]), actions.publish_stacks()))
    return {"started": True}


@router.post("/stacks/{target:path}/do/{action}")
def act(target: str, action: str) -> dict[str, bool]:
    """Start an action; its run shows up on the "runs" topic, its output on "run:<id>"."""
    model.require(target)
    if action not in actions.ACTIONS:
        raise HTTPException(400, f"unknown action {action!r}")
    _background(lambda: actions.act(action, target, "portal", echo=None))
    return {"started": True}


@router.put("/stacks/{stack}/settings")
def save_settings(stack: str, body: StackSettings) -> list[Stack]:
    model.require(stack)
    current = settings.load()["stacks"].get(stack, {})
    all_ = settings.load()["stacks"] | {stack: current | body.model_dump(exclude_unset=True)}  # only what was sent
    settings.update({"stacks": all_}, f"{stack}: portal settings")
    actions.publish_stacks()
    return stacks()


@router.get("/stacks/{target:path}/logs")
async def logs(target: str, request: Request, tail: int = 300, follow: bool = True) -> StreamingResponse:
    """Server-sent events, one log line each; the docker process ends when the browser goes away."""
    stack, service = model.require(target)
    process = docker.backend().logs(stack, [service] if service else [], min(tail, 5000), follow)

    async def lines():
        loop = asyncio.get_running_loop()
        try:
            while not await request.is_disconnected():
                line = await loop.run_in_executor(None, process.stdout.readline)
                if not line:
                    break
                yield f"data: {line.rstrip()}\n\n"
        finally:
            process.kill()

    return StreamingResponse(lines(), media_type="text/event-stream", headers={"Cache-Control": "no-cache"})


@router.get("/runs/{run_id}")
def run(run_id: int) -> Run:
    rows = db.rows("SELECT * FROM runs WHERE id = ?", run_id)
    if not rows:
        raise HTTPException(404, "no such run")
    return Run(**rows[0])


def _background(fn: Any) -> None:
    threading.Thread(target=fn, daemon=True).start()
