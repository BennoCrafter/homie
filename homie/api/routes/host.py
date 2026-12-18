import time

from fastapi import APIRouter
from pydantic import BaseModel

from homie.core import db, paths, settings
from homie.host import health, timemachine
from homie.stacks import model

router = APIRouter(tags=["host"])


class Check(BaseModel):
    name: str
    ok: bool
    detail: str
    hint: str


class StackBackup(BaseModel):
    stack: str
    at: int | None
    files: int
    bytes: int


class Backups(BaseModel):
    stacks: list[StackBackup]
    keep_days: int
    max_age_hours: int
    offsite_remote: str
    offsite_at: int | None
    timemachine: dict  # destinations, schedule, running, phase, percent… (host/timemachine.py)


class Sample(BaseModel):
    at: int
    cpu: float
    memory: float
    disk: float
    rx: float
    tx: float


@router.get("/host/checks")
def checks() -> list[Check]:
    return [Check(**c) for c in health.checks()]


@router.get("/host/history")
def history(hours: int = 24) -> list[Sample]:
    """One sample a minute; longer spans are thinned to ~300 points."""
    rows = db.rows("SELECT * FROM stats WHERE at > ? ORDER BY at", int(time.time()) - min(hours, 720) * 3600)
    step = max(1, len(rows) // 300)
    return [Sample(**r) for r in rows[::step]]


@router.get("/backups")
def backups() -> Backups:
    rows = []
    for stack in model.names():
        if (paths.APPS / stack / "backup.sh").is_file():
            files = [f.stat() for f in (paths.BACKUPS / stack).rglob("*") if f.is_file()]
            rows.append(
                StackBackup(
                    stack=stack,
                    at=int(max(f.st_mtime for f in files)) if files else None,
                    files=len(files),
                    bytes=sum(f.st_size for f in files),
                )
            )
    b = settings.section("backups")
    return Backups(
        stacks=rows,
        keep_days=b["keep_days"],
        max_age_hours=settings.section("health")["backup_max_age_hours"],
        offsite_remote=b["offsite_remote"],
        offsite_at=db.get("offsite", {}).get("at"),
        timemachine=timemachine.info(),
    )


@router.post("/host/restart")
def restart() -> dict[str, bool]:
    """Restart the Mac (admins only). macOS asks apps to quit first; homie comes back at login."""
    import subprocess
    import threading

    threading.Timer(
        2, lambda: subprocess.Popen(["osascript", "-e", 'tell application "System Events" to restart'])
    ).start()
    return {"restarting": True}


@router.post("/host/self-update")
def self_update() -> dict[str, int]:
    """brew upgrade homie, then restart homie serve (admins only), as a run whose output streams live. The page
    reconnects to the new version by itself."""
    import os
    import subprocess
    import threading

    from homie.stacks.actions import Run

    run = Run("update", "homie", "portal")

    def go():
        ok = True
        for cmd in (["brew", "update", "--quiet"], ["brew", "upgrade", "homie"]):
            p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
            for line in p.stdout or []:
                run.line(line.rstrip())
            ok = p.wait() == 0
        run.end(ok, "restarting homie" if ok else "brew upgrade homie failed")
        if ok:
            subprocess.run(["launchctl", "kickstart", "-k", f"gui/{os.getuid()}/com.homie.serve"])

    threading.Thread(target=go, daemon=True).start()
    return {"run": run.id}
