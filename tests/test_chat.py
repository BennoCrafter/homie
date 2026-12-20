import asyncio

from claude_agent_sdk import (
    AssistantMessage,
    ResultMessage,
    StreamEvent,
    TextBlock,
    ToolResultBlock,
    ToolUseBlock,
    UserMessage,
)

from homie import live
from homie.chat import session


class FakeClient:
    """Answers with a tool call, its result and text; with hang=True waits until interrupted; with wedged=True ignores
    the interrupt (like a Claude Code stuck on a macOS prompt) and only dies when disconnected."""

    def __init__(self, hang=False, wedged=False):
        self.hang = hang or wedged
        self.wedged = wedged
        self.interrupted = asyncio.Event()
        self.gone = asyncio.Event()
        self.prompts = []

    async def connect(self):
        pass

    async def query(self, prompt):
        self.prompts.append(prompt)

    async def interrupt(self):
        if self.wedged:
            await asyncio.Event().wait()
        self.interrupted.set()

    async def disconnect(self):
        self.gone.set()

    async def receive_response(self):
        yield StreamEvent(
            uuid="u",
            session_id="s1",
            event={"type": "content_block_delta", "delta": {"type": "text_delta", "text": "Look"}},
        )
        yield AssistantMessage(content=[ToolUseBlock(id="t1", name="mcp__homie__list_stacks", input={})], model="m")
        if self.wedged:
            await self.gone.wait()
            raise RuntimeError("Command failed with exit code -9")
        if self.hang:
            await self.interrupted.wait()
            yield ResultMessage(
                subtype="error_during_execution",
                duration_ms=1,
                duration_api_ms=1,
                is_error=True,
                num_turns=1,
                session_id="s1",
            )
            return
        yield UserMessage(content=[ToolResultBlock(tool_use_id="t1", content="[]")])
        yield AssistantMessage(content=[TextBlock(text="No stacks yet.")], model="m")
        yield ResultMessage(
            subtype="success",
            duration_ms=1,
            duration_api_ms=1,
            is_error=False,
            num_turns=1,
            session_id="s1",
            total_cost_usd=0.01,
        )


def test_a_turn_is_stored_and_streamed(monkeypatch):
    fake = FakeClient()
    monkeypatch.setattr(session, "make_client", lambda chat_id, resume, read_only=True: fake)
    seen = []
    monkeypatch.setattr(live, "publish", lambda topic, data: seen.append(data))

    async def go():
        chat_id = session.new_chat("hi", "admin")
        await session.send(chat_id, "what runs?", [{"kind": "page", "id": "/stacks", "label": "Stacks"}])
        await session._open[chat_id].task
        return chat_id

    chat_id = asyncio.run(go())
    kinds = [e["kind"] for e in session.history(chat_id)]
    assert kinds == ["user", "tool", "tool_result", "assistant", "done"]
    assert session.history(chat_id)[1]["name"] == "list_stacks"
    assert "<context>" in fake.prompts[0] and "/stacks" in fake.prompts[0]
    assert {"kind": "delta", "text": "Look"} in seen
    from homie.core import db

    assert db.rows("SELECT session FROM chats WHERE id = ?", chat_id)[0]["session"] == "s1"


def test_stop_interrupts_a_hanging_turn(monkeypatch):
    fake = FakeClient(hang=True)
    monkeypatch.setattr(session, "make_client", lambda chat_id, resume, read_only=True: fake)

    async def go():
        chat_id = session.new_chat("hang", "admin")
        await session.send(chat_id, "do it", [])
        await asyncio.sleep(0.05)
        assert session.busy(chat_id)
        assert await session.stop(chat_id)
        await asyncio.wait_for(session._open[chat_id].task, 2)
        return chat_id

    chat_id = asyncio.run(go())
    assert not session.busy(chat_id)
    assert session.history(chat_id)[-1] | {"n": 0} == {"kind": "done", "cost": None, "stopped": True, "n": 0}


def test_stop_ends_a_claude_that_ignores_the_interrupt(monkeypatch):
    fake = FakeClient(wedged=True)
    monkeypatch.setattr(session, "make_client", lambda chat_id, resume, read_only=True: fake)
    monkeypatch.setattr(session, "STOP_GRACE_S", 0.05)

    async def go():
        chat_id = session.new_chat("wedged", "admin")
        await session.send(chat_id, "ls /Volumes", [])
        await asyncio.sleep(0.05)
        assert await session.stop(chat_id)
        await asyncio.wait_for(asyncio.gather(session._open[chat_id].task, return_exceptions=True), 2)
        return chat_id

    chat_id = asyncio.run(go())
    assert fake.gone.is_set() and not session.busy(chat_id)
    errors = [e["text"] for e in session.history(chat_id) if e["kind"] == "error"]
    assert errors == ["Claude did not react to Stop: ended it. Your next message starts it again."]


def test_the_watchdog_ends_a_tool_that_runs_too_long(monkeypatch):
    fake = FakeClient(wedged=True)
    monkeypatch.setattr(session, "make_client", lambda chat_id, resume, read_only=True: fake)
    monkeypatch.setattr(session.settings, "section", lambda name: {"timeout_s": 0, "model": "opus", "name": "x"})
    monkeypatch.setattr(session.asyncio, "sleep", _fast_sleep)

    async def go():
        chat_id = session.new_chat("slow", "admin")
        await session.send(chat_id, "go", [])
        await asyncio.wait_for(asyncio.gather(session._open[chat_id].task, return_exceptions=True), 2)
        return chat_id

    chat_id = asyncio.run(go())
    assert fake.gone.is_set() and not session.busy(chat_id)
    assert session.history(chat_id)[-1]["text"].startswith("A tool ran longer than 0 s: ended Claude.")


_real_sleep = asyncio.sleep


async def _fast_sleep(s):
    await _real_sleep(min(s, 0.01))


def test_real_clients_build_for_both_modes():
    """make_client is replaced in the other tests; this one builds the real options (no Claude process starts)."""
    for read_only in (True, False):
        client = session.make_client("x", None, read_only)
        assert client.options.mcp_servers["homie"]
        assert ("Read" in client.options.allowed_tools) == read_only
        assert any("stack_action" in t for t in client.options.allowed_tools) != read_only


def test_a_failing_start_shows_as_an_error(monkeypatch):
    def broken(*args, **kwargs):
        raise RuntimeError("claude is missing")

    monkeypatch.setattr(session, "make_client", broken)

    async def go():
        chat_id = session.new_chat("broken", "admin")
        await session.send(chat_id, "hi", [], admin=True)
        await session._open[chat_id].task
        return chat_id

    chat_id = asyncio.run(go())
    assert (
        session.history(chat_id)[-1]["kind"] == "error" and "claude is missing" in session.history(chat_id)[-1]["text"]
    )


def test_list_stacks_is_compact():
    from homie.chat import tools

    out = asyncio.run(tools.list_stacks.handler({}))["content"][0]["text"]
    assert "notes" not in out and len(out) < 30_000


def test_a_slow_tool_comes_back_as_an_error():
    import time

    from homie.chat import tools

    out = asyncio.run(tools._call(time.sleep, 1, timeout=0.05))
    assert out["is_error"] and "Gave up waiting after 0 s" in out["content"][0]["text"]
