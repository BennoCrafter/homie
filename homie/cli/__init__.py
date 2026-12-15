"""`homie <noun> <verb>`: one file per noun. Commands import what they need inside, so `--demo` can point
HOMIE_ROOT elsewhere before anything reads it."""

import typer

from homie.cli import auto, config, host, route, serve, setup, stack

app = typer.Typer(no_args_is_help=True, add_completion=False, help="Your Mac home server's buddy.")
app.command()(serve.serve)
app.command()(setup.setup)
app.add_typer(stack.app, name="stack")
app.add_typer(auto.app, name="auto")
app.add_typer(route.app, name="route")
app.add_typer(host.app, name="host")
app.add_typer(config.app, name="config")


@app.command()
def version() -> None:
    """Print homie's version."""
    from homie.core import paths

    print(paths.VERSION)


def main() -> None:
    app()
