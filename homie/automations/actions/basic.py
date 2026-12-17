"""A message, or a shell command."""

from homie.automations import Action, Context, Failed, format_message
from homie.core import paths
from homie.plugins import Option, register

DEFAULT_MESSAGES = {
    "container.down": "{target} is down ({state})",
    "container.unhealthy": "{target} is unhealthy",
    "container.recovered": "{target} is running again",
    "update.available": "Updates for {stack}: {changes}",
    "update.done": "{target} updated: {summary}",
    "update.failed": "Updating {target} failed",
    "host.disk": "The disk is {percent}% full",
    "host.cpu": "CPU at {percent}% for 10 minutes",
    "host.memory": "Memory at {percent}% for 10 minutes",
    "backup.old": "Backups too old: {detail}",
    "timemachine.missing": "Time Machine: {detail}",
}
# how a notification about the event looks (homie.notifiers): its color and icon
STATUS = {
    "container.down": "failed",
    "container.unhealthy": "problem",
    "container.recovered": "ok",
    "update.available": "update",
    "update.done": "ok",
    "update.failed": "failed",
}


def describe_event(event: dict) -> str:
    return format_message(DEFAULT_MESSAGES.get(event.get("name", ""), "{name}"), event)


def update_section(u: dict) -> dict:
    """One updated service: what changes, and its release notes or commits as links."""
    if u.get("latest"):
        heading, lines = f"{u['service']} · `{u.get('version') or '?'} → {u['latest']}`", []
    else:
        heading = f"{u['service']} · new build"
        lines = [u["change"].split(": ", 1)[-1].capitalize() + ": the same version, rebuilt (often security fixes)."]
    for note in u.get("notes") or []:
        lines.append(f"- [{note['title']}]({note['url']})" if note.get("url") else f"- {note['title']}")
    if u.get("source") and u["source"].startswith("http"):
        lines.append(f"-# [Source]({u['source']})")
    return {"heading": heading, "text": "\n".join(lines)}


def event_card(event: dict, text: str) -> dict:
    """A notification about the event, laid out: updates get a section per service, failures their output."""
    name = event.get("name", "")
    status = STATUS.get(name, "problem" if name.startswith(("host.", "backup.", "timemachine.")) else "info")
    if name == "update.available" and event.get("updates"):
        updates = event["updates"]
        return {
            "status": status,
            "title": f"Update{'s' if len(updates) > 1 else ''} for {event['stack']}",
            "text": f"{len(updates)} services have something newer." if len(updates) > 1 else "",
            "sections": [update_section(u) for u in updates],
            "footer": f"Update in the portal: Stacks → {event['stack']}",
        }
    if name == "update.failed" and event.get("output"):
        output = event["output"].replace("```", "'''")[-1500:]
        return {"status": status, "title": text, "sections": [{"heading": "Output", "text": f"```\n{output}\n```"}]}
    return {"status": status, "title": text}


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
        if ctx.event and not self.values["message"]:
            ctx.card = event_card(ctx.event, text)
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
