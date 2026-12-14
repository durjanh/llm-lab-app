"""Shared helpers in examples/: the Agent SDK scripts' key lookup and the SDK comparison's results table."""
from __future__ import annotations

import importlib.util
import json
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
    for name in ["zzz", "a", "b"]:
        (tmp_path / name / ".venv").mkdir(parents=True)
    monkeypatch.setattr(sys, "argv", ["run_all.py", "zzz", "a", "b"])
    run_all.main()
    rows = [l for l in (tmp_path / "RESULTS.md").read_text().splitlines() if l.startswith("| ") and "SDK" not in l]
    assert [r.split("|")[1].strip() for r in rows] == ["b", "a", "zzz"]


def test_run_all_keeps_old_rows_under_their_own_columns_when_tasks_are_added(monkeypatch, tmp_path, capsys):
    run_all = load("sdks_run_all_cols", EXAMPLES / "sdks" / "run_all.py")
    monkeypatch.setattr(run_all, "HERE", tmp_path)
    monkeypatch.setattr(run_all, "ORDER", ["new", "old"])
    monkeypatch.setattr(run_all, "TASKS", ["00_hello", "01_structured"])
    (tmp_path / "RESULTS.md").write_text("# Results\n\n| SDK | 01_structured | 99_gone |\n|---|---|---|\n"
                                         "| old | PASS 3s | PASS 1s |\n| bad | x |\n| unset | PASS 2s | — |\n")
    monkeypatch.setattr(run_all, "run", lambda sdk, task: ("PASS", 1.0))
    (tmp_path / "new" / ".venv").mkdir(parents=True)
    monkeypatch.setattr(sys, "argv", ["run_all.py", "new", "unset"])
    with pytest.raises(SystemExit, match="Not run, as they have no .venv: unset"):  # named but not run: a failure
        run_all.main()
    out = capsys.readouterr().out
    assert "dropped: 99_gone" in out and "unset: no .venv, so not run" in out
    rows = {l.split("|")[1].strip(): l for l in (tmp_path / "RESULTS.md").read_text().splitlines()
            if l.startswith("| ") and "SDK" not in l}
    assert rows["old"] == "| old | — | PASS 3s |"  # the old run had no 00_hello: a dash, and 01 stays in its column
    assert rows["new"] == "| new | PASS 1s | PASS 1s |"
    assert "bad" not in rows  # a row that does not fit its header is dropped
    assert rows["unset"] == "| unset | — | PASS 2s |"  # not set up: its last results stay, not import errors


@pytest.fixture
def shared(monkeypatch):
    """The SDK examples' shared package, imported as the scripts import it."""
    monkeypatch.syspath_prepend(str(EXAMPLES / "sdks"))
    import importlib

    for name in [m for m in sys.modules if m == "shared" or m.startswith("shared.")]:
        monkeypatch.delitem(sys.modules, name)
    return importlib.import_module("shared")


def test_the_handbook_ranks_by_shared_words_without_an_embedding_deployment(shared, monkeypatch):
    from shared import handbook, tasks

    monkeypatch.setattr(handbook, "EMBEDDING_DEPLOYMENT", "")
    found = handbook.search_handbook(tasks.RAG_QUESTION, k=2)
    assert [p["id"] for p in found][0] in {"HB-2", "HB-3"} and len(found) == 2
    assert handbook.as_context(found[:1]).startswith(f"[{found[0]['id']}] ")
    assert handbook.search_handbook("", k=1)[0]["score"] == 0


