"""The vector database page: PostgreSQL with pgvector, filled and searched with the local embedding model. Adding and
searching cost nothing (both run on this machine); only an answer written by a model is paid, and guarded."""
from __future__ import annotations

from datetime import date
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field, StringConstraints

from ..schemas import ModelChoice
from ..gateways.pgvector import Filters, Labels
from ..services.vectordb import VectorDbService
from .deps import require_budget, require_lab_page, vectordb

router = APIRouter(dependencies=[Depends(require_lab_page)])

Name = Field(min_length=1, max_length=80, pattern=r"^[\w .,()'&-]+$")
Tag = Annotated[str, StringConstraints(min_length=1, max_length=30, pattern=r"^[a-z0-9-]+$")]
Key = Annotated[str, StringConstraints(min_length=1, max_length=30, pattern=r"^[a-z0-9_]+$")]
Value = Annotated[str, StringConstraints(min_length=1, max_length=60)]
Metadata = Field(default_factory=dict, max_length=8)  # key-value pairs, kept as jsonb


class VectorAdd(BaseModel):
    collection: str = Name
    source: str = Name
    text: str = Field(min_length=1, max_length=200_000)
    access: str = "everyone"  # who may read it: everyone, hr or managers
    tags: list[Tag] = Field(default_factory=list, max_length=8)
    region: str | None = None  # one of the service's REGIONS
    published: date | None = None
    metadata: dict[Key, Value] = Metadata

    def labels(self) -> Labels:
        return Labels(self.access, tuple(self.tags), self.region, self.published, dict(self.metadata))


class VectorRemove(BaseModel):
    collection: str = Name
    source: str | None = Field(default=None, min_length=1, max_length=80)  # none: the whole collection


class VectorSearch(ModelChoice):
    collection: str = Name
    query: str = Field(min_length=1, max_length=500)
    k: int = Field(default=5, ge=1, le=20)
    reader: str | None = None  # search as this person: row-level security hides what they may not read
    tags: list[Tag] = Field(default_factory=list, max_length=8)  # only chunks with any of these tags
    region: str | None = None  # only this region
    since: date | None = None  # only chunks dated on or after this day
    until: date | None = None  # ... and on or before this one
    metadata: dict[Key, Value] = Metadata  # only chunks whose metadata contains all of these

    def filters(self) -> Filters:
        return Filters(tuple(self.tags), self.region, self.since, self.until, dict(self.metadata))


@router.get("/vectordb/status")
def status(service: VectorDbService = Depends(vectordb)) -> dict[str, Any]:
    """The embedding model, the database, and what it holds."""
    return service.status()


@router.post("/vectordb/documents")
def add(body: VectorAdd, service: VectorDbService = Depends(vectordb)) -> dict[str, Any]:
    """Chunks, embeds and stores a document, replacing an earlier copy with the same name."""
    return service.add(body.collection, body.source.strip(), body.text, body.labels())


@router.post("/vectordb/samples/{key}")
def add_samples(key: str, service: VectorDbService = Depends(vectordb)) -> dict[str, Any]:
    """Loads one of the invented sample collections."""
    return service.add_samples(key)


@router.post("/vectordb/remove")
def remove(body: VectorRemove, service: VectorDbService = Depends(vectordb)) -> dict[str, Any]:
    return service.remove(body.collection, body.source)


@router.post("/vectordb/search")
def search(body: VectorSearch, service: VectorDbService = Depends(vectordb)) -> dict[str, Any]:
    """The top chunks by meaning, by words and both fused, with the SQL that found them."""
    return service.search(body.collection, body.query.strip(), body.k, body.reader, body.filters())


@router.post("/vectordb/plan-before")
def plan_before(body: VectorSearch, service: VectorDbService = Depends(vectordb)) -> dict[str, Any]:
    """The search's plan with no HNSW index (dropped inside a rolled-back transaction), to compare with it."""
    return service.plan_before(body.collection, body.query.strip(), body.k, body.filters())


class Diversify(BaseModel):
    collection: str = Name
    query: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]
    k: int = Field(default=8, ge=1, le=20)
    reader: str | None = None
    factor: float = Field(default=0.5, ge=0, le=1)  # topic sampling: how far below the leader another topic may be
    weight: float = Field(default=0.5, ge=0, le=1)  # MMR: relevance against variety; 1 is relevance only
    groups: int | None = Field(default=None, ge=2, le=8)  # topics found from the vectors; none: one a document


@router.post("/vectordb/diversify")
def diversify(body: Diversify, service: VectorDbService = Depends(vectordb)) -> dict[str, Any]:
    """The same question's top k chosen several ways, from the nearest chunks to the most varied."""
    return service.diversify(body.collection, body.query, body.k, body.reader, body.factor, body.weight, body.groups)


class IndexLab(BaseModel):
    collection: str = Name
    k: int = Field(default=5, ge=1, le=20)


class HalfIndex(BaseModel):
    action: Literal["build", "drop"]


@router.post("/vectordb/index-lab")
def index_lab(body: IndexLab, service: VectorDbService = Depends(vectordb)) -> dict[str, Any]:
    """Recall as ef_search rises, for the full and half-precision indexes, on the collection's own chunks."""
    return service.index_lab(body.collection, body.k)


@router.post("/vectordb/half-index")
def half_index(body: HalfIndex, service: VectorDbService = Depends(vectordb)) -> dict[str, Any]:
    """Builds or drops the half-precision HNSW index (halfvec, 2 bytes a number)."""
    return service.half_index(body.action == "build")


@router.post("/vectordb/answer", dependencies=[Depends(require_budget)])
def answer(body: VectorSearch, service: VectorDbService = Depends(vectordb)) -> dict[str, Any]:
    """A model's answer from the fused results, with its citations checked."""
    return service.answer(body.collection, body.query.strip(), body.k, body.model, body.reader, body.filters())
