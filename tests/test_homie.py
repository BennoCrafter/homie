"""Run with: python3 -m unittest discover tests (macOS, Python 3.11+)."""
import importlib.machinery
import importlib.util
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
os.environ["HOMIE_ROOT"] = tempfile.mkdtemp()
(Path(os.environ["HOMIE_ROOT"]) / "homie.toml").write_text('name = "box"\n[schedule]\nbackup = "02:15"\n')
sys.path.insert(0, str(ROOT / "lib"))
sys.path.insert(0, str(ROOT / "portal"))

import auth  # noqa: E402
import checks  # noqa: E402
import common  # noqa: E402
import server  # noqa: E402
import stats  # noqa: E402
import timemachine  # noqa: E402
import vpn  # noqa: E402

loader = importlib.machinery.SourceFileLoader("homie_cli", str(ROOT / "bin" / "homie"))
homie = importlib.util.module_from_spec(importlib.util.spec_from_loader("homie_cli", loader))
loader.exec_module(homie)


class ConfigTest(unittest.TestCase):
    def test_user_values_merge_over_defaults(self):
        self.assertEqual(common.CONFIG["name"], "box")
        self.assertEqual(common.CONFIG["schedule"]["backup"], "02:15")
        self.assertEqual(common.CONFIG["schedule"]["check"], "05:00")  # default kept

    def test_calendar(self):
        self.assertIn("<key>Hour</key><integer>3</integer><key>Minute</key><integer>30</integer>", common.calendar("03:30"))
        weekly = common.calendar("sun 05:30")
        self.assertIn("<key>Weekday</key><integer>0</integer>", weekly)


class VersionCompareTest(unittest.TestCase):
    def test_is_newer(self):
        self.assertTrue(homie.is_newer("0.1.10", "0.1.9"))
        self.assertFalse(homie.is_newer("0.1.1", "0.1.4"))
        self.assertFalse(homie.is_newer("0.1.4", "0.1.4"))
        self.assertFalse(homie.is_newer(None, "0.1.4"))


class DaemonTest(unittest.TestCase):
    def test_due(self):
        import time
        sunday = time.strptime("2026-11-29 05:30", "%Y-%m-%d %H:%M")
        self.assertTrue(homie.due("05:30", sunday))
        self.assertTrue(homie.due("sun 05:30", sunday))
        self.assertFalse(homie.due("mon 05:30", sunday))
        self.assertFalse(homie.due("05:31", sunday))


class RequestsTest(unittest.TestCase):
    def test_only_known_actions_and_apps(self):
        requests = Path(homie.REQUESTS_DIR)
        requests.mkdir(parents=True, exist_ok=True)
        for name in ("update@web", "rm@web", "logs@other", "check@all", "web", "self-update@homie", "watch@all", "timemachine@all", "offsite@all", "format@all"):
            (requests / name).touch()
        handled = []
        with mock.patch.object(homie, "apps", return_value=["web"]), mock.patch.object(homie, "handle", lambda a, t: handled.append((a, t))):
            homie.process_requests()
        self.assertEqual(sorted(handled), [("check", "all"), ("offsite", "all"), ("self-update", "homie"), ("timemachine", "all"), ("update", "web"), ("update", "web"), ("watch", "all")])
        self.assertEqual(list(requests.iterdir()), [])


class HistoryTest(unittest.TestCase):
    def test_log_records_source(self):
        import report
        with mock.patch.dict(os.environ, {"HOMIE_SOURCE": "portal"}):
            report.log("web", "restart", "ok")
        os.environ.pop("HOMIE_SOURCE", None)
        report.log("web", "up", "ok")
        entries = [json.loads(line) for line in report.LOG_PATH.read_text().splitlines()[-2:]]
        self.assertEqual([e["source"] for e in entries], ["portal", "cli"])


