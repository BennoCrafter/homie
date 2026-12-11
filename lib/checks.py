"""Version checks (installed vs registry, without pulling) and the health checks behind doctor/watch."""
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
from compose import apps, containers, services
from report import STATE_DIR, TIMEMACHINE_PATH, read_json

RELEASES_URL = "https://api.github.com/repos/BennoCrafter/homie/releases/latest"
VERSION_LABEL = "org.opencontainers.image.version"
SOURCE_LABEL = "org.opencontainers.image.source"
RELEASES_KEPT = 10
NOTES_KEPT = 4000  # characters of one release's notes
RECENT_COMMITS = 15
DAEMON = f"{AGENT_PREFIX}daemon"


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


def installed_version(name):
    """Version of the app's main image as pulled right now; for an app built from its own git clone, its commit."""
    app_services = services(name)
    image = app_services.get(primary_service(app_services), {}).get("image")
    return source_commit(name) or (local_image(image)[0] if image else None)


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


def source_commits(name, revisions, limit=50):
    """[{sha, at, subject}] of `git log revisions` in an app's own clone."""
    out = source_git(name, "log", "-n", str(limit), "--format=%h%x1f%ct%x1f%s", revisions).stdout
    rows = [line.split("\x1f") for line in out.splitlines() if line.count("\x1f") == 2]
    return [{"sha": sha, "at": int(at), "subject": subject} for sha, at, subject in rows]


def check_app(name):
    """Fields for updates.json: version, latest, updateAvailable, running, containers, checkedAt, and for the detail page
    port (published by the main service), source (repo URL), releases (GitHub release notes back to the
    installed one) or commits (new upstream commits) and recentCommits (the installed ones)."""
    app_services = services(name)
    primary = primary_service(app_services)
    result = {"version": None, "latest": None, "updateAvailable": False, "checkedAt": int(time.time()),
              "port": published_port(app_services.get(primary, {})), "source": None, "releases": [], "commits": []}
    for service, spec in app_services.items():
        image = spec.get("image")
        if not image or spec.get("build"):  # built here, nothing to compare against
            continue
        version, local_digests = local_image(image)
        latest, remote_digest, source = remote_image(image)
        newer = bool(remote_digest and local_digests and remote_digest not in local_digests)
        result["updateAvailable"] |= newer
        if service == primary:
            result.update(version=version, latest=latest if newer else None, source=source)
            if repo := github_repo(source):
                result["releases"] = github_releases(repo, version)
    if commit := source_commit(name):  # built from its clone: newer when its upstream has commits it lacks
        source_git(name, "fetch", "-q")
        behind = source_git(name, "rev-list", "--count", "HEAD..@{u}").stdout.strip()
        remote = source_git(name, "remote", "get-url", "origin").stdout.strip()
        result.update(version=commit, source=f"https://github.com/{github_repo(remote)}" if github_repo(remote) else remote or None,
                      commits=source_commits(name, "HEAD..@{u}"), recentCommits=source_commits(name, "HEAD", RECENT_COMMITS))
        if behind not in ("", "0"):
            result.update(latest=source_commit(name, "@{u}"), updateAvailable=True)
    result["containers"] = [{"service": c.get("Service"), "state": c.get("State"), "health": c.get("Health") or None}
                            for c in containers(name)]
    states = [c["state"] for c in result["containers"]]
    result["running"] = bool(states) and all(state == "running" for state in states)
    return result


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