def test_the_handbook_ranks_by_embeddings_when_a_deployment_is_set_and_embeds_the_passages_once(shared, monkeypatch,
                                                                                               tmp_path):
    from shared import handbook

    monkeypatch.setattr(handbook, "CACHE_DIR", tmp_path / "cache")

    calls = []

    def embed(texts):
        calls.append(len(texts))
        return [[1.0, 0.0] if "24 hours" in t or "escalate" in t else [0.0, 1.0] for t in texts]

    monkeypatch.setattr(handbook, "EMBEDDING_DEPLOYMENT", "embed")
    monkeypatch.setattr(handbook.config, "AZURE_ENDPOINT", "https://example.invalid")
    monkeypatch.setattr(handbook, "_embed", embed)
    monkeypatch.setattr(handbook, "_vectors", {})
    assert handbook.search_handbook("how fast must I escalate", k=1)[0]["id"] == "HB-3"
    handbook.search_handbook("escalate again", k=1)
    assert calls == [len(handbook.PASSAGES), 1, 1]  # the passages once, then only each query
    assert handbook._cosine([0.0, 0.0], [1.0, 0.0]) == 0
    monkeypatch.setattr(handbook, "_vectors", {})  # the next run: the passages come from the saved file
    assert handbook.search_handbook("escalate", k=1)[0]["id"] == "HB-3" and calls[-2:] == [1, 1]
    assert [p.suffix for p in (tmp_path / "cache").iterdir()] == [".json"]  # no half-written file left behind


def test_the_handbook_cache_is_only_a_saving(shared, monkeypatch, tmp_path):
    from shared import handbook

    monkeypatch.setattr(handbook, "EMBEDDING_DEPLOYMENT", "embed")
    monkeypatch.setattr(handbook.config, "AZURE_ENDPOINT", "https://example.invalid")
    monkeypatch.setattr(handbook, "_embed", lambda texts: [[1.0, 0.0] for _ in texts])
    monkeypatch.setattr(handbook, "_vectors", {})
    blocked = tmp_path / "file"
    blocked.write_text("")
    monkeypatch.setattr(handbook, "CACHE_DIR", blocked / "cache")  # a folder that cannot be made
    assert len(handbook.search_handbook("anything")) == 3  # nothing saved, but the search still works
    monkeypatch.setattr(handbook, "CACHE_DIR", tmp_path / "cache")
    monkeypatch.setattr(handbook, "_vectors", {})
    handbook.search_handbook("anything")
    (saved,) = (tmp_path / "cache").iterdir()
    saved.write_text("{not json")  # a damaged file: embedded again and written over, not a crash
    monkeypatch.setattr(handbook, "_vectors", {})
    assert len(handbook.search_handbook("anything")) == 3 and json.loads(saved.read_text())["HB-1"] == [1.0, 0.0]


def test_the_embedding_call_posts_to_the_deployment_with_an_entra_token(shared, monkeypatch):
    import io
    import json as js

    from shared import handbook

    seen = {}

    def urlopen(request, timeout):
        seen.update(url=request.full_url, auth=request.headers["Authorization"], body=js.loads(request.data))
        return io.BytesIO(js.dumps({"data": [{"embedding": [0.5]}]}).encode())

    monkeypatch.setattr(handbook, "EMBEDDING_DEPLOYMENT", "emb")
    monkeypatch.setattr(handbook.config, "AZURE_ENDPOINT", "https://example.invalid")
    monkeypatch.setattr(handbook.config, "azure_token", lambda: "tok")
    monkeypatch.setattr(handbook.urllib.request, "urlopen", urlopen)
    assert handbook._embed(["a"]) == [[0.5]]
    assert seen["url"].startswith("https://example.invalid/openai/deployments/emb/embeddings?api-version=")
    assert seen["auth"] == "Bearer tok" and seen["body"] == {"input": ["a"]}


def test_the_ladder_checks_pass_and_fail_on_what_they_say(shared, capsys):
    from shared import checks

    assert checks.hello_ok("An AI agent is software that acts on its own.")
    assert not checks.hello_ok("Hi.")
    assert checks.stream_ok(3, "ENG-101 has used 53.3% of its budget")
    assert not checks.stream_ok(1, "ENG-101 has used 53.3% of its budget")
    assert checks.memory_ok("It has used 53%.", "I have not been told your name.")
    assert not checks.memory_ok("It has used 53%.", "You are Alex.")
    assert checks.rag_ok("Tell the delivery director within 24 hours [HB-3].")
    assert not checks.rag_ok("Tell someone soon.")
    checks.STEPS.clear()
    assert not checks.workflow_ok("Northgate: 53%, Tom Hughes", "Tom Hughes")  # no steps ran
    for name in ["gather", "client_update", "risk_note", "review"]:
        checks.step(name)
    assert checks.workflow_ok("Northgate: 53%, Tom Hughes", "Tom Hughes")
    assert "  step: review" in capsys.readouterr().out
    checks.STEPS.clear()


