#!/usr/bin/env python3
# desc: Time Machine: choose the backup disk and schedule (asks; only runs when named)
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "lib"))
import checks  # noqa: E402
import timemachine  # noqa: E402
from common import die, ensure_sudo, ok, step  # noqa: E402
from report import BACKUPS_PATH, TIMEMACHINE_PATH, write_json  # noqa: E402

FDA_HINT = "tmutil needs Full Disk Access for this terminal (System Settings › Privacy & Security), or over SSH: Sharing › Remote Login › Allow full disk access."


def size(count):
    return f"{count / 1e12:.1f} TB" if count >= 1e12 else f"{count / 1e9:.0f} GB"


def sudo(*argv):
    return subprocess.run(["sudo", *argv]).returncode == 0


step("Time Machine")
tm = timemachine.info()
current = tm["destinations"]
volumes = timemachine.external_volumes()
if current:
    print(f"  Now: {', '.join(d['name'] for d in current)}, {tm['schedule']}")
if not volumes and not current:
    die("No external disk found. Connect one (formatted as APFS in Disk Utility), then run this again.")

# homie never erases a disk: a volume Time Machine can't use as it is gets refused by tmutil below
for number, volume in enumerate(volumes, 1):
    mark = "  (current)" if any(d["mount"] == volume["mount"] for d in current) else ""
    print(f"  {number}. {volume['name']:<24} {size(volume['size']):>8}, {size(volume['free'])} free, {volume['fs']}{mark}")
keep = ", Enter keeps the current one" if current else ""
choice = input(f"  Disk [1-{len(volumes)}{keep}]: ").strip() if volumes else ""
if choice and not (choice.isdigit() and 1 <= int(choice) <= len(volumes)):
    die(f"Not a disk number: {choice}")
if not choice and not current:
    die("No disk chosen.")
chosen = volumes[int(choice) - 1] if choice else None

schedule = input(f"  Back up hourly, daily, weekly or manual [{tm['schedule']}]: ").strip().lower() or tm["schedule"]
if schedule != "manual" and schedule not in timemachine.SCHEDULES:
    die(f"Not a schedule: {schedule}")

ensure_sudo()
if chosen and not any(d["mount"] == chosen["mount"] for d in current):
    if current and input(f"  Replace {current[0]['name']} with {chosen['name']}? Its old backups stay on it. [y/N]: ").strip().lower() != "y":
        die("Nothing changed.")
    if not sudo("tmutil", "setdestination", chosen["mount"]):
        die(f"Time Machine did not accept {chosen['name']}. {FDA_HINT} A disk in another format has to be set up once in System Settings › Time Machine.")
    ok(f"Backup disk: {chosen['name']}")

if schedule == "manual":
    done = sudo("tmutil", "disable")
else:
    done = sudo("defaults", "write", timemachine.PREFS, "AutoBackupInterval", "-int", str(timemachine.SCHEDULES[schedule])) and sudo("tmutil", "enable")
if not done:
    die(f"Could not set the schedule. {FDA_HINT}")
ok(f"Schedule: {schedule}")

write_json(TIMEMACHINE_PATH, {"registered": True})
write_json(BACKUPS_PATH, checks.backups_report())
ok("Registered: see Backups on the portal's /admin, `homie doctor` watches it")
