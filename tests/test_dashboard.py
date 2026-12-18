import pytest

from homie.core import dashboard, db, paths
from homie.stacks import versions


def test_old_layout_becomes_groups_of_cards():
    old = {
        "layout": {"order": ["jellyfin", "link:Router", "paperless"], "hidden": ["stash"], "groups": ["Media"]},
        "stacks": {"jellyfin": {"group": "Media"}, "stash": {}, "pigeon": {"dashboard": False}},
        "links": [{"name": "Router", "url": "http://192.168.178.1", "group": "Media"}],
    }
    new = dashboard.migrate(old)
    groups = {g["name"]: [(c["kind"], c["ref"] or c["name"]) for c in g["cards"]] for g in new["groups"]}
    assert groups == {"": [("stack", "paperless")], "Media": [("stack", "jellyfin"), ("link", "Router")]}
    assert new["removed"] == ["pigeon", "stash"]


def test_layout_check():
    good = {
        "groups": [{"id": "g", "name": "", "cards": [dashboard.card("widget", "stack:jellyfin", "large")]}],
        "removed": [],
        "style": "cards",
    }
    assert dashboard.check(good)["style"] == "cards"
    for bad, why in (
        (dashboard.card("link"), "URL"),
        (dashboard.card("stack", "x", "huge"), "size"),
        (dashboard.card("widget", "weather"), "widget"),
    ):
        with pytest.raises(ValueError, match=why):
            dashboard.check({"groups": [{"id": "g", "name": "", "cards": [bad]}], "removed": [], "style": "apps"})
    with pytest.raises(ValueError, match="style"):
        dashboard.check(good | {"style": "bubbles"})


def test_layout_saves_through_the_api(client):
    layout = {"groups": [{"id": "g", "name": "Apps", "cards": [dashboard.card("link", url="http://x", name="X")]}]}
    assert client.put("/api/settings/layout", json=layout).status_code == 200
    got = client.get("/api/dashboard").json()["layout"]
    assert got["groups"][0]["name"] == "Apps" and got["groups"][0]["cards"][0]["url"] == "http://x"


def test_homie_update_shows_only_for_a_newer_release(monkeypatch):
    monkeypatch.setattr(paths, "VERSION", "1.4.0")
    db.put("homie", {"latest": "1.4.1", "notes": [{"title": "v1.4.1"}]})
    assert versions.homie_info() | {"notes": []} == {"version": "1.4.0", "latest": "1.4.1", "update": True, "notes": []}
    db.put("homie", {"latest": "1.3.0"})
    assert versions.homie_info()["update"] is False
    monkeypatch.setattr(paths, "VERSION", "dev")
    db.put("homie", {"latest": "1.4.1"})
    assert versions.homie_info()["update"] is False
