"""Version checks (installed vs registry, without pulling) and the health checks behind doctor/watch."""
import calendar
import json
import os
import re
import shutil
import subprocess
import time
import urllib.error
import urllib.request

import timemachine
from common import AGENT_PREFIX, APPS_DIR, BACKUP_DIR, BACKUP_KEEP_DAYS, CONFIG, SRV_ROOT, VERSION, docker_ready
from compose import apps, config, containers, parse_unit, services, unit_services, units
from report import STATE_DIR, TIMEMACHINE_PATH, read_json

RELEASES_URL = "https://api.github.com/repos/BennoCrafter/homie/releases/latest"
VERSION_LABEL = "org.opencontainers.image.version"
SOURCE_LABEL = "org.opencontainers.image.source"
RELEASES_KEPT = 10
NOTES_KEPT = 4000  # characters of one release's notes
RECENT_COMMITS = 15
DAEMON = f"{AGENT_PREFIX}daemon"
# "app/service" -> commit homie last built a git-URL service from (the image itself doesn't say)
BUILDS_PATH = STATE_DIR / "builds.json"


def docker_json(*args):
    result = subprocess.run(["docker", *args], capture_output=True, text=True)
    try:
        return json.loads(result.stdout) if result.returncode == 0 else None
    except ValueError:
        return None


def local_image(image):
    """(version, repo digests) of the image as pulled; version falls back to a short image id."""
    info = docker_json("image", "inspect", image, "--format", "{{json .}}")
    if not info:
        return None, []
    labels = (info.get("Config") or {}).get("Labels") or {}
    digests = [d.split("@", 1)[1] for d in info.get("RepoDigests") or [] if "@" in d]
    return labels.get(VERSION_LABEL) or info["Id"].split(":")[-1][:12], digests


def remote_image(image):
    """(version, digest, source repo URL) the registry serves for this tag right now; Nones if unknown."""
    info = docker_json("buildx", "imagetools", "inspect", image, "--format", "{{json .}}")
    if not info:
        return None, None, None
    digest = (info.get("manifest") or info.get("Manifest") or {}).get("digest")
    config = info.get("image") or info.get("Image") or {}
    if "config" not in config:  # multi-platform: one config per platform, labels are the same
        config = next(iter(config.values()), {}) if config else {}
    labels = (config.get("config") or {}).get("Labels") or {}
    return labels.get(VERSION_LABEL), digest, labels.get(SOURCE_LABEL)


def primary_service(app_services):
    """The service people use: the first one publishing a port (not the database next to it)."""
    names = list(app_services)
    return next((n for n in names if app_services[n].get("ports")), names[0] if names else None)


def published_port(spec):
    """First host port a service publishes (compose config: [{"published": "8001", …}]), else None."""
    for port in spec.get("ports") or []:
        if isinstance(port, dict) and str(port.get("published", "")).isdigit():
            return int(port["published"])
    return None


def installed_version(unit):
    """Version of the unit's main service as installed right now: image version, or the commit it was built from."""
    name, _ = parse_unit(unit)
    app_services = services(name)
    members = unit_services(unit) or list(app_services)
    primary = primary_service({s: app_services[s] for s in members if s in app_services})
    spec = app_services.get(primary, {})
    if git_build(spec.get("build")):
        built = read_json(BUILDS_PATH, {}).get(f"{name}/{primary}")
        return built[:7] if built else None
    if spec.get("build"):
        return source_commit(name)
    return local_image(spec["image"])[0] if spec.get("image") else None


# An app folder that is a git clone of its own is built from that source: its version is a commit.
def source_git(name, *args):
    return subprocess.run(["git", "-C", str(APPS_DIR / name), *args], capture_output=True, text=True)


def source_commit(name, ref="HEAD"):
    if not (APPS_DIR / name / ".git").exists():
        return None
    return source_git(name, "rev-parse", "--short", ref).stdout.strip() or None


def pull_source(name):
    """git pull (fast-forward only) for an app built from its own clone; (ok, output). Other apps: nothing to do."""
    if not source_commit(name):
        return True, ""
    result = source_git(name, "pull", "--ff-only")
    print(result.stdout + result.stderr, end="", flush=True)
    return result.returncode == 0, result.stdout + result.stderr


