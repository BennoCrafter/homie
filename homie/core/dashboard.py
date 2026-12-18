"""The dashboard's layout: named groups of cards, in order. A card is a stack, one web UI of a stack (a service), a
link, or a widget, in one of three sizes. Stacks with a web UI that no card shows and that weren't removed are added
by the portal at the end, so a new stack appears without anyone placing it."""

import secrets

from homie.core import settings

KINDS = ("stack", "service", "link", "widget")
SIZES = ("small", "wide", "large")
STYLES = ("apps", "cards")  # icons with a name under them, or the 1.x tiles (icon, name, description, links)
WIDGETS = ("host", "updates", "runs", "stack")  # "stack" widgets carry the stack in ref: "stack:<name>"


def _id() -> str:
    return secrets.token_hex(4)


def card(kind: str, ref: str = "", size: str = "small", **extra: str) -> dict:
    return {
        "id": _id(),
        "kind": kind,
        "ref": ref,
        "size": size,
        "name": "",
        "icon": "",
        "description": "",
        "url": "",
    } | extra


def migrate(s: dict) -> dict:
    """The 1.x layout (tile order, hidden tiles, group names; groups on stacks and links) as groups of cards."""
    old = s.get("layout", {})
    hidden = set(old.get("hidden", []))
    groups = {name: {"id": _id(), "name": name, "cards": []} for name in ["", *old.get("groups", [])]}
    tiles = []  # (key, group, card)
    for name, mine in s.get("stacks", {}).items():
        if mine.get("dashboard", True) and name not in hidden:
            tiles.append((name, mine.get("group", ""), card("stack", name)))
    for link in s.get("links", []):
        key = f"link:{link['name']}"
        if key not in hidden:
            extra = {
                "name": link["name"],
                "url": link["url"],
                "icon": link.get("icon", ""),
                "description": link.get("description", ""),
            }
            tiles.append((key, link.get("group", ""), card("link", **extra)))
    order = old.get("order", [])
    for key in order:  # stacks without settings that had a place in the order keep it
        if ":" not in key and key not in hidden and all(t[0] != key for t in tiles):
            tiles.append((key, "", card("stack", key)))
    tiles.sort(key=lambda t: order.index(t[0]) if t[0] in order else len(order))
    for _, group, c in tiles:
        groups.setdefault(group, {"id": _id(), "name": group, "cards": []})["cards"].append(c)
    removed = sorted(
        {k for k in hidden if ":" not in k}
        | {n for n, m in s.get("stacks", {}).items() if not m.get("dashboard", True)}
    )
    return {"version": 2, "style": "apps", "groups": list(groups.values()), "removed": removed}


def layout() -> dict:
    s = settings.load()
    return s["layout"] if s.get("layout", {}).get("version") == 2 else migrate(s)


def check(layout: dict) -> dict:
    """The layout to store, or ValueError with what's wrong."""
    seen = set()
    for g in layout["groups"]:
        for c in g["cards"]:
            if c["kind"] not in KINDS:
                raise ValueError(f"unknown card kind {c['kind']}")
            if c["size"] not in SIZES:
                raise ValueError("size is small, wide or large")
            if c["kind"] == "link" and not c["url"].strip():
                raise ValueError("a link needs a URL")
            if c["kind"] == "widget" and c["ref"].split(":")[0] not in WIDGETS:
                raise ValueError(f"unknown widget {c['ref']}")
            if c["id"] in seen:
                raise ValueError("two cards with one id")
            seen.add(c["id"])
    if not layout["groups"]:
        raise ValueError("keep at least one group")
    if layout["style"] not in STYLES:
        raise ValueError("style is apps or cards")
    return {
        "version": 2,
        "style": layout["style"],
        "groups": layout["groups"],
        "removed": sorted(set(layout["removed"])),
    }
