import secrets as random
from typing import Any

from fastapi import APIRouter
from pydantic import BaseModel

from homie import plugins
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


class DashboardLink(BaseModel):
    """A dashboard tile that isn't a stack."""

    name: str
    url: str
    icon: str = ""
    description: str = ""
    group: str = ""


class SettingsView(BaseModel):
    plugins: list[PluginInfo]
    sections: dict[str, dict[str, Any]]
    channels: list[Channel]
    links: list[DashboardLink]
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
        links=[DashboardLink(**x) for x in s["links"]],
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


@router.put("/links")
def save_links(links: list[DashboardLink]) -> SettingsView:
    settings.update({"links": [x.model_dump() for x in links]}, "Dashboard links")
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


class Layout(BaseModel):
    """How the dashboard is arranged: tile order (stack names, "link:<name>"), hidden tiles, groups in order, size."""

    order: list[str] = []
    hidden: list[str] = []
    groups: list[str] = []
    size: str = "normal"  # compact, normal, large


class Dashboard(BaseModel):
    """What a guest sees besides the stacks: the heading, the extra links and the layout."""

    name: str
    appearance: dict[str, Any]
    links: list[DashboardLink]
    layout: Layout


@dashboard_router.get("/dashboard")
def dashboard() -> Dashboard:
    s = settings.load()
    return Dashboard(
        name=settings.section("server")["name"],
        appearance=s["appearance"],
        links=[
            DashboardLink(**x | {"icon": icons.resolve(x.get("icon", ""), x["name"].lower().replace(" ", "-"))})
            for x in s["links"]
        ],
        layout=Layout(**s.get("layout", {})),
    )


@router.put("/layout")
def save_layout(layout: Layout) -> Layout:
    if layout.size not in ("compact", "normal", "large"):
        raise ValueError("size is compact, normal or large")
    settings.update({"layout": layout.model_dump()}, "Dashboard layout")
    return layout
