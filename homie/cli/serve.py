import os
import tempfile

import typer


def serve(
    port: int = typer.Option(0, help="Default: the port in Settings → Server"),
    host: str = typer.Option("0.0.0.0", help="Address to listen on"),
    demo: bool = typer.Option(False, help="Fake stacks and stats in a temporary ~/srv, for working on the UI"),
) -> None:
    """Run homie: the portal, the API, automations and the chat. The launchd agent runs this."""
    if demo:
        os.environ["HOMIE_ROOT"] = tempfile.mkdtemp(prefix="homie-demo-")
        os.environ["HOMIE_DEMO"] = "1"
    import uvicorn

    from homie.api.app import create_app
    from homie.automations import engine
    from homie.chat import session
    from homie.core import docker, paths, settings
    from homie.host import health, stats
    from homie.stacks import actions

    if demo:  # compose files for the fake stacks, so they are found like real ones
        for stack in docker.Fake.STACKS:
            (paths.APPS / stack).mkdir(parents=True, exist_ok=True)
            (paths.APPS / stack / "compose.yml").write_text("# demo\n")
    session.install_skills()
    workers = [stats.demo_sampler if demo else stats.sampler, actions.watch, engine.scheduler, health.monitor]
    print(f"homie: ~/srv is {os.environ.get('HOMIE_ROOT', '~/srv')}")
    uvicorn.run(create_app(workers), host=host, port=port or settings.section("server")["port"], log_level="warning")
