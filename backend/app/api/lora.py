"""Fine-tuning with LoRA: train an adapter on this machine, score it, try it, then package it, serve it as an
OpenAI-compatible endpoint and replay traffic against it. Everything runs locally and costs nothing, so there is no
budget guard; one training run, one package and one replay at a time."""
from __future__ import annotations

from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends
from fastapi.responses import PlainTextResponse, StreamingResponse
from pydantic import BaseModel, Field

from ..services.lora import LoraService
from ..services.lora_serving import LoraServing
from .deps import lora, lora_serving, require_lab_page
from .streaming import ndjson

router = APIRouter(dependencies=[Depends(require_lab_page)])


class LoraTrain(BaseModel):
    model_id: str = Field(min_length=1, max_length=100)
    r: int = Field(default=16, ge=1, le=128)
    alpha: int = Field(default=32, ge=1, le=512)
    dropout: float = Field(default=0.05, ge=0.0, le=0.5)
    targets: list[str] = Field(min_length=1, max_length=7)
    lr: float = Field(default=5e-4, gt=0, le=1e-2)
    steps: int = Field(default=80, ge=5, le=600)
    batch: int = Field(default=8, ge=1, le=32)
    seed: int = Field(default=0, ge=0, le=10_000)


class LoraCard(BaseModel):
    repo_id: str = Field(min_length=3, max_length=200)


class LoraPublish(BaseModel):
    repo_id: str = Field(min_length=3, max_length=200)
    private: bool = True
    card: str = Field(min_length=20, max_length=50_000)
    replace_existing: bool = False  # the repo exists: the page showed what an upload replaces, and the person agreed
    confirm: Literal[True]  # the page asks the person first; without it nothing is sent


class LoraServe(BaseModel):
    adapter_id: str = Field(min_length=12, max_length=12)
    device: Literal["gpu", "cpu"] = "gpu"
    dtype: Literal["float32", "float16", "bfloat16"] = "float32"
    max_batch: int = Field(default=16, ge=1, le=64)
    kv_cache: Literal["full", "off"] = "full"
    weights: Literal["as-trained", "fp4"] = "as-trained"
    activations: Literal["as-trained", "fp4", "paired-4-8", "elementwise-2-4", "vr-sparsequant"] = "as-trained"
    p: float = Field(default=0.5, ge=0.05, le=1)  # VR-SparseQuant's fine grid, as a share of the coarse one


class LoraChat(BaseModel):
    email: str = Field(min_length=10, max_length=2000)


class LoraReplay(BaseModel):
    requests: int = Field(default=32, ge=1, le=60)
    levels: list[Annotated[int, Field(ge=1, le=32)]] = Field(default=[1], min_length=1, max_length=6)


class LoraTry(BaseModel):
    email: str = Field(min_length=10, max_length=2000)
    adapter_id: str | None = Field(default=None, max_length=12)


@router.get("/lora/info")
def info(service: LoraService = Depends(lora)) -> dict[str, Any]:
    return service.info()


@router.post("/lora/train")
def train(body: LoraTrain, service: LoraService = Depends(lora)) -> StreamingResponse:
    """Scores before, trains, scores after, streamed as NDJSON."""
    return ndjson(service.train(body.model_dump()))


@router.post("/lora/cancel")
def cancel(service: LoraService = Depends(lora)) -> dict[str, Any]:
    return service.cancel()


@router.post("/lora/try")
def try_email(body: LoraTry, service: LoraService = Depends(lora)) -> dict[str, Any]:
    """The base model and an adapter on one email of your own."""
    return service.try_email(body.email, body.adapter_id)


@router.delete("/lora/adapters/{adapter_id}")
def remove(adapter_id: str, service: LoraService = Depends(lora),
           serving: LoraServing = Depends(lora_serving)) -> dict[str, Any]:
    serving.forget(adapter_id)  # its package, and its endpoint if it is the one running; refused while packaging
    return service.remove(adapter_id)


@router.post("/lora/adapters/{adapter_id}/package")
def package(adapter_id: str, serving: LoraServing = Depends(lora_serving)) -> StreamingResponse:
    """Folds the adapter into the weights, pins every file by its SHA-256, and checks it, streamed as NDJSON."""
    return ndjson(serving.package(adapter_id))


@router.get("/lora/serve")
def serve_status(serving: LoraServing = Depends(lora_serving)) -> dict[str, Any]:
    """Whether the endpoint is running, on what, the packaged adapters, and the batches it has run lately."""
    return serving.status()


@router.post("/lora/serve")
def serve_start(body: LoraServe, serving: LoraServing = Depends(lora_serving)) -> dict[str, Any]:
    """Starts the endpoint on a packaged adapter, with this serving configuration."""
    return serving.start(body.adapter_id, body.device, body.dtype, body.max_batch, body.kv_cache, body.weights,
                         body.activations, body.p)


@router.delete("/lora/serve")
def serve_stop(serving: LoraServing = Depends(lora_serving)) -> dict[str, Any]:
    return serving.stop()


@router.post("/lora/serve/chat")
def serve_chat(body: LoraChat, serving: LoraServing = Depends(lora_serving)) -> StreamingResponse:
    """One email through the endpoint, streamed as it is written, then timed."""
    return ndjson(serving.chat(body.email))


@router.post("/lora/serve/replay")
def serve_replay(body: LoraReplay, serving: LoraServing = Depends(lora_serving)) -> StreamingResponse:
    """Held-out emails through the endpoint at each concurrency: quality, first-token latency, P90 interactivity
    and total throughput."""
    return ndjson(serving.replay(body.requests, sorted(set(body.levels))))


@router.get("/lora/training.jsonl", response_class=PlainTextResponse)
def training_jsonl(serving: LoraServing = Depends(lora_serving)) -> PlainTextResponse:
    """The training set as conversational JSONL, the shape hosted fine-tuning services take."""
    return PlainTextResponse(serving.training_jsonl(), media_type="application/jsonl")


@router.get("/lora/account")
def account(model_id: str | None = None, service: LoraService = Depends(lora)) -> dict[str, Any]:
    """Who the LoRA environment is signed in to Hugging Face as, or how to sign in."""
    return service.account(model_id)


@router.post("/lora/adapters/{adapter_id}/card")
def card(adapter_id: str, body: LoraCard, service: LoraService = Depends(lora)) -> dict[str, Any]:
    """The model card that would be published, from the adapter's saved scores."""
    return service.card(adapter_id, body.repo_id)


@router.post("/lora/adapters/{adapter_id}/publish")
def publish(adapter_id: str, body: LoraPublish, service: LoraService = Depends(lora)) -> dict[str, Any]:
    """Uploads the adapter and its card to Hugging Face, under the signed-in account. Only when the person confirms."""
    return service.publish(adapter_id, body.repo_id, body.private, body.card, body.replace_existing)
