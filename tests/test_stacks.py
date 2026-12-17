import os

import pytest

os.environ["HOMIE_DEMO"] = "1"

from homie.core import docker, paths, settings  # noqa: E402
from homie.stacks import actions, model, versions  # noqa: E402


@pytest.fixture(autouse=True)
def fake_stacks():
    docker._backend = docker.Fake()
    for stack in docker.Fake.STACKS:
        (paths.APPS / stack).mkdir(parents=True, exist_ok=True)
        (paths.APPS / stack / "compose.yml").write_text("# fake\n")
    model._configs.clear()


def test_routes_from_caddyfile(tmp_path):
    caddyfile = tmp_path / "Caddyfile"
    caddyfile.write_text(
        "(proxy) {\n\treverse_proxy host.docker.internal:{args[0]}\n}\n"
        "@jellyfin host jellyfin.example.com\nhandle @jellyfin {\n\timport proxy 8096\n}\n"
        "@paper host paper.example.com\nhandle @paper {\n\treverse_proxy localhost:8001\n}\n"
    )
    settings.save_section("caddy", {"file": str(caddyfile), "domain": "example.com"})
    assert model.routes() == {8096: "http://jellyfin.example.com", 8001: "http://paper.example.com"}
    jelly = next(s for s in model.view() if s["name"] == "jellyfin")
    assert jelly["links"][0]["url"] == "http://jellyfin.example.com"
    settings.save_section("caddy", {"file": ""})


def test_stack_view_groups_services_and_names_links():
    media = next(s for s in model.view() if s["name"] == "media-stack")
    assert [s["name"] for s in media["services"]] == ["gluetun", "qbittorrent", "prowlarr", "flaresolverr"]
    assert [link["label"] for link in media["links"]] == ["gluetun :8090", "gluetun :9696", "gluetun :8013"]
    settings.update(
        {"stacks": {"media-stack": {"links": {"8090": {"label": "qBittorrent"}, "8013": {"hidden": True}}}}}
    )
    media = next(s for s in model.view() if s["name"] == "media-stack")
    assert [link["label"] for link in media["links"]] == ["qBittorrent", "gluetun :9696"]
    settings.update({"stacks": {}})


def test_check_then_update_records_new_version():
    seen = []
    from homie import events

    events.on(lambda name, data: seen.append((name, data.get("stack"))))
    found = versions.check(["jellyfin"])
    assert found["jellyfin/jellyfin"]["update"] is True
    assert ("update.available", "jellyfin") in seen
    assert actions.act("update", "jellyfin", echo=None)
    assert ("update.done", "jellyfin") in seen
    jelly = next(s for s in model.view() if s["name"] == "jellyfin")
    assert jelly["services"][0]["version"] == "12.5" and not jelly["updates"]


def test_stop_is_remembered_and_unknown_targets_fail():
    assert actions.act("stop", "yamtrack/yamtrack", echo=None)
    yam = next(s for s in model.view() if s["name"] == "yamtrack")
    assert yam["services"][0]["stopped"] and yam["services"][0]["state"] == "exited"
    actions.act("start", "yamtrack/yamtrack", echo=None)
    with pytest.raises(ValueError, match="no stack"):
        actions.act("restart", "nope", echo=None)
    with pytest.raises(ValueError, match="no service"):
        actions.act("restart", "yamtrack/nope", echo=None)


def test_stacks_api(client):
    r = client.get("/api/stacks")
    assert r.status_code == 200 and {s["name"] for s in r.json()} >= {"media-stack", "jellyfin"}
    assert client.post("/api/stacks/jellyfin/do/explode").status_code == 400
    assert client.post("/api/stacks/nope/do/restart").status_code == 400


def test_new_stack_and_route(tmp_path):
    from homie.stacks import new

    caddyfile = tmp_path / "Caddyfile"
    caddyfile.write_text(
        "(proxy) {\n\treverse_proxy host.docker.internal:{args[0]}\n}\n(apps) {\n\t# homie: routes\n\thandle {\n\t}\n}\n"
    )
    settings.save_section("caddy", {"file": str(caddyfile), "domain": "box.dev"})
    said = []
    new.new_stack("whoami", 8099, said.append)
    assert (paths.APPS / "whoami" / "compose.yml").read_text().count('"8099:80"') == 1
    text = caddyfile.read_text()
    assert "\t@whoami host whoami.box.dev\n\thandle @whoami {\n\t\timport proxy 8099\n\t}\n\t# homie: routes" in text
    new.add_route("whoami", 8099, said.append)  # again: no second block
    assert caddyfile.read_text() == text and any("already" in s for s in said)
    with pytest.raises(ValueError, match="exists"):
        new.new_stack("whoami", 8099, said.append)
    settings.save_section("caddy", {"file": ""})


def test_icons_only_when_they_exist():
    from homie.core import db, icons

    db.put("icons", {"at": __import__("time").time(), "names": ["jellyfin", "paperless-ngx"]})
    assert icons.resolve("", "jellyfin") == "jellyfin"
    assert icons.resolve("", "media-stack") == ""
    assert icons.resolve("tree", "xmas-mapper") == ""  # a name dashboard-icons doesn't have
    assert icons.resolve("lucide:tree", "x") == "lucide:tree"
    assert icons.resolve("/icons/bob.png", "x") == "/icons/bob.png"


def test_version_from_label_or_the_images_env():
    from homie.core.docker import image_version

    assert image_version("ghcr.io/x/app:latest", {"Labels": {"org.opencontainers.image.version": "3.6.1"}}) == "3.6.1"
    pg = {"Env": ["GOSU_VERSION=1.20", "PG_MAJOR=18", "PG_VERSION=18.7-1.pgdg13+5"]}
    assert image_version("docker.io/library/postgres:18", pg) == "18.7"
    assert image_version("valkey/valkey:9-alpine", {"Env": ["VALKEY_VERSION=9.2.1"]}) == "9.2.1"
    assert image_version("postgres:18", {"Env": ["GOSU_VERSION=1.20"]}) is None


def test_updates_are_one_event_per_stack_and_say_what_changes():
    from homie import events

    seen = []
    events.on(lambda name, data: name == "update.available" and seen.append(data))
    versions.check(["paperless-ngx"])
    event = next(d for d in seen if d["stack"] == "paperless-ngx")
    assert event["changes"] == "webserver 3.5.1 → 3.6.1"
    assert versions.change("db", {"version": "18.7", "latest": None, "image": "docker.io/library/postgres:18"}) == (
        "db: new build of postgres:18 (18.7)"
    )