class VersionTest(unittest.TestCase):
    def test_update_available_when_registry_digest_differs(self):
        services = {"db": {"image": "postgres:18"}, "web": {"image": "app:latest", "ports": [{"target": 80, "published": "8080"}]}}
        local = {"postgres:18": ("18.1", ["sha256:a"]), "app:latest": ("1.0", ["sha256:b"])}
        remote = {"postgres:18": ("18.1", "sha256:a", None), "app:latest": ("1.1", "sha256:c", "https://example.com/app")}
        with mock.patch.object(checks, "services", return_value=services), \
             mock.patch.object(checks, "local_image", side_effect=local.get), \
             mock.patch.object(checks, "remote_image", side_effect=remote.get), \
             mock.patch.object(checks, "containers", return_value=[{"State": "running"}]):
            result = checks.check_app("x")
        self.assertEqual((result["version"], result["latest"], result["updateAvailable"], result["running"]), ("1.0", "1.1", True, True))
        self.assertEqual((result["source"], result["releases"]), ("https://example.com/app", []))  # not GitHub: no notes
        self.assertEqual(result["port"], 8080)

    def test_github_repo(self):
        self.assertEqual(checks.github_repo("https://github.com/paperless-ngx/paperless-ngx"), "paperless-ngx/paperless-ngx")
        self.assertEqual(checks.github_repo("git@github.com:BennoCrafter/stash.git"), "BennoCrafter/stash")
        self.assertIsNone(checks.github_repo("https://gitlab.com/a/b"))

    def test_releases_back_to_installed(self):
        releases = [{"tag_name": t, "body": "n"} for t in ("v1.3", "v1.2", "v1.1", "v1.0")]
        response = mock.MagicMock()
        response.__enter__.return_value.read.return_value = json.dumps(releases).encode()
        with mock.patch.object(checks.urllib.request, "urlopen", return_value=response):
            self.assertEqual([r["tag"] for r in checks.github_releases("a/b", "1.2")], ["v1.3", "v1.2"])
            self.assertEqual(len(checks.github_releases("a/b", "latest")), 4)

    def test_app_built_from_its_own_clone(self):
        apps_dir = Path(tempfile.mkdtemp())
        git = lambda cwd, *args: __import__("subprocess").run(["git", "-C", str(cwd), *args], check=True, capture_output=True)
        origin = apps_dir.parent / f"{apps_dir.name}-origin"
        git(apps_dir.parent, "init", "-q", "-b", "main", str(origin))
        git(origin, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "one")
        git(apps_dir, "clone", "-q", str(origin), "web")
        git(origin, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "two")
        with mock.patch.object(checks, "APPS_DIR", apps_dir), \
             mock.patch.object(checks, "services", return_value={"web": {"build": "."}}), \
             mock.patch.object(checks, "containers", return_value=[{"State": "running"}]):
            result = checks.check_app("web")
            self.assertTrue(result["updateAvailable"])
            self.assertEqual([c["subject"] for c in result["commits"]], ["two"])
            self.assertEqual([c["subject"] for c in result["recentCommits"]], ["one"])
            self.assertNotEqual(result["version"], result["latest"])
            self.assertEqual(checks.pull_source("web")[0], True)
            self.assertEqual(checks.installed_version("web"), result["latest"])
            self.assertFalse(checks.check_app("web")["updateAvailable"])
            self.assertEqual(checks.pull_source("other"), (True, ""))  # not a clone: nothing to pull


class TimeMachineTest(unittest.TestCase):
    def describe(self, prefs=None, mounted=True, status=None):
        from datetime import datetime
        saved = {"DestinationID": "A", "SnapshotDates": [datetime(2026, 12, 6, 14), datetime(2026, 12, 6, 20)],
                 "LastKnownEncryptionState": "Encrypted", "BytesUsed": 90, "BytesAvailable": 10, "RESULT": 0}
        destination = {"ID": "A", "Name": "disk", "Kind": "Local", **({"MountPoint": "/Volumes/disk"} if mounted else {})}
        return timemachine.describe({"AutoBackup": 1, "Destinations": [saved], **(prefs or {})}, {"Destinations": [destination]}, status or {})

    def test_describe(self):
        tm = self.describe({"AutoBackupInterval": 86400}, status={"Running": True, "Progress": {"Percent": 0.42}})
        disk = tm["destinations"][0]
        self.assertEqual((tm["schedule"], tm["running"], tm["percent"]), ("daily", True, 42))
        self.assertEqual(disk["lastBackup"], 1796587200)  # 2026-12-06 20:00 UTC, whatever the local timezone
        self.assertEqual((disk["mounted"], disk["encrypted"], len(disk["backups"]), disk["lastFailed"]), (True, True, 2, False))
        self.assertEqual(self.describe()["schedule"], "hourly")  # no interval saved: macOS default
        self.assertEqual(self.describe({"AutoBackup": 0})["schedule"], "manual")
        self.assertEqual(self.describe(status={"Running": False, "Percent": -1})["percent"], None)
        self.assertEqual(timemachine.describe({}, {}, {})["destinations"], [])

    def test_health_follows_the_schedule(self):
        hour = 3600
        last = 1796587200
        daily, weekly, manual = (self.describe(prefs) for prefs in ({"AutoBackupInterval": 86400}, {"AutoBackupInterval": 604800}, {"AutoBackup": 0}))
        self.assertTrue(timemachine.health(daily, 36, now=last + 30 * hour)[0])
        self.assertEqual(timemachine.health(daily, 36, now=last + 40 * hour), (False, "last backup 40h ago on disk"))
        self.assertTrue(timemachine.health(weekly, 36, now=last + 7 * 24 * hour)[0])
        self.assertFalse(timemachine.health(weekly, 36, now=last + 9 * 24 * hour)[0])
        self.assertTrue(timemachine.health(manual, 36, now=last + 900 * hour)[0])
        self.assertEqual(timemachine.health(self.describe({"AutoBackup": 0}, mounted=False), 36), (False, "disk disk not connected"))
        self.assertEqual(timemachine.health(timemachine.describe({}, {}, {}), 36), (False, "no backup disk set"))


