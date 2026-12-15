"""Custom actions: ~/srv/automations/<name>.py, each with one @automation function.

homie reads a file's label, description and options with `ast` (it never runs your code to list it), and registers it
as the action "custom.<name>". A run starts `python -m homie.automations.custom <file>` in its own process group, so
Stop and the timeout always work, even when the code hangs. The child talks back in JSON lines on stdout:
{"log": text} while it runs, then {"result": summary} or {"error": message}.
"""

import ast
import json
import os
import re
import signal
import subprocess
import sys
import threading
from pathlib import Path

from homie import plugins
from homie.automations import Action, Context, Failed, Stopped
from homie.core import paths

NAME = re.compile(r"^[a-z][a-z0-9_]{0,40}$")
TEMPLATE = '''"""{description}"""

from homie import Option, automation, host, notify, stacks


@automation(
    label="{label}",
    description="{description}",
    options=[Option("stack", "Stack", "jellyfin", "Which stack to look at.")],
)
def run(ctx):
    s = stacks.get(ctx.options["stack"])
    ctx.log(f"{{s['label']}}: {{s['running']}} of {{len(s['services'])}} running")
    if s["running"] < len(s["services"]) and not ctx.dry_run:
        notify(f"{{s['label']}} is not fully up")
    return f"{{s['running']}}/{{len(s['services'])}} running"
'''

_seen: dict[str, float] = {}  # file → mtime it was registered at
errors: dict[str, str] = {}  # name → why it can't be loaded


def path_of(name: str) -> Path:
    if not NAME.match(name):
        raise ValueError("Names are lowercase letters, digits and _, starting with a letter")
    return paths.AUTOMATIONS / f"{name}.py"


def read_meta(source: str) -> dict:
    """label, description and options of the @automation function, without running the file."""
    tree = ast.parse(source)
    for node in tree.body:
        if not isinstance(node, ast.FunctionDef):
            continue
        for dec in node.decorator_list:
            if isinstance(dec, ast.Call) and getattr(dec.func, "id", getattr(dec.func, "attr", "")) == "automation":
                kw = {k.arg: k.value for k in dec.keywords}
                options = []
                for call in getattr(kw.get("options"), "elts", []):
                    if not (
                        isinstance(call, ast.Call)
                        and getattr(call.func, "id", getattr(call.func, "attr", "")) == "Option"
                    ):
                        raise ValueError("options must be a list of Option(...)")
                    args = [ast.literal_eval(a) for a in call.args]
                    kwargs = {k.arg: ast.literal_eval(k.value) for k in call.keywords}
                    if "choices" in kwargs:
                        kwargs["choices"] = tuple(tuple(c) for c in kwargs["choices"])
                    options.append(plugins.Option(*args, **kwargs))
                return {
                    "function": node.name,
                    "label": ast.literal_eval(kw["label"]) if "label" in kw else "",
                    "description": ast.literal_eval(kw["description"]) if "description" in kw else "",
                    "options": tuple(options),
                }
    raise ValueError("no function with @automation(...) in it")


def refresh() -> None:
    """Register every file's action (again, when it changed); forget deleted ones."""
    files = {p.stem: p for p in sorted(paths.AUTOMATIONS.glob("*.py"))} if paths.AUTOMATIONS.is_dir() else {}
    actions = plugins._registry.setdefault("action", {})
    for name in [n for n in actions if n.startswith("custom.") and n[7:] not in files]:
        del actions[name]
        errors.pop(name[7:], None)
    for name, file in files.items():
        mtime = file.stat().st_mtime
        if _seen.get(str(file)) == mtime:
            continue
        _seen[str(file)] = mtime
        try:
            meta = read_meta(file.read_text())
        except (SyntaxError, ValueError, KeyError) as error:
            errors[name] = f"{type(error).__name__}: {error}"
            actions.pop(f"custom.{name}", None)
            continue
        errors.pop(name, None)
        actions[f"custom.{name}"] = type(
            f"Custom_{name}",
            (CustomAction,),
            {
                "name": f"custom.{name}",
                "label": meta["label"] or name,
                "description": meta["description"],
                "options": meta["options"],
                "file": str(file),
            },
        )


class CustomAction(Action):
    file = ""

    def run(self, ctx: Context) -> str:
        p = subprocess.Popen(
            [sys.executable, "-m", "homie.automations.custom", self.file],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            start_new_session=True,
            cwd=str(paths.SRV),
        )
        p.stdin.write(
            json.dumps({"name": ctx.name, "options": self.values, "event": ctx.event, "dry_run": ctx.dry_run})
        )
        p.stdin.close()
        outcome: dict = {}

        def read():
            for line in p.stdout:
                try:
                    msg = json.loads(line)
                except ValueError:
                    ctx.log(line.rstrip("\n"))  # print() from the code, or a crash before the protocol started
                    continue
                if "log" in msg:
                    ctx.log(msg["log"])
                else:
                    outcome.update(msg)

        reader = threading.Thread(target=read, daemon=True)
        reader.start()
        while p.poll() is None:
            if ctx.stop.wait(0.2):
                os.killpg(p.pid, signal.SIGKILL)  # a hung automation gets no second chance
                raise Stopped("stopped")
        reader.join(2)
        if "error" in outcome:
            raise Failed(outcome["error"])
        if "result" not in outcome:
            raise Failed(f"the automation ended without a result (exit code {p.returncode})")
        return outcome["result"]


def child(file: str) -> None:
    """In the child process: load the file, run its @automation function, report in JSON lines."""
    import importlib.util
    import traceback

    def say(**msg) -> None:
        sys.__stdout__.write(json.dumps(msg) + "\n")
        sys.__stdout__.flush()

    class Lines:
        """print() inside the automation becomes log lines too."""

        def write(self, text: str) -> None:
            for line in text.splitlines():
                if line:
                    say(log=line)

        def flush(self) -> None:
            pass

    job = json.loads(sys.stdin.read())
    sys.stdout = Lines()
    try:
        spec = importlib.util.spec_from_file_location(f"homie_automation_{Path(file).stem}", file)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        fn = next((f for f in vars(module).values() if callable(f) and hasattr(f, "__homie__")), None)
        if fn is None:
            raise Failed("no function with @automation(...) in it")
        ctx = Context(
            job["name"],
            job["options"],
            job["event"],
            lambda text: say(log=str(text)),
            threading.Event(),
            job["dry_run"],
        )
        result = fn(ctx)
        say(result="" if result is None else str(result))
    except Failed as error:
        say(error=str(error))
    except Exception as error:
        say(log=traceback.format_exc())
        say(error=f"{type(error).__name__}: {error}")


if __name__ == "__main__":
    child(sys.argv[1])
