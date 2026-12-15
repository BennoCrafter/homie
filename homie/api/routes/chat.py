from typing import Any

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from homie.chat import session

router = APIRouter(prefix="/chats", tags=["chat"])


class ChatInfo(BaseModel):
    id: str
    title: str
    updated: float


class ContextItem(BaseModel):
    kind: str  # stack, run, page
    id: str
    label: str


class Message(BaseModel):
    text: str
    context: list[ContextItem] = []


class ChatView(BaseModel):
    id: str
    busy: bool
    entries: list[dict[str, Any]]  # see homie/chat/session.py


@router.get("")
def chats() -> list[ChatInfo]:
    return [ChatInfo(**c) for c in session.chats()]


@router.post("")
async def create(body: Message) -> ChatView:
    """A new chat, starting with this message."""
    chat_id = session.new_chat(body.text.strip().splitlines()[0] if body.text.strip() else "New chat")
    await session.send(chat_id, body.text, [c.model_dump() for c in body.context])
    return get(chat_id)


@router.get("/{chat_id}")
def get(chat_id: str) -> ChatView:
    return ChatView(id=chat_id, busy=session.busy(chat_id), entries=session.history(chat_id))


@router.post("/{chat_id}/messages")
async def send(chat_id: str, body: Message) -> ChatView:
    if not body.text.strip():
        raise HTTPException(400, "Write something first")
    await session.send(chat_id, body.text, [c.model_dump() for c in body.context])
    return get(chat_id)


@router.post("/{chat_id}/stop")
async def stop(chat_id: str) -> dict[str, bool]:
    return {"stopping": await session.stop(chat_id)}


@router.delete("/{chat_id}")
def delete(chat_id: str) -> list[ChatInfo]:
    if session.busy(chat_id):
        raise HTTPException(409, "Stop it first")
    session.delete_chat(chat_id)
    return chats()
