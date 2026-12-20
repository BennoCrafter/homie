"""What Claude in the chat can do with homie, as typed tools (besides Claude Code's own Read, Bash, …)."""

import asyncio
import json
from typing import Annotated, Any

from claude_agent_sdk import create_sdk_mcp_server, tool

from homie import plugins
from homie.automations import custom, engine
from homie.core import db
from homie.host import health
from homie.stacks import actions, model, versions


def _text(value: Any, error: bool = False) -> dict:
    text = value if isinstance(value, str) else json.dumps(value, indent=1, default=str)
    return {"content": [{"type": "text", "text": text[:30_000]}], **({"is_error": True} if error else {})}


async def _call(fn, *args, timeout: float | None = 120) -> dict:
    """Run blocking homie code off the event loop; errors and timeouts go back to Claude as tool errors."""
    try:
        return _text(await asyncio.wait_for(asyncio.to_thread(fn, *args), timeout))
    except TimeoutError:  # the thread can't be stopped and finishes in the background
        return _text(f"Gave up waiting after {timeout:.0f} s; it may still be running (see recent_runs).", error=True)
    except Exception as error:
        return _text(f"{type(error).__name__}: {error}", error=True)


@tool(
    "list_stacks", "Every stack in ~/srv/apps with its services: state, health, version, available updates, links.", {}
)
async def list_stacks(args: dict) -> dict:
    def compact():
        """Without release notes (they are long): ask stack_logs or the Stacks page for details."""
        keep = ("name", "state", "health", "version", "latest", "update", "stopped")
        return [
            {
                "name": s["name"],
                "running": f"{s['running']}/{len(s['services'])}",
                "updates": s["updates"],
                "links": [f"{x['label']} :{x['port']}" for x in s["links"]],
                "services": [
                    {k: v for k, v in svc.items() if k in keep and v not in (None, False, "")} for svc in s["services"]
                ],
            }
            for s in model.view()
        ]

    return await _call(compact)


@tool(
    "stack_logs",
    "The last log lines of a stack or one service (target: stack or stack/service).",
    {"target": str, "tail": Annotated[int, "How many lines, default 200"]},
)
async def stack_logs(args: dict) -> dict:
    from homie.sdk import stacks

    return await _call(stacks.logs, args["target"], int(args.get("tail") or 200))


@tool(
    "stack_action",
    "Start, stop, restart or update (pull and recreate) a stack or one service. Ask the user before stop or update.",
    {"target": str, "action": Annotated[str, "start, stop, restart or update"]},
)
async def stack_action(args: dict) -> dict:
    def run():
        lines: list[str] = []
        ok = actions.act(args["action"], args["target"], "chat", echo=lines.append)
        return ("worked\n" if ok else "FAILED\n") + "\n".join(lines[-40:])

    return await _call(run, timeout=600)  # an update pulls images


@tool(
    "check_updates",
    "Ask the registries for newer versions of every stack (or the given ones). Pulls nothing.",
    {"stacks": list[str]},
)
async def check_updates(args: dict) -> dict:
    return await _call(
        lambda: (
            {k: v for k, v in versions.check(args.get("stacks") or None).items() if v["update"]}
            or "everything up to date"
        )
    )


@tool("health", "homie's health checks: Docker, containers, disk, backups, offsite, Time Machine.", {})
async def host_health(args: dict) -> dict:
    return await _call(health.checks)


@tool("list_automations", "Every automation (trigger, action, options) and the actions and triggers there are.", {})
async def list_automations(args: dict) -> dict:
    def run():
        reg = plugins.registry()
        return {
            "automations": engine.all_(),
            "actions": {n: c.description for n, c in reg.get("action", {}).items()},
            "triggers": {n: c.description for n, c in reg.get("trigger", {}).items()},
            "custom_errors": custom.errors,
        }

    return await _call(run)


@tool(
    "recent_runs",
    "The last runs (automations and stack actions) with their result; give an id to get one run's full output.",
    {"id": Annotated[int, "A run id, or 0 for the list"]},
)
async def recent_runs(args: dict) -> dict:
    rid = int(args.get("id") or 0)
    if rid:
        return await _call(lambda: db.rows("SELECT * FROM runs WHERE id = ?", rid))
    return await _call(
        lambda: db.rows("SELECT id, kind, target, source, state, started, summary FROM runs ORDER BY id DESC LIMIT 30")
    )


@tool(
    "try_automation_code",
    "Run ~/srv/automations/<name>.py once with its default options and return its output. dry_run true shows commands "
    "without running them. Write the file first (with your Write tool).",
    {"name": str, "dry_run": bool},
)
async def try_automation_code(args: dict) -> dict:
    def run():
        target = engine.trial(f"custom.{args['name']}", {}, bool(args.get("dry_run", True)))
        import time

        for _ in range(600):  # the trial runs in the engine's pool; wait for it (up to 10 min)
            rows = db.rows("SELECT * FROM runs WHERE target = ? ORDER BY id DESC LIMIT 1", target)
            if rows and rows[0]["state"] != "running":
                r = rows[0]
                return f"{r['state']}: {r['summary']}\n--- output ---\n{r['output']}"
            time.sleep(1)
        return "still running after 10 minutes"

    return await _call(run, timeout=None)  # waits up to 10 minutes itself


TOOLS = [
    list_stacks,
    stack_logs,
    stack_action,
    check_updates,
    host_health,
    list_automations,
    recent_runs,
    try_automation_code,
]


READ_ONLY = [list_stacks, stack_logs, host_health, list_automations, recent_runs]  # for guests and users


def server(read_only: bool = False):
    return create_sdk_mcp_server("homie", tools=READ_ONLY if read_only else TOOLS)


def allowed(read_only: bool = False) -> list[str]:
    return [f"mcp__homie__{t.name}" for t in (READ_ONLY if read_only else TOOLS)]