def github_repo(url):
    """"owner/repo" of a GitHub URL (https or git@), else None."""
    match = re.match(r"^(?:https?://|git@)github\.com[/:]([\w.-]+/[\w.-]+?)(?:\.git)?/?$", url or "")
    return match[1] if match else None


def github_releases(repo, installed):
    """Releases from the newest back to the installed one (included), for the portal's release notes."""
    try:
        request = urllib.request.Request(f"https://api.github.com/repos/{repo}/releases?per_page=30", headers={"User-Agent": "homie"})
        with urllib.request.urlopen(request, timeout=10) as response:
            releases = json.load(response)
    except Exception:
        return []
    kept = []
    for release in releases:
        if release.get("draft"):
            continue
        tag = release.get("tag_name") or ""
        kept.append({
            "tag": tag, "name": release.get("name") or tag, "url": release.get("html_url"),
            "at": release.get("published_at"), "notes": (release.get("body") or "")[:NOTES_KEPT],
        })
        if installed and tag.lstrip("v") == installed.lstrip("v"):
            return kept
    return kept[:5]  # installed version not among them (e.g. a "latest" tag): just the newest few


def git_build(build):
    """(repo URL, ref) of a compose build whose context is a git URL ("https://github.com/o/r.git#main:dir"), else None."""
    context = build.get("context", "") if isinstance(build, dict) else build or ""
    url, _, ref = context.partition("#")
    if not (github_repo(url) or (url.startswith(("https://", "git@", "git://")) and url.endswith(".git"))):
        return None
    return url, ref.split(":")[0] or "HEAD"


def remote_head(url, ref):
    """Commit the ref points at upstream right now (git ls-remote), else None."""
    result = subprocess.run(["git", "ls-remote", url, ref], capture_output=True, text=True, timeout=30)
    return result.stdout.split()[0] if result.returncode == 0 and result.stdout.strip() else None


def github_commits(repo, path):
    """[{sha, at, subject}] newest first from GitHub's commits or compare API; [] if it can't be reached."""
    try:
        request = urllib.request.Request(f"https://api.github.com/repos/{repo}/{path}", headers={"User-Agent": "homie"})
        with urllib.request.urlopen(request, timeout=10) as response:
            body = json.load(response)
    except Exception:
        return []
    rows = body.get("commits", [])[::-1] if isinstance(body, dict) else body  # compare lists oldest first
    return [{"sha": c["sha"][:7], "at": calendar.timegm(time.strptime(c["commit"]["committer"]["date"], "%Y-%m-%dT%H:%M:%SZ")),
             "subject": c["commit"]["message"].split("\n", 1)[0]} for c in rows]


def source_commits(name, revisions, limit=50):
    """[{sha, at, subject}] of `git log revisions` in an app's own clone."""
    out = source_git(name, "log", "-n", str(limit), "--format=%h%x1f%ct%x1f%s", revisions).stdout
    rows = [line.split("\x1f") for line in out.splitlines() if line.count("\x1f") == 2]
    return [{"sha": sha, "at": int(at), "subject": subject} for sha, at, subject in rows]


def image_info(image, previous):
    """A service run from a registry image: installed version vs what its tag points at now, and release notes."""
    version, local_digests = local_image(image)
    latest, remote_digest, source = remote_image(image)
    newer = bool(remote_digest and local_digests and remote_digest not in local_digests)
    info = {"version": version, "latest": latest if newer else None, "updateAvailable": newer, "source": source}
    # GitHub allows 60 API calls an hour without a token: ask again only when something changed
    same = all(previous.get(key) == info[key] for key in info) and previous.get("releases")
    repo = github_repo(source)
    return {**info, "releases": previous["releases"] if same else github_releases(repo, version) if repo else []}


def clone_info(name):
    """Services built from the app folder's own git clone: newer when its upstream has commits it lacks. None if no clone."""
    commit = source_commit(name)
    if not commit:
        return None
    source_git(name, "fetch", "-q")
    behind = source_git(name, "rev-list", "--count", "HEAD..@{u}").stdout.strip()
    remote = source_git(name, "remote", "get-url", "origin").stdout.strip()
    newer = behind not in ("", "0")
    return {"version": commit, "latest": source_commit(name, "@{u}") if newer else None, "updateAvailable": newer,
            "source": f"https://github.com/{github_repo(remote)}" if github_repo(remote) else remote or None,
            "commits": source_commits(name, "HEAD..@{u}"), "recentCommits": source_commits(name, "HEAD", RECENT_COMMITS)}


