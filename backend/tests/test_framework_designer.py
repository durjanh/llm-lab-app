"""The agent frameworks page's designer: what it sends the model, the stream it returns, and its guards."""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import anthropic
import httpx
import pytest
from anthropic.types import Message

from backend.app.gateways.claude import ClaudeGateway
from backend.app.services import framework_designer as fd
from backend.app.services.spend import SpendTracker
from backend.tests.test_api import LAB, FakeClient, FakeStream, fake, make_client, message  # noqa: F401  (fixture)

ASK = {"framework": "langgraph", "request": "A support bot that looks up orders and asks before refunds."}


def events(response) -> list[dict]:
    return [json.loads(line) for line in response.text.splitlines() if line]


def with_reply(fake: FakeClient, chunks: list[str], final: Message) -> None:
    """Every streamed call on the fake returns these chunks and this final message."""
    def stream(**params: Any) -> FakeStream:
        fake.calls.append(("messages.stream", params))
        return FakeStream(chunks, final)
    fake.messages.stream = stream


def stopped(reason: str, text: str = "x") -> Message:
    m = message("claude-haiku-5-5", text)
    return m.model_copy(update={"stop_reason": reason})


def test_a_folder_without_notes_is_not_a_framework(fake: FakeClient, tmp_path: Path) -> None:
    r = make_client(fake, tmp_path).post("/api/agent-frameworks/design", json={**ASK, "framework": "shared"}, headers=LAB)
    assert r.status_code == 404 and fake.calls == []


def test_design_streams_what_was_sent_then_text_then_done(fake: FakeClient, tmp_path: Path) -> None:
    r = make_client(fake, tmp_path).post("/api/agent-frameworks/design", json=ASK, headers=LAB)
    assert r.status_code == 200 and r.headers["content-type"].startswith("application/x-ndjson")
    got = events(r)
    assert [e["type"] for e in got] == ["context", "text", "text", "done"]
    assert got[0]["framework"] == "LangGraph" and got[0]["files"][0] == "NOTES.md" and "09_rag.py" in got[0]["files"]
    assert got[-1]["truncated"] is False and got[-1]["cost_usd"] > 0
    _, params = fake.calls[-1]
    assert params["model"] == "claude-haiku-5-5"  # the default when the page sends none
    system, examples = params["system"]
    assert "LangGraph" in system["text"] and "`shared`" in system["text"]
    assert '<file path="examples/sdks/langgraph/02_tools.py">' in examples["text"]
    assert examples["cache_control"] == {"type": "ephemeral"}  # the same examples every time: cached
    assert params["messages"] == [{"role": "user", "content": ASK["request"]}]


@pytest.mark.parametrize("body, status", [
    ({**ASK, "framework": "no-such-sdk"}, 404),
    ({**ASK, "framework": "../shared"}, 400),
    ({**ASK, "request": "hi"}, 400),
    ({**ASK, "request": " \n \t   "}, 400),  # only spaces: nothing to design from
    ({**ASK, "request": "  hi  "}, 400),  # long enough only with its spaces
    ({**ASK, "request": "x" * 2001}, 400),
    ({**ASK, "model": "gpt-nonsense"}, 400),
])
def test_bad_requests_are_refused_before_any_model_call(fake: FakeClient, tmp_path: Path, body: dict, status: int) -> None:
    r = make_client(fake, tmp_path).post("/api/agent-frameworks/design", json=body, headers=LAB)
    assert r.status_code == status, r.text
    assert fake.calls == []


def test_design_needs_the_lab_header_and_budget(fake: FakeClient, tmp_path: Path) -> None:
    assert make_client(fake, tmp_path).post("/api/agent-frameworks/design", json=ASK,
                                            headers={"host": "localhost:8000"}).status_code == 403
    assert make_client(fake, tmp_path / "spent", budget=0).post("/api/agent-frameworks/design", json=ASK,
                                                      headers=LAB).status_code == 429
    assert fake.calls == []


