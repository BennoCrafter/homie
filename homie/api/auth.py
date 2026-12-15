"""One password for the portal. A salted PBKDF2 hash in secrets.json; sessions in SQLite, keyed by the SHA-256 of
their token (a leaked database can't be replayed as a cookie). The token is an HttpOnly, SameSite=Strict cookie."""

import hashlib
import hmac
import secrets
import threading
import time

from homie.core import db, settings

COOKIE = "homie_session"
SESSION_DAYS = 30
ITERATIONS = 600_000  # PBKDF2-SHA256, OWASP's 2023 recommendation
MIN_LENGTH = 8
MAX_FAILURES = 5  # failed logins per client before it has to wait LOCKOUT_S
LOCKOUT_S = 300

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


def _stored() -> dict | None:
    return settings.secrets().get("auth", {}).get("password")


def password_set() -> bool:
    return _stored() is not None


def _key(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _new_session() -> str:
    token = secrets.token_urlsafe(32)
    db.run("INSERT INTO sessions (key, until) VALUES (?, ?)", _key(token), time.time() + SESSION_DAYS * 86400)
    return token


def set_password(password: str) -> str | None:
    """First visit only: store the password and return a session token; None if one is set already."""
    if len(password) < MIN_LENGTH:
        raise ValueError(f"At least {MIN_LENGTH} characters")
    with _lock:
        if password_set():
            return None
        settings.put_secret("auth", {"password": hash_password(password)})
        return _new_session()


def login(password: str, client: str) -> str | None:
    """A session token for the right password, None for a wrong one; raises PermissionError while locked out."""
    now = time.time()
    with _lock:
        recent = [at for at in _failures.get(client, []) if at > now - LOCKOUT_S]
        _failures[client] = recent
        if len(recent) >= MAX_FAILURES:
            raise PermissionError("Too many tries, wait a few minutes")
        stored = _stored()
        if not stored or not check_password(stored, password):
            recent.append(now)
            return None
        _failures.pop(client, None)
    return _new_session()


def logout(token: str) -> None:
    db.run("DELETE FROM sessions WHERE key = ?", _key(token))


def valid(token: str | None) -> bool:
    if not token:
        return False
    r = db.rows("SELECT until FROM sessions WHERE key = ?", _key(token))
    return bool(r) and r[0]["until"] > time.time()
