"""The FastAPI app: /api/* plus the built UI. Who may call what is decided in one place, `needed()` below."""

import asyncio
import secrets
import threading
import time
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, JSONResponse

from homie.api import auth
from homie.api.routes import auth as auth_routes
from homie.api.routes import automations as automation_routes
from homie.api.routes import chat as chat_routes
from homie.api.routes import host as host_routes
from homie.api.routes import live as live_routes
from homie.api.routes import settings as settings_routes
from homie.api.routes import stacks as stacks_routes
from homie.api.routes import users as users_routes
from homie.chat import session
from homie.core import paths

GUEST = ("/api/auth", "/api/hooks/", "/api/health", "/api/dashboard", "/api/chats", "/api/live")


def needed(method: str, path: str) -> str:
    """The least role a request needs: guests the dashboard and the (read-only) chat, users every other read, admins
    every change and the user list."""
    if path.startswith(GUEST) or (path == "/api/stacks" and method == "GET"):
        return "guest"
    if path.startswith("/api/users"):
        return "admin"
    return "user" if method in ("GET", "HEAD") else "admin"


def create_app(workers: list | None = None) -> FastAPI:
    """`workers`: functions taking a stop Event, each run in its own thread while the app runs."""

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        stop = threading.Event()
        threads = [threading.Thread(target=w, args=(stop,), daemon=True, name=w.__name__) for w in workers or []]
        for t in threads:
            t.start()
        reaper = asyncio.create_task(session.reap()) if workers else None
        yield
        stop.set()
        if reaper:
            reaper.cancel()

    app = FastAPI(title="homie", version=paths.VERSION, lifespan=lifespan)

    @app.middleware("http")
    async def permissions(request: Request, call_next):
        path = request.url.path
        name, role = auth.who(request.cookies.get(auth.COOKIE))
        guest_id = request.cookies.get(auth.GUEST_COOKIE) or secrets.token_hex(8)
        request.state.user, request.state.role = name, role
        request.state.owner = name or f"guest:{guest_id}"  # whose chats these are
        if path.startswith("/api/") and not auth.at_least(role, needed(request.method, path)):
            return JSONResponse(
                {"detail": "Log in first" if role == "guest" else "Only an admin can do that"},
                status_code=401 if role == "guest" else 403,
            )
        response = await call_next(request)
        if not name and not request.cookies.get(auth.GUEST_COOKIE):
            response.set_cookie(auth.GUEST_COOKIE, guest_id, max_age=365 * 86400, httponly=True, samesite="strict")
        return response

    @app.exception_handler(ValueError)
    async def bad_input(_: Request, error: ValueError):
        return JSONResponse({"detail": str(error)}, status_code=400)

    cached: dict = {}

    @app.get("/api/health")
    def health() -> dict:
        """No login: the version and the health checks (the docs site's start page shows them). Checked once a minute."""
        if time.time() - cached.get("checkedAt", 0) > 60:
            from homie.host import health as h

            cached.update(checkedAt=int(time.time()), checks=h.checks())
        return {"ok": True, "version": paths.VERSION, **cached}

    app.include_router(settings_routes.dashboard_router, prefix="/api")
    for module in (
        auth_routes,
        settings_routes,
        stacks_routes,
        automation_routes,
        host_routes,
        chat_routes,
        users_routes,
        live_routes,
    ):
        app.include_router(module.router, prefix="/api")

    @app.get("/icons/{name}", include_in_schema=False)
    def icon(name: str):
        """Icons uploaded to the portal (and the logo), in ~/srv/data/homie/icons."""
        folder = (paths.STATE / "icons").resolve()
        file = (folder / name).resolve()
        if not file.is_file() or not file.is_relative_to(folder):
            return JSONResponse({"detail": "no such icon"}, status_code=404)
        return FileResponse(file, headers={"Cache-Control": "max-age=86400"})

    @app.get("/{path:path}", include_in_schema=False)
    def ui(path: str):
        """The built UI; unknown paths get index.html so the browser's router handles them."""
        file = (paths.WEB / path).resolve()
        if path and file.is_file() and file.is_relative_to(paths.WEB.resolve()):
            return FileResponse(file)
        index = paths.WEB / "index.html"
        if not index.is_file():
            return JSONResponse({"detail": "UI not built: run `pnpm build` in web/"}, status_code=404)
        return FileResponse(index, headers={"Cache-Control": "no-cache"})

    return app