def test_the_trace_times_spans_prints_a_timeline_and_feeds_its_check(shared, capsys):
    from shared import checks
    from shared.trace import Trace

    trace = Trace()
    trace.add("model", "chat", 12.34, 100, 20, detail="x" * 200)
    with trace.span("tool", "get_engagement", detail="ENG-101") as span:
        pass
    assert span.ms >= 0 and len(trace.spans[0].detail) == 80
    trace.print()
    out = capsys.readouterr().out
    assert "model chat" in out and "total tokens: in=100 out=20" in out
    assert checks.trace_ok(trace, "ENG-101 used 53.3%")
    assert not checks.trace_ok(Trace(), "ENG-101 used 53.3%")
    Trace().print()  # no model spans with tokens: no total line
    assert "total tokens" not in capsys.readouterr().out


def test_run_uses_the_folders_own_python_or_the_labs_for_codex_and_keeps_the_log_of_a_failure(monkeypatch, tmp_path):
    run_all = load("sdks_run_all_python", EXAMPLES / "sdks" / "run_all.py")
    here = tmp_path / "examples" / "sdks"
    for name in ["own", "codex"]:
        (here / name).mkdir(parents=True)
        (here / name / "00_hello.py").write_text("")
    (here / "own" / "requirements.txt").write_text("# its packages\nlanggraph==1.0\n")
    (here / "codex" / "requirements.txt").write_text("# Python standard library only.\n\n")  # no packages
    monkeypatch.setattr(run_all, "HERE", here)
    seen = []

    def fake_run(args, **kwargs):
        seen.append(args)
        out = "PASS 00_hello" if "/own/" in args[1] else "boom"
        return type("Done", (), {"stdout": out, "stderr": ""})()

    monkeypatch.setattr(run_all.subprocess, "run", fake_run)
    assert run_all.run(here / "own", "00_hello")[0] == "PASS"
    assert run_all.run(here / "codex", "00_hello")[0] == "ERROR"
    assert run_all.run(here / "codex", "02_tools")[0] == "—"  # no script: nothing runs
    assert seen[0][0] == str(here / "own" / ".venv" / "bin" / "python")
    assert seen[1][0] == str(tmp_path / ".venv" / "bin" / "python")  # codex: the lab's own Python
    assert (here / "logs" / "codex-00_hello.log").read_text() == "boom"


def test_run_all_only_reruns_the_named_tasks_and_rejects_unknown_ones(monkeypatch, tmp_path, capsys):
    run_all = load("sdks_run_all_only", EXAMPLES / "sdks" / "run_all.py")
    monkeypatch.setattr(run_all, "HERE", tmp_path)
    monkeypatch.setattr(run_all, "TASKS", ["00_hello", "11_harness"])
    (tmp_path / "x" / ".venv").mkdir(parents=True)
    (tmp_path / "RESULTS.md").write_text("Last run on 2026-01-02\n\n| SDK | 00_hello | 11_harness |\n|---|---|---|\n"
                                         "| x | PASS 2s | — |\n")
    ran = []
    monkeypatch.setattr(run_all, "run", lambda sdk, task: (ran.append(task), ("PASS", 9.0))[1])
    monkeypatch.setattr(sys, "argv", ["run_all.py", "--only", "11_harness", "x"])
    run_all.main()
    assert ran == ["11_harness"]
    assert "| x | PASS 2s | PASS 9s |" in (tmp_path / "RESULTS.md").read_text()
    today = run_all.date.today().isoformat()
    data = json.loads((tmp_path / "RESULTS.json").read_text())
    assert data["ran"] == {"x": {"00_hello": "2026-01-02", "11_harness": today}}  # only the rerun is dated today
    assert data["date"] == today
    monkeypatch.setattr(sys, "argv", ["run_all.py", "--only", "00_hello", "x"])
    run_all.main()  # the dates now come from RESULTS.json, and the one rerun moves on
    assert json.loads((tmp_path / "RESULTS.json").read_text())["ran"]["x"] == {"00_hello": today, "11_harness": today}
    for bad in (["--only", "nope"], ["--only"]):
        monkeypatch.setattr(sys, "argv", ["run_all.py", *bad])
        with pytest.raises(SystemExit, match="--only takes task names"):
            run_all.main()


