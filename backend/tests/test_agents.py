"""Live harness and skills routes, against a scripted fake Claude client: no network, no API key, no cost."""
from __future__ import annotations

import json
import shutil
import threading
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from anthropic.types import Message

from fastapi.testclient import TestClient

from backend.app.main import create_app
from backend.app.services.harness import WEB_PERMISSIONS
from backend.app.services.runs import Run
from backend.app.settings import Settings
from backend.app.shared import harness_script as H
from backend.tests.test_api import LAB, make_client

HARNESS_PROMPT = "You answer questions about numbers"
BASH_PROMPT = "You do the task by running shell commands"


def reply(content: list[dict], stop_reason: str) -> Message:
    return Message.model_validate({
        "id": "msg_test", "type": "message", "role": "assistant", "model": "claude-haiku-5-5", "content": content,
        "stop_reason": stop_reason, "stop_sequence": None, "usage": {"input_tokens": 500, "output_tokens": 50},
        "container": {"id": "container_1", "expires_at": "2026-10-28T12:00:00Z"},
    })


def tool_use(id: str, name: str, **input: Any) -> dict:
    return {"type": "tool_use", "id": id, "name": name, "input": input}


class ScriptedMessages:
    """Answers each agent from its own script, picked by its system prompt."""

    def __init__(self, scripts: dict[str, list[Message]]):
        self.scripts = {key: iter(replies) for key, replies in scripts.items()}
        self.calls: list[dict] = []

    def create(self, **params: Any) -> Message:
        self.calls.append(params)
        key = "skills" if "container" in params else next(k for k in self.scripts if params["system"].startswith(k))
        return next(self.scripts[key])


class Files:
    def retrieve_metadata(self, file_id: str) -> Any:
        return SimpleNamespace(filename="../numbers.xlsx", size_bytes=5)

    def download(self, file_id: str) -> Any:
        return SimpleNamespace(read=lambda: b"xlsx!")


def fake_client(scripts: dict[str, list[Message]]) -> Any:
    messages = ScriptedMessages(scripts)  # the beta path (refusal fallback, for some models) reads the same script
    return SimpleNamespace(messages=messages, beta=SimpleNamespace(messages=messages), files=Files(),
                           models=SimpleNamespace(retrieve=lambda model: {"id": model}))


def client_with(fake: Any, tmp_path: Path, **settings: Any) -> TestClient:
    """Like make_client, with some settings changed."""
    app = create_app(Settings(port=8000, frontend_dist=tmp_path / "no-dist", models_dir=tmp_path / "no-models", **settings),
                     client=fake)
    return TestClient(app, base_url="http://localhost:8000")


def events(response) -> list[dict]:
    return [json.loads(line) for line in response.text.splitlines() if line.strip()]


def test_harness_run_streams_each_step_and_charges(tmp_path: Path) -> None:
    fake = fake_client({HARNESS_PROMPT: [
        reply([tool_use("toolu_1", "multiply", a=3, b=3)], "tool_use"),
        reply([{"type": "text", "text": "3 × 3 = 9."}], "end_turn"),
    ]})
    client = make_client(fake, tmp_path)
    r = client.post("/api/harness/run", json={"scenario": "chain", "number": 3}, headers=LAB)
    assert r.status_code == 200 and r.headers["content-type"].startswith("application/x-ndjson")
    ev = events(r)
    assert [e["type"] for e in ev] == ["run", "task", "request", "tool_use", "result", "request", "verify", "final"]
    assert ev[1]["task"].startswith("Take 3.") and len(ev[1]["tools"]) == 10
    assert ev[4]["content"] == "9" and not ev[4]["is_error"]
    assert ev[-1]["answer"] == "3 × 3 = 9." and ev[-1]["outcome"] == "done" and ev[-1]["verified"] is True
    assert ev[1]["limits"] == {"turns": 10, "budget_usd": ev[1]["limits"]["budget_usd"], "seconds": 300,
                               "compact_at": 0, "verify_rounds": 2}
    history = fake.messages.calls[1]["messages"]  # the same list the harness keeps appending to
    assert [m["role"] for m in history[:3]] == ["user", "assistant", "user"]
    assert history[2]["content"] == [{"type": "tool_result", "tool_use_id": "toolu_1", "content": "9"}]
    assert client.get("/api/status").json()["calls"] == 2


def say(text: str) -> Message:
    return reply([{"type": "text", "text": text}], "end_turn")


