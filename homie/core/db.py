"""SQLite at ~/srv/data/homie/homie.db: history and state that isn't configuration.

sessions   portal logins (sha256 of the token → expiry)
runs       one per automation run or stack action: what, how it went, its output
stats      host samples, one per minute, kept 30 days (graphs)
chats      chat conversations; messages in chat_messages
kv         small state (last check per stack, watch state, …) as JSON
"""

import json
import sqlite3
import threading
import time
from typing import Any

from homie.core import paths

SCHEMA = """
CREATE TABLE IF NOT EXISTS sessions (key TEXT PRIMARY KEY, until REAL NOT NULL);
CREATE TABLE IF NOT EXISTS runs (
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL, target TEXT NOT NULL, source TEXT NOT NULL,
  state TEXT NOT NULL, started REAL NOT NULL, ended REAL, summary TEXT DEFAULT '', output TEXT DEFAULT ''
);
CREATE INDEX IF NOT EXISTS runs_target ON runs (kind, target, started);
CREATE TABLE IF NOT EXISTS stats (at INTEGER PRIMARY KEY, cpu REAL, memory REAL, disk REAL, rx REAL, tx REAL);
CREATE TABLE IF NOT EXISTS chats (id TEXT PRIMARY KEY, title TEXT, session TEXT, model TEXT, updated REAL);
CREATE TABLE IF NOT EXISTS chat_messages (id INTEGER PRIMARY KEY, chat TEXT NOT NULL, entry TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS chat_messages_chat ON chat_messages (chat, id);
CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
"""
# columns added after 1.0.0, for databases made before them
ADDED = ("ALTER TABLE sessions ADD COLUMN user TEXT", "ALTER TABLE chats ADD COLUMN owner TEXT")
OUTPUT_KEEP = 20_000  # characters of a run's output kept
RUNS_KEEP_DAYS = 90

_local = threading.local()
_init = threading.Lock()
_ready: set[str] = set()  # database files whose schema is in place


def conn() -> sqlite3.Connection:
    """One connection per thread; WAL lets the CLI write while homie serve reads."""
    c = getattr(_local, "conn", None)
    if c is None:
        paths.STATE.mkdir(parents=True, exist_ok=True)
        file = str(paths.STATE / "homie.db")
        c = sqlite3.connect(file, timeout=10, isolation_level=None, check_same_thread=False)
        c.row_factory = sqlite3.Row
        with _init:  # threads starting together would race on creating the schema
            if file not in _ready:
                c.execute("PRAGMA journal_mode=WAL")
                c.executescript(SCHEMA)
                for sql in ADDED:
                    try:
                        c.execute(sql)
                    except sqlite3.OperationalError:  # there already
                        pass
                _ready.add(file)
        _local.conn = c
    return c


def rows(sql: str, *args: Any) -> list[dict]:
    return [dict(r) for r in conn().execute(sql, args)]


def run(sql: str, *args: Any) -> int:
    """Execute; returns the new row's id for an INSERT."""
    return conn().execute(sql, args).lastrowid or 0


def get(key: str, default: Any = None) -> Any:
    r = conn().execute("SELECT value FROM kv WHERE key = ?", (key,)).fetchone()
    return json.loads(r[0]) if r else default


def put(key: str, value: Any) -> None:
    run(
        "INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        key,
        json.dumps(value),
    )


def start_run(kind: str, target: str, source: str) -> int:
    return run(
        "INSERT INTO runs (kind, target, source, state, started) VALUES (?, ?, ?, 'running', ?)",
        kind,
        target,
        source,
        time.time(),
    )


def end_run(run_id: int, state: str, summary: str = "", output: str = "") -> None:
    run(
        "UPDATE runs SET state = ?, ended = ?, summary = ?, output = ? WHERE id = ?",
        state,
        time.time(),
        summary[:500],
        output[-OUTPUT_KEEP:],
        run_id,
    )


def prune() -> None:
    now = time.time()
    run("DELETE FROM runs WHERE started < ?", now - RUNS_KEEP_DAYS * 86400)
    run("DELETE FROM stats WHERE at < ?", now - 30 * 86400)
    run("DELETE FROM sessions WHERE until < ?", now)
