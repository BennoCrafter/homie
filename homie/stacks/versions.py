"""Which version each service runs and whether a newer one is out, without pulling anything.

Three ways a service is installed:
  image      registry image: newer when the registry's digest for the tag isn't among the local ones
  git build  `build: https://github.com/o/r.git#ref`: newer when the ref's head isn't the commit homie built from
  clone      `build: .` in a stack folder that is its own git clone: newer when upstream has commits it lacks
Results live in SQLite ("versions": {"stack/service": {version, latest, update, source, notes, image}}).
An update with no `latest` is a rebuild: the tag (postgres:18) points at a new image of the same version.
"""

import calendar
import json
import re
import subprocess
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor

from homie import events, live
from homie.core import db, docker, paths
from homie.stacks import model

HOMIE_REPO = "BennoCrafter/homie"
NOTES_KEPT = 4000  # characters of one release's notes
WORKERS = 4  # checks mostly wait on registries and GitHub


def github_repo(url: str | None) -> str | None:
    """ "owner/repo" of a GitHub URL (https or git@), else None."""
    m = re.match(r"^(?:https?://|git@)github\.com[/:]([\w.-]+/[\w.-]+?)(?:\.git)?/?$", url or "")
    return m[1] if m else None


def _github(path: str):
    try:
        req = urllib.request.Request(f"https://api.github.com/repos/{path}", headers={"User-Agent": "homie"})
        with urllib.request.urlopen(req, timeout=10) as r:
            return json.load(r)
    except Exception:
        return None


def releases(repo: str, installed: str | None) -> list[dict]:
    """Release notes from the newest back to the installed one (included)."""
    kept = []
    for rel in _github(f"{repo}/releases?per_page=30") or []:
        if rel.get("draft"):
            continue
        tag = rel.get("tag_name") or ""
        kept.append(
            {"title": rel.get("name") or tag, "url": rel.get("html_url"), "body": (rel.get("body") or "")[:NOTES_KEPT]}
        )
        if installed and tag.lstrip("v") == installed.lstrip("v"):
            return kept
    return kept[:5]  # installed one not among them (a "latest" tag): the newest few


def commits(repo: str, path: str) -> list[dict]:
    body = _github(f"{repo}/{path}")
    rows = body.get("commits", [])[::-1] if isinstance(body, dict) else body or []  # compare lists oldest first
    return [
        {
            "title": c["commit"]["message"].split("\n", 1)[0],
            "url": c.get("html_url"),
            "at": calendar.timegm(time.strptime(c["commit"]["committer"]["date"], "%Y-%m-%dT%H:%M:%SZ")),
        }
        for c in rows
    ]


def git_build(build) -> tuple[str, str] | None:
    """(repo URL, ref) of a compose build whose context is a git URL ("https://github.com/o/r.git#main:dir")."""
    context = build.get("context", "") if isinstance(build, dict) else build or ""
    url, _, ref = context.partition("#")
    if not (github_repo(url) or (url.startswith(("https://", "git@", "git://")) and url.endswith(".git"))):
        return None
    return url, ref.split(":")[0] or "HEAD"


def remote_head(url: str, ref: str) -> str | None:
    r = subprocess.run(["git", "ls-remote", url, ref], capture_output=True, text=True, timeout=30)
    return r.stdout.split()[0] if r.returncode == 0 and r.stdout.strip() else None


def _clone(stack: str, *args: str) -> str:
    return subprocess.run(["git", "-C", str(paths.APPS / stack), *args], capture_output=True, text=True).stdout.strip()


def is_clone(stack: str) -> bool:
    return (paths.APPS / stack / ".git").exists()


def image_info(image: str, previous: dict) -> dict:
    d = docker.backend()
    version, local = d.local_image(image)
    latest, remote, source = d.remote_image(image)
    newer = bool(remote and local and remote not in local)
    info = {
        "version": version,
        "latest": latest if newer and latest != version else None,
        "update": newer,
        "source": source,
        "image": image,
    }
    # GitHub allows 60 API calls an hour without a token: fetch notes again only when something changed
    same = all(previous.get(k) == v for k, v in info.items()) and "notes" in previous
    repo = github_repo(source)
    return info | {"notes": previous["notes"] if same else releases(repo, version) if repo and newer else []}


def git_build_info(key: str, url: str, ref: str) -> dict:
    head = remote_head(url, ref)
    built = db.get("builds", {}).get(key)
    repo = github_repo(url)
    newer = bool(head and built and head != built)
    return {
        "version": built[:7] if built else None,
        "latest": head[:7] if newer else None,
        "update": newer,
        "source": f"https://github.com/{repo}" if repo else url,
        "notes": commits(repo, f"compare/{built}...{head}") if repo and newer else [],
    }


def clone_info(stack: str) -> dict:
    _clone(stack, "fetch", "-q")
    behind = _clone(stack, "rev-list", "--count", "HEAD..@{u}")
    newer = behind not in ("", "0")
    remote = _clone(stack, "remote", "get-url", "origin")
    log = _clone(stack, "log", "-n", "30", "--format=%s%x1f%ct", "HEAD..@{u}") if newer else ""
    return {
        "version": _clone(stack, "rev-parse", "--short", "HEAD") or None,
        "latest": _clone(stack, "rev-parse", "--short", "@{u}") if newer else None,
        "update": newer,
        "source": f"https://github.com/{github_repo(remote)}" if github_repo(remote) else remote or None,
        "notes": [
            {"title": t, "at": int(at)} for t, at in (line.split("\x1f") for line in log.splitlines() if "\x1f" in line)
        ],
    }


