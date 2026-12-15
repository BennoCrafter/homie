"""Where everything lives. The server folder ~/srv is one git repo: apps/, automations/, settings.json."""

import os
from importlib.metadata import PackageNotFoundError, version
from pathlib import Path

PACKAGE = Path(__file__).resolve().parent.parent
try:
    VERSION = version("homie")
except PackageNotFoundError:
    VERSION = "dev"

SRV = Path(os.environ.get("HOMIE_ROOT", "~/srv")).expanduser()
APPS = SRV / "apps"  # apps/<stack>/compose.yml
DATA = SRV / "data"  # data/<stack>/, mounted as ${DATA}
BACKUPS = SRV / "backups"  # backups/<stack>/, output of apps/<stack>/backup.sh
AUTOMATIONS = SRV / "automations"  # automations/<name>.py, custom actions
SETTINGS = SRV / "settings.json"
SECRETS = SRV / "secrets.json"  # 0600, gitignored
STATE = DATA / "homie"  # homie.db, icons
WEB = PACKAGE / "web"  # the built UI

# launchd starts processes with a bare PATH; docker (OrbStack), git, netstat and sysctl live in these
os.environ["PATH"] = os.pathsep.join(
    [
        f"{Path.home()}/.orbstack/bin",
        "/opt/homebrew/bin",
        "/usr/local/bin",
        os.environ.get("PATH", ""),
        "/usr/sbin",
        "/sbin",
    ]
)
