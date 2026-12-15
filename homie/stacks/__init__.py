"""Stacks: one apps/<stack>/compose.yml each, with its services inside. A target is "stack" or "stack/service"."""


def parse(target: str) -> tuple[str, str | None]:
    stack, _, service = target.partition("/")
    return stack, service or None
