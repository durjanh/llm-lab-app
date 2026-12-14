"""The lab's one streamed reply (`MessagesService.stream`): a reply that stops part-way is still charged."""
from __future__ import annotations

from typing import Any

import anthropic
import httpx
import pytest

from backend.app.gateways.claude import ClaudeGateway
from backend.app.services.messages import MessagesService
from backend.app.services.spend import SpendTracker, estimate_tokens, partial_usage
from backend.tests.test_api import FakeClient, FakeStream, message

PARAMS = {"model": "claude-haiku-5-5", "max_tokens": 100, "system": "Be brief.",
          "messages": [{"role": "user", "content": "Say hello."}]}


class Breaks:
    """A stream that opens, sends one piece of text, then fails."""

    def __init__(self, error: Exception):
        self.error = error

    def __enter__(self):
        return self

    def __exit__(self, *exc: Any) -> None:
        return None

    @property
    def text_stream(self):
        yield "Hello, th"
        raise self.error


def service(stream) -> tuple[MessagesService, SpendTracker]:
    spend = SpendTracker(1.0)
    gateway = ClaudeGateway(FakeClient())
    gateway.stream = stream  # type: ignore[method-assign]
    return MessagesService(gateway, spend), spend


@pytest.mark.parametrize("error, expected", [
    (anthropic.APIStatusError("overloaded", response=httpx.Response(529, request=httpx.Request("POST", "http://x")),
                              body=None), "API error 529"),
    (RuntimeError("socket closed"), "socket closed"),
])
def test_an_error_part_way_through_is_charged_at_an_estimate_and_says_so(error: Exception, expected: str) -> None:
    svc, spend = service(lambda **params: Breaks(error))
    got = list(svc.stream(PARAMS))
    assert [e["type"] for e in got] == ["text", "error"] and expected in got[-1]["message"]
    assert got[-1]["cost_usd"] > 0 and spend.spent_usd == got[-1]["cost_usd"]


def test_an_error_before_the_stream_opens_costs_nothing() -> None:
    def refuse(**params: Any):
        raise RuntimeError("no connection")

    svc, spend = service(refuse)
    assert list(svc.stream(PARAMS)) == [{"type": "error", "message": "RuntimeError: no connection", "cost_usd": None}]
    assert spend.spent_usd == 0


def test_a_page_that_leaves_mid_reply_is_charged_for_what_was_made() -> None:
    svc, spend = service(lambda **params: FakeStream(["Hello", " there"], message("claude-haiku-5-5")))
    events = svc.stream(PARAMS)
    assert next(events)["type"] == "text"
    events.close()  # what Starlette does when the client disconnects
    assert spend.spent_usd > 0 and spend.calls == 1


def test_a_finished_reply_is_charged_once_from_its_own_usage() -> None:
    svc, spend = service(lambda **params: FakeStream(["Hi"], message("claude-haiku-5-5")))
    got = list(svc.stream(PARAMS))
    assert got[-1]["type"] == "done" and spend.calls == 1 and spend.spent_usd == got[-1]["cost_usd"]


def test_partial_usage_takes_the_larger_input_and_three_characters_a_token_out() -> None:
    sent = estimate_tokens(PARAMS["system"], None, PARAMS["messages"])
    usage = partial_usage(PARAMS, chars=10)
    assert usage.input_tokens == sent and usage.output_tokens == 4 and usage.cache_read_input_tokens == 0
    assert partial_usage(PARAMS, chars=0, reported_input=sent + 50).input_tokens == sent + 50


class FailedOver(Breaks):
    """A stream the failover gateway opened on another model: it knows which model is answering."""

    current_message_snapshot = type("Snapshot", (), {"model": "claude-haiku-5-5"})()


def test_a_cut_off_reply_is_priced_by_the_model_that_answered_after_a_failover() -> None:
    asked = {**PARAMS, "model": "claude-opus-5-5"}
    svc, spend = service(lambda **params: FailedOver(RuntimeError("socket closed")))
    cost = list(svc.stream(asked))[-1]["cost_usd"]
    plain, plain_spend = service(lambda **params: Breaks(RuntimeError("socket closed")))
    opus = list(plain.stream(asked))[-1]["cost_usd"]
    assert 0 < cost < opus  # Haiku's price for the same tokens, not Opus's


def test_a_charge_that_fails_never_hides_how_the_reply_ended(monkeypatch) -> None:
    svc, spend = service(lambda **params: Breaks(RuntimeError("socket closed")))

    def broken(*a: Any, **k: Any):
        raise KeyError("no price")

    monkeypatch.setattr(spend, "charge", broken)
    got = list(svc.stream(PARAMS))
    assert got[-1] == {"type": "error", "message": "RuntimeError: socket closed", "cost_usd": None}
    svc, spend = service(lambda **params: FakeStream(["Hello", " there"], message("claude-haiku-5-5")))
    monkeypatch.setattr(spend, "charge", broken)
    events = svc.stream(PARAMS)
    next(events)
    events.close()  # the page leaving still ends cleanly
