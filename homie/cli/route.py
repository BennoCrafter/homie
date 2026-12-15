import typer

app = typer.Typer(no_args_is_help=True, help="Caddy routes: <name>.<domain> to a host port.")


@app.command()
def add(name: str, port: int) -> None:
    """Route <name>.<domain> to host port <port> and restart Caddy."""
    from homie.core import settings
    from homie.stacks import new

    if not settings.section("caddy")["file"]:
        raise typer.Exit("Set the Caddyfile and domain first: homie config set caddy.file … / caddy.domain …")
    try:
        new.add_route(name, port)
    except ValueError as error:
        raise typer.Exit(str(error)) from None
