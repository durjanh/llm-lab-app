"""Spend tracking for one run of the server: every Claude response is charged here, and written to the call log."""
from __future__ import annotations

import json
import logging
import math
import threading
from collections.abc import Callable
from types import SimpleNamespace
from typing import Any

from ..core.telemetry import CallLog
from ..shared import PRICES, cost_usd

log = logging.getLogger("llm_lab")
BUDGET_OUT = "The session's budget has run out. Restart the server with a higher --budget to continue."
MARGIN = 1.1  # the estimate is padded by this
CHARS_PER_TOKEN = 4
CHARS_PER_OUTPUT_TOKEN = 3  # replies cut off part-way are estimated cautiously: never short of what was used
IMAGE_TOKENS = 3_300  # the most one picture costs: Claude shrinks it to 1568 px, about width × height / 750


def without_images(value: Any) -> tuple[Any, int]:
    """`value` with each base64 picture's data left out, and how many pictures there were."""
    if isinstance(value, dict):
        if value.get("type") == "image" and (value.get("source") or {}).get("type") == "base64":
            return {"type": "image"}, 1
        pairs = [(k, *without_images(v)) for k, v in value.items()]
        return {k: v for k, v, _ in pairs}, sum(n for _, _, n in pairs)
    if isinstance(value, (list, tuple)):
        parts = [without_images(v) for v in value]
        return [v for v, _ in parts], sum(n for _, n in parts)
    return value, 0


def estimate_tokens(*parts: Any) -> int:
    """Characters over four, plus a ten per cent margin, and a picture at IMAGE_TOKENS: its base64 text is no guide to
    what it costs (a 1 MB picture would read as 300,000 tokens). Offline: it works when the API is the thing failing."""
    text, images = without_images(parts)
    return math.ceil(len(json.dumps(text, ensure_ascii=False, default=str)) / CHARS_PER_TOKEN * MARGIN) \
        + images * IMAGE_TOKENS


def partial_usage(params: dict[str, Any], chars: int, reported_input: int = 0) -> SimpleNamespace:
    """The usage of a call that ended part-way, with no final message to read it from: the input as sent (or as the
    stream reported it, whichever is more) and the output at three characters a token. Every page that streams
    charges a stopped or failed reply with this, so the budget is never short of what was used."""
    sent = estimate_tokens(params.get("system"), params.get("tools"), params.get("messages"))
    return SimpleNamespace(input_tokens=max(int(reported_input or 0), sent),
                           output_tokens=math.ceil(int(chars or 0) / CHARS_PER_OUTPUT_TOKEN),
                           cache_read_input_tokens=0, cache_creation_input_tokens=0)


class SpendTracker:
    def __init__(self, budget_usd: float, call_log: CallLog | None = None):
        self.budget_usd = budget_usd
        self.call_log = call_log or CallLog()  # every charge is recorded here, for the monitoring page
        self.spent_usd = 0.0
        self.calls = 0
        self._lock = threading.Lock()
        # A model's own price when PRICES does not list it: the failover catalog's GPT or local entries. Failover can
        # hand a call to one of them, and the reply is charged at the price of the model that answered.
        self.price_of: Callable[[str], dict[str, float] | None] | None = None

    @property
    def over_budget(self) -> bool:
        return self.spent_usd >= self.budget_usd

    @property
    def remaining_usd(self) -> float:
        return max(0.0, self.budget_usd - self.spent_usd)

    def charge(self, message: Any, model: str, price: dict[str, float] | None = None) -> float | None:
        """Charges a reply. `price` is the caller's own price for a model that PRICES does not list."""
        # The model that answered, which differs from the one asked when a rate-limited request fell back.
        served = getattr(message, "model", None)
        asked = model
        if isinstance(served, str) and served != model:
            if served in PRICES:
                model = served
            elif self.price_of and (own := self.price_of(served)):
                model, price = served, own
        cost = cost_usd(message.usage, model, price)
        with self._lock:
            self.calls += 1
            self.spent_usd += cost or 0
        try:
            self.call_log.charged(message, asked, model, cost)
        except Exception:  # monitoring must never break the call it is watching
            log.exception("The call log could not record a call.")
        u = message.usage
        log.info("%s: in %s out %s cache read %s $%.4f · session total $%.4f", model, f"{u.input_tokens:,}",
                 f"{u.output_tokens:,}", f"{getattr(u, 'cache_read_input_tokens', 0) or 0:,}", cost or 0, self.spent_usd)
        return cost

    def charge_response(self, response: Any, model: str) -> float:
        """Charges a Responses API reply (a Foundry agent's), whose usage counts cached tokens inside its input
        tokens. Nothing is charged for a reply without usage."""
        u = getattr(response, "usage", None)
        if u is None:
            return 0.0
        cached = getattr(getattr(u, "input_tokens_details", None), "cached_tokens", 0) or 0
        return self._charge_split(u.input_tokens, cached, u.output_tokens, model)

    def charge_chat(self, response: dict, model: str) -> float:
        """Charges a Chat Completions reply (Azure OpenAI's, as a dict), whose prompt tokens include the cached ones.
        Nothing is charged for a reply without usage."""
        u = response.get("usage")
        if not u:
            return 0.0
        cached = (u.get("prompt_tokens_details") or {}).get("cached_tokens", 0) or 0
        return self._charge_split(u.get("prompt_tokens", 0), cached, u.get("completion_tokens", 0), model)

    def _charge_split(self, input_tokens: int, cached: int, output_tokens: int, model: str) -> float:
        """Charges a reply from an API that counts cached tokens inside its input tokens, as Claude counts them apart."""
        usage = SimpleNamespace(input_tokens=input_tokens - cached, cache_read_input_tokens=cached,
                                cache_creation_input_tokens=0, output_tokens=output_tokens)
        return self.charge(SimpleNamespace(usage=usage), model) or 0.0

    def charge_usd(self, cost: float, what: str) -> float:
        """A charge in dollars, for services billed by something other than tokens (Azure Language text records)."""
        with self._lock:
            self.calls += 1
            self.spent_usd += cost
        try:
            self.call_log.charged_usd(what, cost)
        except Exception:
            log.exception("The call log could not record a charge.")
        log.info("%s: $%.4f · session total $%.4f", what, cost, self.spent_usd)
        return cost


def money(value: float) -> str:
    return f"${value:.4f}" if value < 0.1 else f"${value:.2f}"


class RunBudget:
    """One run's own cap, for work done in parallel. Each piece reserves its estimated cost before it starts and settles
    to the real cost after, so parallel workers stop before the cap instead of several pieces past it. The estimate
    rises to the real average once pieces have finished, so a low first guess cannot carry the run over."""

    def __init__(self, cap: float, estimate: float):
        self.cap, self.estimate = cap, estimate
        self.settled = 0.0
        self._reserved, self._done = 0.0, 0
        self._lock = threading.Lock()

    def reserve(self) -> float | None:
        """The amount held for one more piece, or None when it would go over the cap."""
        with self._lock:
            est = max(self.estimate, self.settled / self._done if self._done else 0.0)
            if self.settled + self._reserved + est > self.cap:
                return None
            self._reserved += est
            return est

    def settle(self, reserved: float, actual: float | None) -> None:
        """Releases a reservation; `actual` is what the piece cost, or None if it failed before costing anything."""
        with self._lock:
            self._reserved -= reserved
            if actual is not None:
                self.settled += actual
                self._done += 1
