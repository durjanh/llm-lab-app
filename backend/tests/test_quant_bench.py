"""4-bit serving, measured: the bench's routes with a fake runner in place of the script, so no PyTorch and no GPU."""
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
from backend.app.services.lora import LoraService
from backend.app.services.quant_bench import QuantBench
from backend.app.services.runs import RunRegistry, RunStreamer
from backend.app.settings import Settings
from backend.tests.test_aftercare import ScriptedClient
from backend.tests.test_api import LAB

PPL = {"model": "qwen3.5-0.8b", "recipes": ["bf16", "vr-sparsequant"], "tokens": 4096}
SHAPES = {"model": "smollm2-135m", "layer": "down_proj", "dtypes": ["bfloat16"]}


class FakeBench:
    """Stands in for bench_quant.py: reports as the real one does, or fails, or holds until let go."""

    def __init__(self, mode: str = "ok", hold: threading.Event | None = None):
        self.mode, self.hold, self.jobs = mode, hold, []

    def __call__(self, argv: list[str], job: str, on_line: Callable[[dict], None], cancelled: threading.Event,
                 timeout_s: float) -> int:
        j = json.loads(job)
        self.jobs.append(j)
        if self.mode == "oserror":
            raise OSError("no python")
        if self.hold:
            self.hold.wait(5)
            if cancelled.is_set():
                return -9
        if self.mode == "fail":
            on_line({"type": "error", "message": "RuntimeError: MPS out of memory"})
            return 1
        if self.mode == "silent":
            return 2
        if j["action"] == "kvcache":
            for p in j["policies"]:
                on_line({"type": "policy", "policy": p, "perplexity": 11.0, "kept_tokens": j["budget"], "kv_mb": 3.0})
        elif j["action"] == "perplexity":
            for r in j["recipes"]:
                on_line({"type": "recipe", "recipe": r, "perplexity": 9.1, "tokens": j["tokens"], "seconds": 1.0})
        else:
            on_line({"type": "point", "dtype": "bfloat16", "tokens": 1, "us": 12.0, "tflops": 0.15, "gbps": 149.0})
        on_line({"type": "result"})
        return 0


def make(tmp_path: Path, runner: Any, installed: bool = True) -> tuple[TestClient, QuantBench]:
    settings = Settings(port=8000, budget_usd=0.0, generated_dir=tmp_path, frontend_dist=tmp_path / "dist",
                        models_dir=tmp_path / "no-models")
    app = create_app(settings, client=ScriptedClient([]))
    python = tmp_path / "python"
    if installed:
        python.write_text("")
    streamer = RunStreamer(RunRegistry(), 0.05)
    lora = LoraService(tmp_path / "lora", streamer, venv_python=python, runner=lambda *a: 0)
    service = QuantBench(lora, streamer, runner=runner)
    app.dependency_overrides[deps.quant_bench] = lambda: service
    return TestClient(app, base_url="http://localhost:8000"), service


def events(response: Any) -> list[dict]:
    return [json.loads(line) for line in response.text.splitlines() if line.strip()]


def test_info_says_which_models_are_on_disk_and_whether_wikitext_is_kept(tmp_path: Path) -> None:
    client, service = make(tmp_path, FakeBench())
    folder = service.lora.models_dir / "Qwen3.5-0.8B-Base"
    folder.mkdir(parents=True)
    (folder / "model.safetensors-00001-of-00001.safetensors").write_text("")
    info = client.get("/api/quant-bench/info", headers=LAB).json()
    on_disk = {m["id"]: m["on_disk"] for m in info["models"]}
    assert on_disk == {"smollm2-135m": False, "qwen3.5-0.8b": True, "qwen3.5-4b": False}
    assert info["ready"] and not info["wikitext"] and info["recipes"][-1] == "vr-sparsequant"


