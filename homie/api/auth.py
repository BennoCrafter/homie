"""Users and sessions. Three levels: a guest (no login) sees the dashboard and gets the read-only chat; a user also sees
stacks, logs, runs and stats; an admin can change things. Accounts are in secrets.json ("users": {name: {password,
role}}, the password a salted PBKDF2 hash); sessions in SQLite, keyed by the SHA-256 of their token (a leaked
database can't be replayed as a cookie). The token is an HttpOnly, SameSite=Strict cookie."""

import hashlib
import hmac
import re
import secrets
import threading
import time

from homie.core import db, settings

COOKIE = "homie_session"
GUEST_COOKIE = "homie_guest"  # an id for a guest's chats, nothing else
SESSION_DAYS = 30
ITERATIONS = 600_000  # PBKDF2-SHA256, OWASP's 2023 recommendation
MIN_LENGTH = 8
MAX_FAILURES = 5  # failed logins per client before it has to wait LOCKOUT_S
LOCKOUT_S = 300
ROLES = ("guest", "user", "admin")
NAME = re.compile(r"^[a-z0-9][a-z0-9._-]{0,31}$")

_lock = threading.Lock()
_failures: dict[str, list[float]] = {}


def hash_password(password: str, salt: bytes | None = None) -> dict:
    salt = salt or secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, ITERATIONS)
    return {"salt": salt.hex(), "hash": digest.hex(), "iterations": ITERATIONS}


def check_password(stored: dict, password: str) -> bool:
    digest = hashlib.pbkdf2_hmac(
        "sha256", password.encode(), bytes.fromhex(stored["salt"]), stored.get("iterations", ITERATIONS)
    )
    return hmac.compare_digest(digest.hex(), stored["hash"])


def users() -> dict[str, dict]:
    """{name: {password, role}}. The single password of homie 1.0.0 becomes the admin "benno" (one-time move)."""
    stored = settings.secrets()
    if "users" not in stored and stored.get("auth", {}).get("password"):
        with _lock:
            settings.put_secret("users", {"benno": {"password": stored["auth"]["password"], "role": "admin"}})
            settings.forget("auth")
            db.run("UPDATE sessions SET user = 'benno' WHERE user IS NULL")
    return settings.secrets().get("users", {})


def any_admin() -> bool:
    return any(u["role"] == "admin" for u in users().values())


def save_user(name: str, role: str, password: str = "") -> None:
    """Add a user or change one; an empty password keeps the old one."""
    name = name.strip().lower()
    if not NAME.match(name):
        raise ValueError("Names are lowercase letters, digits, . _ and -")
    if role not in ("user", "admin"):
        raise ValueError("Role is user or admin")
    with _lock:
        all_ = users()
        if password and len(password) < MIN_LENGTH:
            raise ValueError(f"Passwords have at least {MIN_LENGTH} characters")
        if name not in all_ and not password:
            raise ValueError("A new user needs a password")
        if (
            all_.get(name, {}).get("role") == "admin"
            and role != "admin"
            and sum(u["role"] == "admin" for u in all_.values()) == 1
        ):
            raise ValueError("Keep at least one admin")
        entry = {"password": hash_password(password) if password else all_[name]["password"], "role": role}
        settings.put_secret("users", all_ | {name: entry})
    if password:
        db.run("DELETE FROM sessions WHERE user = ?", name)  # a new password logs out the old sessions


def delete_user(name: str) -> None:
    with _lock:
        all_ = users()
        if all_.get(name, {}).get("role") == "admin" and sum(u["role"] == "admin" for u in all_.values()) == 1:
            raise ValueError("Keep at least one admin")
        settings.put_secret("users", {k: v for k, v in all_.items() if k != name})
    db.run("DELETE FROM sessions WHERE user = ?", name)


def _key(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _new_session(name: str) -> str:
    token = secrets.token_urlsafe(32)
    db.run(
        "INSERT INTO sessions (key, until, user) VALUES (?, ?, ?)",
        _key(token),
        time.time() + SESSION_DAYS * 86400,
        name,
    )
    return token


def setup(name: str, password: str) -> str | None:
    """First visit only: make the first admin and return a session token; None if there is one already."""
    with _lock:
        if any_admin():
            return None
    save_user(name, "admin", password)
    return _new_session(name.strip().lower())


def login(name: str, password: str, client: str) -> str | None:
    """A session token for the right name and password, None otherwise; raises PermissionError while locked out."""
    now = time.time()
    name = name.strip().lower()
    with _lock:
        recent = [at for at in _failures.get(client, []) if at > now - LOCKOUT_S]
        _failures[client] = recent
        if len(recent) >= MAX_FAILURES:
            raise PermissionError("Too many tries, wait a few minutes")
    user = users().get(name)
    if not user or not check_password(user["password"], password):
        with _lock:
            _failures[client].append(now)
        return None
    with _lock:
        _failures.pop(client, None)
    return _new_session(name)


def logout(token: str) -> None:
    db.run("DELETE FROM sessions WHERE key = ?", _key(token))


def who(token: str | None) -> tuple[str, str]:
    """(name, role) of a session; ("", "guest") without a valid one."""
    if token:
        r = db.rows("SELECT until, user FROM sessions WHERE key = ?", _key(token))
        if r and r[0]["until"] > time.time() and (user := users().get(r[0]["user"] or "")):
            return r[0]["user"], user["role"]
    return "", "guest"


def at_least(role: str, needed: str) -> bool:
    return ROLES.index(role) >= ROLES.index(needed)