def git_build_info(key, url, ref, previous):
    """A service built from a git URL: the commit homie last built it from (builds.json) vs the ref's head now."""
    head = remote_head(url, ref)
    built = read_json(BUILDS_PATH, {}).get(key)
    repo = github_repo(url)
    newer = bool(head and built and head != built)
    info = {"version": built[:7] if built else None, "latest": head[:7] if newer else None, "updateAvailable": newer,
            "source": f"https://github.com/{repo}" if repo else url}
    if not repo:
        return info
    if newer:
        info["commits"] = github_commits(repo, f"compare/{built}...{head}")
    same = previous.get("version") == info["version"] and previous.get("recentCommits")
    ref_query = "" if ref == "HEAD" else f"&sha={ref}"
    info["recentCommits"] = previous["recentCommits"] if same else github_commits(repo, f"commits?per_page={RECENT_COMMITS}{ref_query}")
    return info


def service_info(name, service, spec, clone, previous):
    """Version facts of one service, whichever way it is installed; Nones when nothing tells."""
    empty = {"version": None, "latest": None, "updateAvailable": False, "source": None}
    if git := git_build(spec.get("build")):
        return git_build_info(f"{name}/{service}", *git, previous)
    if spec.get("build"):  # built from the app folder: only its own clone has a version
        return clone or empty
    return image_info(spec["image"], previous) if spec.get("image") else empty


def check_app(name, before=None):
    """{unit: fields for updates.json}. Per unit: version, latest, updateAvailable, source and port of its main service
    (the first publishing a port), running, containers, checkedAt, and services: per service version, latest,
    updateAvailable, source, releases (GitHub release notes back to the installed one) or commits (new upstream
    commits) and recentCommits (the installed ones). `before`: the previous updates.json, to reuse release notes."""
    resolved = config(name)
    app_services = resolved.get("services", {})
    previous = {s["service"]: s for unit, row in (before or {}).items() if parse_unit(unit)[0] == name
                for s in row.get("services", [])}
    clone = clone_info(name)
    infos = {service: {"service": service, **service_info(name, service, spec, clone, previous.get(service, {}))}
             for service, spec in app_services.items()}
    running = {c.get("Service"): c for c in containers(name)}
    results = {}
    for unit, members in units(name, resolved).items():
        primary = primary_service({s: app_services[s] for s in members})
        main = infos.get(primary, {})
        found = [{"service": s, "state": running[s].get("State"), "health": running[s].get("Health") or None} for s in members if s in running]
        results[unit] = {
            "version": main.get("version"), "latest": main.get("latest"), "source": main.get("source"),
            "updateAvailable": any(infos[s]["updateAvailable"] for s in members),
            "port": published_port(app_services.get(primary, {})), "checkedAt": int(time.time()),
            "services": [infos[s] for s in members], "containers": found,
            "running": bool(found) and all(c["state"] == "running" for c in found),
        }
    return results


def latest_homie():
    try:
        with urllib.request.urlopen(RELEASES_URL, timeout=10) as response:
            return json.load(response)["tag_name"].lstrip("v")
    except Exception:
        return None


# ---- Health ----


def check(name, ok, detail="", hint=""):
    return {"name": name, "ok": bool(ok), "detail": detail, "hint": "" if ok else hint}


def newest_file_age_hours(folder):
    files = [f for f in folder.rglob("*") if f.is_file()] if folder.is_dir() else []
    return (time.time() - max(f.stat().st_mtime for f in files)) / 3600 if files else None


