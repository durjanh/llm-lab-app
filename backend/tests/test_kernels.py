"""The kernel lab: the boards' plan checks, and the routes with a scripted model and a fake harness in place of
run_kernel.py, so no GPU and no paid calls."""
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
from backend.app.services.kernels import KernelLab, board_brief, boards, feedback
from backend.app.services.lora import LoraService
from backend.app.services.runs import RunRegistry, RunStreamer
from backend.app.settings import Settings
from backend.tests.test_aftercare import ScriptedClient, text
from backend.tests.test_api import LAB

SOURCE = boards.BOARDS["grayscale"]["starter"]["source"]
PLAN = boards.BOARDS["grayscale"]["starter"]["plan"]
CHECK = {"board": "grayscale", "source": SOURCE, "plan": PLAN}


def answer(source: str = SOURCE, plan: list | None = None, explanation: str = "One thread per pixel.") -> list:
    return [text(json.dumps({"explanation": explanation, "source": source, "plan": plan or PLAN}))]


class FakeHarness:
    """Stands in for run_kernel.py: each call reports the next scripted outcome."""

    def __init__(self, outcomes: list[str], hold: threading.Event | None = None):
        self.outcomes, self.hold, self.jobs = outcomes, hold, []

    def __call__(self, argv: list[str], job: str, on_line: Callable[[dict], None], cancelled: threading.Event,
                 timeout_s: float) -> int:
        self.jobs.append(json.loads(job))
        if self.hold:
            self.hold.wait(5)
        outcome = self.outcomes.pop(0) if self.outcomes else "correct"
        if outcome == "oserror":
            raise OSError("no python")
        if outcome == "silent":
            return -9
        if outcome == "compile":
            on_line({"type": "compile", "ok": False, "message": "error: use of undeclared identifier 'oops'"})
        elif outcome == "rejected":
            on_line({"type": "rejected", "problems": ["Dispatch 1 is not an object."]})
        elif outcome == "error":
            on_line({"type": "error", "message": "RuntimeError: This harness needs an Apple GPU (MPS)."})
            return 1
        else:
            on_line({"type": "compile", "ok": True})
            if outcome == "wrong":
                on_line({"type": "wrong", "n": 4096, "position": 7, "expected": 0.5, "got": 0.0, "wrong": 12})
            else:
                on_line({"type": "size", "n": 4096, "us": 20.0, "reference_us": 40.0, "speedup": 2.0})
        on_line({"type": "result", "correct": outcome == "correct", "score": 2.0 if outcome == "correct" else None})
        return 0


def make(tmp_path: Path, harness: Any, script: list | None = None, budget: float = 1.0,
         installed: bool = True) -> tuple[TestClient, KernelLab]:
    settings = Settings(port=8000, budget_usd=budget, generated_dir=tmp_path, frontend_dist=tmp_path / "dist",
                        models_dir=tmp_path / "no-models")
    app = create_app(settings, client=ScriptedClient(script or []))
    python = tmp_path / "python"
    if installed:
        python.write_text("")
    streamer = RunStreamer(RunRegistry(), 0.05)
    c = app.state.container
    lora = LoraService(tmp_path / "lora", streamer, venv_python=python, runner=lambda *a: 0)
    service = KernelLab(c.kernels.claude, c.spend, tmp_path / "kernels", lora, streamer, runner=harness)
    app.dependency_overrides[deps.kernels] = lambda: service
    return TestClient(app, base_url="http://localhost:8000"), service


def events(response: Any) -> list[dict]:
    return [json.loads(line) for line in response.text.splitlines() if line.strip()]


def test_thread_counts_allow_only_arithmetic_in_n() -> None:
    assert boards.threads_for("n", 100) == 100
    assert boards.threads_for("cdiv(n, 1024) * 256", 5000) == 5 * 256
    assert boards.threads_for("n // 4 + 32 - 1", 100) == 56
    for bad in ("__import__('os')", "n ** 2", "cdiv(n, 0)", "n // 0", "x", "1.5", "True", "max(n, 1)",
                "cdiv(n, 4, k=1)"):
        with pytest.raises((ValueError, SyntaxError)):
            boards.threads_for(bad, 10)


