"""App backups, the offsite copy and Time Machine."""

import shutil
import subprocess
import time

from homie.automations import Action, Context, Failed
from homie.core import db, paths, settings
from homie.plugins import Option, register
from homie.stacks import model


def with_backup_script() -> list[str]:
    return [s for s in model.names() if (paths.APPS / s / "backup.sh").is_file()]


@register
class Backup(Action):
    name = "backup"
    label = "Back up apps"
    description = (
        "Runs apps/<stack>/backup.sh with $DATA and $BACKUP set, then deletes backups older than the keep days."
    )
    options = (Option("stacks", "Stacks", [], "Empty: every stack with a backup.sh."),)

    def run(self, ctx: Context) -> str:
        stacks = self.values["stacks"] or with_backup_script()
        keep = settings.section("backups")["keep_days"]
        failed = []
        for stack in stacks:
            script = paths.APPS / stack / "backup.sh"
            if not script.is_file():
                ctx.log(f"{stack}: no backup.sh, skipped")
                continue
            out = paths.BACKUPS / stack
            out.mkdir(parents=True, exist_ok=True)
            env = {"DATA": str(paths.DATA / stack), "BACKUP": str(out)}
            if not ctx.sh("/bin/sh", str(script), cwd=str(script.parent), env=env):
                failed.append(stack)
                continue
            cutoff = time.time() - keep * 86400
            for f in out.iterdir():
                if f.is_file() and f.stat().st_mtime < cutoff and not ctx.dry_run:
                    f.unlink()
        if failed:
            raise Failed(f"backup failed for {', '.join(failed)}")
        return f"backed up {len(stacks)} stack{'s' * (len(stacks) != 1)}"


@register
class Offsite(Action):
    name = "offsite"
    label = "Copy backups offsite"
    description = "rclone sync of ~/srv/backups, the stacks' .env files and the chosen data folders to the offsite remote (Settings → Backups)."

    def run(self, ctx: Context) -> str:
        cfg = settings.section("backups")
        remote = cfg["offsite_remote"].rstrip("/")
        if not remote:
            return "off: no offsite remote set in Settings → Backups"
        if not shutil.which("rclone"):
            raise Failed("rclone is not installed")
        jobs = [
            ["sync", str(paths.BACKUPS), f"{remote}/backups"],
            ["sync", str(paths.APPS), f"{remote}/env", "--include", ".env", "--include", "*.env"],
            *[["sync", str(paths.DATA / folder), f"{remote}/data/{folder}"] for folder in cfg["offsite_data"]],
        ]
        failed = [job[2] for job in jobs if not ctx.sh("rclone", *job, "--fast-list")]
        if failed:
            raise Failed(f"offsite sync failed: {', '.join(failed)}")
        db.put("offsite", {"at": int(time.time()), "remote": remote})
        return f"synced to {remote}"


@register
class TimeMachine(Action):
    name = "timemachine"
    label = "Start a Time Machine backup"
    description = "tmutil startbackup: backs up the whole Mac to the Time Machine disk now."

    def run(self, ctx: Context) -> str:
        if not ctx.sh("tmutil", "startbackup"):
            raise Failed("Time Machine didn't start; is the disk connected?")
        for _ in range(20):  # backupd takes a few seconds to start
            ctx.check()
            if (
                ctx.dry_run
                or "Running = 1" in subprocess.run(["tmutil", "status"], capture_output=True, text=True).stdout
            ):
                break
            ctx.stop.wait(1)
        return "Time Machine backup started"
