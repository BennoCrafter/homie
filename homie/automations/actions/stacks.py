"""Actions on stacks: update, check for updates, restart, prune old images."""

from homie.automations import Action, Context, Failed
from homie.core import settings
from homie.plugins import Option, register
from homie.stacks import actions, model, versions


def _targets(given: list[str], ctx: Context) -> list[str]:
    """The stacks to act on; for event-triggered runs "{stack}" means the event's stack."""
    return [ctx.event.get("stack", "") if t == "{stack}" else t for t in given if t]


@register
class Update(Action):
    name = "update"
    label = "Update stacks"
    description = "Pull and recreate. With no stacks given: those with “Update automatically” on."
    options = (
        Option("stacks", "Stacks", [], "Empty: every stack with auto-update on. stack/service for one service."),
    )

    def run(self, ctx: Context) -> str:
        auto = [name for name, s in settings.load()["stacks"].items() if s.get("auto_update")]
        targets = _targets(self.values["stacks"], ctx) or [s for s in model.names() if s in auto]
        if not targets:
            return "no stack has auto-update on"
        failed = []
        for t in targets:
            ctx.check()
            ctx.log(f"── {t}")
            if not ctx.dry_run and not actions.act("update", t, "automation", echo=ctx.log):
                failed.append(t)
        if failed:
            raise Failed(f"update failed: {', '.join(failed)}")
        return f"updated {', '.join(targets)}"


@register
class Check(Action):
    name = "check"
    label = "Check for updates"
    description = (
        "Compares installed versions with the registries (pulls nothing). New updates fire “A newer version is out”."
    )

    def run(self, ctx: Context) -> str:
        found = {} if ctx.dry_run else versions.check()
        actions.publish_stacks()
        new = sorted(k for k, v in found.items() if v["update"])
        return f"updates for {', '.join(new)}" if new else "everything up to date"


@register
class Restart(Action):
    name = "restart"
    label = "Restart"
    description = "Restart stacks or services, e.g. one that turned unhealthy."
    options = (
        Option(
            "targets",
            "Stacks or services",
            ["{stack}"],
            "stack or stack/service; {stack} is the one the event is about.",
        ),
    )

    def run(self, ctx: Context) -> str:
        targets = _targets(self.values["targets"], ctx)
        if ctx.event.get("service") and self.values["targets"] == ["{stack}"]:
            targets = [f"{ctx.event['stack']}/{ctx.event['service']}"]
        failed = [t for t in targets if not ctx.dry_run and not actions.act("restart", t, "automation", echo=ctx.log)]
        if failed:
            raise Failed(f"restart failed: {', '.join(failed)}")
        return f"restarted {', '.join(targets)}"


@register
class Prune(Action):
    name = "prune"
    label = "Remove unused images"
    description = "docker image prune -af: frees the disk from images no container uses."

    def run(self, ctx: Context) -> str:
        if not ctx.sh("docker", "image", "prune", "-af"):
            raise Failed("docker image prune failed")
        return "removed unused images"
