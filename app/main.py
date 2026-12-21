from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app.agent_routes import router as agent_router
from app.auth import router as auth_router
from app.commerce_routes import router as commerce_router
from app.database import AsyncSessionLocal, init_db
from app.mcp_server import build_mcp_asgi_app, mcp_server
from app.order_simulator import run_order_simulator
from app.seed import seed_database

STATIC_DIR = Path(__file__).resolve().parent.parent / "static"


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

# Mount authenticated Streamable HTTP MCP server at /mcp
app.mount("/mcp", build_mcp_asgi_app())

if STATIC_DIR.exists():
    app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")


@app.get("/health")
async def health():
    return {"status": "ok", "service": "twiggy-genie"}


@app.get("/")
async def index():
    return FileResponse(STATIC_DIR / "index.html")
