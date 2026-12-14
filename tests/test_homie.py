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
import compose  # noqa: E402
import server  # noqa: E402
import stats  # noqa: E402
import timemachine  # noqa: E402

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
        for name in ("update@web", "rm@web", "logs@other", "check@all", "web", "self-update@homie", "watch@all", "timemachine@all", "offsite@all", "format@all",
                     "restart@web+db", "logs@web+nope", "split@web+db", "split@web"):
            (requests / name).touch()
        handled = []
        with mock.patch.object(homie, "apps", return_value=["web"]), mock.patch.object(homie, "all_units", return_value={"web", "web/db"}), \
             mock.patch.object(homie, "handle", lambda a, t: handled.append((a, t))):
            homie.process_requests()
        self.assertEqual(sorted(handled), [("check", "all"), ("offsite", "all"), ("restart", "web/db"), ("self-update", "homie"), ("split", "web/db"),
                                           ("timemachine", "all"), ("update", "web"), ("update", "web"), ("watch", "all")])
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
        with mock.patch.object(checks, "config", return_value={"services": services}), \
             mock.patch.object(checks, "local_image", side_effect=local.get), \
             mock.patch.object(checks, "remote_image", side_effect=remote.get), \
             mock.patch.object(checks, "containers", return_value=[{"Service": "web", "State": "running", "Health": ""},
                                                                   {"Service": "db", "State": "restarting", "Health": ""}]):
            result = checks.check_app("x")["x"]
        self.assertEqual((result["version"], result["latest"], result["updateAvailable"], result["running"]), ("1.0", "1.1", True, False))
        self.assertEqual(result["containers"], [{"service": "db", "state": "restarting", "health": None},
                                                {"service": "web", "state": "running", "health": None}])
        self.assertEqual(result["source"], "https://example.com/app")
        self.assertEqual([(i["service"], i["version"], i["updateAvailable"], i["releases"]) for i in result["services"]],
                         [("db", "18.1", False, []), ("web", "1.0", True, [])])  # not GitHub: no notes
        self.assertEqual(result["port"], 8080)

    def test_split_units_and_git_builds(self):
        services = {"vpn": {"image": "vpn:1", "ports": [{"published": "9696"}]},
                    "indexer": {"image": "idx:1", "network_mode": "service:vpn"},
                    "bridge": {"build": {"context": "https://github.com/o/bridge.git#main"}}}
        resolved = {"services": services, "x-homie": {"split": ["bridge", "indexer", "gone"]}}
        self.assertEqual(compose.units("m", resolved), {"m": ["vpn"], "m/indexer": ["indexer"], "m/bridge": ["bridge"]})
        self.assertEqual(compose.units("m", {"services": services, "x-homie": {"split": list(services)}}), {f"m/{s}": [s] for s in services})
        self.assertEqual(compose.units("m", {"services": services}), {"m": list(services)})
        self.assertEqual(checks.git_build(services["bridge"]["build"]), ("https://github.com/o/bridge.git", "main"))
        self.assertEqual(checks.git_build("https://github.com/o/r#v2:sub"), ("https://github.com/o/r", "v2"))
        self.assertIsNone(checks.git_build({"context": "/Users/x/srv/apps/m"}))
        homie.write_json(checks.BUILDS_PATH, {"m/bridge": "a" * 40})
        with mock.patch.object(checks, "config", return_value=resolved), \
             mock.patch.object(checks, "local_image", return_value=("1", ["sha256:a"])), \
             mock.patch.object(checks, "remote_image", return_value=("1", "sha256:a", None)), \
             mock.patch.object(checks, "remote_head", return_value="b" * 40), \
             mock.patch.object(checks, "github_commits", return_value=[{"sha": "bbbbbbb", "at": 1, "subject": "new"}]) as commits, \
             mock.patch.object(checks, "containers", return_value=[{"Service": s, "State": "running"} for s in services]):
            result = checks.check_app("m")
        self.assertEqual(list(result), ["m", "m/indexer", "m/bridge"])
        bridge = result["m/bridge"]
        self.assertEqual((bridge["version"], bridge["latest"], bridge["updateAvailable"], bridge["source"]), ("aaaaaaa", "bbbbbbb", True, "https://github.com/o/bridge"))
        self.assertEqual(bridge["services"][0]["commits"][0]["subject"], "new")
        self.assertIn(mock.call("o/bridge", f"compare/{'a' * 40}...{'b' * 40}"), commits.call_args_list)
        self.assertEqual(([c["service"] for c in result["m"]["containers"]], result["m"]["updateAvailable"]), (["vpn"], False))

    def test_set_split_keeps_the_rest_of_the_file(self):
        apps_dir = Path(tempfile.mkdtemp())
        (apps_dir / "m").mkdir()
        original = "# my stack\nservices:\n  a:\n    image: x  # pinned\n"
        (apps_dir / "m" / "compose.yml").write_text(original)
        with mock.patch.object(compose, "APPS_DIR", apps_dir):
            compose.set_split("m", ["a", "b"])
            self.assertEqual((apps_dir / "m" / "compose.yml").read_text().splitlines()[1], "x-homie: {split: [a, b]}   # services with their own card in the portal")
            (apps_dir / "m" / "compose.yml").write_text(original.replace("services:", "x-homie:\n  split:\n    - a\n\nservices:"))
            compose.set_split("m", ["b"])
            self.assertIn("x-homie: {split: [b]}", (apps_dir / "m" / "compose.yml").read_text())
            self.assertNotIn("    - a", (apps_dir / "m" / "compose.yml").read_text())
            compose.set_split("m", [])
            self.assertEqual((apps_dir / "m" / "compose.yml").read_text(), original.replace("services:", "\nservices:"))

    def test_link_entries_by_name_then_unshared_port(self):
        services = {"vpn": {"ports": [{"published": "8013"}, {"published": "9696"}]}, "prowlarr": {"network_mode": "service:vpn"},
                    "web": {"ports": [{"published": "8080"}]}}
        portal = {"services": [{"name": "Prowlarr", "app": "m", "port": 9696}, {"name": "VPN status", "app": "m", "port": 8013},
                               {"name": "Site", "app": "m", "port": 8080}, {"name": "Other", "app": "o", "port": 8080}]}
        homie.write_json(homie.PORTAL_DATA / "config.json", portal)
        with mock.patch.object(homie, "config", return_value={"services": services, "x-homie": {"split": ["prowlarr", "web"]}}):
            homie.link_entries("m")
            linked = homie.read_json(homie.PORTAL_DATA / "config.json", {})["services"]
            self.assertEqual([e.get("service") for e in linked], ["prowlarr", None, "web", None])
            self.assertEqual([homie.display_name(u) for u in ("m/prowlarr", "m/web", "m")], ["Prowlarr", "Site", "VPN status"])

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
             mock.patch.object(checks, "config", return_value={"services": {"web": {"build": "."}}}), \
             mock.patch.object(checks, "services", return_value={"web": {"build": "."}}), \
             mock.patch.object(checks, "unit_services", return_value=[]), \
             mock.patch.object(checks, "containers", return_value=[{"Service": "web", "State": "running"}]):
            result = checks.check_app("web")["web"]["services"][0]
            self.assertTrue(result["updateAvailable"])
            self.assertEqual([c["subject"] for c in result["commits"]], ["two"])
            self.assertEqual([c["subject"] for c in result["recentCommits"]], ["one"])
            self.assertNotEqual(result["version"], result["latest"])
            self.assertEqual(checks.pull_source("web")[0], True)
            self.assertEqual(checks.installed_version("web"), result["latest"])
            self.assertFalse(checks.check_app("web")["web"]["updateAvailable"])
            self.assertEqual(checks.pull_source("other"), (True, ""))  # not a clone: nothing to pull


