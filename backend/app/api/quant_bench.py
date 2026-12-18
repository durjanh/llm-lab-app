"""4-bit serving, measured on this machine: number formats against perplexity, and call shapes against speed. Runs
locally and costs nothing, so there is no budget guard; one measurement at a time."""
from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, Depends
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from ..services.quant_bench import QuantBench
from .deps import quant_bench, require_lab_page
from .streaming import ndjson

router = APIRouter(dependencies=[Depends(require_lab_page)])

Model = Literal["smollm2-135m", "qwen3.5-0.8b", "qwen3.5-4b"]


class Perplexity(BaseModel):
    action: Literal["perplexity"] = "perplexity"
    model: Model
    recipes: list[Literal["bf16", "w4a16", "w4a4", "vr-sparsequant"]] = Field(min_length=1, max_length=4)
    tokens: int = Field(default=16384, ge=2048, le=65536)
    window: Literal[512, 1024, 2048] = 1024


class Shapes(BaseModel):
    action: Literal["shapes"] = "shapes"
    model: Model
    layer: Literal["q_proj", "o_proj", "gate_proj", "up_proj", "down_proj"] = "down_proj"
    dtypes: list[Literal["float32", "bfloat16", "float16"]] = Field(min_length=1, max_length=3)


class KvCache(BaseModel):
    action: Literal["kvcache"] = "kvcache"
    model: Literal["smollm2-135m"] = "smollm2-135m"  # read a token at a time: a small model keeps it to minutes
    policies: list[Literal["full", "window", "sinks", "h2o", "int8", "fp4"]] = Field(min_length=1, max_length=6)
    tokens: int = Field(default=1024, ge=256, le=4096)
    budget: Literal[64, 128, 256, 512] = 128


@router.get("/quant-bench/info")
def info(service: QuantBench = Depends(quant_bench)) -> dict[str, Any]:
    return service.info()


@router.post("/quant-bench/perplexity")
def perplexity(body: Perplexity, service: QuantBench = Depends(quant_bench)) -> StreamingResponse:
    """WikiText-2 perplexity for each recipe, streamed as each finishes."""
    return ndjson(service.run(body.model_dump()))


@router.post("/quant-bench/shapes")
def shapes(body: Shapes, service: QuantBench = Depends(quant_bench)) -> StreamingResponse:
    """One projection timed at 1 to 32,768 tokens a call, in each precision, streamed point by point."""
    return ndjson(service.run(body.model_dump()))


@router.post("/quant-bench/kvcache")
def kvcache(body: KvCache, service: QuantBench = Depends(quant_bench)) -> StreamingResponse:
    """Perplexity with the KV cache kept whole, cut back by a policy, or rounded, streamed policy by policy."""
    return ndjson(service.run(body.model_dump()))


@router.post("/quant-bench/cancel")
def cancel(service: QuantBench = Depends(quant_bench)) -> dict[str, Any]:
    return service.cancel()
