"""Software 1.0, 2.0 and 3.0: the two paid steps of that page. Both call a model and are charged."""
from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from ..schemas import ModelChoice
from ..services.software_eras import SoftwareEras
from .deps import require_budget, require_lab_page, software_eras

router = APIRouter(dependencies=[Depends(require_lab_page), Depends(require_budget)])
Text = Annotated[str, Field(min_length=1, max_length=120)]


class Classify(ModelChoice):
    prompt: str = Field(min_length=1, max_length=6000)
    reviews: list[Annotated[str, Field(min_length=1, max_length=400)]] = Field(min_length=1, max_length=30)


class Country(BaseModel):
    topics: list[Text] = Field(min_length=1, max_length=8)
    places: list[Text] = Field(min_length=1, max_length=8)


class Countries(ModelChoice):
    countries: list[Country] = Field(min_length=1, max_length=80)


@router.post("/software-eras/classify")
def classify(body: Classify, service: SoftwareEras = Depends(software_eras)) -> dict[str, Any]:
    """Runs a prompt on each review, one call each."""
    return service.classify(body.prompt, body.reviews, body.model)


@router.post("/software-eras/names")
def names(body: Countries, service: SoftwareEras = Depends(software_eras)) -> dict[str, Any]:
    """Names the countries on the map of code, in one call."""
    return service.name_countries([c.model_dump() for c in body.countries], body.model)