def health_checks():
    notify = CONFIG["notify"]
    results = []

    docker = docker_ready()
    results.append(check("Docker", docker, "engine running" if docker else "not running", "Open OrbStack, or run `homie up`"))

    if docker:
        stopped_on_purpose = set(read_json(STATE_DIR / "stopped.json", []))
        broken, up, paused = [], 0, 0
        for app in apps():
            states = containers(app)
            bad = [c.get("Service", "?") for c in states if c.get("State") != "running" or c.get("Health") == "unhealthy"]
            # a stop from the portal records the app, or "app/svc" for each service it stopped
            bad = [svc for svc in bad if f"{app}/{svc}" not in stopped_on_purpose]
            if states and not bad:
                up += 1
            elif app in stopped_on_purpose:
                paused += 1
            else:
                broken.append(f"{app} ({', '.join(bad) or 'not started'})")
        detail = f"{up} of {len(apps())} running" + (f", {paused} stopped on purpose" if paused else "") + (": " + ", ".join(broken) if broken else "")
        results.append(check("Apps", not broken, detail, "See `homie logs <app>`, then `homie up <app>`"))

    usage = shutil.disk_usage(SRV_ROOT)
    percent = round(usage.used / usage.total * 100)
    results.append(check("Disk", percent < notify["disk_percent"], f"{percent}% used, {usage.free / 1e9:.0f} GB free of {usage.total / 1e9:.0f} GB", "Free space: `homie prune`, or old backups"))

    stale, ages = [], []
    for app in apps():
        if (APPS_DIR / app / "backup.sh").is_file():
            age = newest_file_age_hours(BACKUP_DIR / app)
            ages.append(age)
            if age is None or age > notify["backup_max_age_hours"]:
                stale.append(f"{app} ({'none' if age is None else f'{age:.0f}h old'})")
    recent = f"{len(ages)} apps in {BACKUP_DIR}, oldest {max(ages):.0f}h ago" if ages and not stale else "no app has a backup.sh"
    results.append(check("Backups", not stale, ", ".join(stale) or recent, "Run `homie backup` and check ~/Library/Logs/backup.log"))

    remote = CONFIG["offsite"]["remote"]
    synced = read_json(STATE_DIR / "offsite.json", {}).get("at")
    age = (time.time() - synced) / 3600 if synced else None
    if remote:  # off is a choice, not a problem
        results.append(check(
            "Offsite backup",
            age is not None and age < notify["backup_max_age_hours"],
            "never synced" if age is None else f"synced {age:.0f}h ago to {remote}",
            "Run `homie offsite` and check ~/Library/Logs/offsite.log",
        ))

    if read_json(TIMEMACHINE_PATH, {}).get("registered"):
        good, detail = timemachine.health(timemachine.info(), notify["backup_max_age_hours"])
        results.append(check("Time Machine", good, detail, "Connect the disk and look at System Settings › Time Machine, or run `homie setup timemachine`"))

    uid = os.getuid()
    loaded = subprocess.run(["launchctl", "print", f"gui/{uid}/{DAEMON}"], capture_output=True, text=True)
    running = loaded.returncode == 0 and "state = running" in loaded.stdout
    results.append(check("Daemon", running, "running" if running else "not running", "Run `homie setup jobs`"))

    if notify["ha_url"]:
        try:
            urllib.request.urlopen(notify["ha_url"], timeout=5).close()
            reachable = True
        except urllib.error.HTTPError:
            reachable = True
        except Exception:
            reachable = False
        results.append(check("Home Assistant", reachable, notify["ha_url"], "Is the HA VM running? `homie setup homeassistant`"))

    return results


def health_report():
    return {
        "checkedAt": int(time.time()),
        "version": VERSION,
        "latestVersion": read_json(STATE_DIR / "latest.json", {}).get("version"),
        "checks": health_checks(),
        "docsUrl": CONFIG["docs"]["url"].rstrip("/"),  # the portal links each app's page on the docs site
    }


def backups_report():
    """backups.json for the portal's Backups page: app backups, the offsite copy and Time Machine."""
    rows = []
    for app in apps():
        if (APPS_DIR / app / "backup.sh").is_file():
            files = [f.stat() for f in (BACKUP_DIR / app).rglob("*") if f.is_file()]
            rows.append({"app": app, "at": int(max(f.st_mtime for f in files)) if files else None,
                         "files": len(files), "bytes": sum(f.st_size for f in files)})
    return {
        "checkedAt": int(time.time()),
        "maxAgeHours": CONFIG["notify"]["backup_max_age_hours"],
        "schedule": {"backup": CONFIG["schedule"]["backup"], "offsite": CONFIG["schedule"]["offsite"]},
        "dir": str(BACKUP_DIR),
        "keepDays": BACKUP_KEEP_DAYS,
        "apps": rows,
        "offsite": {"remote": CONFIG["offsite"]["remote"], "at": read_json(STATE_DIR / "offsite.json", {}).get("at")},
        "timeMachine": timemachine.info(),
    }