@pytest.mark.parametrize("final, chunks, expected", [
    (stopped("refusal"), ["x"], "declined"),
    (stopped("end_turn", ""), [" ", ""], "empty reply"),
])
def test_refusals_and_empty_replies_end_in_an_error_that_still_reports_the_cost(
        fake: FakeClient, tmp_path: Path, final: Message, chunks: list[str], expected: str) -> None:
    with_reply(fake, chunks, final)
    last = events(make_client(fake, tmp_path).post("/api/agent-frameworks/design", json=ASK, headers=LAB))[-1]
    assert last["type"] == "error" and expected in last["message"] and last["cost_usd"] > 0


def test_a_reply_cut_off_at_the_token_limit_says_so(fake: FakeClient, tmp_path: Path) -> None:
    with_reply(fake, ["def main():"], stopped("max_tokens"))
    last = events(make_client(fake, tmp_path).post("/api/agent-frameworks/design", json=ASK, headers=LAB))[-1]
    assert last["type"] == "done" and last["truncated"] is True


class Breaks:
    """A stream that sends one piece of text, then fails."""

    def __init__(self, error: Exception):
        self.error = error

    def __enter__(self):
        return self

    def __exit__(self, *exc: Any) -> None:
        return None

    @property
    def text_stream(self):
        yield "## Design"
        raise self.error


@pytest.mark.parametrize("error, expected", [
    (anthropic.APIStatusError("overloaded", response=httpx.Response(400, request=httpx.Request("POST", "http://x")),
                              body=None), "API error 400"),
    (RuntimeError("socket closed"), "socket closed"),
])
def test_an_error_part_way_through_ends_the_stream_with_an_error_and_charges_an_estimate(
        error: Exception, expected: str) -> None:
    spend = SpendTracker(1.0)
    gateway = ClaudeGateway(FakeClient())
    gateway.stream = lambda **params: Breaks(error)  # type: ignore[method-assign]
    got = list(fd.FrameworkDesignerService(gateway, spend).design("langgraph", ASK["request"], "claude-haiku-5-5"))
    assert [e["type"] for e in got] == ["context", "text", "error"]
    assert expected in got[-1]["message"]
    assert got[-1]["cost_usd"] > 0 and spend.spent_usd == got[-1]["cost_usd"]  # the examples went in: they cost


def test_an_error_before_any_text_charges_nothing() -> None:
    spend = SpendTracker(1.0)
    gateway = ClaudeGateway(FakeClient())

    def refuse(**params: Any):
        raise RuntimeError("no connection")

    gateway.stream = refuse  # type: ignore[method-assign]
    got = list(fd.FrameworkDesignerService(gateway, spend).design("langgraph", ASK["request"], "claude-haiku-5-5"))
    assert got[-1] == {"type": "error", "message": "RuntimeError: no connection", "cost_usd": None} and spend.spent_usd == 0


def test_a_page_that_leaves_mid_reply_is_still_charged_for_what_was_made() -> None:
    spend = SpendTracker(1.0)
    gateway = ClaudeGateway(FakeClient())
    gateway.stream = lambda **params: FakeStream(["## Design", " more"], message("claude-haiku-5-5"))  # type: ignore
    events = fd.FrameworkDesignerService(gateway, spend).design("langgraph", ASK["request"], "claude-haiku-5-5")
    assert next(events)["type"] == "context" and next(events)["type"] == "text"
    events.close()  # what Starlette does when the client disconnects
    assert spend.spent_usd > 0


def test_models_other_than_claude_get_no_cache_marker() -> None:
    fake = FakeClient()
    service = fd.FrameworkDesignerService(ClaudeGateway(fake), SpendTracker(1.0))
    list(service._stream("langgraph", ASK["request"], "some-local-model"))
    _, params = fake.calls[-1]
    assert "cache_control" not in params["system"][1]


