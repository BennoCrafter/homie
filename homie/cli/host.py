import typer

app = typer.Typer(no_args_is_help=True, help="This Mac: health, stats, Time Machine.")


@app.command()
def setup(
    step: str = typer.Argument("", help="One step; default: all"),
    list_: bool = typer.Option(False, "--list", help="Show the steps"),
) -> None:
    """Make this Mac a home server: apps, power, hostname, SSH, ~/srv, the homie agent. Safe to run again."""
    from homie.host import setup as s

    if list_:
        for name, (desc, _) in s.STEPS.items():
            print(f"  {name:<10} {desc}")
        return
    if step and step not in s.STEPS:
        raise typer.Exit(f"No step {step!r}; see homie host setup --list")
    if any(n in ("power", "hostname", "ssh") for n in ([step] if step else s.STEPS)):
        import subprocess

        subprocess.run(["sudo", "-v"], check=True)  # ask for the password once, up front
    for name, (desc, fn) in s.STEPS.items():
        if step and name != step:
            continue
        print(f"\033[34m==>\033[0m {desc}")
        try:
            fn(lambda text: print(f"  {text}"))
        except Exception as error:  # one failing step must not stop the others
            print(f"  \033[31m! {error}\033[0m")


@app.command("self-update")
def self_update() -> None:
    """brew upgrade homie, then restart homie serve."""
    import os
    import subprocess

    subprocess.run(["brew", "update", "--quiet"])
    if subprocess.run(["brew", "upgrade", "homie"]).returncode != 0:
        raise typer.Exit(1)
    subprocess.run(["launchctl", "kickstart", "-k", f"gui/{os.getuid()}/com.homie.serve"])
    print("homie serve restarted with the new version")


@app.command()
def doctor() -> None:
    """Every health check, with a hint how to fix what fails."""
    from homie.core import paths
    from homie.host import health

    results = health.checks()
    for c in results:
        mark = "\033[32m✓\033[0m" if c["ok"] else "\033[31m✗\033[0m"
        print(f"{mark} {c['name']:<14} {c['detail']}")
        if c["hint"]:
            print(f"  {'':<14} → {c['hint']}")
    print(f"\nhomie {paths.VERSION}")
    raise typer.Exit(0 if all(c["ok"] for c in results) else 1)


@app.command()
def stats() -> None:
    """CPU, memory, disk and network right now."""
    from homie.host import stats as s

    x = s.sample()
    gb = 1e9
    print(f"CPU     {x['cpu']}%  (load {' '.join(map(str, x['load']))}, {x['cores']} cores)")
    print(f"Memory  {x['memory']['used'] / gb:.1f} of {x['memory']['total'] / gb:.1f} GB")
    print(f"Disk    {x['disk']['used'] / gb:.0f} of {x['disk']['total'] / gb:.0f} GB")
    print(f"Network ↓ {x['network']['rx'] / 1e6:.1f} MB/s  ↑ {x['network']['tx'] / 1e6:.1f} MB/s")


@app.command()
def timemachine() -> None:
    """Choose the Time Machine disk and schedule (never erases a disk; asks for your password)."""
    import subprocess

    from homie.host import timemachine as tm

    hint = "tmutil needs Full Disk Access for this terminal (System Settings › Privacy & Security; over SSH: Sharing › Remote Login › Allow full disk access)."
    size = lambda n: f"{n / 1e12:.1f} TB" if n >= 1e12 else f"{n / 1e9:.0f} GB"  # noqa: E731
    info = tm.info()
    current = info["destinations"]
    volumes = tm.external_volumes()
    if current:
        print(f"Now: {', '.join(d['name'] for d in current)}, {info['schedule']}")
    if not volumes and not current:
        raise typer.Exit("No external disk found. Connect one (APFS, in Disk Utility), then run this again.")
    for n, v in enumerate(volumes, 1):
        mark = "  (current)" if any(d["mount"] == v["mount"] for d in current) else ""
        print(f"  {n}. {v['name']:<24} {size(v['size']):>8}, {size(v['free'])} free, {v['fs']}{mark}")
    keep = ", Enter keeps the current one" if current else ""
    choice = input(f"Disk [1-{len(volumes)}{keep}]: ").strip() if volumes else ""
    if choice and not (choice.isdigit() and 1 <= int(choice) <= len(volumes)):
        raise typer.Exit(f"Not a disk number: {choice}")
    if not choice and not current:
        raise typer.Exit("No disk chosen.")
    chosen = volumes[int(choice) - 1] if choice else None
    schedule = (
        input(f"Back up hourly, daily, weekly or manual [{info['schedule']}]: ").strip().lower() or info["schedule"]
    )
    if schedule != "manual" and schedule not in tm.SCHEDULES:
        raise typer.Exit(f"Not a schedule: {schedule}")
    sudo = lambda *argv: subprocess.run(["sudo", *argv]).returncode == 0  # noqa: E731
    if chosen and not any(d["mount"] == chosen["mount"] for d in current):
        if (
            current
            and input(f"Replace {current[0]['name']} with {chosen['name']}? Its old backups stay on it. [y/N]: ")
            .strip()
            .lower()
            != "y"
        ):
            raise typer.Exit("Nothing changed.")
        if not sudo("tmutil", "setdestination", chosen["mount"]):
            raise typer.Exit(f"Time Machine did not accept {chosen['name']}. {hint}")
        print(f"Backup disk: {chosen['name']}")
    done = (
        sudo("tmutil", "disable")
        if schedule == "manual"
        else (
            sudo("defaults", "write", tm.PREFS, "AutoBackupInterval", "-int", str(tm.SCHEDULES[schedule]))
            and sudo("tmutil", "enable")
        )
    )
    if not done:
        raise typer.Exit(f"Could not set the schedule. {hint}")
    print(f"Schedule: {schedule}. The Backups page shows it; the health checks watch it.")
