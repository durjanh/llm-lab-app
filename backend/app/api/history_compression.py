"""Compressing chat history: nine algorithms simulated on one conversation (free), and the probe questions
answered from each one's real compressed history (paid, so behind the budget guard)."""
from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, Depends
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from ..services.history_compression import HistoryCompression
from .deps import history_compression, require_budget, require_lab_page
from .streaming import ndjson

router = APIRouter(dependencies=[Depends(require_lab_page)])

Algorithm = Literal["keep-all", "truncate", "window", "budget", "clear-tools", "rolling-summary", "hierarchical",
                    "retrieval", "prune"]


class Probe(BaseModel):
    algorithms: list[Algorithm] = Field(min_length=1, max_length=9)
    model: str | None = Field(default=None, max_length=100)


@router.get("/history-compression/info")
def info(model: str | None = None, service: HistoryCompression = Depends(history_compression)) -> dict[str, Any]:
    """The conversation, the probe questions, and every algorithm simulated over every turn."""
    return service.info(model)


@router.post("/history-compression/probe", dependencies=[Depends(require_budget)])
def probe(body: Probe, service: HistoryCompression = Depends(history_compression)) -> StreamingResponse:
    """Each algorithm's real compressed history, and the probe questions answered from it, graded, streamed."""
    return ndjson(service.probe(list(dict.fromkeys(body.algorithms)), body.model))


@router.post("/history-compression/cancel")
def cancel(service: HistoryCompression = Depends(history_compression)) -> dict[str, Any]:
    return service.cancel()
