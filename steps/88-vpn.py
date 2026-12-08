#!/usr/bin/env python3
# desc: Proton VPN via gluetun in apps/vpn, managed in the portal (asks for the key; only runs when named)
import getpass
import os
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "lib"))
import gitops  # noqa: E402
import vpn  # noqa: E402
from common import APPS_DIR, DATA_DIR, ok, step, wait_docker, warn  # noqa: E402
from compose import compose  # noqa: E402
from report import read_json, write_json  # noqa: E402

CONTROL_PORT = 8012  # gluetun's control server on this Mac's 127.0.0.1; the portal's VPN_CONTROL_URL
WIREGUARD_KEY = re.compile(r"^[A-Za-z0-9+/]{43}=$")

COMPOSE = f"""# Written by `homie setup vpn`: Proton VPN (WireGuard, free servers in the Netherlands) via gluetun.
# Turn it on and off and choose the apps that use it in the portal: /admin › VPN.
# The private key is in .env (never in git, see .env.example).
services:
  {vpn.CONTAINER}:
    image: qmcgaw/gluetun:v3
    container_name: {vpn.CONTAINER}
    restart: unless-stopped
    cap_add:
      - NET_ADMIN
    devices:
      - /dev/net/tun:/dev/net/tun
    env_file: .env
    environment:
      - VPN_SERVICE_PROVIDER=protonvpn
      - VPN_TYPE=wireguard
      - SERVER_COUNTRIES=Netherlands
      - FREE_ONLY=on
      - TZ=${{TZ}}
      # Control server (VPN status, public IP) for the portal; routes and auth in ${{DATA}}/auth/config.toml
      - HTTP_CONTROL_SERVER_ADDRESS=:8000
    ports:
      - "127.0.0.1:{CONTROL_PORT}:8000"   # this Mac only; apps routed through the VPN add theirs in compose.vpn.yml
    volumes:
      - ${{DATA}}:/gluetun
"""

ENV_EXAMPLE = """# Copy to .env and fill in. Proton account (the free plan works): Downloads › WireGuard configuration,
# platform "Router" or "GNU/Linux", any free server, Create; copy the PrivateKey line's value.
WIREGUARD_PRIVATE_KEY=
"""

# The portal only reads status and public IP; the port is bound to localhost, so no password
AUTH = """# Written by `homie setup vpn`: what gluetun's control server answers without a login
[[roles]]
name = "homie-portal"
routes = ["GET /v1/vpn/status", "GET /v1/publicip/ip"]
auth = "none"
"""

step("VPN (Proton via gluetun)")
folder = APPS_DIR / vpn.APP
folder.mkdir(parents=True, exist_ok=True)
if (folder / "compose.yml").exists():
    ok(f"{folder / 'compose.yml'} exists, kept")
else:
    (folder / "compose.yml").write_text(COMPOSE)
    ok(f"Wrote {folder / 'compose.yml'}")
(folder / ".env.example").write_text(ENV_EXAMPLE)
auth = DATA_DIR / vpn.APP / "auth" / "config.toml"
auth.parent.mkdir(parents=True, exist_ok=True)
auth.write_text(AUTH)

env = folder / ".env"
key = re.search(r"^WIREGUARD_PRIVATE_KEY=(\S+)", env.read_text() if env.exists() else "", re.M)
if key:
    ok(".env has a WireGuard key, kept")
else:
    print("".join(f"  {line.lstrip('# ')}\n" for line in ENV_EXAMPLE.splitlines()[:2]), end="")
    key = getpass.getpass("  WireGuard private key (Enter to add it to apps/vpn/.env later): ").strip()
    if key and not WIREGUARD_KEY.match(key):
        warn("That doesn't look like a WireGuard key (44 characters ending in '='); saved anyway")
    fd = os.open(env, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as file:
        file.write(f"WIREGUARD_PRIVATE_KEY={key}\n")
gitops.commit("VPN: gluetun with Proton")

vpn.write_status()  # the portal's VPN panel appears with it
if not key:
    warn(f"Paste the key into {env} (WIREGUARD_PRIVATE_KEY=…), then turn the VPN on in the portal: /admin › VPN")
    sys.exit(0)
if not wait_docker():
    warn("Docker is not running; turn the VPN on later in the portal: /admin › VPN")
    sys.exit(0)
if not read_json(vpn.STATE_PATH, None):
    write_json(vpn.STATE_PATH, {"enabled": True, "apps": {}})
if vpn.read_state()["enabled"] and compose(vpn.APP, "up", "-d"):
    ok("gluetun started: see /admin › VPN, and choose the apps that use it there")