def test_plans_are_checked_against_the_source() -> None:
    assert boards.check_plan(PLAN, SOURCE, 4096) == []
    assert boards.check_plan(PLAN, "", 10) == ["The source is empty."]
    assert "longer than" in boards.check_plan(PLAN, "x" * 50_000, 10)[0]
    assert "1 to 6" in boards.check_plan([], SOURCE, 10)[0]
    problems = boards.check_plan(["x", {"kernel": "nope", "threads": "n * n * n", "group": 100}], SOURCE, 1 << 24)
    assert len(problems) == 4 and "not an object" in problems[0] and "nope" in problems[1]
    assert "threadgroup size" in problems[2] and "the most is" in problems[3]
    assert "cannot be read" in boards.check_plan([{"kernel": "gray", "threads": "y", "group": 32}], SOURCE, 1)[0]
    assert all(boards.check_plan(b["starter"]["plan"], b["starter"]["source"], b["sizes"][-1]) == []
               for b in boards.BOARDS.values())  # every starter is a valid submission


def test_info_lists_the_boards_with_their_starters(tmp_path: Path) -> None:
    client, _ = make(tmp_path, FakeHarness([]))
    info = client.get("/api/kernels/info", headers=LAB).json()
    assert [b["id"] for b in info["boards"]] == ["vectorsum", "prefixsum", "grayscale", "histogram"]
    assert info["boards"][1]["starter"]["plan"][0]["kernel"] == "scan_serial" and info["leaderboard"] == {}
    assert "PrefixSum" in board_brief("prefixsum") and "16,777,216" in board_brief("prefixsum")


def test_checking_your_kernel_is_free_and_a_correct_one_goes_on_the_leaderboard(tmp_path: Path) -> None:
    harness = FakeHarness(["correct", "wrong", "correct"])
    client, service = make(tmp_path, harness, budget=0.0)  # no budget, and still allowed: no model is called
    got = events(client.post("/api/kernels/check", headers=LAB, json=CHECK))
    assert [e["type"] for e in got] == ["run", "check-compile", "check-size", "check-result", "done"]
    assert got[-1] == {"type": "done", "correct": True, "score": 2.0}
    assert harness.jobs[0] == {"board": "grayscale", "source": SOURCE, "plan": PLAN}
    wrong = events(client.post("/api/kernels/check", headers=LAB, json=CHECK))
    assert wrong[-1] == {"type": "done", "correct": False, "score": None}
    events(client.post("/api/kernels/check", headers=LAB, json=CHECK))  # the same source again: kept once
    [entry] = service.leaderboard()["grayscale"]
    assert entry["by"] == "you" and entry["score"] == 2.0 and entry["sizes"][0]["speedup"] == 2.0


@pytest.mark.parametrize("outcome, words", [
    ("silent", "exit code -9"), ("oserror", "Could not start"), ("error", "needs an Apple GPU"),
])
def test_a_harness_that_fails_says_why(tmp_path: Path, outcome: str, words: str) -> None:
    client, _ = make(tmp_path, FakeHarness([outcome]))
    last = events(client.post("/api/kernels/check", headers=LAB, json=CHECK))[-1]
    assert last["type"] == "error" and words in last["message"]


def test_bad_submissions_are_refused_before_the_gpu(tmp_path: Path) -> None:
    client, service = make(tmp_path, FakeHarness([]))
    bad_plan = {**CHECK, "plan": [{"kernel": "missing", "threads": "n", "group": 256}]}
    assert client.post("/api/kernels/check", headers=LAB, json=bad_plan).status_code == 400
    assert client.post("/api/kernels/check", headers=LAB, json={**CHECK, "board": "matmul"}).status_code in (400, 422)
    assert client.post("/api/kernels/check", json=CHECK).status_code in (400, 403)  # the lab-page guard
    with pytest.raises(ApiError):
        service._validate("matmul", SOURCE, PLAN)
    with pytest.raises(ApiError):
        service.agent("matmul", 1, None)
    client2, _ = make(tmp_path / "b", FakeHarness([]), installed=False)
    assert client2.post("/api/kernels/check", headers=LAB, json=CHECK).status_code == 503
    service.streamer = None
    with pytest.raises(ApiError):
        service.check("grayscale", SOURCE, PLAN)


def test_the_model_improves_its_kernel_from_the_harness_findings(tmp_path: Path) -> None:
    harness = FakeHarness(["compile", "wrong", "correct"])
    script = [answer(explanation="First go."), answer(), answer(explanation="Fixed the bounds.")]
    client, service = make(tmp_path, harness, script)
    got = events(client.post("/api/kernels/agent", headers=LAB, json={"board": "grayscale", "rounds": 3,
                                                                       "model": "claude-haiku-5-5"}))
    verdicts = [e for e in got if e["type"] == "verdict"]
    assert [v["correct"] for v in verdicts] == [False, False, True]
    assert "did not compile" in verdicts[0]["feedback"] and "position 7 should be 0.5" in verdicts[1]["feedback"]
    assert got[-1]["type"] == "done" and got[-1]["best"] == 2.0 and got[-1]["cost_usd"] > 0
    assert service.leaderboard()["grayscale"][0]["by"] == "claude-haiku-5-5"
    calls = service.claude.client.calls  # type: ignore[attr-defined]
    last = calls[-1][1]["messages"]
    assert "starter: correct but slow" in last[0]["content"] and "position 7" in last[4]["content"]


