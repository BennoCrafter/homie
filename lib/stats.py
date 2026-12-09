"""Host stats for the portal's /admin#server: CPU, load, memory, disk, network and uptime of this Mac.

The portal (in Docker) can't see the host. While the Server section is open it touches
PORTAL_DATA/stats-wanted on every poll; `homie daemon` then writes stats.json every few seconds,
and stops once nobody asked for WANTED_FOR_S.
"""
import os
import re
import shutil
import subprocess
import time

from common import SRV_ROOT
from report import PORTAL_DATA, write_json

WANTED_PATH = PORTAL_DATA / "stats-wanted"
STATS_PATH = PORTAL_DATA / "stats.json"
WANTED_FOR_S = 30


def net_bytes():
    """Bytes received and sent so far on the en* interfaces (Ethernet, Wi-Fi)."""
    received = sent = 0
    for line in subprocess.run(["netstat", "-ibn"], capture_output=True, text=True).stdout.splitlines():
        cols = line.split()
        if cols and cols[0].startswith("en") and cols[2].startswith("<Link#"):
            received, sent = received + int(cols[-5]), sent + int(cols[-2])
    return received, sent


def host_stats():
    """CPU and network over one second (the time `top` needs for a real sample), memory as Activity Monitor counts it."""
    start, (received, sent) = time.monotonic(), net_bytes()
    top = subprocess.run(["top", "-l", "2", "-n", "0", "-s", "1"], capture_output=True, text=True).stdout
    seconds, (received2, sent2) = time.monotonic() - start, net_bytes()
    vm = subprocess.run(["vm_stat"], capture_output=True, text=True).stdout
    page = int(re.search(r"page size of (\d+)", vm)[1])
    pages = {name: int(count) for name, count in re.findall(r"^(.+?):\s+(\d+)\.$", vm, re.M)}
    used = pages["Anonymous pages"] - pages["Pages purgeable"] + pages["Pages wired down"] + pages["Pages occupied by compressor"]
    sysctl = lambda name: subprocess.run(["sysctl", "-n", name], capture_output=True, text=True).stdout
    disk = shutil.disk_usage(SRV_ROOT)
    return {
        "cpu": round(100 - float(re.findall(r"CPU usage:.*?([\d.]+)% idle", top)[-1]), 1),
        "cores": os.cpu_count(),
        "load": [round(value, 2) for value in os.getloadavg()],
        "memory": {"used": used * page, "total": int(sysctl("hw.memsize"))},
        "disk": {"used": disk.used, "total": disk.total},
        "network": {"rx": round((received2 - received) / seconds), "tx": round((sent2 - sent) / seconds)},
        "bootedAt": int(re.search(r"sec = (\d+)", sysctl("kern.boottime"))[1]),
    }


def refresh():
    """Write stats.json if the portal asked for it lately; called by the daemon every few seconds."""
    try:
        wanted = time.time() - WANTED_PATH.stat().st_mtime < WANTED_FOR_S
    except OSError:
        return
    if wanted:
        write_json(STATS_PATH, {**host_stats(), "at": int(time.time())})
