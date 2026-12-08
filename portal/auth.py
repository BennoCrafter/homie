"""The admin password: one password for /admin, the chat and every POST to /api/.

DATA_DIR/auth.json holds a salted PBKDF2 hash of the password and the open sessions, keyed by
the SHA-256 of their token (so a leaked auth.json can't be replayed as a cookie). A session is a
random token in an HttpOnly, SameSite=Strict cookie, valid SESSION_DAYS; being in the file, it
survives a restart of the portal. Standard library only.
"""
import hashlib
import hmac
import json
import os
import secrets
import threading
import time

COOKIE = "homie_session"
SESSION_DAYS = 30
ITERATIONS = 600_000  # PBKDF2-SHA256, OWASP's 2023 recommendation
MIN_LENGTH = 8
# Failed logins per client before it has to wait LOCKOUT_S
MAX_FAILURES = 5
LOCKOUT_S = 300

_lock = threading.Lock()
_failures = {}  # client address -> [times of recent failed logins]


def hash_password(password, salt=None):
    salt = salt or secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, ITERATIONS)
    return {"salt": salt.hex(), "hash": digest.hex(), "iterations": ITERATIONS}


def check_password(stored, password):
    salt = bytes.fromhex(stored["salt"])
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, stored.get("iterations", ITERATIONS))
    return hmac.compare_digest(digest.hex(), stored["hash"])


def _read(path):
    try:
        with open(path, encoding="utf-8") as file:
            return json.load(file)
    except (OSError, ValueError):
        return {}


def _write(path, value):
    tmp = f"{path}.tmp"
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as file:
        json.dump(value, file, indent=2)
    os.replace(tmp, path)


def password_set(path):
    return "password" in _read(path)


def _token_key(token):
    return hashlib.sha256(token.encode()).hexdigest()


def _new_session(auth):
    token = secrets.token_urlsafe(32)
    now = time.time()
    # Expired sessions are dropped whenever a new one is made
    sessions = {key: until for key, until in auth.get("sessions", {}).items() if until > now}
    sessions[_token_key(token)] = now + SESSION_DAYS * 86400
    auth["sessions"] = sessions
    return token


def set_password(path, password):
    """First visit only: store the password and return a session token; None if one is set already."""
    with _lock:
        auth = _read(path)
        if "password" in auth:
            return None
        auth["password"] = hash_password(password)
        token = _new_session(auth)
        _write(path, auth)
        return token


def login(path, password, client):
    """A session token for the right password; None for a wrong one; "wait" while the client is locked out."""
    now = time.time()
    with _lock:
        recent = [at for at in _failures.get(client, []) if at > now - LOCKOUT_S]
        _failures[client] = recent
        if len(recent) >= MAX_FAILURES:
            return "wait"
        auth = _read(path)
        if "password" not in auth or not check_password(auth["password"], password):
            recent.append(now)
            return None
        _failures.pop(client, None)
        token = _new_session(auth)
        _write(path, auth)
        return token


def logout(path, token):
    with _lock:
        auth = _read(path)
        if auth.get("sessions", {}).pop(_token_key(token or ""), None) is not None:
            _write(path, auth)


def valid(path, token):
    if not token:
        return False
    until = _read(path).get("sessions", {}).get(_token_key(token))
    return bool(until) and until > time.time()


def cookie_token(header):
    """The session token from a Cookie header, or ""."""
    for part in (header or "").split(";"):
        name, _, value = part.strip().partition("=")
        if name == COOKIE:
            return value
    return ""


def set_cookie(token):
    """Set-Cookie value; no Secure flag, the portal is plain http on the LAN."""
    age = SESSION_DAYS * 86400 if token else 0
    return f"{COOKIE}={token}; Path=/; Max-Age={age}; HttpOnly; SameSite=Strict"
