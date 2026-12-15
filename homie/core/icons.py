"""Which logos dashboard-icons has, so a stack without an icon only gets one that exists (no 404s, no guessing in
the browser). The list is fetched once a day; without it, stacks just get their letter."""

import json
import threading
import time
import urllib.request

from homie.core import db

TREE = "https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons/tree.json"
DAY = 86400
_lock = threading.Lock()


def known() -> set[str]:
    """Names with an SVG ("jellyfin", "paperless-ngx", …)."""
    cached = db.get("icons", {})
    if time.time() - cached.get("at", 0) > DAY and _lock.acquire(blocking=False):
        threading.Thread(target=_refresh, daemon=True).start()  # the next view gets the fresh list
    return set(cached.get("names", []))


def _refresh() -> None:
    try:
        with urllib.request.urlopen(TREE, timeout=15) as r:
            names = [f.removesuffix(".svg") for f in json.load(r).get("svg", [])]
        db.put("icons", {"at": time.time(), "names": names})
    except Exception:
        db.put("icons", db.get("icons", {}) | {"at": time.time() - DAY + 3600})  # offline: try again in an hour
    finally:
        _lock.release()


def resolve(icon: str, name: str) -> str:
    """The icon to show: an URL or lucide:<name> as given, a dashboard-icons name that exists, or "" (the letter)."""
    icon = icon.strip()
    if icon.startswith(("http://", "https://", "/", "lucide:")):
        return icon
    names = known()
    for candidate in (icon, name) if icon else (name,):
        if candidate.lower() in names:
            return candidate.lower()
    return ""
