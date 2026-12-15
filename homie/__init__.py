"""homie: your Mac home server's buddy. Custom automations import from here: see homie/sdk.py."""

_SDK = ("automation", "Option", "Failed", "stacks", "host", "notify", "setting")


def __getattr__(name: str):
    # lazy, so `import homie.cli` doesn't load the whole server for `homie version`
    if name in _SDK:
        from homie import sdk

        return getattr(sdk, name)
    raise AttributeError(name)
