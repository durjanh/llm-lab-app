"""Sovereign AI: one task on several models, each answer beside where it was processed and who the provider answers
to. The run is paid and guarded; the info is free."""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from ..core.body_limit import LimitedRoute, default_limit
from ..services.sovereign_ai import MAX_MODELS, SovereignAIService
from .deps import require_budget, require_lab_page, sovereign_ai

router = APIRouter(dependencies=[Depends(require_lab_page)], route_class=LimitedRoute)


class SovereignRun(BaseModel):
    task: str = Field(min_length=1, max_length=4000)
    models: list[str] = Field(min_length=1, max_length=MAX_MODELS)


@router.get("/sovereign-ai/info")
def info(service: SovereignAIService = Depends(sovereign_ai)) -> dict[str, Any]:
    """The lab's models with where each runs, the residency rules and some sample tasks."""
    return service.info()


@router.post("/sovereign-ai/run", dependencies=[Depends(require_budget)])
def run(body: SovereignRun, service: SovereignAIService = Depends(sovereign_ai)) -> dict[str, Any]:
    """Runs the task on each chosen model at once and returns every answer with where it was processed."""
    return service.run(body.task, body.models)


default_limit(router, 16 * 1024)  # a task and a short list of model names