def test_the_stop_hook_sends_back_an_answer_with_a_number_no_tool_gave(tmp_path: Path) -> None:
    fake = fake_client({HARNESS_PROMPT: [
        reply([tool_use("toolu_1", "multiply", a=17, b=23)], "tool_use"),
        say("17 × 23 = 391, and one more is 392."),  # 392 was worked out in its head
        say("17 × 23 = 391."),
    ]})
    ev = events(make_client(fake, tmp_path).post("/api/harness/run", json={"number": 17}, headers=LAB))
    checks = [e for e in ev if e["type"] == "verify"]
    assert [c["passed"] for c in checks] == [False, True] and checks[0]["unverified"] == ["392"]
    assert checks[0]["checked"] == ["17", "23", "391", "392"] and checks[1]["unverified"] == []
    notes = [m["content"] for m in fake.messages.calls[-1]["messages"]  # the history, as the harness kept it
             if m["role"] == "user" and isinstance(m["content"], str) and m["content"].startswith(H.VERIFY_NOTE)]
    assert notes == ["Before you finish: 392 is in your answer but in no tool result. Check each with a tool, or "
                     "correct the answer."]
    assert ev[-1]["answer"] == "17 × 23 = 391." and ev[-1]["verified"] is True


def test_an_answer_that_never_verifies_is_accepted_after_the_rounds_and_flagged(tmp_path: Path) -> None:
    fake = fake_client({HARNESS_PROMPT: [say("It is 500 and 600.")] * (H.VERIFY_ROUNDS + 1)})
    ev = events(make_client(fake, tmp_path).post("/api/harness/run", json={"number": 12}, headers=LAB))
    checks = [e for e in ev if e["type"] == "verify"]
    history = fake.messages.calls[-1]["messages"]
    assert len(checks) == H.VERIFY_ROUNDS + 1 and sum("are in your answer" in str(m["content"]) for m in history) == 2
    assert ev[-1]["answer"] == "It is 500 and 600." and ev[-1]["verified"] is False


def test_an_unverified_answer_on_the_last_turn_is_kept_and_flagged_not_lost_to_the_turn_limit(tmp_path: Path) -> None:
    # Found in review: the Stop hook sent the answer back with no turn left, so the run stopped with no answer at all.
    fake = fake_client({HARNESS_PROMPT: [
        reply([tool_use("toolu_1", "multiply", a=17, b=23)], "tool_use"),
        say("17 × 23 = 391, and one more is 392."),
    ]})
    client = make_client(fake, tmp_path)
    client.app.state.container.harness.max_turns = 2
    ev = events(client.post("/api/harness/run", json={"number": 17}, headers=LAB))
    assert [c["passed"] for c in ev if c["type"] == "verify"] == [False]
    assert ev[-1]["answer"] == "17 × 23 = 391, and one more is 392." and ev[-1]["verified"] is False


def test_workers_run_on_the_worker_model_and_each_reply_is_charged_at_its_price(tmp_path: Path) -> None:
    worker = "You are a worker."
    fake = fake_client({
        HARNESS_PROMPT: [reply([tool_use("toolu_1", "math_agent", task="Is 13 prime?")], "tool_use"),
                         say("13 is prime.")],
        worker: [reply([tool_use("toolu_2", "is_prime", n=13)], "tool_use"), say("Yes, 13 is prime.")],
    })
    client = make_client(fake, tmp_path)
    ev = events(client.post("/api/harness/run", json={"scenario": "team", "number": 13, "model": "claude-sonnet-5-5",
                                                      "worker_model": "claude-haiku-5-5"}, headers=LAB))
    assert ev[1]["worker_model"] == "claude-haiku-5-5"
    started = next(e for e in ev if e["type"] == "agent_start")
    assert started["model"] == "claude-haiku-5-5"
    models = [(c["system"][:10], c["model"]) for c in fake.messages.calls]
    assert models == [(HARNESS_PROMPT[:10], "claude-sonnet-5-5"), (worker[:10], "claude-haiku-5-5"),
                      (worker[:10], "claude-haiku-5-5"), (HARNESS_PROMPT[:10], "claude-sonnet-5-5")]
    priced = {e["model"] for e in ev if e["type"] == "request"}
    assert priced == {"claude-sonnet-5-5", "claude-haiku-5-5"}
    bad = client.post("/api/harness/run", json={"worker_model": "gpt-9"}, headers=LAB)
    assert bad.status_code == 400 and "Worker model must be one of" in bad.text


