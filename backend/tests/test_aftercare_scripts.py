"""examples/aftercare/aftercare.py's shared chat loop, run for both engines with fake turns: no network, no keys."""
from __future__ import annotations

import importlib.util
import sys
import types
from pathlib import Path

import pytest

AFTERCARE = Path(__file__).resolve().parents[2] / "examples" / "aftercare"


def load(monkeypatch: pytest.MonkeyPatch, name: str):
    monkeypatch.syspath_prepend(str(AFTERCARE))
    spec = importlib.util.spec_from_file_location(f"{name}_script", AFTERCARE / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    monkeypatch.setitem(sys.modules, f"{name}_script", module)
    spec.loader.exec_module(module)
    return module


@pytest.fixture()
def aftercare(monkeypatch, tmp_path):
    module = load(monkeypatch, "aftercare")
    monkeypatch.setattr(module, "DATABASE", tmp_path / "aftercare.db")
    return module


def test_chat_loop_runs_the_opening_note_then_each_line(aftercare, monkeypatch, capsys):
    lines = iter(["I feel fine", ""])
    monkeypatch.setattr("builtins.input", lambda prompt: next(lines))
    heard = []

    def setup(call):
        def turn(text):
            heard.append(text)
            return "Hello", [{"tool": "look", "args": {"a": 1}, "result": {"ok": True}}]
        return turn, lambda: "3 tokens"

    aftercare.chat_loop("P101", setup, lambda call: f"Banner for {call.patient['name']}")
    out = capsys.readouterr().out
    assert len(heard) == 2 and "I feel fine" in heard[1]
    assert "Banner for" in out and "· look" in out and "Agent: " in out and ". 3 tokens." in out
    assert aftercare.DATABASE.exists()


def test_chat_passes_the_claude_turn_and_usage_text(aftercare, monkeypatch, capsys):
    monkeypatch.setattr("builtins.input", lambda prompt: "")
    monkeypatch.setattr(aftercare.ward, "claude_turn", lambda create, call, model, text, on_response: (
        "Hi", []))
    args = types.SimpleNamespace(patient="P101", model="m")
    aftercare.chat(args, client=types.SimpleNamespace(messages=types.SimpleNamespace(create=None)))
    out = capsys.readouterr().out
    assert "Aftercare follow-up, wave" in out and "input, 0 read from cache" in out


def test_agent_framework_chat_uses_its_own_engine_and_token_line(monkeypatch, capsys, tmp_path):
    for name in ("agent_framework", "agent_framework.foundry", "azure.identity"):
        monkeypatch.setitem(sys.modules, name, types.ModuleType(name))
    sys.modules["agent_framework"].Agent = sys.modules["agent_framework"].tool = object
    sys.modules["agent_framework.foundry"].FoundryChatClient = object
    sys.modules["azure.identity"].DefaultAzureCredential = object
    af = load(monkeypatch, "aftercare_af")
    seen = {}

    class FakeTurns:
        tokens = [1200, 34]

        def __init__(self, call, loop):
            seen["engine"] = call.engine

        def __call__(self, text):
            return "Hi", []

    monkeypatch.setattr(af, "Turns", FakeTurns)
    monkeypatch.setattr(af.aftercare, "DATABASE", tmp_path / "af.db")
    monkeypatch.setattr("builtins.input", lambda prompt: "")
    monkeypatch.setenv("FOUNDRY_MODEL", "gpt-x")
    af.chat(types.SimpleNamespace(patient="P101"))
    out = capsys.readouterr().out
    assert seen["engine"] == "agent-framework"
    assert "Agent Framework (gpt-x)" in out and "1,200 input and 34 output tokens." in out
