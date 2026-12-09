"""Checks the engineering area's agent loop with a fake Claude client: tool calls, errors, the turn limit and finish."""
import sys
from pathlib import Path
from types import SimpleNamespace as NS

sys.path.insert(0, str(Path(__file__).resolve().parent))
import shared  # noqa: E402


class FakeClient:
    """Replays scripted replies; each reply is a list of content blocks."""

    def __init__(self, replies):
        self.replies, self.sent = list(replies), []
        self.messages = self

    def create(self, **kwargs):
        self.sent.append(kwargs)
        return NS(content=self.replies.pop(0))


def text(t):
    return NS(type="text", text=t)


def use(name, inp, id_="t1"):
    return NS(type="tool_use", name=name, input=inp, id=id_)


AREA = shared.Tool("area", "Area of a rectangle.", {"type": "object"}, lambda w, h: {"area_mm2": w * h})


def test_close_and_number_in():
    assert shared.close(100.5, 100) and not shared.close(110, 100) and not shared.close("x", 1)
    assert shared.close(0.0, 0.0)
    assert shared.number_in("The area is 1,200.0 mm².", 1200) and not shared.number_in("about twelve", 12)
    assert shared.number_in("The minimum is f ≈ −27.33.", -27.3333) and not shared.number_in(None, 1)


def test_agent_calls_the_tool_and_answers():
    client = FakeClient([[use("area", {"w": 30, "h": 40})], [text("The area is 1200 mm².")]])
    result = shared.run_agent("area?", [AREA], client=client)
    assert result.last("area").output == {"area_mm2": 1200} and "1200" in result.text
    sent = client.sent[1]["messages"][-2]["content"][0]
    assert sent["content"] == '{"area_mm2": 1200}' and sent["is_error"] is False


def test_a_tool_error_and_an_unknown_tool_go_back_to_the_model():
    client = FakeClient([[use("area", {"w": 1}, "a"), use("nope", {}, "b")], [text("I could not.")]])
    result = shared.run_agent("area?", [AREA], client=client)
    assert result.last("area") is None and len(result.calls) == 2
    errors = client.sent[1]["messages"][-2]["content"]
    assert all(e["is_error"] for e in errors) and "no tool called nope" in errors[1]["content"]


def test_the_turn_limit_ends_the_loop():
    client = FakeClient([[use("area", {"w": 1, "h": 1})]] * shared.MAX_TURNS)
    result = shared.run_agent("area?", [AREA], client=client)
    assert "turn limit" in result.text and len(result.calls) == shared.MAX_TURNS


def check(r):
    call = r.last("area")
    ok = bool(call) and shared.close(call.output["area_mm2"], 1200) and shared.number_in(r.text, 1200)
    return ok, "1200 mm²" if ok else "wrong"


def test_finish_reports_fail_skip_and_pass(capsys, monkeypatch):
    shared.finish("engineering/x", False, "bad", "t", [AREA], check)
    assert "FAIL engineering/x" in capsys.readouterr().out
    monkeypatch.setattr(shared.config, "HAS_CLAUDE", False)
    shared.finish("engineering/x", True, "ok", "t", [AREA], check)
    assert "SKIP engineering/x: library check passed (ok)" in capsys.readouterr().out
    client = FakeClient([[use("area", {"w": 30, "h": 40})], [text("1200 mm²")]])
    shared.finish("engineering/x", True, "ok", "t", [AREA], check, client=client)
    assert "PASS engineering/x" in capsys.readouterr().out


def test_have_and_docker_ready(monkeypatch):
    assert shared.have("python3") and not shared.have("no-such-program-here")
    monkeypatch.setattr(shared.subprocess, "run", lambda *a, **k: NS(returncode=0))
    assert shared.docker_ready()

    def boom(*a, **k):
        raise OSError

    monkeypatch.setattr(shared.subprocess, "run", boom)
    assert not shared.docker_ready()
