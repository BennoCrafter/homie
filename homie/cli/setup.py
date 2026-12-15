import typer


def setup(
    step: str = typer.Argument("", help="One step; default: all"),
    list_: bool = typer.Option(False, "--list", help="Show the steps"),
    homeassistant: bool = typer.Option(
        False, "--homeassistant", help="Start the Home Assistant VM and the Zigbee bridge at login"
    ),
) -> None:
    """Make this Mac a home server: Homebrew apps, power, hostname, SSH, ~/srv and homie serve. Safe to run again."""
    import subprocess

    from homie.host import setup as s

    if list_:
        for name, (desc, _) in s.STEPS.items():
            print(f"  {name:<10} {desc}")
        return
    if step and step not in s.STEPS:
        raise typer.Exit(f"No step {step!r}; see homie setup --list")
    if any(n in ("power", "hostname", "ssh") for n in ([step] if step else s.STEPS)):
        subprocess.run(["sudo", "-v"], check=True)  # ask for the password once, up front
    for name, (desc, fn) in s.STEPS.items():
        if step and name != step:
            continue
        print(f"\033[34m==>\033[0m {desc}")
        try:
            fn(lambda text: print(f"  {text}"), homeassistant=homeassistant)
        except Exception as error:  # one failing step must not stop the others
            print(f"  \033[31m! {error}\033[0m")
