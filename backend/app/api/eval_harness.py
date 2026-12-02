"""Eval harness: datasets of cases, runs that grade them on several variants, and the runs kept for comparison. A run
is paid and guarded; the rest reads or writes files in generated/eval-harness/."""
from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, Depends
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from ..core.body_limit import LimitedRoute, default_limit
from ..services.eval_harness import CHECK_TYPES, MAX_CASES, MAX_CHECKS, MAX_VARIANTS, EvalHarnessService
from .deps import eval_harness, require_budget, require_lab_page

router = APIRouter(dependencies=[Depends(require_lab_page)], route_class=LimitedRoute)

CheckType = Literal[tuple(CHECK_TYPES)]  # type: ignore[valid-type]  # the service's list is the one list of check types


class Check(BaseModel):
    type: CheckType
    value: str = Field(default="", max_length=1000)
    path: str = Field(default="", max_length=200)
    tolerance: float = 0


class Case(BaseModel):
    id: str = Field(default="", max_length=40)
    input: str = Field(max_length=4000)
    checks: list[Check] = Field(max_length=MAX_CHECKS)


class Dataset(BaseModel):
    id: str = Field(default="", max_length=40)
    name: str = Field(default="", max_length=80)
    system: str = Field(default="", max_length=4000)
    cases: list[Case] = Field(max_length=MAX_CASES)


class Variant(BaseModel):
    label: str = Field(default="", max_length=40)
    model: str = Field(max_length=200)
    system: str = Field(default="", max_length=4000)


class EvalRun(BaseModel):
    dataset: Dataset
    variants: list[Variant] = Field(min_length=1, max_length=MAX_VARIANTS)
    judge_model: str = Field(default="", max_length=200)
    threshold: float = Field(default=0.8, ge=0, le=1)
    baseline_run_id: str = Field(default="", max_length=40)
    budget_usd: float = Field(default=0.5, gt=0, allow_inf_nan=False)


@router.get("/eval-harness/info")
def info(service: EvalHarnessService = Depends(eval_harness)) -> dict[str, Any]:
    """The check types, the models and the limits."""
    return service.info()


@router.get("/eval-harness/datasets")
def datasets(service: EvalHarnessService = Depends(eval_harness)) -> list[dict[str, Any]]:
    """The samples and the saved datasets, newest first."""
    return service.datasets()


@router.get("/eval-harness/datasets/{dataset_id}")
def dataset(dataset_id: str, service: EvalHarnessService = Depends(eval_harness)) -> dict[str, Any]:
    return service.dataset(dataset_id)


@router.post("/eval-harness/datasets")
def save_dataset(body: Dataset, service: EvalHarnessService = Depends(eval_harness)) -> dict[str, Any]:
    """Saves a dataset; saving over a sample makes a copy."""
    return service.save_dataset(body.model_dump())


@router.delete("/eval-harness/datasets/{dataset_id}")
def delete_dataset(dataset_id: str, service: EvalHarnessService = Depends(eval_harness)) -> dict[str, Any]:
    service.delete_dataset(dataset_id)
    return {"deleted": dataset_id}


@router.get("/eval-harness/runs")
def runs(service: EvalHarnessService = Depends(eval_harness)) -> list[dict[str, Any]]:
    """The kept runs, newest first, each with its summary and gate."""
    return service.runs()


@router.get("/eval-harness/runs/{run_id}")
def run_record(run_id: str, service: EvalHarnessService = Depends(eval_harness)) -> dict[str, Any]:
    """One kept run in full: the dataset it ran, every answer and every check."""
    return service.run_record(run_id)


@router.post("/eval-harness/run", dependencies=[Depends(require_budget)])
def run(body: EvalRun, service: EvalHarnessService = Depends(eval_harness)) -> StreamingResponse:
    """Grades every case on every variant, streamed as NDJSON."""
    return StreamingResponse(service.run(body.model_dump()), media_type="application/x-ndjson",
                             headers={"Cache-Control": "no-store"})


default_limit(router, 512 * 1024)  # a dataset of up to 50 cases, each with an input and a few checks
