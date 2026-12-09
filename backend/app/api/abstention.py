"""Abstention: 24 questions, some with no answer, answered with a confidence, once allowed to abstain and once not.
The questions are free; the run calls a model twice, so it is paid and guarded."""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends

from ..core.body_limit import LimitedRoute, default_limit
from ..schemas import ModelChoice
from ..services.abstention import AbstentionService
from .deps import abstention, require_budget, require_lab_page

router = APIRouter(dependencies=[Depends(require_lab_page)], route_class=LimitedRoute)


@router.get("/abstention/info")
def info(service: AbstentionService = Depends(abstention)) -> dict[str, Any]:
    """The questions, each with its group and what a right answer says."""
    return service.info()


@router.post("/abstention/run", dependencies=[Depends(require_budget)])
def run(body: ModelChoice, service: AbstentionService = Depends(abstention)) -> dict[str, Any]:
    """Asks the model every question twice (may abstain, must answer) and grades each answer by code."""
    return service.run(body.model)


default_limit(router, 1024)  # only a model name
