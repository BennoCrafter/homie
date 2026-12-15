"""~/srv is a git repo homie commits to: apps/, automations/ and settings.json. Secrets and data stay out."""

import logging
import socket
import subprocess

from homie.core import paths

log = logging.getLogger("homie.git")

GITIGNORE = """# managed by homie: secrets and data never go into git
secrets.json
data/
backups/
host/result
.env
*.env
!*.env.example
*.bak
*.tmp
.DS_Store
# stacks that are git repos of their own (added automatically)
"""


def git(*args: str) -> subprocess.CompletedProcess:
    return subprocess.run(["git", "-C", str(paths.SRV), *args], capture_output=True, text=True)


def ensure_repo() -> None:
    if (paths.SRV / ".git").exists():
        return
    paths.SRV.mkdir(parents=True, exist_ok=True)
    git("init", "-q", "-b", "main")
    ignore = paths.SRV / ".gitignore"
    if not ignore.exists():
        ignore.write_text(GITIGNORE)
    commit("Start tracking ~/srv with homie")


def _ignore_nested_repos() -> None:
    """A stack folder that is its own git clone stays out of this repo (it has its own history)."""
    ignore = paths.SRV / ".gitignore"
    lines = ignore.read_text().splitlines() if ignore.exists() else []
    nested = [f"/apps/{d.name}/" for d in sorted(paths.APPS.glob("*")) if (d / ".git").exists()]
    if missing := [entry for entry in nested if entry not in lines]:
        ignore.write_text("\n".join([*lines, *missing]) + "\n")


def commit(message: str, remote: str = "") -> bool:
    """Commit whatever changed (if anything) and push to `remote` when given. Never raises: a failed commit
    must not undo the change it records."""
    if not (paths.SRV / ".git").exists():
        return False
    _ignore_nested_repos()
    git("add", "-A")
    if git("diff", "--cached", "--quiet").returncode == 0:
        return False
    email = f"homie@{socket.gethostname()}"
    result = git("-c", "user.name=homie", "-c", f"user.email={email}", "commit", "-q", "-m", message)
    if result.returncode != 0:
        log.warning("git commit failed: %s", result.stderr.strip())
        return False
    if remote and (push := git("push", "-q", remote, "HEAD:main")).returncode != 0:
        log.warning("git push to %s failed: %s", remote, push.stderr.strip())
    return True
