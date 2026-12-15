def init() -> None:
    """Make ~/srv: folders, the git repo, the built-in automations."""
    from homie.automations import engine
    from homie.core import gitops, paths

    for folder in (paths.APPS, paths.DATA, paths.BACKUPS, paths.AUTOMATIONS):
        folder.mkdir(parents=True, exist_ok=True)
    gitops.ensure_repo()
    engine.ensure_defaults()
    print(
        f"{paths.SRV} is ready: put stacks in apps/<name>/compose.yml (or `homie stack new <name> <port>`), then `homie serve`."
    )
