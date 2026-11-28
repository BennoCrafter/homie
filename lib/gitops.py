"""apps/ is a git repo that homie commits to, so every change to a compose file is recorded.

Secrets (.env) and app-local data stay out of git; `homie offsite` backs up the .env files instead.
"""
import socket
import subprocess

from common import APPS_DIR, CONFIG, ok, warn

GITIGNORE = """# managed by homie: secrets and data never go into git
.env
*.env
!*.env.example
*.bak
.DS_Store
export/
consume/
# apps that are git repos of their own (added automatically)
"""


def git(*args, check=False):
    return subprocess.run(["git", "-C", str(APPS_DIR), *args], capture_output=True, text=True, check=check)


def ensure_repo():
    if (APPS_DIR / ".git").exists():
        return
    APPS_DIR.mkdir(parents=True, exist_ok=True)
    git("init", "-q", "-b", "main", check=True)
    ignore = APPS_DIR / ".gitignore"
    if not ignore.exists():
        ignore.write_text(GITIGNORE)
    ok(f"{APPS_DIR} is now a git repo managed by homie")
    commit("Start tracking apps with homie")


def ignore_nested_repos():
    """An app folder that is its own git clone stays out of this repo (it has its own history)."""
    ignore = APPS_DIR / ".gitignore"
    lines = ignore.read_text().splitlines() if ignore.exists() else []
    nested = [f"/{d.name}/" for d in sorted(APPS_DIR.iterdir()) if (d / ".git").exists()]
    missing = [entry for entry in nested if entry not in lines]
    if missing:
        ignore.write_text("\n".join([*lines, *missing]) + "\n")


def commit(message):
    """Commit whatever changed in apps/ (if anything) and push when a remote is configured."""
    if not (APPS_DIR / ".git").exists():
        return False
    ignore_nested_repos()
    git("add", "-A")
    if git("diff", "--cached", "--quiet").returncode == 0:
        return False
    author = f"homie <homie@{socket.gethostname()}>"
    result = git("-c", "user.name=homie", "-c", f"user.email=homie@{socket.gethostname()}", "commit", "-q", "--author", author, "-m", message)
    if result.returncode != 0:
        warn(f"git commit failed: {result.stderr.strip()}")
        return False
    remote = CONFIG["git"]["remote"]
    if remote:
        push = subprocess.run(["git", "-C", str(APPS_DIR), "push", "-q", remote, "HEAD:main"], capture_output=True, text=True)
        if push.returncode != 0:
            warn(f"git push to {remote} failed: {push.stderr.strip()}")
    return True


def changed_files():
    return [line[3:] for line in git("status", "--porcelain").stdout.splitlines()]