def test_the_long_scenario_compacts_its_context_on_the_page(tmp_path: Path) -> None:
    def grown(content: list[dict], stop: str, tokens: int) -> Message:
        m = reply(content, stop)
        m.usage.input_tokens = tokens
        return m

    fake = fake_client({
        HARNESS_PROMPT: [grown([tool_use("toolu_1", "add", a=12, b=7)], "tool_use", 500),
                         grown([tool_use("toolu_2", "is_prime", n=19)], "tool_use", 1000),
                         say("12, then 19, which is prime.")],
        "You compact": [say("12 + 7 = 19; 19 is prime.")],
    })
    ev = events(make_client(fake, tmp_path).post("/api/harness/run", json={"scenario": "long"}, headers=LAB))
    assert ev[1]["limits"]["compact_at"] == 400 and ev[1]["limits"]["turns"] == 30
    compact = next(e for e in ev if e["type"] == "compact")
    assert compact["summary"] == "12 + 7 = 19; 19 is prime." and compact["tokens"] == 1000
    assert ev[-1]["verified"] is True  # 19 is in the compaction summary, which counts as a source


def test_the_harness_stops_at_its_time_limit() -> None:
    harness = H.Harness(None, "claude-haiku-5-5", max_seconds=1e-9, emit=lambda e: None)
    with pytest.raises(H.StopRun, match="second limit"):
        harness.check_running()
    shutil.rmtree(harness.sandbox, ignore_errors=True)


@pytest.mark.parametrize("claim,sources,ok", [
    ("19", [18.97], True), ("18.97", [18.973665961], True), ("18.98", [18.973665961], False),
    ("1234.5", [1234.5], True), ("392", [391.0], False),
])
def test_a_number_is_grounded_when_a_source_rounds_to_it(claim: str, sources: list[float], ok: bool) -> None:
    assert H.grounded(claim, sources) is ok
    assert H.numbers_in("1,234.5 and -3 but not v2 or 1.2.3") == ["1234.5", "-3", "1.2"]
    # Found in review: a list with no spaces was read as one number, so a right answer was sent back.
    assert H.numbers_in("primes: 37,41,43 and 12-15") == ["37", "41", "43", "12", "15"]


def test_the_web_agent_stays_on_claude_when_the_worker_model_is_not() -> None:
    """Found in review: a GPT worker model gave the web agent a Claude-only server tool, and the run failed."""
    harness = H.Harness(None, "claude-haiku-5-5", worker_model="gpt-test", emit=lambda e: None)
    agents = {a.name: a for a in [H.AgentDefinition("web_agent", "", "", server_tools=[{"name": "web_search"}]),
                                  H.AgentDefinition("math_agent", "", "")]}
    assert harness.model_for(1, agents["web_agent"]) == "claude-haiku-5-5"
    assert harness.model_for(1, agents["math_agent"]) == "gpt-test" and harness.model_for(0) == "claude-haiku-5-5"
    # build_agents picks the web search tool's version by the same rule
    assert H.sub_agent_model("claude-haiku-5-5", "gpt-test", server_tools=True) == "claude-haiku-5-5"
    assert H.sub_agent_model("claude-haiku-5-5", "claude-sonnet-5-5", server_tools=True) == "claude-sonnet-5-5"
    assert H.sub_agent_model("claude-haiku-5-5", None) == "claude-haiku-5-5"
    assert H.build_agents("claude-haiku-5-5", 10, "gpt-test").tools[-1].name == "web_agent"
    shutil.rmtree(harness.sandbox, ignore_errors=True)


def test_the_command_line_shows_the_check_and_takes_the_new_options(monkeypatch: pytest.MonkeyPatch,
                                                                    capsys: pytest.CaptureFixture[str]) -> None:
    H.print_event({"type": "verify", "passed": True, "unverified": []})
    H.print_event({"type": "verify", "passed": False, "unverified": ["392"]})
    out = capsys.readouterr().out
    assert "✓ verified" in out and "✗ not verified: 392" in out
    fake = fake_client({HARNESS_PROMPT: [say("Done: 12.")]})
    monkeypatch.setattr(H, "make_client", lambda: fake)
    monkeypatch.setattr("sys.argv", ["11_harness_loop.py", "12", "--worker-model", "claude-haiku-5-5",
                                     "--max-seconds", "60", "--no-verify", "--latency", "0"])
    H.main()
    out = capsys.readouterr().out
    assert "Assistant: Done: 12." in out and "verified" not in out


