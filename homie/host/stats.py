"""This Mac's CPU, load, memory, disk, network and uptime."""

import os
import re
import shutil
import subprocess
import threading
import time

from homie import live
from homie.core import db, paths


def _out(*cmd: str) -> str:
    return subprocess.run(cmd, capture_output=True, text=True).stdout


def net_bytes() -> tuple[int, int]:
    """Bytes received and sent so far on the en* interfaces (Ethernet, Wi-Fi)."""
    received = sent = 0
    for line in _out("netstat", "-ibn").splitlines():
        cols = line.split()
        if cols and cols[0].startswith("en") and cols[2].startswith("<Link#"):
            received, sent = received + int(cols[-5]), sent + int(cols[-2])
    return received, sent


def sample() -> dict:
    """CPU and network over one second (the time `top` needs for a real sample), memory as Activity Monitor counts it."""
    start, (rx, tx) = time.monotonic(), net_bytes()
    top = _out("top", "-l", "2", "-n", "0", "-s", "1")
    seconds, (rx2, tx2) = time.monotonic() - start, net_bytes()
    vm = _out("vm_stat")
    page = int(re.search(r"page size of (\d+)", vm)[1])
    pages = {name: int(count) for name, count in re.findall(r"^(.+?):\s+(\d+)\.$", vm, re.M)}
    used = (
        pages["Anonymous pages"]
        - pages["Pages purgeable"]
        + pages["Pages wired down"]
        + pages["Pages occupied by compressor"]
    )
    disk = shutil.disk_usage(paths.SRV if paths.SRV.exists() else "/")
    return {
        "cpu": round(100 - float(re.findall(r"CPU usage:.*?([\d.]+)% idle", top)[-1]), 1),
        "cores": os.cpu_count(),
        "load": [round(v, 2) for v in os.getloadavg()],
        "memory": {"used": used * page, "total": int(_out("sysctl", "-n", "hw.memsize"))},
        "disk": {"used": disk.used, "total": disk.total},
        "network": {"rx": round((rx2 - rx) / seconds), "tx": round((tx2 - tx) / seconds)},
        "bootedAt": int(re.search(r"sec = (\d+)", _out("sysctl", "-n", "kern.boottime"))[1]),
        "at": int(time.time()),
    }


def record(s: dict) -> None:
    db.run(
        "INSERT OR REPLACE INTO stats (at, cpu, memory, disk, rx, tx) VALUES (?, ?, ?, ?, ?, ?)",
        s["at"] // 60 * 60,
        s["cpu"],
        100 * s["memory"]["used"] / s["memory"]["total"],
        100 * s["disk"]["used"] / s["disk"]["total"],
        s["network"]["rx"],
        s["network"]["tx"],
    )


def sampler(stop: threading.Event, sample_fn=sample) -> None:
    """Live stats every ~2 s while someone has the portal open, else one sample a minute for the graphs."""
    last_record = 0.0
    while not stop.is_set():
        try:
            s = sample_fn()
            live.publish("host", s)
            if time.time() - last_record >= 60:
                record(s)
                last_record = time.time()
        except Exception as error:  # a failed sample must not end the loop
            live.publish("host", {"error": str(error)})
        stop.wait(1 if live.watching() else 59)


def demo_sampler(stop: threading.Event) -> None:
    """Made-up stats that move, for `homie serve --demo` on any machine."""
    import math
    import random

    def fake() -> dict:
        t = time.time()
        return {
            "cpu": round(20 + 15 * math.sin(t / 20) + random.random() * 5, 1),
            "cores": 10,
            "load": [1.2, 1.4, 1.3],
            "memory": {"used": int(11e9 + 1e9 * math.sin(t / 60)), "total": 16 * 2**30},
            "disk": {"used": 286e9, "total": 995e9},
            "network": {"rx": int(2e6 * random.random()), "tx": int(4e5 * random.random())},
            "bootedAt": int(t - 3 * 86400),
            "at": int(t),
        }

    sampler(stop, fake)
