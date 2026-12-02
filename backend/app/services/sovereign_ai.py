"""Sovereign AI: the same task on several models side by side, each answer shown next to where it was processed and
who the provider answers to.

The point of the page is the difference between two questions people run together. Where is my data processed? An EU
region, the United States, or nowhere but this machine. Who can be compelled to hand it over? A provider headquartered
in the United States is subject to US law wherever it processes the data. Only a model on this machine is sovereign in
both senses here. The location facts come from sovereignty.Locator, the same table the control layer's residency rule
uses, so the page and the rule agree.

Calls go through the lab's gateway and control layer like any other, under the area "sovereign-ai": a residency policy
set on that area refuses the models outside it, and the page shows the refusal beside the answers that were allowed.
"""
from __future__ import annotations

import contextvars
import time
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from typing import Any

from ..core.errors import ApiError, describe
from ..shared import text_of
from .sovereignty import RESIDENCY, Locator
from .spend import SpendTracker

MAX_MODELS = 4
MAX_TOKENS = 800
SYSTEM = "Answer briefly and plainly, in British English."
SAMPLES = [
    "Summarise, in three bullet points, what a business must check before sending customer data to an AI service.",
    "Explain the difference between data residency and data sovereignty in two sentences.",
    "Draft a polite two-sentence reply to a customer asking where their data is processed.",
]


class SovereignAIService:
    """Runs one task on the chosen models at once and reports each answer with where it ran."""

    def __init__(self, claude: Any, spend: SpendTracker, locate: Locator, models: Callable[[], list[str]]):
        self.claude, self.spend, self.locate, self.models = claude, spend, locate, models

    def info(self) -> dict[str, Any]:
        """The models the lab can call, each with where it runs, and the residency rules the control layer offers."""
        return {"models": [self.locate(m) for m in self.models()], "residency": RESIDENCY, "samples": SAMPLES,
                "max_models": MAX_MODELS}

    def run(self, task: str, models: list[str]) -> dict[str, Any]:
        task = (task or "").strip()
        if not task:
            raise ApiError(400, "invalid_request", "Write a task for the models.")
        chosen = list(dict.fromkeys(models))
        if not 1 <= len(chosen) <= MAX_MODELS:
            raise ApiError(400, "invalid_request", f"Choose between 1 and {MAX_MODELS} models.")
        unknown = [m for m in chosen if m not in self.models()]
        if unknown:
            raise ApiError(400, "invalid_request", f"Not one of the lab's models: {', '.join(unknown)}.")
        # Each worker runs in a copy of this request's context, so the control layer files the call under this
        # page's area ("sovereign-ai") and applies its residency rule, not the default area of a bare thread.
        with ThreadPoolExecutor(max_workers=len(chosen)) as pool:  # side by side, so a slow model does not hold the rest
            futures = [pool.submit(contextvars.copy_context().run, self._one, task, m) for m in chosen]
            results = [f.result() for f in futures]
        return {"results": results, "spent_usd": round(self.spend.spent_usd, 4)}

    def _one(self, task: str, model: str) -> dict[str, Any]:
        where = self.locate(model)
        started = time.monotonic()
        try:
            response = self.claude.create(model=model, max_tokens=MAX_TOKENS, system=SYSTEM,
                                          messages=[{"role": "user", "content": task}])
            cost = self.spend.charge(response, model) or 0.0
            usage = getattr(response, "usage", None)
            out = {"model": model, "where": where, "text": text_of(response).strip(),
                   "ms": round((time.monotonic() - started) * 1000),
                   "input_tokens": getattr(usage, "input_tokens", 0) or 0,
                   "output_tokens": getattr(usage, "output_tokens", 0) or 0, "cost_usd": round(cost, 6)}
            # A refusal is no answer, and a reply cut off at the token cap is only part of one: both are said, so
            # neither is read as the model's real answer beside the others.
            stop = getattr(response, "stop_reason", None)
            if stop == "refusal":
                out["error"] = "The model refused this task, so there is no answer."
            elif stop == "max_tokens":
                out["cut_off"] = True
            elif not out["text"]:
                out["error"] = "The model gave an empty reply."
            return out
        except Exception as exc:  # a residency refusal, a model that is down, a reply that will not read: shown beside
            # the others, never losing their answers
            return {"model": model, "where": where, "error": describe(exc),
                    "ms": round((time.monotonic() - started) * 1000)}
