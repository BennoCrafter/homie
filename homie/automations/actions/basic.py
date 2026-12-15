"""A message, or a shell command."""

from homie.automations import Action, Context, Failed, format_message
from homie.core import paths
from homie.plugins import Option, register

DEFAULT_MESSAGES = {
    "container.down": "{target} is down ({state})",
    "container.unhealthy": "{target} is unhealthy",
    "container.recovered": "{target} is running again",
    "update.available": "{stack}/{service}: {latest} is out (you have {version})",
    "update.done": "{target} updated: {summary}",
    "update.failed": "Updating {target} failed",
    "host.disk": "The disk is {percent}% full",
    "host.cpu": "CPU at {percent}% for 10 minutes",
    "host.memory": "Memory at {percent}% for 10 minutes",
    "backup.old": "Backups too old: {detail}",
    "timemachine.missing": "Time Machine: {detail}",
}


def describe_event(event: dict) -> str:
    return format_message(DEFAULT_MESSAGES.get(event.get("name", ""), "{name}"), event)


@register
class Message(Action):
    name = "message"
    label = "Send a message"
    description = "Sends a message to the outputs. Empty: a sentence about the event that triggered it."
    options = (Option("message", "Message", "", "Fields of the event in braces, e.g. {stack} or {target}."),)

    def run(self, ctx: Context) -> str:
        text = (
            format_message(self.values["message"], ctx.event) if self.values["message"] else describe_event(ctx.event)
        )
        ctx.log(text)
        return text or ctx.name


@register
class Script(Action):
    name = "script"
    label = "Run a command"
    description = "A shell command, run in ~/srv. The event's fields are environment variables (HOMIE_STACK, …)."
    options = (Option("command", "Command", "", placeholder="./scripts/cleanup.sh"),)

    def run(self, ctx: Context) -> str:
        if not self.values["command"].strip():
            raise Failed("no command set")
        env = {f"HOMIE_{k.upper()}": str(v) for k, v in ctx.event.items()}
        if not ctx.sh("/bin/sh", "-c", self.values["command"], cwd=str(paths.SRV), env=env):
            raise Failed("the command failed")
        return "done"