def test_run_all_runs_several_sdks_at_once_with_jobs_and_writes_a_json_copy(monkeypatch, tmp_path):
    import threading

    run_all = load("sdks_run_all_jobs", EXAMPLES / "sdks" / "run_all.py")
    monkeypatch.setattr(run_all, "HERE", tmp_path)
    monkeypatch.setattr(run_all, "TASKS", ["00_hello", "01_structured"])
    for name in ["a", "b", "c"]:
        (tmp_path / name / ".venv").mkdir(parents=True)
    (tmp_path / "stdlib").mkdir()
    (tmp_path / "stdlib" / "requirements.txt").write_text("# none\n")  # no .venv, and needs none: it runs too
    both = threading.Barrier(2, timeout=5)  # only passes if two SDKs are running at the same moment

    def run(sdk, task):
        if task == "00_hello" and sdk.name in ("a", "b"):
            both.wait()
        return "PASS", 1.0

    monkeypatch.setattr(run_all, "run", run)
    monkeypatch.setattr(sys, "argv", ["run_all.py", "--jobs", "2", "a", "b"])
    run_all.main()
    data = json.loads((tmp_path / "RESULTS.json").read_text())
    assert data["tasks"] == ["00_hello", "01_structured"] and data["local"] is False
    assert data["results"] == {"a": {"00_hello": "PASS 1s", "01_structured": "PASS 1s"},
                               "b": {"00_hello": "PASS 1s", "01_structured": "PASS 1s"}}
    monkeypatch.setattr(run_all, "run", lambda sdk, task: ("PASS", 1.0))
    monkeypatch.setattr(sys, "argv", ["run_all.py"])  # every folder that is ready, the stdlib-only one included
    run_all.main()
    assert set(json.loads((tmp_path / "RESULTS.json").read_text())["results"]) == {"a", "b", "c", "stdlib"}
    for bad in (["--jobs", "0"], ["--jobs", "many"], ["--jobs"]):
        monkeypatch.setattr(sys, "argv", ["run_all.py", *bad])
        with pytest.raises(SystemExit, match="--jobs takes a number"):
            run_all.main()


def test_run_all_on_the_local_model_writes_its_own_results(shared, monkeypatch, tmp_path, capsys):
    from shared import config

    run_all = load("sdks_run_all_local", EXAMPLES / "sdks" / "run_all.py")
    monkeypatch.setattr(run_all, "HERE", tmp_path)
    monkeypatch.setattr(run_all, "TASKS", ["00_hello"])
    (tmp_path / "x" / ".venv").mkdir(parents=True)
    monkeypatch.setattr(run_all, "run", lambda sdk, task: ("PASS", 1.0))
    monkeypatch.setenv("SDK_MODEL", "local")
    monkeypatch.setattr(sys, "argv", ["run_all.py", "--jobs", "3", "x"])
    monkeypatch.setattr(config, "local_server_up", lambda url: True)
    run_all.main()
    assert "on the local model" in (tmp_path / "RESULTS-local.md").read_text()
    assert json.loads((tmp_path / "RESULTS-local.json").read_text())["local"] is True
    assert run_all.CHILD_ENV["SDK_LOCAL_UP"] == "1"  # the scripts are told the server was checked
    assert "--jobs is ignored on the local model" in capsys.readouterr().out
    assert not (tmp_path / "RESULTS.md").exists()  # the hosted results the page shows are left alone


