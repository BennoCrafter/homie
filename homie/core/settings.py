"""settings.json (in git) and secrets.json (0600, not in git).

settings.json:
  sections     {name: {option: value}}       homie's own settings, only what differs from the defaults
  channels     [{id, type, name, options}]   notification channels, instances of a notifier plugin
  automations  [{id, name, enabled, trigger: {type, options}, action: {type, options}, outputs: [channel id]}]
  stacks       {stack: {label, icon, description, hidden: [service], links: {service: url}}}
  links        [{name, url, icon, description}]   dashboard tiles that aren't stacks
  appearance   {…}                           whatever the UI keeps (theme, accent)
secrets.json: {scope: {option: value}} for options with secret=True; scope is "section.<name>",
"channel.<id>" or "automation.<id>.<trigger|action>".
"""

import json
import os
import threading
from pathlib import Path
from typing import Any

from homie import plugins
from homie.core import gitops, paths

_lock = threading.RLock()
_cache: dict[Path, tuple[float, dict]] = {}


def _read(path: Path) -> dict:
    try:
        mtime = path.stat().st_mtime
    except FileNotFoundError:
        return {}
    if path in _cache and _cache[path][0] == mtime:
        return _cache[path][1]
    try:
        value = json.loads(path.read_text())
    except ValueError as error:
        raise ValueError(f"{path} is not valid JSON: {error}") from None
    _cache[path] = (mtime, value)
    return value


def _write(path: Path, value: dict, private: bool = False) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600 if private else 0o644)
    with os.fdopen(fd, "w") as f:
        json.dump(value, f, indent=2, ensure_ascii=False)
        f.write("\n")
    os.replace(tmp, path)
    _cache.pop(path, None)


def load() -> dict:
    s = _read(paths.SETTINGS)
    return {"sections": {}, "channels": [], "automations": [], "stacks": {}, "links": [], "appearance": {}, **s}


def stored(key: str) -> bool:
    """Is the key in settings.json at all (not just a default)?"""
    return key in _read(paths.SETTINGS)


def secrets() -> dict:
    return _read(paths.SECRETS)


def values(cls: type[plugins.Plugin], stored: dict, scope: str) -> dict:
    """Defaults, then the stored values, then the secrets of this scope."""
    return plugins.defaults(cls) | stored | secrets().get(scope, {})


def section(name: str) -> dict:
    cls = plugins.get("section", name)
    return values(cls, load()["sections"].get(name, {}), f"section.{name}")


def update(change: dict, message: str = "") -> dict:
    """Replace top-level keys of settings.json (sections, channels, …), commit, and return the new settings."""
    with _lock:
        s = load() | change
        _write(paths.SETTINGS, s)
    gitops.commit(message or f"Settings: {', '.join(change)}", section("git")["remote"])
    return s


def split(cls: type[plugins.Plugin], values_: dict, scope: str) -> dict:
    """Clean `values_` and store its secrets in secrets.json; returns what goes into settings.json.
    An empty secret keeps the stored one: the browser never sees secrets, so it sends them back empty."""
    cleaned = plugins.clean(cls, values_)
    secret_keys = {o.key for o in cls.options if o.secret}
    given = {k: v for k, v in cleaned.items() if k in secret_keys and v}
    if given:
        with _lock:
            all_ = secrets()
            _write(paths.SECRETS, all_ | {scope: all_.get(scope, {}) | given}, private=True)
    return {k: v for k, v in cleaned.items() if k not in secret_keys}


def save_section(name: str, values_: dict) -> None:
    cls = plugins.get("section", name)
    plain = split(cls, values_, f"section.{name}")
    defaults = plugins.defaults(cls)
    sections = load()["sections"] | {name: {k: v for k, v in plain.items() if v != defaults[k]}}
    update({"sections": sections})


def put_secret(scope: str, value: dict) -> None:
    with _lock:
        _write(paths.SECRETS, secrets() | {scope: value}, private=True)


def forget(scope: str) -> None:
    """Drop the secrets of a deleted channel or automation."""
    with _lock:
        all_ = secrets()
        if scope in all_:
            _write(paths.SECRETS, {k: v for k, v in all_.items() if k != scope}, private=True)


def public(cls: type[plugins.Plugin], stored: dict, scope: str) -> dict[str, Any]:
    """A plugin instance's values for the browser: secrets blank, `secrets_set` says which ones have a value."""
    full = values(cls, stored, scope)
    hidden = {o.key for o in cls.options if o.secret}
    return {k: "" if k in hidden else v for k, v in full.items()} | {
        "secrets_set": sorted(k for k in hidden if full[k])
    }
