from __future__ import annotations

from fastapi import APIRouter, Depends
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from app.agent import reset_session, run_genie_turn, stream_genie_turn
from app.auth import get_current_user
from app.models import User

router = APIRouter(prefix="/api/chat", tags=["agent"])


class ChatRequest(BaseModel):
    message: str
    session_id: str = "default"


@router.post("")
async def chat_turn(body: ChatRequest, user: User = Depends(get_current_user)):
    return await run_genie_turn(user, body.message, session_id=body.session_id)


@router.post("/stream")
async def chat_stream(body: ChatRequest, user: User = Depends(get_current_user)):
    return StreamingResponse(
        stream_genie_turn(user, body.message, session_id=body.session_id),
        media_type="text/event-stream",
    )


@router.post("/reset")
async def chat_reset(session_id: str = "default", user: User = Depends(get_current_user)):
    reset_session(user.id, session_id=session_id)
    return {"ok": True}