def test_run_all_refuses_a_local_run_when_no_local_server_answers(shared, monkeypatch, tmp_path):
    from shared import config

    run_all = load("sdks_run_all_noserver", EXAMPLES / "sdks" / "run_all.py")
    monkeypatch.setattr(run_all, "HERE", tmp_path)
    monkeypatch.setenv("SDK_MODEL", "local")
    monkeypatch.setattr(sys, "argv", ["run_all.py", "x"])
    monkeypatch.setattr(config, "LOCAL_OPENAI_URL", "http://127.0.0.1:9")  # nothing listens on the discard port

    def never(*a, **k):
        raise AssertionError("must not run anything")

    monkeypatch.setattr(run_all, "run", never)
    with pytest.raises(SystemExit, match="not a local run"):
        run_all.main()
    assert not (tmp_path / "RESULTS-local.md").exists()  # nothing recorded as local


def test_the_harness_gate_denies_then_asks_then_allows_and_records_each_decision(shared):
    from shared import harness

    harness.GATE.clear()
    rules = dict(harness.RULES)
    try:
        harness.RULES["deny"] = ["get_engagement:ENG-999"]
        assert harness.gate("get_engagement", {"engagement_id": "ENG-999"}) == (
            False, "get_engagement is not allowed in this harness.")
        ok, why = harness.gate("log_risk", {"engagement_id": "ENG-101", "severity": "high"})
        assert not ok and "needs a person's approval" in why
        assert harness.gate("log_risk", {"engagement_id": "ENG-107", "severity": "medium"}) == (True, "")
        ok, why = harness.gate("drop_table", {})
        assert not ok and "not on the allow list" in why
        assert [g["decision"] for g in harness.GATE] == ["deny", "ask", "allow", "ask"]
    finally:
        harness.RULES.update(rules)
        harness.GATE.clear()


def test_the_harness_hooks_trim_output_and_check_figures_against_tool_results(shared, monkeypatch):
    from shared import harness

    harness.SOURCES.clear()
    harness.STOPS.clear()
    monkeypatch.setattr(harness, "MAX_TOOL_OUTPUT", 10)
    assert harness.trim("x" * 25) == "x" * 10 + "... [15 more]"
    assert harness.trim({"budget_used_percent": 53.3, "spent_gbp": 96000}).startswith("{'budget_u")
    assert harness.unsupported("53.3% and 53% of the budget, £96,000 spent") == []
    assert harness.unsupported("ENG-107 used 41%") == ["41%"]
    assert harness.STOPS == [[], ["41%"]]
    assert "41%" in harness.stop_note(["41%"])
    harness.SOURCES.clear()
    harness.STOPS.clear()


def test_the_harness_limits_stop_on_calls_and_on_time(shared, monkeypatch):
    from shared import harness

    limits = harness.Limits(max_tool_calls=1)
    limits.check()
    with pytest.raises(harness.LimitReached, match="tool-call limit"):
        limits.check()
    slow = harness.Limits(max_seconds=5, started=0.0)
    monkeypatch.setattr(harness.time, "monotonic", lambda: 10.0)
    with pytest.raises(harness.LimitReached, match="time limit"):
        slow.check()


def test_the_harness_check_needs_the_right_write_the_refusal_the_sub_agent_and_the_stop_hook(shared, capsys):
    from shared import checks, engagements, harness

    engagements.WRITES.clear()
    harness.GATE.clear()
    harness.STOPS.clear()
    try:
        engagements.WRITES.append({"engagement_id": "ENG-107", "severity": "medium", "owner": "Eleni Papadakis"})
        harness.GATE.extend([{"tool": "research", "decision": "allow"}, {"tool": "log_risk", "decision": "ask"}])
        harness.STOPS.append([])
        assert checks.harness_ok("Logged on ENG-107. The high one needs a person's approval.")
        assert not checks.harness_ok("Logged on ENG-107.")  # the refusal is not reported
        engagements.WRITES[0]["owner"] = "Aegean Ports Authority"  # the client, not its partner
        assert not checks.harness_ok("Logged on ENG-107. The high one needs a person's approval.")
    finally:
        engagements.WRITES.clear()
        harness.GATE.clear()
        harness.STOPS.clear()