def check_stack(stack: str) -> dict[str, dict]:
    """{"stack/service": info} for every service of the stack."""
    previous = db.get("versions", {})
    clone = clone_info(stack) if is_clone(stack) else None
    out = {}
    for name, spec in model.services(stack).items():
        key = f"{stack}/{name}"
        if git := git_build(spec.get("build")):
            out[key] = git_build_info(key, *git)
        elif spec.get("build"):
            out[key] = clone or {"version": None, "latest": None, "update": False, "source": None, "notes": []}
        elif spec.get("image"):
            out[key] = image_info(spec["image"], previous.get(key, {}))
    return out


def _newer(latest: str, installed: str) -> bool:
    try:
        return tuple(map(int, latest.split("."))) > tuple(map(int, installed.split(".")))
    except ValueError:  # "dev" or an odd tag
        return False


def homie_info() -> dict:
    """homie's own version and, from the last check, the newest release with its notes."""
    seen = db.get("homie", {})
    latest = seen.get("latest") or ""
    newer = _newer(latest, paths.VERSION)
    return {
        "version": paths.VERSION,
        "latest": latest if newer else None,
        "update": newer,
        "notes": seen.get("notes", []) if newer else [],
    }


def check_homie() -> dict:
    rel = _github(f"{HOMIE_REPO}/releases/latest")
    if isinstance(rel, dict) and rel.get("tag_name"):
        latest = rel["tag_name"].lstrip("v")
        before = homie_info()
        db.put(
            "homie",
            {
                "latest": latest,
                "notes": [n for n in releases(HOMIE_REPO, paths.VERSION) if n["title"].lstrip("v") != paths.VERSION],
            },
        )
        if homie_info()["update"] and not before["update"]:
            events.emit("update.available", stack="homie", service="homie", version=paths.VERSION, latest=latest)
    info = homie_info()
    live.publish("homie", info)
    return info


_busy: set[str] = set()


def _checking(stacks: list[str], on: bool) -> None:
    """The stacks being checked right now, on the "checking" topic (the Stacks page shows a spinner)."""
    (_busy.update if on else _busy.difference_update)(stacks)
    live.publish("checking", sorted(_busy))


def check(stacks: list[str] | None = None) -> dict[str, dict]:
    """Check stacks (default: all), store the results, and emit update.available for each newly found update."""
    if not stacks:  # a check of everything also asks about homie itself
        check_homie()
    stacks = stacks or model.names()
    _checking(stacks, True)
    try:
        with ThreadPoolExecutor(WORKERS) as pool:
            found = {k: v for batch in pool.map(check_stack, stacks) for k, v in batch.items()}
    finally:
        _checking(stacks, False)
    before = db.get("versions", {})
    # drop services that are gone from the checked stacks
    kept = {k: v for k, v in before.items() if k.split("/")[0] not in stacks}
    db.put("versions", kept | found)
    for stack in stacks:
        db.put(f"checked:{stack}", int(time.time()))
    new: dict[str, list[dict]] = {}
    for key, info in found.items():
        if info["update"] and not before.get(key, {}).get("update"):
            stack, service = key.split("/", 1)
            new.setdefault(stack, []).append(update_of(service, info))
    for stack, updates in new.items():  # one event per stack, so one message for its services together
        one = updates[0] if len(updates) == 1 else {}
        events.emit(
            "update.available",
            stack=stack,
            service=", ".join(u["service"] for u in updates),
            version=one.get("version"),
            latest=one.get("latest"),
            changes=", ".join(u["change"] for u in updates),
            updates=updates,
        )
    return found


def change(service: str, info: dict) -> str:
    """What the update is, in a few words: "webserver 3.5.1 → 3.6.1", "db: new build of postgres:18 (18.7)"."""
    if info.get("latest"):
        return f"{service} {info['version'] or '?'} → {info['latest']}"
    image = (info.get("image") or "").split("@")[0].removeprefix("docker.io/").removeprefix("library/")
    if image and info.get("version") and re.match(r"v?\d", info["version"]):
        return f"{service}: new build of {image} ({info['version']})"
    return f"{service}: new build of {image}" if image else f"{service}: newer commits"


def update_of(service: str, info: dict) -> dict:
    """An update as events and notifications carry it."""
    notes = [{"title": n.get("title", ""), "url": n.get("url")} for n in info.get("notes") or []]
    return {
        "service": service,
        "version": info.get("version"),
        "latest": info.get("latest"),
        "change": change(service, info),
        "source": info.get("source"),
        "notes": notes[:5],
    }


def record_builds(stack: str, services: list[str]) -> None:
    """Remember which commit each git-URL service was just built from ([] for all); the image doesn't say."""
    built = {}
    for name, spec in model.services(stack).items():
        if (not services or name in services) and (git := git_build(spec.get("build"))) and (head := remote_head(*git)):
            built[f"{stack}/{name}"] = head
    if built:
        db.put("builds", db.get("builds", {}) | built)
