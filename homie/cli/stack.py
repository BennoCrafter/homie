import typer

app = typer.Typer(no_args_is_help=True, help="Compose stacks in ~/srv/apps. A target is <stack> or <stack>/<service>.")

STATE = {"running": "\033[32m●\033[0m", "exited": "\033[90m○\033[0m", "missing": "\033[90m·\033[0m"}


@app.command("ls")
def ls() -> None:
    """Every stack with its services, state and version."""
    from homie.stacks import model

    for s in model.view():
        updates = f"  \033[33m{s['updates']} update{'s' if s['updates'] > 1 else ''}\033[0m" if s["updates"] else ""
        print(f"\033[1m{s['label']}\033[0m  {s['running']}/{len(s['services'])} up{updates}")
        for svc in s["services"]:
            mark = STATE.get(svc["state"], "\033[31m●\033[0m")
            health = f" ({svc['health']})" if svc["health"] else ""
            newer = f" → {svc['latest'] or 'newer image'}" if svc["update"] else ""
            print(f"  {mark} {svc['name']:<22} {(svc['version'] or '?') + newer:<28} {svc['state']}{health}")


def _act(action: str, targets: list[str]) -> None:
    from homie.stacks import actions, model

    ok = True
    for target in targets or model.names():
        ok = actions.act(action, target) and ok
    raise typer.Exit(0 if ok else 1)


@app.command()
def up(targets: list[str] = typer.Argument(None, help="Default: every stack")) -> None:
    """Start stacks or services."""
    _act("start", targets)


@app.command()
def stop(targets: list[str] = typer.Argument(None, help="Default: every stack")) -> None:
    """Stop stacks or services (the health checks don't alert about them)."""
    _act("stop", targets)


@app.command()
def down(targets: list[str] = typer.Argument(..., help="Stacks to take down (containers removed)")) -> None:
    """Stop and remove a stack's containers."""
    _act("down", targets)


@app.command()
def restart(targets: list[str] = typer.Argument(None, help="Default: every stack")) -> None:
    """Restart stacks or services."""
    _act("restart", targets)


@app.command()
def update(targets: list[str] = typer.Argument(None, help="Default: every stack")) -> None:
    """Pull and recreate."""
    _act("update", targets)


@app.command()
def check(stacks: list[str] = typer.Argument(None, help="Default: every stack")) -> None:
    """Look for newer versions (compares registry digests, pulls nothing)."""
    from homie.stacks import versions

    for key, info in sorted(versions.check(stacks or None).items()):
        newer = f"→ {info['latest'] or 'newer image'}" if info["update"] else "up to date"
        print(f"{key:<36} {info['version'] or '?':<16} {newer}")


@app.command()
def logs(target: str, follow: bool = typer.Option(False, "-f", "--follow"), tail: int = 200) -> None:
    """Show a stack's or service's logs."""
    from homie.core import docker
    from homie.stacks import model

    stack, service = model.require(target)
    p = docker.backend().logs(stack, [service] if service else [], tail, follow)
    try:
        for line in p.stdout:
            print(line, end="")
    except KeyboardInterrupt:
        p.kill()


@app.command()
def new(name: str, port: int = typer.Argument(..., help="Host port for its web UI")) -> None:
    """A new stack from a template (plus a Caddy route and docs page when those are set up)."""
    from homie.stacks import new as n

    try:
        n.new_stack(name, port)
    except ValueError as error:
        raise typer.Exit(str(error)) from None
