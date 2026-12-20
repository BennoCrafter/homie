import json

import pytest
from fastapi.testclient import TestClient

from homie import live, plugins
from homie.api.app import create_app
from homie.core import paths, settings


def test_option_clean_types():
    assert plugins.Option("n", "N", 5, min=1, max=10).clean("42") == 10
    assert plugins.Option("b", "B", False).clean("yes") is True
    assert plugins.Option("l", "L", []).clean("a, b\nc") == ["a", "b", "c"]
    with pytest.raises(ValueError):
        plugins.Option("c", "C", "x", choices=(("x", "X"),)).clean("y")


def test_section_secrets_stay_out_of_settings_json():
    settings.update({"channels": [{"id": "ha", "type": "homeassistant", "name": "HA", "options": {}}]})
    cls = plugins.get("notifier", "homeassistant")
    plain = settings.split(cls, {"url": "http://ha", "token": "s3cret"}, "channel.ha")
    assert plain == {"url": "http://ha"}
    assert settings.secrets()["channel.ha"] == {"token": "s3cret"}
    # an empty secret from the browser keeps the stored one
    settings.split(cls, {"token": ""}, "channel.ha")
    assert settings.secrets()["channel.ha"]["token"] == "s3cret"
    assert settings.public(cls, plain, "channel.ha")["token"] == ""
    assert "s3cret" not in paths.SETTINGS.read_text()


def test_save_section_keeps_only_changes():
    settings.save_section("server", {"name": "minibob", "port": "8000"})
    assert json.loads(paths.SETTINGS.read_text())["sections"]["server"] == {"name": "minibob"}
    assert settings.section("server")["port"] == 8000


def test_api_needs_login():
    anon = TestClient(create_app())
    assert anon.get("/api/settings").status_code == 401
    assert anon.get("/api/auth").status_code == 200
    assert anon.post("/api/auth/login", json={"name": "admin", "password": "wrong one"}).status_code == 401


def test_settings_api_roundtrip(client):
    view = client.get("/api/settings").json()
    assert {p["name"] for p in view["plugins"] if p["kind"] == "notifier"} >= {"pigeon", "homeassistant"}
    r = client.put("/api/settings/sections/health", json={"disk_percent": 150})
    assert r.json()["sections"]["health"]["disk_percent"] == 100
    r = client.put("/api/settings/channels", json=[{"type": "pigeon", "name": "Discord", "options": {}}])
    assert r.json()["channels"][0]["id"]
    assert client.put("/api/settings/sections/nope", json={}).status_code == 400


def test_live_snapshot_reaches_new_subscribers():
    import asyncio

    live.publish("host", {"cpu": 1})
    live.publish("run:1", "transient")

    async def snapshot():
        agen = live.subscribe()
        lines = [await agen.__anext__() for _ in range(len(live._latest))]
        await agen.aclose()
        return "".join(lines)

    lines = asyncio.run(snapshot())
    assert '"topic":"host"' in lines and "transient" not in lines


def test_health_is_public_with_checks():
    r = TestClient(create_app()).get("/api/health")
    assert r.status_code == 200 and {"version", "checkedAt", "checks"} <= set(r.json())


def test_the_launcher_is_built_once_and_passes_the_exit_code_on(tmp_path, monkeypatch):
    import subprocess

    from homie.host import setup

    monkeypatch.setattr(setup, "LAUNCHER", tmp_path / "homie-serve")
    built = setup.launcher()
    first = built.stat().st_mtime_ns
    assert setup.launcher().stat().st_mtime_ns == first  # unchanged source: same binary, Full Disk Access stays
    assert subprocess.run([str(built), "sh", "-c", "exit 3"]).returncode == 3
