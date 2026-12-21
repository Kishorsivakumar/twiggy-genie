from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from starlette.routing import BaseRoute, Match
from starlette.types import ASGIApp, Receive, Scope, Send

from app.agent_routes import router as agent_router
from app.auth import router as auth_router
from app.commerce_routes import router as commerce_router
from app.database import AsyncSessionLocal, init_db
from app.mcp_server import build_mcp_asgi_app, mcp_server
from app.order_simulator import run_order_simulator
from app.seed import seed_database

STATIC_DIR = Path(__file__).resolve().parent.parent / "static"
DIST_DIR = STATIC_DIR / "dist"


@asynccontextmanager
async def lifespan(app: FastAPI):
    await init_db()
    async with AsyncSessionLocal() as db:
        await seed_database(db)

    stop_event = asyncio.Event()
    sim_task = asyncio.create_task(run_order_simulator(stop_event))

    async with mcp_server.session_manager.run():
        try:
            yield
        finally:
            stop_event.set()
            sim_task.cancel()
            try:
                await sim_task
            except asyncio.CancelledError:
                pass


app = FastAPI(
    title="Twiggy Genie",
    description="AI-native food delivery commerce backend, Streamable HTTP MCP server, and Genie web agent.",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth_router)
app.include_router(commerce_router)
app.include_router(agent_router)

class ExactMCPASGIRoute(BaseRoute):
    """Matches /mcp and /mcp/ directly without 307 redirects and dispatches to the ASGI MCP app."""

    def __init__(self, asgi_app: ASGIApp) -> None:
        self.asgi_app = asgi_app
        self.path = "/mcp"
        self.name = "mcp"

    def matches(self, scope: Scope) -> tuple[Match, Scope]:
        if scope["type"] == "http" and scope.get("path") in ("/mcp", "/mcp/"):
            return Match.FULL, {}
        return Match.NONE, {}

    async def handle(self, scope: Scope, receive: Receive, send: Send) -> None:
        new_scope = dict(scope)
        new_scope["path"] = "/"
        new_scope["raw_path"] = b"/"
        await self.asgi_app(new_scope, receive, send)


# Mount authenticated Streamable HTTP MCP server at /mcp (both /mcp and /mcp/ without 307 redirect)
app.router.routes.append(ExactMCPASGIRoute(build_mcp_asgi_app()))

if (DIST_DIR / "assets").exists():
    app.mount("/assets", StaticFiles(directory=str(DIST_DIR / "assets")), name="assets")
if STATIC_DIR.exists():
    app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")


@app.get("/health")
async def health():
    return {"status": "ok", "service": "twiggy-genie"}


@app.get("/")
async def index():
    dist_index = DIST_DIR / "index.html"
    if dist_index.exists():
        return FileResponse(dist_index)
    return FileResponse(STATIC_DIR / "index.html")