class DocsStubTest(unittest.TestCase):
    def test_stub_is_committed_pushed_and_never_overwritten(self):
        base = Path(tempfile.mkdtemp())
        git = lambda cwd, *args: __import__("subprocess").run(["git", "-C", str(cwd), *args], check=True, capture_output=True, text=True)
        git(base, "init", "-q", "--bare", "-b", "main", "origin.git")
        git(base, "clone", "-q", "origin.git", "docs")
        git(base / "docs", "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "start")
        git(base / "docs", "push", "-q", "origin", "main")
        page = base / "docs/src/content/docs/apps/wiki.md"
        with mock.patch.dict(homie.CONFIG["docs"], repo=str(base / "docs"), url="http://docs.box.example.org/"):
            homie.docs_stub("wiki", "8090")
            text = page.read_text()
            self.assertTrue(text.startswith("---\ntitle: wiki\n"))
            self.assertIn("| Port | 8090 |", text)
            self.assertIn("| URL | http://wiki.box.example.org |", text)
            self.assertEqual(git(base / "origin.git", "log", "-1", "--format=%s").stdout.strip(), "docs: stub for wiki")
            page.write_text("written by hand")
            homie.docs_stub("wiki", "8090")
            self.assertEqual(page.read_text(), "written by hand")
        with mock.patch.dict(homie.CONFIG["docs"], repo=str(base / "missing")):
            homie.docs_stub("wiki", "8090")  # only warns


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


class ChatContext(unittest.TestCase):
    def test_context_reaches_the_prompt_but_not_the_conversation(self):
        import chatserver
        with tempfile.TemporaryDirectory() as folder, mock.patch.object(chatserver, "CHAT_DIR", Path(folder)), \
                mock.patch.object(chatserver.threading, "Thread") as thread:
            chatserver.save_meta("abc123", title="", model="sonnet")
            self.assertTrue(chatserver.send("abc123", "Why is the garage open?", [], "sonnet", "docs page Garage"))
            prompt = thread.call_args.kwargs["args"][1][2]  # cmd = [claude, "-p", prompt, ...]
            self.assertEqual(prompt, "(Context: docs page Garage)\n\nWhy is the garage open?")
            self.assertEqual(chatserver.entries("abc123")[0][0]["text"], "Why is the garage open?")
            chatserver.running.pop("abc123", None)


class Route(unittest.TestCase):
    CADDYFILE = """(proxy) {
\treverse_proxy host.docker.internal:{args[0]}
}

(apps) {
\t@jellyfin host jellyfin.box.example
\thandle @jellyfin {
\t\timport proxy 8096
\t}
\thandle {
\t\trespond "Unknown app" 404
\t}
}
"""

    def route(self, text, name, port):
        with tempfile.TemporaryDirectory() as folder:
            file = Path(folder) / "caddy" / "Caddyfile"
            file.parent.mkdir()
            file.write_text(text)
            config = {**homie.CONFIG, "caddy": {"file": str(file), "domain": "box.example"}}
            with mock.patch.object(homie, "CONFIG", config), mock.patch.object(homie, "compose") as compose, \
                    mock.patch.object(homie.gitops, "commit"), mock.patch.object(homie, "apps", return_value=["caddy"]):
                homie.add_route(name, port)
                homie.add_route(name, port)  # a second run changes nothing
            return file.read_text(), compose

    def test_adds_a_block_above_the_catch_all_in_the_files_style(self):
        text, compose = self.route(self.CADDYFILE, "magpie", "8014")
        self.assertIn("\t@magpie host magpie.box.example\n\thandle @magpie {\n\t\timport proxy 8014\n\t}\n\thandle {", text)
        self.assertEqual(text.count("magpie.box.example"), 1)
        compose.assert_called_with("caddy", "restart")

    def test_without_a_proxy_snippet_it_uses_reverse_proxy(self):
        text, _ = self.route("http://*.box.example {\n\thandle {\n\t\trespond 404\n\t}\n}\n", "docs", "8016")
        self.assertIn("\treverse_proxy host.docker.internal:8016\n", text)

    def test_rejects_odd_names(self):
        with self.assertRaises(ValueError):
            self.route(self.CADDYFILE, "Bad Name", "80")