class PortalTest(unittest.TestCase):
    def test_read_log_newest_first_skips_bad_lines(self):
        with tempfile.NamedTemporaryFile("w", suffix=".jsonl", delete=False) as f:
            f.write(json.dumps({"n": 1}) + "\nnot json\n" + json.dumps({"n": 2}) + "\n")
        self.assertEqual(server.read_log(f.name, 50), [{"n": 2}, {"n": 1}])
        self.assertEqual(server.read_log("/nonexistent", 50), [])

    def test_service_index(self):
        self.assertEqual(server.service_index("3"), 3)
        for bad in ("-1", "x", ""):
            with self.assertRaises(IndexError):
                server.service_index(bad)

    def test_icon_links_prefer_apple_touch_icon(self):
        html = '<link href="/f.png" rel="icon"><link rel=stylesheet href=x.css><link rel="apple-touch-icon" href="t.png">'
        self.assertEqual(server.icon_links(html, "http://h:8/app/"), ["http://h:8/app/t.png", "http://h:8/f.png"])

    def test_icon_names(self):
        self.assertTrue(server.ICON_NAME.match("my-logo.svg"))
        for bad in ("../x.png", "x.html", ".png", "a/b.png"):
            self.assertFalse(server.ICON_NAME.match(bad))


class VpnTest(unittest.TestCase):
    def test_read_state_checks_every_value(self):
        vpn.write_json(vpn.STATE_PATH, {"enabled": "yes", "apps": {"a": {"route": True, "off": "pause"}, "b": {"route": 1, "off": "rm -rf"}, "c": []}})
        self.assertEqual(vpn.read_state(), {"enabled": False, "apps": {"a": {"route": True, "off": "pause"}, "b": {"route": False, "off": "direct"}}})

    def test_overrides(self):
        self.assertEqual(vpn.port_spec({"target": 80, "published": "8080", "protocol": "tcp"}), "8080:80/tcp")
        self.assertEqual(vpn.port_spec({"host_ip": "127.0.0.1", "target": 9000, "published": "9000", "protocol": "udp"}), "127.0.0.1:9000:9000/udp")
        override = vpn.app_override({"web": {}, "db": {}})
        self.assertIn('  "web":\n    network_mode: "container:gluetun"\n    ports: !reset []', override)
        self.assertEqual(override.count("network_mode"), 2)
        self.assertTrue(vpn.gluetun_override(["8080:80/tcp"]).endswith('  gluetun:\n    ports:\n      - "8080:80/tcp"\n'))

    def test_apply(self):
        apps_dir = Path(tempfile.mkdtemp())
        for app in ("vpn", "web", "dl", "other"):
            (apps_dir / app).mkdir()
        ports = {"web": {"web": {"ports": [{"target": 80, "published": "8080", "protocol": "tcp"}]}},
                "dl": {"dl": {"ports": [{"target": 8112, "published": "8112", "protocol": "tcp"}]}}}
        calls = []

        def run(state):
            vpn.write_json(vpn.STATE_PATH, state)
            calls.clear()
            with mock.patch.object(vpn, "APPS_DIR", apps_dir), mock.patch.object(vpn, "apps", return_value=["dl", "other", "vpn", "web"]), \
                 mock.patch.object(vpn, "services", lambda app, base=False: ports.get(app, {})), \
                 mock.patch.object(vpn, "compose", lambda app, *args, capture: calls.append((app, *args)) or (True, "")), \
                 mock.patch.object(vpn, "write_status"):
                self.assertTrue(vpn.apply())

        routes = {"web": {"route": True, "off": "direct"}, "dl": {"route": True, "off": "pause"}}
        run({"enabled": True, "apps": routes})
        self.assertTrue((apps_dir / "web" / vpn.OVERRIDE).exists() and (apps_dir / "dl" / vpn.OVERRIDE).exists())
        self.assertFalse((apps_dir / "other" / vpn.OVERRIDE).exists())
        self.assertIn('"8112:8112/tcp"', (apps_dir / "vpn" / vpn.OVERRIDE).read_text())
        self.assertEqual(calls, [("vpn", "up", "-d"), ("dl", "up", "-d", "--force-recreate"), ("web", "up", "-d", "--force-recreate")])

        run({"enabled": False, "apps": routes})  # off: web goes direct, dl pauses
        self.assertFalse((apps_dir / "web" / vpn.OVERRIDE).exists())
        self.assertTrue((apps_dir / "dl" / vpn.OVERRIDE).exists())
        self.assertEqual(calls, [("vpn", "stop"), ("dl", "stop"), ("web", "up", "-d")])
        self.assertEqual(vpn.paused(vpn.read_state()), {"vpn", "dl"})
        self.assertTrue({"vpn", "dl"} <= set(vpn.read_json(vpn.STATE_DIR / "stopped.json", [])))

        run({"enabled": True, "apps": {"dl": {"route": False}}})  # dl no longer routed: back on its own network
        self.assertFalse((apps_dir / "dl" / vpn.OVERRIDE).exists() or (apps_dir / "vpn" / vpn.OVERRIDE).exists())
        self.assertEqual(calls, [("vpn", "up", "-d"), ("dl", "up", "-d")])
        self.assertEqual(vpn.read_json(vpn.STATE_DIR / "stopped.json", []), [])


