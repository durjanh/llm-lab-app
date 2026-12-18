"""Compressing chat history: each algorithm on the scripted conversation, the free simulation, and the paid probes
with a scripted model and a fake pruning model, so no paid calls and no GPU."""
from __future__ import annotations

import json
import threading
import time
from pathlib import Path
from typing import Any, Callable

import pytest
from fastapi.testclient import TestClient

from backend.app.api import deps
from backend.app.core.errors import ApiError
from backend.app.main import create_app
from backend.app.services import history_compression as hc
from backend.app.services.history_data import PROBES, conversation, grade
from backend.app.services.lora import LoraService
from backend.app.services.quant_bench import QuantBench
from backend.app.services.runs import RunRegistry, RunStreamer
from backend.app.settings import Settings
from backend.tests.test_aftercare import ScriptedClient, text
from backend.tests.test_api import LAB

MSGS = conversation()
RIGHT = ["NW-48213", "the side door", "£80", "Leeds depot, DEP-7731", "Thursday"]


def answers(values: list[str]) -> list[dict]:
    return [text(json.dumps({"answers": values}))]


def pruner(mode: str = "ok", hold: threading.Event | None = None) -> Callable[..., int]:
    def run(argv: list[str], job: str, on_line: Callable[[dict], None], cancelled: threading.Event, t: float) -> int:
        if hold:
            hold.wait(5)
        j = json.loads(job)
        if mode == "ok":
            on_line({"type": "pruned", "texts": [s[: max(1, len(s) // 3)] for s in j["texts"]]})
        else:
            on_line({"type": "error", "message": "RuntimeError: no model"})
        return 0
    return run


def make(tmp_path: Path, script: list | None = None, budget: float = 1.0, prune_mode: str = "ok",
         hold: threading.Event | None = None) -> tuple[TestClient, hc.HistoryCompression]:
    settings = Settings(port=8000, budget_usd=budget, generated_dir=tmp_path, frontend_dist=tmp_path / "dist",
                        models_dir=tmp_path / "no-models")
    app = create_app(settings, client=ScriptedClient(script or []))
    streamer = RunStreamer(RunRegistry(), 0.05)
    python = tmp_path / "python"
    python.write_text("")
    lora = LoraService(tmp_path / "lora", streamer, venv_python=python, runner=lambda *a: 0)
    c = app.state.container
    service = hc.HistoryCompression(c.kernels.claude, c.spend, QuantBench(lora, streamer, pruner(prune_mode, hold)),
                                    streamer)
    app.dependency_overrides[deps.history_compression] = lambda: service
    return TestClient(app, base_url="http://localhost:8000"), service


def events(response: Any) -> list[dict]:
    return [json.loads(line) for line in response.text.splitlines() if line.strip()]


def test_the_conversation_plants_every_probes_facts() -> None:
    everything = " ".join(m["content"] for m in MSGS)
    for p in PROBES:
        assert all(e in everything for e in p["expect"]), p["question"]
    assert MSGS[0]["role"] == "user" and {m["role"] for m in MSGS} == {"user", "assistant", "tool"}
    assert grade("It's NW-48213.", PROBES[0]) and not grade("not in the conversation", PROBES[0])
    assert not grade("x", {"expect": ["x"], "forbid": ["x"]})


def test_each_algorithm_shrinks_the_history_its_own_way() -> None:
    assert hc.compress("keep-all", MSGS) == MSGS
    truncated = hc.compress("truncate", MSGS)
    assert hc.size(truncated) <= hc.BUDGET and truncated[-1] is MSGS[-1] and MSGS[0] not in truncated
    window = hc.compress("window", MSGS)
    assert window[0] is MSGS[0] and window[1:] == MSGS[-hc.RECENT:]
    budget = hc.compress("budget", MSGS)
    assert budget[0] is MSGS[0] and hc.size(budget[1:]) <= hc.BUDGET
    assert {m["turn"] for m in budget[1:]} == {m["turn"] for m in MSGS if m["turn"] >= budget[1]["turn"]}
    cleared = hc.compress("clear-tools", MSGS)
    tools = [m for m in cleared if m["role"] == "tool"]
    assert len(cleared) == len(MSGS) and all("cleared" in m["content"] for m in tools[:-2])
    assert tools[-1]["content"] == [m for m in MSGS if m["role"] == "tool"][-1]["content"]
    rolled = hc.compress("rolling-summary", MSGS, summarise=lambda part: f"{len(part)} messages summarised")
    assert rolled[0]["content"].endswith(f"{len(MSGS) - hc.RECENT} messages summarised")
    seen: list[int] = []
    tree = hc.compress("hierarchical", MSGS, summarise=lambda part: (seen.append(len(part)), "S")[1])
    assert "Summaries of earlier parts" in tree[0]["content"] and len(seen) > 4  # blocks, then their summary
    found = hc.compress("retrieval", MSGS, "Which depot held the parcel?")
    assert any("Leeds depot" in m["content"] for m in found[: -hc.RECENT])
    pruned = hc.compress("prune", MSGS, prune=lambda texts: ["p"] * len(texts))
    assert pruned[0]["content"] == "p" and pruned[-1] is MSGS[-1]
    assert hc.compress("truncate", MSGS[:3]) == MSGS[:3]  # nothing older than the recent messages
    with pytest.raises(ApiError):
        hc.compress("telepathy", MSGS)


def test_a_budget_kept_whole_turns_start_with_the_task() -> None:
    first_turn_only = [m for m in MSGS if m["turn"] >= 20]  # a history whose first message is not turn 1's
    kept = hc.compress("budget", [MSGS[0]] + first_turn_only)
    assert kept[0] is MSGS[0]


def test_the_simulation_counts_tokens_cache_reuse_and_cost() -> None:
    keep = hc.simulate("keep-all", "claude-haiku-5-5")
    window = hc.simulate("window", "not-a-model")  # priced as the default model
    assert len(keep["per_turn"]) == MSGS[-1]["turn"] and keep["per_turn"][0]["cached"] == 0
    assert keep["cache_share"] > 0.8 and keep["cost_cached_usd"] < keep["cost_usd"]
    assert window["final_tokens"] < keep["final_tokens"] and window["cache_share"] < 0.3
    assert hc.simulate("rolling-summary", "claude-haiku-5-5")["estimated"]
    assert hc.common_prefix(MSGS[:3], MSGS[:2] + [{"role": "user", "content": "other"}]) == sum(
        hc.tokens(m["content"]) + 4 for m in MSGS[:2])


def test_messages_alternate_with_tool_results_as_text() -> None:
    out = hc.as_messages(MSGS[:4], "Q?")
    assert [m["role"] for m in out] == ["user", "assistant", "user", "assistant", "user"]
    assert "Tool result (search_orders)" in out[2]["content"] and out[-1] == {"role": "user", "content": "Q?"}
    assert hc.as_messages(MSGS[:3], "Q?")[-1]["content"].endswith("\n\nQ?")  # added to a closing tool result
    assert hc.as_messages([MSGS[1]], "Q?")[0] == {"role": "user", "content": "(earlier conversation)"}
    assert hc.as_messages([], "Q?") == [{"role": "user", "content": "Q?"}]


def test_info_is_free_and_simulates_every_algorithm(tmp_path: Path) -> None:
    client, _ = make(tmp_path, budget=0.0)
    info = client.get("/api/history-compression/info?model=claude-sonnet-5-5", headers=LAB).json()
    assert info["model"] == "claude-sonnet-5-5" and len(info["algorithms"]) == 9 and len(info["probes"]) == 5
    assert info["turns"] == MSGS[-1]["turn"] and info["prune_ready"]


def test_probes_are_answered_from_each_compressed_history_and_graded(tmp_path: Path) -> None:
    script = [answers(RIGHT), [text("Priya Shah, order NW-48213, side door, Thursday.")],
              answers(["NW-48213", "side door", "not in the conversation", "not in the conversation", "Thursday"]),
              answers(RIGHT[:2])]
    client, service = make(tmp_path, script)
    got = events(client.post("/api/history-compression/probe", headers=LAB,
                             json={"algorithms": ["keep-all", "rolling-summary", "prune", "keep-all"]}))
    probed = {e["id"]: e for e in got if e["type"] == "probed"}
    assert probed["keep-all"]["correct"] == [True] * 5 and probed["keep-all"]["summary"] is None
    assert probed["rolling-summary"]["correct"] == [True, True, False, False, True]
    assert "Priya Shah" in probed["rolling-summary"]["summary"] and probed["rolling-summary"]["cost_usd"] > 0
    assert probed["prune"]["correct"] == [True, True, False, False, False]  # two answers given, three left blank
    assert got[-1] == {"type": "done", "model": "claude-haiku-5-5"}


def test_a_failure_in_one_algorithm_does_not_stop_the_others(tmp_path: Path) -> None:
    # A ValueError is not an API error: found in coverage, it escaped the handler and ended the whole run.
    client, _ = make(tmp_path, [ValueError("overloaded"), [text("not json")]], prune_mode="fail")
    got = events(client.post("/api/history-compression/probe", headers=LAB,
                             json={"algorithms": ["window", "prune", "keep-all"]}))
    errors = {e["id"]: e["message"] for e in got if e["type"] == "algorithm-error"}
    assert set(errors) == {"window", "prune"} and "no model" in errors["prune"]
    [kept] = [e for e in got if e["type"] == "probed"]
    assert kept["id"] == "keep-all" and kept["answers"] == [""] * 5 and not any(kept["correct"])


def test_bad_requests_the_budget_and_one_run_at_a_time(tmp_path: Path) -> None:
    client, service = make(tmp_path)
    assert client.post("/api/history-compression/probe", headers=LAB,
                       json={"algorithms": ["telepathy"]}).status_code in (400, 422)
    with pytest.raises(ApiError):
        service.probe([], None)
    client2, _ = make(tmp_path / "b", budget=0.0)
    assert client2.post("/api/history-compression/probe", headers=LAB,
                        json={"algorithms": ["window"]}).status_code == 429
    service.guard.acquire()
    try:
        assert client.post("/api/history-compression/probe", headers=LAB,
                           json={"algorithms": ["window"]}).status_code == 409
    finally:
        service.guard.release()
    stream = service.probe(["window"], None)
    service.guard.acquire()
    try:
        assert "already going" in "".join(stream)
    finally:
        service.guard.release()
    service.streamer = None
    with pytest.raises(ApiError):
        service.probe(["window"], None)


def test_an_empty_budget_and_a_cancel_stop_between_algorithms(tmp_path: Path) -> None:
    client, service = make(tmp_path, [answers(RIGHT)])
    real = service.spend.charge

    def spend_it_all(message: Any, model: str, price: Any = None) -> float | None:
        cost = real(message, model, price)
        service.spend.spent_usd = service.spend.budget_usd
        return cost

    service.spend.charge = spend_it_all  # type: ignore[method-assign]
    got = events(client.post("/api/history-compression/probe", headers=LAB,
                             json={"algorithms": ["keep-all", "window"]}))
    assert got[-1]["type"] == "error" and "budget" in got[-1]["message"]

    hold = threading.Event()
    client2, service2 = make(tmp_path / "c", [answers(RIGHT)], hold=hold)
    assert client2.post("/api/history-compression/cancel", headers=LAB).json() == {"cancelled": False}
    out: list[dict] = []
    t = threading.Thread(target=lambda: out.extend(events(client2.post(
        "/api/history-compression/probe", headers=LAB, json={"algorithms": ["prune", "keep-all"]}))))
    t.start()
    for _ in range(200):
        if service2.guard.locked():
            break
        time.sleep(0.01)
    assert client2.post("/api/history-compression/cancel", headers=LAB).json() == {"cancelled": True}
    hold.set()
    t.join(5)
    assert out[-1] == {"type": "error", "message": "Cancelled."}


def test_only_the_labs_models_and_pruning_waits_its_turn_on_the_gpu(tmp_path: Path) -> None:
    client, service = make(tmp_path, [answers(RIGHT)])
    r = client.post("/api/history-compression/probe", headers=LAB, json={"algorithms": ["window"], "model": "nope"})
    assert r.status_code == 400  # found in review: any model name was called
    service.bench.lora.gpu.acquire()  # another lab is using the GPU
    try:
        got = events(client.post("/api/history-compression/probe", headers=LAB,
                                 json={"algorithms": ["prune", "keep-all"]}))
    finally:
        service.bench.lora.gpu.release()
    errors = {e["id"]: e["message"] for e in got if e["type"] == "algorithm-error"}
    assert "GPU is busy" in errors["prune"] and any(e["type"] == "probed" for e in got)


def test_a_hierarchical_summary_stops_its_calls_at_the_cap(tmp_path: Path) -> None:
    script = [[text(f"summary {i}")] for i in range(20)]
    client, service = make(tmp_path, script)
    real = service.spend.charge

    def spend_it_all(message: Any, model: str, price: Any = None) -> float | None:
        cost = real(message, model, price)
        service.spend.spent_usd = service.spend.budget_usd
        return cost

    service.spend.charge = spend_it_all  # type: ignore[method-assign]
    got = events(client.post("/api/history-compression/probe", headers=LAB, json={"algorithms": ["hierarchical"]}))
    assert len(script) == 19  # one call made. Found in review: every block's summary was paid for after the cap was reached
    assert any(e["type"] == "algorithm-error" and "budget" in e["message"] for e in got)

    script2 = [[text(f"summary {i}")] for i in range(20)]
    client2, service2 = make(tmp_path / "c", script2)
    real2 = service2.spend.charge

    def cancel_after(message: Any, model: str, price: Any = None) -> float | None:
        service2.cancel()  # the person presses Cancel during the first summary
        return real2(message, model, price)

    service2.spend.charge = cancel_after  # type: ignore[method-assign]
    got = events(client2.post("/api/history-compression/probe", headers=LAB, json={"algorithms": ["hierarchical"]}))
    assert len(script2) == 19 and not any(e["type"] == "done" for e in got)


def test_calls_ask_for_low_effort_and_a_reply_spent_on_thinking_is_an_error(tmp_path: Path) -> None:
    client, service = make(tmp_path, [([], "max_tokens"), ([], "refusal"), [text(" ")], answers(RIGHT)])
    sent: list[dict] = []
    real = service.claude

    class Spy:
        def create(self, **params: Any) -> Any:
            sent.append(params)
            return real.create(**params)

    service.claude = Spy()  # type: ignore[assignment]
    got = events(client.post("/api/history-compression/probe", headers=LAB,
                             json={"algorithms": ["rolling-summary", "window", "truncate", "keep-all"]}))
    # Found live: Haiku spent an 800-token summary on thinking, so the summary was empty and every probe failed
    errors = [e["message"] for e in got if e["type"] == "algorithm-error"]
    assert "max_tokens" in errors[0] and "declined" in errors[1] and "empty reply" in errors[2]
    assert [e["id"] for e in got if e["type"] == "probed"] == ["keep-all"]
    assert all(p["output_config"]["effort"] == "low" for p in sent)
    assert sent[0]["max_tokens"] == hc.SUMMARY_TOKENS and sent[-1]["output_config"]["format"]["type"] == "json_schema"
