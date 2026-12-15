from typing import Any

from fastapi import APIRouter, HTTPException, Request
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


def mine(request: Request, chat_id: str) -> str:
    """Only the person who started a chat sees it (a guest is known by a cookie)."""
    if session.owner_of(chat_id) != request.state.owner:
        raise HTTPException(404, "No such chat")
    return chat_id


@router.get("")
def chats(request: Request) -> list[ChatInfo]:
    return [ChatInfo(**c) for c in session.chats(request.state.owner)]


@router.post("")
async def create(body: Message, request: Request) -> ChatView:
    """A new chat, starting with this message."""
    if not body.text.strip():
        raise HTTPException(400, "Write something first")
    chat_id = session.new_chat(body.text.strip().splitlines()[0], request.state.owner)
    await session.send(chat_id, body.text, [c.model_dump() for c in body.context], request.state.role == "admin")
    return get(chat_id, request)


@router.get("/{chat_id}")
def get(chat_id: str, request: Request) -> ChatView:
    mine(request, chat_id)
    return ChatView(id=chat_id, busy=session.busy(chat_id), entries=session.history(chat_id))


@router.post("/{chat_id}/messages")
async def send(chat_id: str, body: Message, request: Request) -> ChatView:
    mine(request, chat_id)
    if not body.text.strip():
        raise HTTPException(400, "Write something first")
    await session.send(chat_id, body.text, [c.model_dump() for c in body.context], request.state.role == "admin")
    return get(chat_id, request)


@router.post("/{chat_id}/stop")
async def stop(chat_id: str, request: Request) -> dict[str, bool]:
    return {"stopping": await session.stop(mine(request, chat_id))}


@router.delete("/{chat_id}")
def delete(chat_id: str, request: Request) -> list[ChatInfo]:
    if session.busy(mine(request, chat_id)):
        raise HTTPException(409, "Stop it first")
    session.delete_chat(chat_id)
    return chats(request)
