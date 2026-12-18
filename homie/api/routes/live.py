from fastapi import APIRouter, Request
from fastapi.responses import StreamingResponse

from homie import live
from homie.api import auth
from homie.chat import session

router = APIRouter(tags=["live"])
GUEST_TOPICS = ("stacks", "host", "homie", "runs_brief", "checking")  # what the dashboard and its widgets need


@router.get("/live")
def stream(request: Request) -> StreamingResponse:
    """Server-sent events: {topic, data} for every topic on connect, then every change. A chat's stream goes only to
    whoever owns the chat; guests get only what the dashboard shows."""
    owner, role = request.state.owner, request.state.role

    def allowed(topic: str) -> bool:
        if topic.startswith("chat:"):
            return session.owner_of(topic[5:]) == owner
        return auth.at_least(role, "user") or topic in GUEST_TOPICS

    return StreamingResponse(
        live.subscribe(allowed),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
