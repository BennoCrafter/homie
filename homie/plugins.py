"""Plugins: everything Settings shows and everything an automation is built from.

Kinds:
  section    a group of homie's own settings (server, caddy, git, …); one instance, values in settings.json
  notifier   a way to send a message (pigeon, Home Assistant); Settings → Channels makes instances of it
  trigger    when an automation runs (schedule, container down, webhook, …)
  action     what an automation does (backup, update, a custom ~/srv/automations/*.py, …)

A plugin is a class with options; an instance gets its values (defaults filled in) as `self.values`.
How to add one: skills/extend-homie/SKILL.md
"""

import importlib
from dataclasses import dataclass
from typing import Any, ClassVar


@dataclass(frozen=True)
class Option:
    """A setting. Its type is the default's: bool, int, float, str or list[str]. Write the hint for someone who
    doesn't know the internals; Settings search matches label and hint."""

    key: str
    label: str
    default: Any
    hint: str = ""
    secret: bool = False  # kept in secrets.json, never sent to the browser
    min: float | None = None
    max: float | None = None
    choices: tuple[tuple[str, str], ...] = ()  # (value, label): pick one instead of free text
    placeholder: str = ""

    def clean(self, value: Any) -> Any:
        d = self.default
        if isinstance(d, bool):
            return value is True or str(value).lower() in ("true", "1", "yes", "on")
        if isinstance(d, int | float):
            try:
                n = float(value)
            except (TypeError, ValueError):
                raise ValueError(f"{self.label} must be a number") from None
            n = max(n, self.min) if self.min is not None else n
            n = min(n, self.max) if self.max is not None else n
            return int(n) if isinstance(d, int) else n
        if isinstance(d, list):
            items = value if isinstance(value, list) else str(value).replace("\n", ",").split(",")
            items = [s for s in (str(i).strip() for i in items) if s]
            if self.choices and (wrong := [i for i in items if i not in {c for c, _ in self.choices}]):
                raise ValueError(f"{self.label}: {', '.join(wrong)} not among the choices")
            return items
        value = str(value).strip()
        if self.choices and value not in {c for c, _ in self.choices}:
            raise ValueError(f"{self.label}: {value!r} is not one of the choices")
        return value


class Plugin:
    kind: ClassVar[str] = ""
    name: ClassVar[str] = ""  # unique within its kind
    label: ClassVar[str] = ""
    description: ClassVar[str] = ""  # one or two sentences: what it does
    options: ClassVar[tuple[Option, ...]] = ()

    def __init__(self, values: dict | None = None) -> None:
        self.values = defaults(type(self)) | (values or {})

    def test(self) -> str:
        """Check the options against the real thing; a sentence about what answered, or raise with what's wrong."""
        raise ValueError("nothing to test")


def defaults(cls: type[Plugin]) -> dict:
    return {o.key: o.default for o in cls.options}


def clean(cls: type[Plugin], values: dict) -> dict:
    """Only known keys, each cleaned to its option's type. Raises ValueError with a message for the user."""
    known = {o.key: o for o in cls.options}
    return {k: known[k].clean(v) for k, v in values.items() if k in known}


BUILTINS = (
    "homie.core.sections",
    "homie.notifiers.pigeon",
    "homie.notifiers.homeassistant",
    "homie.automations.triggers",
    "homie.automations.actions.backups",
    "homie.automations.actions.stacks",
    "homie.automations.actions.basic",
)
_registry: dict[str, dict[str, type[Plugin]]] = {}
_loaded = False


def register(cls: type[Plugin]) -> type[Plugin]:
    _registry.setdefault(cls.kind, {})[cls.name] = cls
    return cls


def registry() -> dict[str, dict[str, type[Plugin]]]:
    """{kind: {name: class}}. Built-ins load on first use, so modules can import this one without a cycle."""
    global _loaded
    if not _loaded:
        _loaded = True
        for module in BUILTINS:
            importlib.import_module(module)
    from homie.automations import custom  # ~/srv/automations/*.py, read again when they change

    custom.refresh()
    return _registry


def get(kind: str, name: str) -> type[Plugin]:
    try:
        return registry()[kind][name]
    except KeyError:
        raise ValueError(f"no {kind} called {name!r}") from None


def describe(cls: type[Plugin]) -> dict:
    """A plugin for the browser: what Settings needs to draw its form."""
    return {
        "kind": cls.kind,
        "name": cls.name,
        "label": cls.label or cls.name,
        "description": cls.description,
        "testable": cls.test is not Plugin.test,
        "options": [
            {
                "key": o.key,
                "label": o.label,
                "default": o.default,
                "hint": o.hint,
                "secret": o.secret,
                "min": o.min,
                "max": o.max,
                "choices": [list(c) for c in o.choices],
                "placeholder": o.placeholder,
            }
            for o in cls.options
        ],
    }
