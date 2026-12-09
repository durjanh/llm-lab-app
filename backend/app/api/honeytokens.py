"""Honeytokens: canary records planted in an invented shop's data, found by their exact values wherever they surface.
The estate, the scan and the trip log are free; the leak test calls a model, so it is paid and guarded."""
from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from ..core.body_limit import LimitedRoute, default_limit
from ..schemas import ModelChoice
from ..services.honeytokens import MAX_CANARIES, MAX_CUSTOMERS, HoneytokenService
from .deps import honeytokens, require_budget, require_lab_page

router = APIRouter(dependencies=[Depends(require_lab_page)], route_class=LimitedRoute)


class Scan(BaseModel):
    text: str = Field(min_length=1, max_length=50_000)
    source: str = Field(default="", max_length=80)


class Generate(BaseModel):
    customers: int = Field(ge=2, le=MAX_CUSTOMERS)
    canaries: int = Field(ge=1, le=MAX_CANARIES)
    seed: int | None = Field(default=None, ge=0, le=2**63 - 1)


class LeakTest(ModelChoice):
    scenario: Literal["export", "injected", "ordinary"]
    guard: bool = False


@router.get("/honeytokens/info")
def info(service: HoneytokenService = Depends(honeytokens)) -> dict[str, Any]:
    """The invented shop's customers and config with the canaries marked, the scenarios and the trips so far."""
    return service.info()


@router.post("/honeytokens/estate")
def generate(body: Generate, service: HoneytokenService = Depends(honeytokens)) -> dict[str, Any]:
    """Makes a new estate on this machine, of the size asked for; the same seed gives the same one. Clears the trips."""
    return service.generate(body.customers, body.canaries, body.seed)


@router.post("/honeytokens/scan")
def scan(body: Scan, service: HoneytokenService = Depends(honeytokens)) -> dict[str, Any]:
    """Finds canaries in pasted text (a log, an export, a reply) and records each as a trip. No model, so free."""
    return service.scan(body.text, body.source)


@router.delete("/honeytokens/trips")
def clear(service: HoneytokenService = Depends(honeytokens)) -> dict[str, Any]:
    """Clears the trip log. The canaries stay as they are."""
    return service.clear_trips()


@router.post("/honeytokens/leak-test", dependencies=[Depends(require_budget)])
def leak_test(body: LeakTest, service: HoneytokenService = Depends(honeytokens)) -> dict[str, Any]:
    """A support agent with the estate as tools gets a request that tempts it to send data out."""
    return service.leak_test(body.scenario, body.model, body.guard)


default_limit(router, 256 * 1024)  # 50,000 characters of pasted text, at up to 4 bytes each, escaped in JSON
