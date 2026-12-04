"""Buddy: a work buddy you talk to, built as a team of Microsoft Foundry prompt agents."""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends
from fastapi.responses import StreamingResponse

from ..schemas import BuddyMessage
from ..services.buddy import BuddyService
from .deps import buddy, require_budget, require_lab_page

router = APIRouter(dependencies=[Depends(require_lab_page)])


@router.get("/buddy/info")
def info(service: BuddyService = Depends(buddy)) -> dict[str, Any]:
    """The team, and whether each agent is saved in the Foundry project."""
    return service.info()


@router.post("/buddy/setup")
def setup(service: BuddyService = Depends(buddy)) -> dict[str, Any]:
    """Saves a new version of each agent in the Foundry project. It costs nothing until the agents are used."""
    return service.setup()


@router.post("/buddy/chats", dependencies=[Depends(require_budget)])
def start(service: BuddyService = Depends(buddy)) -> dict[str, Any]:
    return service.start()


@router.post("/buddy/chats/{chat_id}/turn", dependencies=[Depends(require_budget)])
def turn(chat_id: str, body: BuddyMessage, service: BuddyService = Depends(buddy)) -> StreamingResponse:
    """One thing said to Buddy, streamed as it works: hand-overs, searches, code, then the reply."""
    return StreamingResponse(service.turn(chat_id, body.text), media_type="application/x-ndjson",
                             headers={"Cache-Control": "no-store"})


@router.delete("/buddy/chats/{chat_id}")
def end(chat_id: str, service: BuddyService = Depends(buddy)) -> dict[str, Any]:
    return service.end(chat_id)
