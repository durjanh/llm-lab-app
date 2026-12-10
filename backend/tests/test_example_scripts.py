"""Shared helpers in examples/: the Agent SDK scripts' key lookup and the SDK comparison's results table."""
from __future__ import annotations

import importlib.util
import sys
from pathlib import Path

import pytest

EXAMPLES = Path(__file__).resolve().parents[2] / "examples"


def load(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_api_key_prefers_the_environment_then_the_env_file_then_exits(monkeypatch, tmp_path):
    common = load("sdk_common", EXAMPLES / "claude-agent-sdk" / "_common.py")
    monkeypatch.setattr(common, "ROOT", tmp_path)
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    with pytest.raises(SystemExit):
        common.api_key()
    (tmp_path / ".env").write_text("OTHER=1\nANTHROPIC_API_KEY='from-file'\n")
    assert common.api_key() == "from-file"
    monkeypatch.setenv("ANTHROPIC_API_KEY", "from-env")
    assert common.api_key() == "from-env"


def test_run_all_orders_rows_by_the_known_order_and_unknown_last(monkeypatch, tmp_path):
    run_all = load("sdks_run_all", EXAMPLES / "sdks" / "run_all.py")
    monkeypatch.setattr(run_all, "HERE", tmp_path)
    monkeypatch.setattr(run_all, "ORDER", ["b", "a"])
    monkeypatch.setattr(run_all, "TASKS", {"t": "x"})
    monkeypatch.setattr(run_all, "run", lambda sdk, task: ("PASS", 1.0))
    monkeypatch.setattr(sys, "argv", ["run_all.py", "zzz", "a", "b"])
    run_all.main()
    rows = [l for l in (tmp_path / "RESULTS.md").read_text().splitlines() if l.startswith("| ") and "SDK" not in l]
    assert [r.split("|")[1].strip() for r in rows] == ["b", "a", "zzz"]