def test_bash_command_nobody_answers_is_refused(tmp_path: Path) -> None:
    fake = fake_client({
        HARNESS_PROMPT: [reply([tool_use("toolu_1", "bash_agent", task="Run expr 2 + 2.")], "tool_use"),
                         reply([{"type": "text", "text": "The command was refused."}], "end_turn")],
        BASH_PROMPT: [reply([tool_use("toolu_2", "bash", command="expr 2 + 2")], "tool_use"),
                      reply([{"type": "text", "text": "Refused."}], "end_turn")],
    })
    client = client_with(fake, tmp_path, approval_timeout_s=0.2)
    ev = events(client.post("/api/harness/run", json={"scenario": "bash"}, headers=LAB))
    approval = next(e for e in ev if e["type"] == "approval")
    assert approval["input"] == {"command": "expr 2 + 2"} and approval["reason"] == "no rule matches"
    done = next(e for e in ev if e["type"] == "approval_done")
    assert done == {"type": "approval_done", "id": "toolu_2", "allow": False, "timed_out": True}
    refused = next(e for e in ev if e["type"] == "result" and e["name"] == "bash")
    assert refused["is_error"] and "a person decided" in refused["content"]


def test_rm_is_denied_before_anyone_is_asked() -> None:
    assert H.permission("bash", {"command": "rm -rf build"}, WEB_PERMISSIONS)[0] == "deny"
    assert H.permission("bash", {"command": "expr 2 + 2"}, WEB_PERMISSIONS)[0] == "ask"
    assert H.permission("multiply", {}, WEB_PERMISSIONS)[0] == "allow"


def test_approve_answers_a_waiting_command(tmp_path: Path) -> None:
    client = make_client(fake_client({}), tmp_path)
    registry = client.app.state.container.harness.registry
    run = Run()
    registry.add(run)
    result: list[bool] = []
    waiting = threading.Thread(target=lambda: result.append(
        run.ask(SimpleNamespace(id="toolu_9", name="bash", input={"command": "date"}), "bash_agent 1", 1, "ask")))
    waiting.start()
    run.next_event(timeout=2)  # the approval event: the command is now waiting
    r = client.post("/api/harness/approve", json={"run_id": run.id, "tool_use_id": "toolu_9", "allow": True}, headers=LAB)
    waiting.join(timeout=2)
    registry.remove(run.id)
    assert r.json() == {"ok": True} and result == [True]
    again = client.post("/api/harness/approve", json={"run_id": run.id, "tool_use_id": "toolu_9", "allow": True}, headers=LAB)
    assert again.status_code == 404


def test_skill_run_lists_its_files_and_only_those_download(tmp_path: Path) -> None:
    fake = fake_client({"skills": [reply([
        {"type": "server_tool_use", "id": "srvtoolu_1", "name": "bash_code_execution", "input": {"command": "python make.py"}},
        {"type": "bash_code_execution_tool_result", "tool_use_id": "srvtoolu_1", "content": {
            "type": "bash_code_execution_result", "stdout": "saved", "stderr": "", "return_code": 0,
            "content": [{"type": "bash_code_execution_output", "file_id": "file_1"}]}},
        {"type": "text", "text": "numbers.xlsx is ready."},
    ], "end_turn")]})
    client = make_client(fake, tmp_path)
    ev = events(client.post("/api/skills/run", json={"skill": "xlsx", "upto": 10}, headers=LAB))
    assert [e["type"] for e in ev] == ["run", "task", "request", "step", "output", "says", "files"]
    assert fake.messages.calls[0]["container"] == {"skills": [{"type": "anthropic", "skill_id": "xlsx", "version": "latest"}]}
    assert ev[-1]["files"] == [{"id": "file_1", "name": "numbers.xlsx", "size_bytes": 5}]
    r = client.get("/api/skills/files/file_1", headers=LAB)
    assert r.content == b"xlsx!" and 'filename="numbers.xlsx"' in r.headers["content-disposition"]
    assert client.get("/api/skills/files/file_someone_else", headers=LAB).status_code == 404


@pytest.mark.parametrize("path", ["/api/harness/run", "/api/skills/run", "/api/harness/approve"])
def test_live_routes_only_answer_the_lab_pages(tmp_path: Path, path: str) -> None:
    r = make_client(fake_client({}), tmp_path).post(path, json={}, headers={"host": "localhost:8000"})
    assert r.status_code == 403
