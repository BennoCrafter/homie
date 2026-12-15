"""The chat: Claude Code (Agent SDK) running in ~/srv, one live session per conversation.

Entries (SQLite chat_messages, and live on "chat:<id>"):
  {kind: "user", text, context: [label]}     {kind: "assistant", text}
  {kind: "tool", id, name, input}            {kind: "tool_result", id, text, error}
  {kind: "error", text}                      {kind: "done", cost}   (end of a turn)
While Claude writes, "chat:<id>" also carries {kind: "delta", text}. Stop interrupts the turn; a tool call running longer
than Settings → Chat → timeout is interrupted the same way.
"""

import asyncio
import json
import secrets
import shutil
import time
from typing import Any

from homie import live
from homie.core import db, paths, settings

SYSTEM = (
    "You are homie's assistant inside the portal of the home server {name}, a Mac running Docker Compose stacks with "
    "homie. You work in ~/srv: apps/<stack>/compose.yml, automations/<name>.py, settings.json (secrets.json holds "
    "secrets: never print them). Use the homie tools to look at stacks, logs, health, runs and automations before "
    "guessing. Ask before stopping, updating or deleting anything. To write a custom automation, follow the "
    "write-automation skill: write the file, then try it with try_automation_code (dry run first) and show the result. "
    "Answer briefly; the user reads on a phone as often as on a desktop."
)
IDLE_S = 15 * 60  # a chat nobody wrote to for this long gives its Claude process back


def _entry(chat_id: str, entry: dict) -> None:
    n = db.run("INSERT INTO chat_messages (chat, entry) VALUES (?, ?)", chat_id, json.dumps(entry))
    db.run("UPDATE chats SET updated = ? WHERE id = ?", time.time(), chat_id)
    live.publish(f"chat:{chat_id}", entry | {"n": n})  # n: the browser gets an entry by HTTP and live, keeps it once


def chats() -> list[dict]:
    return db.rows("SELECT id, title, updated FROM chats ORDER BY updated DESC LIMIT 100")


def history(chat_id: str) -> list[dict]:
    rows = db.rows("SELECT id, entry FROM chat_messages WHERE chat = ? ORDER BY id", chat_id)
    return [json.loads(r["entry"]) | {"n": r["id"]} for r in rows]


def new_chat(title: str) -> str:
    chat_id = secrets.token_hex(6)
    db.run("INSERT INTO chats (id, title, updated) VALUES (?, ?, ?)", chat_id, title[:80], time.time())
    return chat_id


def delete_chat(chat_id: str) -> None:
    db.run("DELETE FROM chat_messages WHERE chat = ?", chat_id)
    db.run("DELETE FROM chats WHERE id = ?", chat_id)


def make_client(chat_id: str, resume: str | None):
    """A connected-to-be Claude Code session for one chat (tests replace this)."""
    from claude_agent_sdk import ClaudeAgentOptions, ClaudeSDKClient

    from homie.chat import tools

    cfg = settings.section("chat")
    options = ClaudeAgentOptions(
        cwd=str(paths.SRV),
        model=cfg["model"],
        resume=resume,
        permission_mode="bypassPermissions",
        include_partial_messages=True,
        system_prompt={
            "type": "preset",
            "preset": "claude_code",
            "append": SYSTEM.format(name=settings.section("server")["name"]),
        },
        mcp_servers={"homie": tools.server()},
        allowed_tools=tools.ALLOWED,
        setting_sources=["project"],  # ~/srv/.claude: the homie skills
        cli_path=shutil.which("claude"),  # this Mac's Claude Code login; None: the SDK's bundled one
    )
    return ClaudeSDKClient(options)


