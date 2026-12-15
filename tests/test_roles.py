from fastapi.testclient import TestClient

from homie.api import auth
from homie.api.app import create_app
from homie.chat import session
from homie.core import paths, settings


def as_user(client) -> TestClient:
    client.put("/api/users", json={"name": "kim", "role": "user", "password": "kims password"})
    kim = TestClient(create_app())
    assert kim.post("/api/auth/login", json={"name": "kim", "password": "kims password"}).json()["role"] == "user"
    return kim


def test_guests_see_the_dashboard_only(client):
    guest = TestClient(create_app())
    assert guest.get("/api/auth").json()["role"] == "guest"
    assert guest.get("/api/dashboard").status_code == 200
    assert guest.get("/api/stacks").status_code == 200
    assert guest.get("/api/host/checks").status_code == 401
    assert guest.get("/api/settings").status_code == 401


def test_users_read_admins_change(client):
    kim = as_user(client)
    assert kim.get("/api/host/checks").status_code == 200
    assert kim.put("/api/settings/sections/health", json={"disk_percent": 50}).status_code == 403
    assert kim.post("/api/stacks/check").status_code == 403
    assert kim.get("/api/users").status_code == 403
    assert client.put("/api/settings/sections/health", json={"disk_percent": 50}).status_code == 200


def test_last_admin_stays_and_password_rules(client):
    import pytest

    with pytest.raises(ValueError, match="admin"):
        auth.delete_user("admin")
    with pytest.raises(ValueError, match="8"):
        auth.save_user("short", "user", "abc")


def test_old_single_password_becomes_admin_benno():
    users = settings.secrets().get("users", {})
    settings.forget("users")
    settings.put_secret("auth", {"password": auth.hash_password("old password")})
    try:
        assert auth.users()["benno"]["role"] == "admin"
        assert "auth" not in settings.secrets()
    finally:
        settings.put_secret("users", users | auth.users())


def test_chats_are_private(client, monkeypatch):
    async def quiet(*args, **kwargs):
        return None

    monkeypatch.setattr(session, "send", quiet)
    chat_id = client.post("/api/chats", json={"text": "hi"}).json()["id"]
    guest = TestClient(create_app())
    assert guest.get(f"/api/chats/{chat_id}").status_code == 404
    assert all(c["id"] != chat_id for c in guest.get("/api/chats").json())
    assert client.get(f"/api/chats/{chat_id}").status_code == 200


def test_read_only_chat_can_not_read_secrets():
    assert session.readable(str(paths.APPS / "jellyfin" / "compose.yml"))
    assert not session.readable(str(paths.SECRETS))
    assert not session.readable(str(paths.APPS / "jellyfin" / ".env"))
    assert not session.readable(str(paths.STATE / "homie.db"))
    assert not session.readable("/Users/someone/.ssh/id_ed25519")
    assert not session.readable(str(paths.APPS / ".." / "secrets.json"))
