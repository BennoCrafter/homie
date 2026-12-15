import json

import typer

app = typer.Typer(no_args_is_help=True, help="Read and change settings (section.option).")


@app.command()
def get(key: str = typer.Argument("", help="section or section.option; empty: every section")) -> None:
    """Show settings. Secrets are never printed."""
    from homie import plugins
    from homie.core import settings

    names = [key.split(".")[0]] if key else list(plugins.registry()["section"])
    for name in names:
        values = settings.public(
            plugins.get("section", name), settings.load()["sections"].get(name, {}), f"section.{name}"
        )
        if "." in key:
            print(json.dumps(values[key.split(".", 1)[1]]))
        else:
            print(f"[{name}]")
            for k, v in values.items():
                if k != "secrets_set":
                    print(f"  {k} = {json.dumps(v)}")


@app.command()
def set(key: str = typer.Argument(..., help="section.option"), value: str = typer.Argument(...)) -> None:
    """Change one setting and commit it."""
    from homie.core import settings

    name, _, option = key.partition(".")
    settings.save_section(name, {**settings.load()["sections"].get(name, {}), option: value})
    print(f"{key} = {json.dumps(settings.section(name)[option])}")
