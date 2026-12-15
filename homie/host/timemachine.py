"""Time Machine as homie sees it: what macOS has set up, how recent its backups are, and the disks
`homie host timemachine` offers. Reading needs no root; changing the disk or schedule does."""

import plistlib
import subprocess
import time
from datetime import UTC
from pathlib import Path

PREFS = "/Library/Preferences/com.apple.TimeMachine"
SCHEDULES = {"hourly": 3600, "daily": 86400, "weekly": 604800}  # AutoBackupInterval; "manual" = AutoBackup off
WEEKLY_MAX_AGE_HOURS = 8 * 24


def run_plist(*argv):
    """A command's plist output as a dict; {} when it fails."""
    result = subprocess.run(argv, capture_output=True)
    try:
        return plistlib.loads(result.stdout) if result.returncode == 0 else {}
    except Exception:
        return {}


def epoch(date):
    return int(date.replace(tzinfo=UTC).timestamp())  # plist dates are UTC without saying so


def schedule_of(prefs):
    if not prefs.get("AutoBackup"):
        return "manual"
    interval = prefs.get("AutoBackupInterval", SCHEDULES["hourly"])
    return min(SCHEDULES, key=lambda name: abs(SCHEDULES[name] - interval))


def describe(prefs, destinations, status):
    """Time Machine for the Backups page, from `defaults export`, `tmutil destinationinfo -X` and `tmutil status -X`."""
    saved = {d.get("DestinationID"): d for d in prefs.get("Destinations", [])}
    rows = []
    for destination in destinations.get("Destinations", []):
        known = saved.get(destination.get("ID"), {})
        backups = sorted((epoch(date) for date in known.get("SnapshotDates", [])), reverse=True)
        rows.append(
            {
                "name": destination.get("Name") or known.get("LastKnownVolumeName") or "?",
                "kind": destination.get("Kind"),
                "mounted": bool(destination.get("MountPoint")),
                "mount": destination.get("MountPoint"),
                "encrypted": {"Encrypted": True, "NotEncrypted": False}.get(known.get("LastKnownEncryptionState")),
                "bytesUsed": known.get("BytesUsed"),
                "bytesAvailable": known.get("BytesAvailable"),
                "backups": backups,
                "lastBackup": backups[0] if backups else None,
                "lastFailed": known.get("RESULT", 0) != 0,
            }
        )
    progress = status.get("Progress") or {}
    percent = progress.get("Percent", status.get("Percent"))
    return {
        "destinations": rows,
        "schedule": schedule_of(prefs),
        "running": bool(status.get("Running")),
        "phase": status.get("BackupPhase"),
        "percent": round(float(percent) * 100) if percent is not None and float(percent) >= 0 else None,
        "bytesDone": progress.get("bytes"),
        "bytesTotal": progress.get("totalBytes"),
        "secondsLeft": progress.get("TimeRemaining"),
    }


def info():
    return describe(
        run_plist("defaults", "export", PREFS, "-"),
        run_plist("tmutil", "destinationinfo", "-X"),
        run_plist("tmutil", "status", "-X"),
    )


def health(tm, max_age_hours, now=None):
    """(ok, detail) for the Time Machine check. The age limit follows the schedule: weekly gets 8 days,
    manual none (then only a missing disk is a problem)."""
    if not tm["destinations"]:
        return False, "no backup disk set"
    newest = max(tm["destinations"], key=lambda d: d["lastBackup"] or 0)
    # A network destination is only mounted while a backup runs
    away = [d["name"] for d in tm["destinations"] if d["kind"] == "Local" and not d["mounted"]]
    if away:
        return False, f"disk {', '.join(away)} not connected"
    limit = {"weekly": WEEKLY_MAX_AGE_HOURS, "manual": None}.get(tm["schedule"], max_age_hours)
    if newest["lastBackup"] is None:
        return limit is None, "no backup yet"
    age = ((now or time.time()) - newest["lastBackup"]) / 3600
    return limit is None or age <= limit, f"last backup {age:.0f}h ago on {newest['name']}"


def external_volumes():
    """Mounted, writable volumes on external disks: [{name, mount, fs, size, free}]."""
    found = []
    for mount in sorted(Path("/Volumes").iterdir()):
        disk = run_plist("diskutil", "info", "-plist", str(mount))
        # Internal is missing for network shares and unknown mounts: only a plain False is an external disk
        if (
            mount.name.startswith(".")
            or disk.get("Internal") is not False
            or disk.get("BusProtocol") == "Disk Image"
            or not disk.get("WritableVolume")
        ):
            continue
        found.append(
            {
                "name": disk.get("VolumeName") or mount.name,
                "mount": str(mount),
                "fs": disk.get("FilesystemName", "?"),
                "size": disk.get("TotalSize", 0),
                "free": disk.get("APFSContainerFree") or disk.get("FreeSpace", 0),
            }
        )
    return found