def test_perplexity_and_shapes_stream_with_the_models_folder_and_repo(tmp_path: Path) -> None:
    runner = FakeBench()
    client, service = make(tmp_path, runner)
    got = events(client.post("/api/quant-bench/perplexity", headers=LAB, json=PPL))
    assert [e["type"] for e in got] == ["run", "recipe", "recipe", "result", "done"]
    job = runner.jobs[0]
    assert job["action"] == "perplexity" and job["repo"] == "Qwen/Qwen3.5-0.8B-Base"
    assert job["model_dir"].endswith("models/Qwen3.5-0.8B-Base") and job["data_dir"].endswith("lora/data")
    assert "model" not in job and job["window"] == 1024
    shapes = events(client.post("/api/quant-bench/shapes", headers=LAB, json=SHAPES))
    assert shapes[1]["type"] == "point" and runner.jobs[1]["layer"] == "down_proj" and shapes[-1]["type"] == "done"


@pytest.mark.parametrize("body", [
    {**PPL, "model": "llama-70b"}, {**PPL, "recipes": []}, {**PPL, "recipes": ["int2"]}, {**PPL, "tokens": 10},
    {**PPL, "window": 4096},
])
def test_bad_requests_are_refused(tmp_path: Path, body: dict) -> None:
    client, _ = make(tmp_path, FakeBench())
    assert client.post("/api/quant-bench/perplexity", headers=LAB, json=body).status_code in (400, 422)


def test_a_bad_model_the_guard_and_a_missing_environment(tmp_path: Path) -> None:
    client, service = make(tmp_path, FakeBench())
    with pytest.raises(ApiError):
        service.run({"action": "shapes", "model": "gpt2"})
    assert client.post("/api/quant-bench/shapes", json=SHAPES).status_code in (400, 403)
    client2, _ = make(tmp_path / "b", FakeBench(), installed=False)
    assert client2.post("/api/quant-bench/shapes", headers=LAB, json=SHAPES).status_code == 503
    service.streamer = None
    with pytest.raises(ApiError):
        service.run(SHAPES)


@pytest.mark.parametrize("mode, words", [
    ("fail", "MPS out of memory"), ("silent", "exit code 2"), ("oserror", "Could not start"),
])
def test_failures_are_reported_in_the_stream(tmp_path: Path, mode: str, words: str) -> None:
    client, service = make(tmp_path, FakeBench(mode))
    last = events(client.post("/api/quant-bench/shapes", headers=LAB, json=SHAPES))[-1]
    assert last["type"] == "error" and words in last["message"] and not service.gpu.locked()


def test_one_measurement_at_a_time_and_cancel_stops_it(tmp_path: Path) -> None:
    hold = threading.Event()
    client, service = make(tmp_path, FakeBench(hold=hold))
    assert client.post("/api/quant-bench/cancel", headers=LAB).json() == {"cancelled": False}
    got: list[dict] = []
    first = threading.Thread(target=lambda: got.extend(events(client.post("/api/quant-bench/shapes", headers=LAB,
                                                                          json=SHAPES))))
    first.start()
    for _ in range(200):
        if service.gpu.locked():
            break
        time.sleep(0.01)
    assert client.post("/api/quant-bench/shapes", headers=LAB, json=SHAPES).status_code == 409
    assert client.post("/api/quant-bench/cancel", headers=LAB).json() == {"cancelled": True}
    hold.set()
    first.join(5)
    assert got[-1] == {"type": "error", "message": "Cancelled."}


def test_a_lock_taken_between_the_check_and_the_work_is_reported(tmp_path: Path) -> None:
    _, service = make(tmp_path, FakeBench())
    stream = service.run(SHAPES)
    service.gpu.acquire()
    try:
        assert "GPU is busy" in "".join(stream)
    finally:
        service.gpu.release()


def test_the_kv_cache_policies_stream_with_their_budget(tmp_path: Path) -> None:
    runner = FakeBench()
    client, _ = make(tmp_path, runner)
    got = events(client.post("/api/quant-bench/kvcache", headers=LAB,
                             json={"policies": ["full", "h2o"], "tokens": 1024, "budget": 128}))
    assert [e["type"] for e in got] == ["run", "policy", "policy", "result", "done"]
    assert runner.jobs[0]["action"] == "kvcache" and runner.jobs[0]["budget"] == 128
    assert client.post("/api/quant-bench/kvcache", headers=LAB,
                       json={"policies": ["full"], "budget": 100}).status_code in (400, 422)
