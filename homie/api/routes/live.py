from fastapi import APIRouter
from fastapi.responses import StreamingResponse

from homie import live

router = APIRouter(tags=["live"])


@router.get("/live")
def stream() -> StreamingResponse:
    """Server-sent events: {topic, data} for every topic on connect, then every change."""
    return StreamingResponse(
        live.subscribe(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