def test_the_local_switch_needs_no_azure_and_embeds_on_the_local_server(shared, monkeypatch):
    import io
    import json as js

    from shared import config, handbook

    monkeypatch.setattr(config, "LOCAL", True)
    monkeypatch.setattr(config, "AZURE_ENDPOINT", "")
    config.check_ready()  # no Azure endpoint needed
    seen = {}

    def urlopen(request, timeout):
        seen.update(url=request.full_url, body=js.loads(request.data), auth=request.headers.get("Authorization"))
        return io.BytesIO(js.dumps({"data": [{"embedding": [1.0]}]}).encode())

    monkeypatch.setattr(handbook.urllib.request, "urlopen", urlopen)
    assert handbook._embed(["a"]) == [[1.0]]
    assert seen["url"] == f"{config.LOCAL_OPENAI_URL}/embeddings" and seen["auth"] is None
    assert seen["body"] == {"model": config.LOCAL_EMBED_MODEL, "input": ["a"]}
    monkeypatch.setattr(config, "LOCAL", False)
    with pytest.raises(SystemExit, match="AZURE_OPENAI_ENDPOINT"):
        config.check_ready()


def _fresh_config(shared, monkeypatch, env: dict, up: bool):
    """shared.config imported again, with this environment and the local server answering or not."""
    import importlib
    import urllib.request

    for key in ("SDK_MODEL", "SDK_LOCAL_MODEL", "LLM_LAB_LOCAL_MODEL", "SDK_LOCAL_UP"):
        monkeypatch.delenv(key, raising=False)
    for key, value in env.items():
        monkeypatch.setenv(key, value)

    class Answer:
        status = 200

        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return None

    def urlopen(url, timeout):
        if not up:
            raise OSError("connection refused")
        return Answer()

    monkeypatch.setattr(urllib.request, "urlopen", urlopen)
    import shared.config

    return importlib.reload(shared.config)


def test_a_script_run_by_run_all_trusts_its_check_of_the_local_server(shared, monkeypatch):
    # run_all.py has just looked (SDK_LOCAL_UP=1): the script does not look again, so a server it cannot see here
    # (the probe below would fail) still counts as up.
    config = _fresh_config(shared, monkeypatch, {"SDK_MODEL": "local", "SDK_LOCAL_UP": "1"}, up=False)
    assert config.LOCAL and config.CLAUDE_MODEL == config.LOCAL_MODEL
    assert config.LOCAL_OPENAI == {"model": config.LOCAL_MODEL, "base_url": config.LOCAL_OPENAI_URL, "api_key": "local"}


def test_the_local_switch_uses_the_labs_own_local_model(shared, monkeypatch):
    config = _fresh_config(shared, monkeypatch, {"SDK_MODEL": "local", "LLM_LAB_LOCAL_MODEL": "ai/lab-model"}, up=True)
    assert config.LOCAL and config.LOCAL_MODEL == "ai/lab-model" and config.CLAUDE_MODEL == "ai/lab-model"
    config = _fresh_config(shared, monkeypatch, {"SDK_MODEL": "local", "SDK_LOCAL_MODEL": "ai/other"}, up=True)
    assert config.LOCAL_MODEL == "ai/other"


def test_a_malformed_local_address_counts_as_no_server(shared, monkeypatch):
    import urllib.request

    from shared import config

    def bad(url, timeout):
        raise ValueError("unknown url type")

    monkeypatch.setattr(urllib.request, "urlopen", bad)
    assert not config.local_server_up("not a url")


def test_with_no_local_server_the_switch_falls_back_to_hosted_models_and_haiku(shared, monkeypatch, capsys):
    config = _fresh_config(shared, monkeypatch, {"SDK_MODEL": "local"}, up=False)
    assert not config.LOCAL and config.CLAUDE_MODEL == "claude-haiku-5-5"
    assert "no local model server" in capsys.readouterr().err
    config = _fresh_config(shared, monkeypatch, {}, up=False)
    assert not config.LOCAL and config.CLAUDE_MODEL != "claude-haiku-5-5"  # not asked for: the usual model
