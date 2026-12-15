import typer

app = typer.Typer(no_args_is_help=True, help="Automations: when (trigger), what (action), who hears about it.")


def _find(name: str) -> dict:
    from homie.automations import engine

    engine.ensure_defaults()
    for a in engine.all_():
        if name in (a["id"], a["name"]) or a["name"].lower().startswith(name.lower()):
            return a
    raise typer.BadParameter(f"no automation {name!r}; see `homie auto ls`")


@app.command("ls")
def ls() -> None:
    """Every automation, when it runs and how its last run went."""
    from homie.automations import engine
    from homie.core import db

    engine.ensure_defaults()
    for a in engine.all_():
        last = db.rows(
            "SELECT state, summary FROM runs WHERE kind = 'automation' AND target = ? ORDER BY id DESC LIMIT 1", a["id"]
        )
        mark = "\033[90m○\033[0m" if not a["enabled"] else "\033[32m●\033[0m"
        result = f"{last[0]['state']}: {last[0]['summary']}" if last else "never ran"
        print(f"{mark} {a['name']:<26} {engine.describe(a):<34} {result}  \033[90m[{a['id']}]\033[0m")


@app.command()
def run(
    name: str = typer.Argument(..., help="Name (or its start) or id"),
    dry: bool = typer.Option(False, "--dry", help="Show what it would do"),
) -> None:
    """Run an automation now, here, with its output."""
    from homie.automations import engine

    ok = engine.run_now(_find(name)["id"], "cli", dry_run=dry, echo=print)
    raise typer.Exit(0 if ok else 1)


@app.command()
def new(name: str = typer.Argument(..., help="File name: lowercase letters, digits and _")) -> None:
    """Start a custom action in ~/srv/automations/<name>.py from a template."""
    from homie.automations import custom

    file = custom.path_of(name)
    if file.exists():
        raise typer.BadParameter(f"{file} exists already")
    file.parent.mkdir(parents=True, exist_ok=True)
    file.write_text(
        custom.TEMPLATE.format(label=name.replace("_", " ").capitalize(), description="What it does, in a sentence.")
    )
    print(
        f"Created {file}. Use it in a new automation (action “{name.replace('_', ' ').capitalize()}”), or ask the chat to write it."
    )
