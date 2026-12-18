import secrets as random
from typing import Any

from fastapi import APIRouter
from pydantic import BaseModel

from homie import plugins
from homie.core import dashboard as layouts
from homie.core import icons, settings

router = APIRouter(prefix="/settings", tags=["settings"])
dashboard_router = APIRouter(tags=["settings"])  # /api/dashboard, open to guests


class Channel(BaseModel):
    id: str = ""
    type: str
    name: str
    options: dict[str, Any] = {}


class OptionInfo(BaseModel):
    key: str
    label: str
    default: Any
    hint: str
    secret: bool
    min: float | None
    max: float | None
    choices: list[tuple[str, str]]
    placeholder: str


class PluginInfo(BaseModel):
    """What Settings needs to draw a plugin's form."""

    kind: str
    name: str
    label: str
    description: str
    testable: bool
    options: list[OptionInfo]


class SettingsView(BaseModel):
    plugins: list[PluginInfo]
    sections: dict[str, dict[str, Any]]
    channels: list[Channel]
    appearance: dict[str, Any]  # title, subtitle, logo (shown on the dashboard)


class Draft(BaseModel):
    kind: str
    name: str
    values: dict[str, Any]
    scope: str = ""  # where its stored secrets are, so a test of an unchanged secret uses the saved one


def view() -> SettingsView:
    s = settings.load()
    reg = plugins.registry()
    channels = [
        Channel(
            **c
            | {
                "options": settings.public(
                    plugins.get("notifier", c["type"]), c.get("options", {}), f"channel.{c['id']}"
                )
            }
        )
        for c in s["channels"]
        if c["type"] in reg.get("notifier", {})
    ]
    return SettingsView(
        plugins=[PluginInfo(**plugins.describe(cls)) for group in reg.values() for cls in group.values()],
        sections={
            name: settings.public(cls, s["sections"].get(name, {}), f"section.{name}")
            for name, cls in reg["section"].items()
        },
        channels=channels,
        appearance=s["appearance"],
    )


@router.get("")
def get() -> SettingsView:
    return view()


@router.put("/sections/{name}")
def save_section(name: str, values: dict[str, Any]) -> SettingsView:
    settings.save_section(name, values)
    return view()


@router.put("/channels")
def save_channels(channels: list[Channel]) -> SettingsView:
    before = {c["id"] for c in settings.load()["channels"]}
    saved = []
    for c in channels:
        cid = c.id or random.token_hex(4)
        cls = plugins.get("notifier", c.type)
        saved.append(
            {
                "id": cid,
                "type": c.type,
                "name": c.name.strip() or cls.label,
                "options": settings.split(cls, c.options, f"channel.{cid}"),
            }
        )
    for gone in before - {c["id"] for c in saved}:
        settings.forget(f"channel.{gone}")
    settings.update({"channels": saved})
    return view()


@router.put("/appearance")
def save_appearance(appearance: dict[str, Any]) -> SettingsView:
    settings.update({"appearance": appearance})
    return view()


@router.post("/test")
def test(draft: Draft) -> dict[str, str]:
    """Try unsaved values: a notifier sends a test message, a section checks what it can."""
    cls = plugins.get(draft.kind, draft.name)
    stored = settings.secrets().get(draft.scope, {}) if draft.scope else {}
    values = (
        plugins.defaults(cls)
        | stored
        | {k: v for k, v in plugins.clean(cls, draft.values).items() if v != "" or k not in stored}
    )
    return {"message": cls(values).test()}


class Card(BaseModel):
    """A dashboard card. kind: stack (ref: its name), service (ref: "<stack>:<port>"), link (url), widget (ref: host,
    updates, runs or "stack:<name>"). name, icon and description override what a service or link shows."""

    id: str
    kind: str
    ref: str = ""
    size: str = "small"  # small, wide, large
    name: str = ""
    icon: str = ""
    description: str = ""
    url: str = ""


class Group(BaseModel):
    id: str
    name: str  # "" for an untitled one
    cards: list[Card]


class Layout(BaseModel):
    """The dashboard: groups of cards in order; removed: stacks taken off it, so they aren't added back."""

    groups: list[Group]
    removed: list[str] = []
    style: str = "apps"  # apps (icons, names under them) or cards (tiles with description and links)


class Dashboard(BaseModel):
    """What a guest sees besides the stacks: the heading and the layout."""

    name: str
    appearance: dict[str, Any]
    layout: Layout


@dashboard_router.get("/dashboard")
def dashboard() -> Dashboard:
    s = settings.load()
    layout = layouts.layout()
    for g in layout["groups"]:
        for c in g["cards"]:
            if c["kind"] in ("link", "service") and (c.get("icon") or c.get("name")):
                c["icon"] = icons.resolve(c.get("icon", ""), c.get("name", "").lower().replace(" ", "-"))
    return Dashboard(name=settings.section("server")["name"], appearance=s["appearance"], layout=Layout(**layout))


@router.put("/layout")
def save_layout(layout: Layout) -> Layout:
    saved = layouts.check(layout.model_dump())
    settings.update({"layout": saved}, "Dashboard layout")
    return Layout(**saved)
