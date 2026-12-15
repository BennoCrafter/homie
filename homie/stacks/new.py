"""A new stack from a template, with a Caddy route and a docs stub page when those are set up."""

import re
import socket
import subprocess
from collections.abc import Callable
from pathlib import Path

from homie.core import docker, gitops, paths, settings

NAME = re.compile(r"^[a-z0-9][a-z0-9-]{0,40}$")
COMPOSE = """services:
  {name}:
    image: nginx:alpine            # <- change me
    container_name: {name}
    restart: unless-stopped
    ports:
      - "{port}:80"                  # host:container
    volumes:
      - ${{DATA}}/html:/usr/share/nginx/html
    environment:
      - TZ=${{TZ}}
"""
DOCS_STUB = """---
title: {name}
description: TODO one line, what it is for
---
:::note[Stub]
Created by `homie stack new`. Fill in the sections below, or ask Claude to "document {name} in the homelab docs".
:::

## What it is
TODO

## Where it runs
| | |
|---|---|
| Host | {host} (homie stack `{name}`) |
| Port | {port} |
| URL | {url} |
| Compose | `~/srv/apps/{name}/compose.yml` |
| Data | `~/srv/data/{name}` |

## How it connects
TODO

## Secrets
Stored in `~/srv/apps/{name}/.env` (not in git). TODO list the keys, never the values.

## Backups
TODO

## When it breaks
TODO
"""


def new_stack(name: str, port: int, say: Callable[[str], None] = print) -> Path:
    if not NAME.match(name):
        raise ValueError("Names are lowercase letters, digits and -")
    folder = paths.APPS / name
    if folder.exists():
        raise ValueError(f"{folder} exists already")
    folder.mkdir(parents=True)
    (paths.DATA / name).mkdir(parents=True, exist_ok=True)
    (folder / "compose.yml").write_text(COMPOSE.format(name=name, port=port))
    gitops.commit(f"Add {name}", settings.section("git")["remote"])
    say(f"Created {folder / 'compose.yml'} (data: {paths.DATA / name}). Edit it, then: homie stack up {name}")
    for step in (add_route, docs_stub):  # the stack exists either way; these only warn
        try:
            step(name, port, say)
        except (OSError, ValueError) as error:
            say(f"! {step.__name__.replace('_', ' ')}: {error}")
    return folder


def add_route(name: str, port: int, say: Callable[[str], None] = print) -> None:
    """Route <name>.<domain> to host port <port> in the Caddyfile, restart Caddy. The block goes above a
    `# homie: routes` line if there is one, else above the catch-all `handle {`."""
    cfg = settings.section("caddy")
    if not cfg["file"]:
        return
    file = Path(cfg["file"]).expanduser()
    if not file.is_file() or not cfg["domain"]:
        raise ValueError("set the Caddyfile and domain in Settings → Caddy routes")
    if not NAME.match(name) or not 0 < int(port) < 65536:
        raise ValueError("name must be lowercase letters, digits and -, port a number")
    host = f"{name}.{cfg['domain']}"
    text = file.read_text()
    if re.search(rf"\bhost {re.escape(host)}\b", text):
        return say(f"{host} is in {file} already")
    lines = text.splitlines(keepends=True)
    anchor = next((i for i, line in enumerate(lines) if line.strip() == "# homie: routes"), None)
    if anchor is None:
        anchor = next((i for i, line in enumerate(lines) if line.strip() == "handle {"), None)
    if anchor is None:
        raise ValueError(f"no `# homie: routes` line or catch-all `handle {{` in {file}")
    indent = lines[anchor][: len(lines[anchor]) - len(lines[anchor].lstrip())]
    matcher = "@" + re.sub(r"[^a-z0-9]", "", name)
    target = (
        f"import proxy {port}" if "(proxy)" in text else f"reverse_proxy host.docker.internal:{port}"
    )  # the file's own style
    block = f"{indent}{matcher} host {host}\n{indent}handle {matcher} {{\n{indent}\t{target}\n{indent}}}\n"
    file.write_text("".join(lines[:anchor]) + block + "".join(lines[anchor:]))
    say(f"{host} → port {port}")
    if docker.compose_file(file.parent.name):
        docker.backend().compose(file.parent.name, ["restart"], lambda line: None)
    gitops.commit(f"Route {host}", settings.section("git")["remote"])


def docs_stub(name: str, port: int, say: Callable[[str], None] = print) -> None:
    """src/content/docs/apps/<name>.md in the docs repo, committed and pushed; never overwrites a page."""
    cfg = settings.section("docs")
    if not cfg["repo"]:
        return
    repo = Path(cfg["repo"]).expanduser()
    if not repo.is_dir():
        raise ValueError(f"docs repo {repo} doesn't exist")

    def git(*args: str) -> subprocess.CompletedProcess:
        return subprocess.run(["git", "-C", str(repo), *args], capture_output=True, text=True)

    if (pull := git("pull", "-q", "--rebase", "--autostash")).returncode != 0:  # a page written upstream must win
        say(f"! git pull in {repo}: {pull.stderr.strip()}")
    page = repo / "src/content/docs/apps" / f"{name}.md"
    if page.exists():
        return say(f"Docs page {page} exists already")
    url = (
        re.sub(r"//[^./]+\.", f"//{name}.", cfg["url"].rstrip("/"), count=1) or "TODO"
    )  # docs.<domain> → <name>.<domain>
    host = settings.section("server")["name"] or socket.gethostname().split(".")[0]
    page.parent.mkdir(parents=True, exist_ok=True)
    page.write_text(DOCS_STUB.format(name=name, port=port, url=url, host=host))
    git("add", str(page))
    email = f"user.email=homie@{socket.gethostname()}"
    if (
        c := git("-c", "user.name=homie", "-c", email, "commit", "-q", "-m", f"docs: stub for {name}", "--", str(page))
    ).returncode:
        raise ValueError(f"git commit in {repo}: {c.stderr.strip()}")
    if (push := git("push", "-q")).returncode != 0:
        raise ValueError(f"git push in {repo}: {push.stderr.strip()}")
    say(f"Docs stub {page} pushed")