def test_long_example_sets_stop_at_the_first_file_that_does_not_fit(monkeypatch, tmp_path: Path) -> None:
    here = tmp_path / "x"
    here.mkdir()
    (here / "NOTES.md").write_text("# X\n" + "n" * 500)
    (here / "00_hello.py").write_text("a" * 100)
    (here / "01_structured.py").write_text("b" * 400)
    (here / "02_tools.py").write_text("c" * 10)  # would fit, but follows one that did not: left out, no gap
    monkeypatch.setattr(fd, "SDK_DIR", tmp_path)
    monkeypatch.setattr(fd, "MAX_CONTEXT_CHARS", 800)
    _, used, skipped = fd.build_context("x")
    assert used == ["NOTES.md", "00_hello.py"] and skipped == ["01_structured.py", "02_tools.py"]
    monkeypatch.setattr(fd, "MAX_CONTEXT_CHARS", 10)  # the notes alone are too long: they still go in, first
    _, used, skipped = fd.build_context("x")
    assert used == ["NOTES.md"] and skipped == ["00_hello.py", "01_structured.py", "02_tools.py"]


def test_the_examples_are_read_again_only_when_a_file_changes(monkeypatch, tmp_path: Path) -> None:
    here = tmp_path / "x"
    here.mkdir()
    (here / "NOTES.md").write_text("# X\n")
    script = here / "00_hello.py"
    script.write_text("print('one')\n")
    monkeypatch.setattr(fd, "SDK_DIR", tmp_path)
    first = fd.build_context("x")
    reads: list[Path] = []
    real = Path.read_text
    monkeypatch.setattr(Path, "read_text", lambda self, *a, **k: reads.append(self) or real(self, *a, **k))
    assert fd.build_context("x") == first and reads == []  # unchanged: nothing read again
    script.write_text("print('two, and longer')\n")
    assert "two, and longer" in fd.build_context("x")[0] and script in reads  # changed: read again


def test_a_folder_whose_notes_have_no_heading_is_named_by_its_folder(monkeypatch, tmp_path: Path) -> None:
    (tmp_path / "plain").mkdir()
    (tmp_path / "plain" / "NOTES.md").write_text("no heading here\n")
    (tmp_path / "empty").mkdir()
    (tmp_path / "empty" / "NOTES.md").write_text("")
    (tmp_path / "no-notes").mkdir()
    (tmp_path / "plain" / "01_structured.py").write_bytes(b"# caf\xe9 in Latin-1\n")
    monkeypatch.setattr(fd, "SDK_DIR", tmp_path)
    assert fd.frameworks() == ["empty", "plain"]
    assert "caf\ufffd" in fd.build_context("plain")[0]  # a file not in UTF-8 is read, not a 500
    assert fd.framework_name("plain") == "plain" and fd.framework_name("empty") == "empty"
    monkeypatch.setattr(fd, "SDK_DIR", tmp_path / "not-there")
    assert fd.frameworks() == []  # a copy of the backend without examples/ lists none


class BreaksAtOnce(Breaks):
    """A stream that opens, then fails before any text."""

    @property
    def text_stream(self):
        raise self.error
        yield  # pragma: no cover


def test_a_stream_that_opens_then_fails_before_any_text_still_charges_the_input_it_was_sent() -> None:
    spend = SpendTracker(1.0)
    gateway = ClaudeGateway(FakeClient())
    gateway.stream = lambda **params: BreaksAtOnce(RuntimeError("timed out"))  # type: ignore[method-assign]
    got = list(fd.FrameworkDesignerService(gateway, spend).design("langgraph", ASK["request"], "claude-haiku-5-5"))
    assert [e["type"] for e in got] == ["context", "error"]
    assert got[-1]["cost_usd"] > 0 and spend.spent_usd == got[-1]["cost_usd"]


def test_unreadable_examples_end_in_a_clean_error_line(monkeypatch) -> None:
    def unreadable(folder: str):
        raise PermissionError("Permission denied: NOTES.md")

    monkeypatch.setattr(fd, "build_context", unreadable)
    fake = FakeClient()
    got = list(fd.FrameworkDesignerService(ClaudeGateway(fake), SpendTracker(1.0)).design(
        "langgraph", ASK["request"], "claude-haiku-5-5"))
    assert got == [{"type": "error", "message": "Could not read the langgraph examples: Permission denied: NOTES.md"}]
    assert fake.calls == []
