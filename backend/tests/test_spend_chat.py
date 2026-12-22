"""SpendTracker.charge_chat: a Chat Completions reply (Azure OpenAI's, a dict) priced like any other reply."""
from __future__ import annotations

from backend.app.services.spend import SpendTracker
from backend.app.shared import PRICES

MODEL = "gpt-5.4-mini"


def test_cached_prompt_tokens_are_priced_at_the_cache_rate_and_logged() -> None:
    spend = SpendTracker(1.0)
    cost = spend.charge_chat({"usage": {"prompt_tokens": 1000, "completion_tokens": 100,
                                        "prompt_tokens_details": {"cached_tokens": 400}}}, MODEL)
    p = PRICES[MODEL]
    assert abs(cost - (600 * p["input"] + 400 * p["cache_read"] + 100 * p["output"]) / 1e6) < 1e-12
    assert spend.spent_usd == cost and spend.calls == 1
    logged = spend.call_log.calls()[-1]  # the monitoring page sees it like any other call
    assert logged["model"] == MODEL and logged["cache_read_tokens"] == 400 and logged["input_tokens"] == 600


def test_a_reply_without_usage_or_cache_details_costs_what_it_says() -> None:
    spend = SpendTracker(1.0)
    assert spend.charge_chat({}, MODEL) == 0.0
    assert spend.charge_chat({"usage": None}, MODEL) == 0.0
    assert spend.calls == 0 and spend.call_log.calls() == []  # no usage is no call, as with charge_response
    p = PRICES[MODEL]
    cost = spend.charge_chat({"usage": {"prompt_tokens": 10, "completion_tokens": 5, "prompt_tokens_details": None}},
                             MODEL)
    assert abs(cost - (10 * p["input"] + 5 * p["output"]) / 1e6) < 1e-12