def test_a_kernel_on_the_leaderboard_is_the_one_to_beat(tmp_path: Path) -> None:
    client, service = make(tmp_path, FakeHarness(["correct"]), [answer()])
    service._record("grayscale", {"score": 3.5, "source": "kernel void best(", "plan": PLAN, "by": "you", "at": 1,
                                  "sizes": []})
    events(client.post("/api/kernels/agent", headers=LAB, json={"board": "grayscale", "rounds": 1}))
    first = service.claude.client.calls[0][1]["messages"][0]["content"]  # type: ignore[attr-defined]
    assert "best on the leaderboard, score 3.5x" in first and "kernel void best(" in first


def test_an_answer_that_is_not_a_kernel_gets_another_chance(tmp_path: Path) -> None:
    harness = FakeHarness(["correct"])
    script = [([text('{"explanation": "cut off')], "max_tokens"), answer(plan=[{"kernel": "nope", "threads": "n",
                                                                                "group": 256}]), answer()]
    client, _ = make(tmp_path, harness, script)
    got = events(client.post("/api/kernels/agent", headers=LAB, json={"board": "grayscale", "rounds": 3}))
    candidates = [e for e in got if e["type"] == "candidate"]
    assert "stopped at its length limit" in candidates[0]["explanation"]
    verdicts = [e for e in got if e["type"] == "verdict"]
    assert "rejected" in verdicts[0]["feedback"] and verdicts[1]["correct"] and len(harness.jobs) == 1


def test_an_api_error_or_an_empty_budget_stops_the_rounds(tmp_path: Path) -> None:
    client, _ = make(tmp_path, FakeHarness([]), [ValueError("unexpected")])
    last = events(client.post("/api/kernels/agent", headers=LAB, json={"board": "grayscale", "rounds": 2}))[-1]
    assert last == {"type": "error", "message": "ValueError: unexpected"}  # found in coverage: it escaped the handler
    client2, service2 = make(tmp_path / "b", FakeHarness(["wrong"]), [answer(), answer()], budget=1.0)
    real = service2.spend.charge

    def spend_it_all(message: Any, model: str, price: Any = None) -> float | None:
        cost = real(message, model, price)
        service2.spend.spent_usd = service2.spend.budget_usd  # this call used up the budget
        return cost

    service2.spend.charge = spend_it_all  # type: ignore[method-assign]
    got = events(client2.post("/api/kernels/agent", headers=LAB, json={"board": "grayscale", "rounds": 2}))
    assert got[-1]["type"] == "error" and "budget" in got[-1]["message"]
    assert client2.post("/api/kernels/agent", headers=LAB, json={"board": "grayscale"}).status_code == 429


def test_one_run_on_the_gpu_at_a_time_and_cancel_stops_it(tmp_path: Path) -> None:
    hold = threading.Event()
    client, service = make(tmp_path, FakeHarness(["correct"], hold=hold))
    assert client.post("/api/kernels/cancel", headers=LAB).json() == {"cancelled": False}
    got: list[dict] = []
    first = threading.Thread(target=lambda: got.extend(events(client.post("/api/kernels/check", headers=LAB,
                                                                          json=CHECK))))
    first.start()
    for _ in range(200):
        if service.gpu.locked():
            break
        time.sleep(0.01)
    assert client.post("/api/kernels/check", headers=LAB, json=CHECK).status_code == 409
    assert client.post("/api/kernels/cancel", headers=LAB).json() == {"cancelled": True}
    hold.set()
    first.join(5)
    assert not service.gpu.locked()
    assert got[-1] == {"type": "error", "message": "Cancelled."}  # found in review: shown as a wrong kernel
    assert service.leaderboard() == {}


def test_a_cancelled_agent_stops_between_rounds(tmp_path: Path) -> None:
    client, service = make(tmp_path, FakeHarness(["wrong", "wrong"]), [answer(), answer()])
    original = service._harness

    def harness_then_cancel(*args: Any) -> dict:
        found = original(*args)
        args[3].cancel()  # the page went while the kernel was being checked
        return found

    service._harness = harness_then_cancel  # type: ignore[method-assign]
    got = events(client.post("/api/kernels/agent", headers=LAB, json={"board": "grayscale", "rounds": 2}))
    assert not [e for e in got if e["type"] in ("verdict", "done")]