class Chat:
    def __init__(self, chat_id: str) -> None:
        self.id = chat_id
        self.client: Any = None
        self.task: asyncio.Task | None = None
        self.tool_started: float | None = None
        self.last_used = time.time()

    @property
    def busy(self) -> bool:
        return self.task is not None and not self.task.done()

    async def ensure(self) -> None:
        if self.client is None:
            rows = db.rows("SELECT session FROM chats WHERE id = ?", self.id)
            self.client = make_client(self.id, rows[0]["session"] if rows else None)
            await self.client.connect()

    async def send(self, text: str) -> None:
        self.last_used = time.time()
        await self.ensure()
        await self.client.query(text)
        watchdog = asyncio.create_task(self._watch_tools())
        try:
            await self._receive()
        except Exception as error:  # the Claude process died: say so and start a fresh one next time
            _entry(self.id, {"kind": "error", "text": f"{type(error).__name__}: {error}"})
            await self.close()
        finally:
            watchdog.cancel()
            self.tool_started = None
            live.publish(f"chat:{self.id}", {"kind": "idle"})

    async def _receive(self) -> None:
        from claude_agent_sdk import (
            AssistantMessage,
            ResultMessage,
            StreamEvent,
            TextBlock,
            ToolResultBlock,
            ToolUseBlock,
            UserMessage,
        )

        async for msg in self.client.receive_response():
            if isinstance(msg, StreamEvent):
                delta = msg.event.get("delta", {}) if msg.event.get("type") == "content_block_delta" else {}
                if delta.get("type") == "text_delta" and not msg.parent_tool_use_id:
                    live.publish(f"chat:{self.id}", {"kind": "delta", "text": delta["text"]})
            elif isinstance(msg, AssistantMessage) and not msg.parent_tool_use_id:
                for block in msg.content:
                    if isinstance(block, TextBlock) and block.text.strip():
                        _entry(self.id, {"kind": "assistant", "text": block.text})
                    elif isinstance(block, ToolUseBlock):
                        self.tool_started = time.time()
                        _entry(
                            self.id,
                            {
                                "kind": "tool",
                                "id": block.id,
                                "name": block.name.removeprefix("mcp__homie__"),
                                "input": block.input,
                            },
                        )
                if msg.error:
                    _entry(self.id, {"kind": "error", "text": str(msg.error)})
            elif isinstance(msg, UserMessage) and not msg.parent_tool_use_id and isinstance(msg.content, list):
                for block in msg.content:
                    if isinstance(block, ToolResultBlock):
                        self.tool_started = None
                        text = (
                            block.content
                            if isinstance(block.content, str)
                            else "\n".join(c.get("text", "") for c in block.content or [] if isinstance(c, dict))
                        )
                        _entry(
                            self.id,
                            {
                                "kind": "tool_result",
                                "id": block.tool_use_id,
                                "text": text[-4000:],
                                "error": bool(block.is_error),
                            },
                        )
            elif isinstance(msg, ResultMessage):
                db.run("UPDATE chats SET session = ? WHERE id = ?", msg.session_id, self.id)
                _entry(self.id, {"kind": "done", "cost": msg.total_cost_usd, "stopped": msg.subtype != "success"})

    async def _watch_tools(self) -> None:
        limit = settings.section("chat")["timeout_s"]
        while True:
            await asyncio.sleep(2)
            if self.tool_started and time.time() - self.tool_started > limit:
                self.tool_started = None
                _entry(self.id, {"kind": "error", "text": f"A tool ran longer than {limit} s: stopped it."})
                await self.client.interrupt()

    async def stop(self) -> None:
        if self.client is not None and self.busy:
            await self.client.interrupt()

    async def close(self) -> None:
        client, self.client = self.client, None
        if client is not None:
            try:
                await client.disconnect()
            except Exception:
                pass


_open: dict[str, Chat] = {}


def context_text(items: list[dict]) -> str:
    """What the page attached (a stack, a run), as text Claude reads before the message."""
    from homie.stacks import model

    parts = []
    for item in items:
        if item.get("kind") == "stack":
            s = next((x for x in model.view() if x["name"] == item.get("id")), None)
            if s:
                parts.append(
                    f"Stack {s['name']}: "
                    + json.dumps({k: s[k] for k in ("running", "updates", "services", "links")}, default=str)
                )
        elif item.get("kind") == "run":
            r = db.rows("SELECT kind, target, state, summary, output FROM runs WHERE id = ?", int(item.get("id") or 0))
            if r:
                parts.append(
                    f"Run {item['id']} ({r[0]['kind']} {r[0]['target']}, {r[0]['state']}: {r[0]['summary']}), output:\n{r[0]['output'][-6000:]}"
                )
        elif item.get("kind") == "page":
            parts.append(f"The user is looking at the page {item.get('label', '')!r} ({item.get('id')}).")
    return "\n\n".join(parts)


async def send(chat_id: str, text: str, context: list[dict]) -> None:
    chat = _open.setdefault(chat_id, Chat(chat_id))
    if chat.busy:
        raise ValueError("Claude is still answering; stop it first")
    _entry(chat_id, {"kind": "user", "text": text, "context": [c.get("label", "") for c in context]})
    extra = context_text(context)
    prompt = f"<context>\n{extra}\n</context>\n\n{text}" if extra else text
    chat.task = asyncio.create_task(chat.send(prompt))


async def stop(chat_id: str) -> bool:
    chat = _open.get(chat_id)
    if not chat or not chat.busy:
        return False
    await chat.stop()
    return True


def busy(chat_id: str) -> bool:
    return chat_id in _open and _open[chat_id].busy


async def reap() -> None:
    """Close the Claude processes of chats idle for a while."""
    while True:
        await asyncio.sleep(60)
        for chat in list(_open.values()):
            if not chat.busy and time.time() - chat.last_used > IDLE_S:
                await chat.close()
                _open.pop(chat.id, None)


def install_skills() -> None:
    """Put homie's skills where Claude Code finds them for ~/srv: ~/srv/.claude/skills (kept up to date)."""
    source = paths.PACKAGE / "skills"
    if source.is_dir():
        shutil.copytree(source, paths.SRV / ".claude" / "skills", dirs_exist_ok=True)
