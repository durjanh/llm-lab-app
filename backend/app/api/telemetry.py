"""/tracing: the backend's own OpenTelemetry, as tables to query, and a free answer API to trace (no model is called)."""
from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from ..services.tracing import TracingLab
from .deps import require_lab_page, tracing

router = APIRouter(dependencies=[Depends(require_lab_page)])
StubModel = Literal["stub-small", "stub-large"]


class Answer(BaseModel):
    model: StubModel = "stub-small"
    fail_rate: float = Field(default=0.0, ge=0, le=1)
    slow_ms: int = Field(default=0, ge=0, le=5000)
    propagate: bool = True


class Retrieve(BaseModel):
    slow_ms: int = Field(default=0, ge=0, le=5000)
    top_k: int = Field(default=5, ge=1, le=50)


class Drill(BaseModel):
    requests: int = Field(default=20, ge=1, le=60)
    model: StubModel = "stub-small"
    fail_rate: float = Field(default=0.0, ge=0, le=1)
    slow_every: int = Field(default=0, ge=0, le=60)
    slow_ms: int = Field(default=1500, ge=0, le=5000)
    propagate: bool = True


@router.get("/telemetry/status")
def status(service: TracingLab = Depends(tracing)) -> dict[str, Any]:
    return service.status()


@router.get("/telemetry/tables")
def tables(minutes: int = 120, service: TracingLab = Depends(tracing)) -> dict[str, Any]:
    """AppRequests, AppDependencies, AppExceptions and AppMetrics for the last `minutes`."""
    return service.tables(max(1, min(minutes, 24 * 60)))


@router.post("/telemetry/answer")
def answer(body: Answer, service: TracingLab = Depends(tracing)) -> dict[str, Any]:
    return service.answer(**body.model_dump())


@router.post("/telemetry/retrieve")
def retrieve(body: Retrieve, service: TracingLab = Depends(tracing)) -> dict[str, Any]:
    return service.retrieve(**body.model_dump())


@router.post("/telemetry/drill")
def drill(body: Drill, service: TracingLab = Depends(tracing)) -> dict[str, Any]:
    """Sends requests to the answer API, each its own trace, as separate users would."""
    return service.drill(**body.model_dump())


@router.post("/telemetry/clear")
def clear(service: TracingLab = Depends(tracing)) -> dict[str, Any]:
    return service.clear()