def test_a_lock_taken_between_the_check_and_the_work_is_reported(tmp_path: Path) -> None:
    _, service = make(tmp_path, FakeHarness([]))
    stream = service.check("grayscale", SOURCE, PLAN)
    service.gpu.acquire()
    try:
        assert "GPU is busy" in "".join(stream)
    finally:
        service.gpu.release()


def test_feedback_for_each_finding() -> None:
    assert feedback({"error": "boom"}) == "The harness stopped: boom"
    assert "Make it faster" in feedback({"correct": True, "score": 1.5, "sizes": [
        {"n": 1024, "us": 1.0, "reference_us": 2.0, "speedup": 2.0}]})


def test_a_broken_leaderboard_file_reads_as_empty(tmp_path: Path) -> None:
    _, service = make(tmp_path, FakeHarness([]))
    service.root.mkdir(parents=True)
    service.board_file.write_text("[1, 2]")
    assert service.leaderboard() == {}
    service.board_file.write_text("{oops")
    assert service.leaderboard() == {}


LORA_PYTHON = Path(__file__).resolve().parents[2] / "examples" / "lora" / ".venv" / "bin" / "python"


@pytest.mark.skipif(not LORA_PYTHON.exists(), reason="needs the LoRA environment (PyTorch) and an Apple GPU")
def test_the_real_harness_passes_a_starter_and_catches_a_wrong_kernel() -> None:
    from backend.app.services.kernels import harness_runner

    def run(source: str) -> list[dict]:
        got: list[dict] = []
        job = {**CHECK, "source": source, "sizes": [4096], "runs": 3}
        harness_runner([str(LORA_PYTHON), str(Path(boards.__file__).parent / "run_kernel.py")], json.dumps(job),
                       got.append, threading.Event(), 120)
        return got

    good = run(SOURCE)
    if any(e.get("type") == "error" and "MPS" in e.get("message", "") for e in good):
        pytest.skip("no Apple GPU here")
    assert good[-1] == {"type": "result", "correct": True, "score": good[-1]["score"]}
    wrong = run(SOURCE.replace("0.1140f", "0.2f"))
    assert [e["type"] for e in wrong][-2:] == ["wrong", "result"] and wrong[-2]["n"] == 4096


def test_the_boards_load_once_and_a_harness_rejection_is_reported(tmp_path: Path) -> None:
    from backend.app.services.kernels import _load_boards

    assert _load_boards() is boards
    client, _ = make(tmp_path, FakeHarness(["rejected"]))
    got = events(client.post("/api/kernels/check", headers=LAB, json=CHECK))
    assert {"type": "check-rejected", "problems": ["Dispatch 1 is not an object."]} in got
    assert got[-1] == {"type": "done", "correct": False, "score": None}


def test_a_cancel_during_the_model_call_stops_before_the_next_round(tmp_path: Path) -> None:
    client, service = make(tmp_path, FakeHarness([]), [[text("not a kernel")], answer()])
    real = service.claude.create

    def cancel_then_answer(**params: Any) -> Any:
        service.gpu.current.cancel()  # type: ignore[union-attr]  (the page goes while the model writes)
        return real(**params)

    service.claude.create = cancel_then_answer  # type: ignore[method-assign]
    got = events(client.post("/api/kernels/agent", headers=LAB, json={"board": "grayscale", "rounds": 2}))
    assert len([e for e in got if e["type"] == "candidate"]) == 1 and not [e for e in got if e["type"] == "done"]


def test_only_the_labs_models_are_called_and_the_gpu_is_shared(tmp_path: Path) -> None:
    from backend.app.services.quant_bench import QuantBench

    client, service = make(tmp_path, FakeHarness([]))
    r = client.post("/api/kernels/agent", headers=LAB, json={"board": "grayscale", "model": "gpt-nonexistent"})
    assert r.status_code == 400 and "lab's models" in r.json()["error"]["message"]  # found in review
    bench = QuantBench(service.lora, service.streamer)
    assert bench.gpu is service.gpu is service.lora.gpu  # found in review: each lab had its own lock
    service.lora.gpu.acquire()  # a measurement, a replay or training is on the GPU
    try:
        busy = client.post("/api/kernels/check", headers=LAB, json=CHECK)
        assert busy.status_code == 409 and "GPU is busy" in busy.json()["error"]["message"]
    finally:
        service.lora.gpu.release()
