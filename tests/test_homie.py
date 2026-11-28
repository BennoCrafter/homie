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

import checks  # noqa: E402
import common  # noqa: E402
import server  # noqa: E402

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
        for name in ("update@web", "rm@web", "logs@other", "check@all", "web", "self-update@homie", "watch@all"):
            (requests / name).touch()
        handled = []
        with mock.patch.object(homie, "apps", return_value=["web"]), mock.patch.object(homie, "handle", lambda a, t: handled.append((a, t))):
            homie.process_requests()
        self.assertEqual(sorted(handled), [("check", "all"), ("self-update", "homie"), ("update", "web"), ("update", "web"), ("watch", "all")])
        self.assertEqual(list(requests.iterdir()), [])


class VersionTest(unittest.TestCase):
    def test_update_available_when_registry_digest_differs(self):
        services = {"db": {"image": "postgres:18"}, "web": {"image": "app:latest", "ports": ["80:80"]}}
        local = {"postgres:18": ("18.1", ["sha256:a"]), "app:latest": ("1.0", ["sha256:b"])}
        remote = {"postgres:18": ("18.1", "sha256:a"), "app:latest": ("1.1", "sha256:c")}
        with mock.patch.object(checks, "services", return_value=services), \
             mock.patch.object(checks, "local_image", side_effect=local.get), \
             mock.patch.object(checks, "remote_image", side_effect=remote.get), \
             mock.patch.object(checks, "containers", return_value=[{"State": "running"}]):
            result = checks.check_app("x")
        self.assertEqual((result["version"], result["latest"], result["updateAvailable"], result["running"]), ("1.0", "1.1", True, True))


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


if __name__ == "__main__":
    unittest.main()