class StatsTest(unittest.TestCase):
    def test_net_bytes_sums_link_rows_of_en_interfaces(self):
        netstat = """Name  Mtu   Network     Address            Ipkts Ierrs  Ibytes Opkts Oerrs  Obytes Coll
lo0   16384 <Link#1>                       10     0    999    10     0    999    0
en0   1500  <Link#11>   aa:bb:cc:dd:ee:ff  5      0    100    5      0    40     0
en0   1500  192.168.1   192.168.1.2        5      -    100    5      -    40     -
en1   1500  <Link#12>   aa:bb:cc:dd:ee:00  1      0    20     1      0    2      0
"""
        with mock.patch("subprocess.run", return_value=mock.Mock(stdout=netstat)):
            self.assertEqual(stats.net_bytes(), (120, 42))

    def test_refresh_only_while_wanted(self):
        with tempfile.TemporaryDirectory() as folder, \
                mock.patch.multiple(stats, WANTED_PATH=Path(folder) / "stats-wanted", STATS_PATH=Path(folder) / "stats.json"), \
                mock.patch.object(stats, "host_stats", return_value={"cpu": 5}):
            stats.refresh()
            self.assertFalse(stats.STATS_PATH.exists())
            stats.WANTED_PATH.touch()
            stats.refresh()
            self.assertEqual(json.loads(stats.STATS_PATH.read_text())["cpu"], 5)


class AuthTest(unittest.TestCase):
    def setUp(self):
        self.path = os.path.join(tempfile.mkdtemp(), "auth.json")
        auth._failures.clear()

    def test_password_hash(self):
        stored = auth.hash_password("correct horse")
        self.assertNotIn("correct horse", json.dumps(stored))
        self.assertTrue(auth.check_password(stored, "correct horse"))
        self.assertFalse(auth.check_password(stored, "correct horsE"))
        self.assertNotEqual(auth.hash_password("correct horse")["hash"], stored["hash"])  # salted

    def test_sessions(self):
        self.assertFalse(auth.password_set(self.path))
        token = auth.set_password(self.path, "secret123")
        self.assertTrue(auth.valid(self.path, token))
        self.assertIsNone(auth.set_password(self.path, "other1234"))  # only once
        self.assertNotIn(token, Path(self.path).read_text())  # only its hash is stored
        self.assertEqual(oct(os.stat(self.path).st_mode & 0o777), "0o600")
        self.assertIsNone(auth.login(self.path, "wrong", "1.2.3.4"))
        second = auth.login(self.path, "secret123", "1.2.3.4")
        self.assertTrue(auth.valid(self.path, second))
        auth.logout(self.path, token)
        self.assertFalse(auth.valid(self.path, token))
        self.assertTrue(auth.valid(self.path, second))
        self.assertFalse(auth.valid(self.path, "") or auth.valid(self.path, "made-up"))
        with mock.patch.object(auth.time, "time", return_value=auth.time.time() + 31 * 86400):
            self.assertFalse(auth.valid(self.path, second))
        self.assertEqual(auth.cookie_token(f"a=b; {auth.COOKIE}={second}"), second)

    def test_rate_limit(self):
        auth.set_password(self.path, "secret123")
        for _ in range(auth.MAX_FAILURES):
            self.assertIsNone(auth.login(self.path, "wrong", "1.2.3.4"))
        self.assertEqual(auth.login(self.path, "secret123", "1.2.3.4"), "wait")  # even the right one
        self.assertTrue(auth.login(self.path, "secret123", "5.6.7.8"))  # another client

    def test_private_data_paths(self):
        self.assertEqual(server.data_name("/data/icons/../auth.json"), "auth.json")
        self.assertEqual(server.data_name("/data/%2e%2e/data/auth.json"), "data/auth.json")
        self.assertEqual(server.data_name("/data//logs/web.log"), "logs/web.log")


if __name__ == "__main__":
    unittest.main()
