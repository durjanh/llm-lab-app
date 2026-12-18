"""The kernel lab: Metal kernels for four boards, checked and timed on this machine's GPU. Checking a kernel is free;
asking the model to write one costs model calls, so that route has the budget guard."""
from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, Depends
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from ..services.kernels import KernelLab
from .deps import kernels, require_budget, require_lab_page
from .streaming import ndjson

router = APIRouter(dependencies=[Depends(require_lab_page)])

Board = Literal["vectorsum", "prefixsum", "grayscale", "histogram"]


class Step(BaseModel):
    kernel: str = Field(min_length=1, max_length=100)
    threads: str = Field(min_length=1, max_length=100)
    group: int


class KernelCheck(BaseModel):
    board: Board
    source: str = Field(min_length=1, max_length=40_000)
    plan: list[Step] = Field(min_length=1, max_length=6)


class KernelAgent(BaseModel):
    board: Board
    rounds: int = Field(default=3, ge=1, le=6)
    model: str | None = Field(default=None, max_length=100)


@router.get("/kernels/info")
def info(service: KernelLab = Depends(kernels)) -> dict[str, Any]:
    return service.info()


@router.post("/kernels/check")
def check(body: KernelCheck, service: KernelLab = Depends(kernels)) -> StreamingResponse:
    """Your kernel, checked at every position and timed against PyTorch, streamed."""
    return ndjson(service.check(body.board, body.source, [s.model_dump() for s in body.plan]))


@router.post("/kernels/agent", dependencies=[Depends(require_budget)])
def agent(body: KernelAgent, service: KernelLab = Depends(kernels)) -> StreamingResponse:
    """The model writes a kernel and improves it from the harness's findings, for a few rounds, streamed."""
    return ndjson(service.agent(body.board, body.rounds, body.model))


@router.post("/kernels/cancel")
def cancel(service: KernelLab = Depends(kernels)) -> dict[str, Any]:
    return service.cancel()
