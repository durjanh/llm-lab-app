"""From checkpoint to endpoint: the LoRA lab's packaging, serving and replay. The serving script's HTTP server and
batcher (standard library only) run here for real, with a fake decoder in place of the model, so the routes, the
`openai` client and the OpenAI wire format are exercised end to end without PyTorch or a GPU."""
from __future__ import annotations

import importlib.util
import json
import socket
import sys
import textwrap
import threading
import time
from pathlib import Path
from typing import Any, Callable

import httpx
import pytest
from fastapi.testclient import TestClient

from backend.app.api import deps
from backend.app.core.errors import ApiError
from backend.app.gateways.local_endpoint import OpenAIEndpoint
from backend.app.main import create_app
from backend.app.services import lora_serving as serving_module
from backend.app.services.lora import FOLDER, LoraService, data
from backend.app.services.lora_serving import LoraServing, ServerProcess
from backend.app.services.observability import percentile
from backend.app.services.runs import RunRegistry, RunStreamer
from backend.app.settings import Settings
from backend.tests.test_aftercare import ScriptedClient
from backend.tests.test_api import LAB


def _load_serve() -> Any:
    """examples/lora/serve_lora.py, whose server and batcher need no PyTorch."""
    if str(FOLDER) not in sys.path:
        sys.path.insert(0, str(FOLDER))  # it imports lora_data from beside itself
    spec = importlib.util.spec_from_file_location("_serve_lora", FOLDER / "serve_lora.py")
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


serve = _load_serve()
TRAIN, TEST = data.dataset()
ANSWERS = {row["email"]: row["target"] for row in TRAIN + TEST}
ADAPTER = "abcdef012345"
MODEL = f"lab-lora-{ADAPTER}"


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def render(messages: list[dict[str, str]]) -> str:
    if any(m["content"] == "boom" for m in messages):
        raise ValueError("the template cannot render this")
    return "\n".join(f"{m['role']}: {m['content']}" for m in messages)


class FakeDecoder:
    """Answers each request with the right JSON for the email in its prompt, ten characters a piece; or fails."""

    def __init__(self, fail: bool = False, hold: threading.Event | None = None):
        self.fail, self.hold, self.sizes = fail, hold, []

    def __call__(self, batch: list[Any]) -> int:
        self.sizes.append(len(batch))
        if self.hold:
            self.hold.wait(5)
        if self.fail:
            raise RuntimeError("MPS out of memory")
        made = 0
        for r in batch:
            target = next((t for e, t in ANSWERS.items() if e in r.prompt), "Hello there, how can I help?")
            pieces = [target[i:i + 10] for i in range(0, len(target), 10)]
            for p in pieces[: r.max_tokens]:
                r.push(p)
            n = min(len(pieces), r.max_tokens)
            r.finish("length" if n < len(pieces) else "stop", len(r.prompt.split()), n)
            made += n
        return made


class Server:
    """The serving script's endpoint on a free port, in this process."""

    def __init__(self, decoder: Callable[[list[Any]], int], max_batch: int = 8,
                 log: Callable[[dict[str, Any]], None] = lambda e: None, port: int | None = None):
        self.port = port or free_port()
        self.batcher = serve.Batcher(decoder, max_batch, log)
        self.http = serve.make_server(self.port, self.batcher, MODEL, render)
        threading.Thread(target=self.http.serve_forever, daemon=True).start()
        self.url = f"http://127.0.0.1:{self.port}"
        self.up = True

    def alive(self) -> bool:
        return self.up

    def stop(self) -> None:
        if self.up:
            self.up = False
            self.http.shutdown()
            self.http.server_close()
            self.batcher.stop()


@pytest.fixture
def server() -> Any:
    s = Server(FakeDecoder())
    yield s
    s.stop()


def chat(**extra: Any) -> dict[str, Any]:
    return {"model": MODEL, "messages": [{"role": "user", "content": TEST[0]["email"]}], **extra}


# ----- the endpoint itself -----

def test_the_endpoint_speaks_the_openai_wire_format(server: Server) -> None:
    models = httpx.get(f"{server.url}/v1/models").json()
    assert models["data"][0]["id"] == MODEL and httpx.get(f"{server.url}/health").json()["ok"] is True

    pieces = list(OpenAIEndpoint(f"{server.url}/v1").stream(
        MODEL, [{"role": "system", "content": data.SYSTEM}, {"role": "user", "content": TEST[0]["email"]}], 128))
    assert "".join(p.text for p in pieces) == TEST[0]["target"]
    assert [p.finish_reason for p in pieces if p.finish_reason] == ["stop"]
    assert pieces[-1].completion_tokens == len([p for p in pieces if p.text])  # the usage event comes last

    whole = httpx.post(f"{server.url}/v1/chat/completions", json=chat(max_tokens=2)).json()
    assert whole["object"] == "chat.completion" and whole["choices"][0]["finish_reason"] == "length"
    assert whole["choices"][0]["message"]["content"] == TEST[0]["target"][:20] and whole["usage"]["completion_tokens"] == 2
    parts = chat(messages=[{"role": "user", "content": [{"type": "text", "text": TEST[1]["email"]}]}],
                 max_completion_tokens=None)
    assert json.loads(httpx.post(f"{server.url}/v1/chat/completions", json=parts).json()["choices"][0]["message"][
        "content"]) == TEST[1]["answer"]
    raw = httpx.post(f"{server.url}/v1/chat/completions", json=chat(stream=True)).text  # no usage unless asked
    assert raw.endswith("data: [DONE]\n\n") and '"usage"' not in raw


@pytest.mark.parametrize("request_kwargs, status, words", [
    ({"headers": {"Origin": "https://example.com"}, "json": chat()}, 403, "Browsers"),
    ({"headers": {"Host": "evil.example"}, "json": chat()}, 403, "Only this machine"),
    ({"content": json.dumps(chat()), "headers": {"Content-Type": "text/plain"}}, 415, "JSON"),
    ({"content": b"{not json", "headers": {"Content-Type": "application/json"}}, 400, "not valid JSON"),
    ({"content": b"", "headers": {"Content-Type": "application/json"}}, 400, "empty or too large"),
    ({"json": [1, 2]}, 400, "JSON object"),
    ({"json": chat(model="gpt-4o")}, 404, MODEL),
    ({"json": chat(n=2)}, 400, "n must be 1"),
    ({"json": chat(tools=[{"type": "function"}])}, 400, "tools"),
    ({"json": chat(messages=[])}, 400, "non-empty"),
    ({"json": chat(messages=[{"role": "tool", "content": "x"}])}, 400, "role"),
    ({"json": chat(messages=[{"role": "user", "content": 5}])}, 400, "text"),
    ({"json": chat(messages=[{"role": "user", "content": [{"type": "image_url"}]}])}, 400, "text only"),
    ({"json": chat(messages=[{"role": "user", "content": "boom"}])}, 400, "chat template"),
    ({"json": chat(max_tokens=0)}, 400, "max_tokens"),
    ({"json": chat(max_tokens=True)}, 400, "max_tokens"),
    ({"json": chat(max_tokens=10_000)}, 400, "max_tokens"),
])
def test_the_endpoint_refuses_what_it_cannot_serve(server: Server, request_kwargs: dict, status: int,
                                                   words: str) -> None:
    r = httpx.post(f"{server.url}/v1/chat/completions", **request_kwargs)
    assert r.status_code == status and words in r.json()["error"]["message"]


def test_unknown_paths_and_oversized_bodies_are_refused(server: Server) -> None:
    assert httpx.get(f"{server.url}/v2/models").status_code == 404
    assert httpx.post(f"{server.url}/v1/completions", json=chat()).status_code == 404
    with socket.create_connection(("127.0.0.1", server.port)) as sock:  # httpx will not send a false length
        sock.sendall(b"POST /v1/chat/completions HTTP/1.1\r\nHost: 127.0.0.1:%d\r\nContent-Type: application/json"
                     b"\r\nContent-Length: %d\r\n\r\nx" % (server.port, serve.MAX_BODY + 1))
        assert sock.recv(100).startswith(b"HTTP/1.1 413")


def test_a_decoder_failure_reaches_the_client_and_the_server_carries_on() -> None:
    s = Server(FakeDecoder(fail=True))
    try:
        r = httpx.post(f"{s.url}/v1/chat/completions", json=chat())
        assert r.status_code == 500 and "out of memory" in r.json()["error"]["message"]
        streamed = httpx.post(f"{s.url}/v1/chat/completions", json=chat(stream=True)).text
        assert '"error"' in streamed and streamed.endswith("data: [DONE]\n\n")
        with pytest.raises(Exception, match="out of memory"):  # the openai client raises on an error event
            list(OpenAIEndpoint(f"{s.url}/v1").stream(MODEL, [{"role": "user", "content": "hi"}], 8))
        assert httpx.get(f"{s.url}/health").status_code == 200
    finally:
        s.stop()


def test_requests_that_arrive_together_share_a_batch_and_gone_ones_are_skipped() -> None:
    logged: list[dict] = []
    gate = threading.Event()
    decoder = FakeDecoder(hold=gate)
    batcher = serve.Batcher(decoder, 4, logged.append)
    requests = [serve.Request(f"user: {t['email']}", 64) for t in TEST[:7]]
    requests[5].cancelled.set()  # its client went before it was decoded
    for r in requests:
        batcher.submit(r)
    gate.set()
    for r in requests[:5] + requests[6:]:
        assert r.events.get(timeout=5)[0] == "text"
    batcher.stop()
    assert decoder.sizes == [4, 2] and [e["size"] for e in logged] == [4, 2]
    assert logged[0]["tokens"] > 0 and logged[0]["waited_ms"] >= 0 and requests[5].events.empty()


def test_the_batcher_stops_while_gathering_and_skips_a_batch_of_gone_requests() -> None:
    decoder = FakeDecoder()
    batcher = serve.Batcher(decoder, 4, lambda e: None)
    gone = serve.Request("user: hi", 8)
    gone.cancelled.set()
    batcher.queue.put(gone)
    batcher.queue.put(None)  # a stop that arrives while the batch is being gathered
    batcher.thread.join(5)
    assert not batcher.thread.is_alive() and decoder.sizes == []


def test_a_client_that_goes_mid_stream_cancels_its_row(server: Server) -> None:
    class Slow:
        def __init__(self) -> None:
            self.request: Any = None

        def __call__(self, batch: list[Any]) -> int:
            self.request = batch[0]
            for _ in range(2000):  # up to 20 s: far longer than noticing the client went takes
                if batch[0].cancelled.is_set():
                    return 0
                batch[0].push("x" * 4096)
                time.sleep(0.01)
            batch[0].finish("length", 1, 200)
            return 200

    slow = Slow()
    s = Server(slow)
    try:
        with socket.create_connection(("127.0.0.1", s.port)) as sock:
            body = json.dumps(chat(stream=True)).encode()
            sock.sendall(b"POST /v1/chat/completions HTTP/1.1\r\nHost: 127.0.0.1:%d\r\nContent-Type: application/json"
                         b"\r\nContent-Length: %d\r\n\r\n" % (s.port, len(body)) + body)
            seen = b""
            while b"xxxx" not in seen:  # until decoding has begun: one that goes sooner is never decoded at all
                seen = seen[-4:] + sock.recv(4096)
        for _ in range(1000):  # up to 10 s: under coverage's load the request can take a while to arrive
            if slow.request is not None and slow.request.cancelled.is_set():
                break
            time.sleep(0.01)
        assert slow.request is not None, "the request never reached the decoder"
        assert slow.request.cancelled.is_set()
    finally:
        s.stop()


# ----- the service and its routes -----

class FakePackager:
    """Stands in for `serve_lora.py package`: reports, pins two files and writes the manifest."""

    def __init__(self, fail: bool = False, hold: threading.Event | None = None, oserror: bool = False):
        self.fail, self.hold, self.oserror, self.jobs = fail, hold, oserror, []

    def __call__(self, argv: list[str], job: str, on_line: Callable[[dict], None], cancelled: threading.Event,
                 timeout_s: float) -> int:
        if self.oserror:
            raise OSError("no such file")
        j = json.loads(job)
        self.jobs.append(j)
        if self.hold:
            self.hold.wait(5)
            if cancelled.is_set():
                return -9
        if self.fail:
            on_line({"type": "error", "message": "RuntimeError: the adapter does not fit this model"})
            return 1
        on_line({"type": "progress", "step": "Folding the adapter into the base weights"})
        on_line({"type": "file", "name": "model.safetensors", "sha256": "ab" * 32, "bytes": 10})
        checks = [{"name": "Chat template", "ok": True, "detail": "", "guards": ""}]
        on_line({"type": "check", **checks[0]})
        out = Path(j["out_dir"])
        out.mkdir(parents=True, exist_ok=True)
        (out / "manifest.json").write_text(json.dumps({
            "model": j["name"], "base_model": j["model_id"], "checks": checks, "created": 1.0,
            "files": {"model.safetensors": {"sha256": "ab" * 32, "bytes": 10}}, "runtime": {"torch": "2.15.0"}}))
        on_line({"type": "result", "model": j["name"], "ok": True})
        return 0


class FakeLauncher:
    """Starts the real endpoint in this process with a fake decoder, as `serve_lora.py serve` would; or fails as a
    broken environment would."""

    def __init__(self, decoder: Callable[[list[Any]], int] | None = None, mode: str = "ok"):
        self.decoder, self.mode, self.jobs, self.servers = decoder or FakeDecoder(), mode, [], []

    def __call__(self, argv: list[str], job: str, on_line: Callable[[dict], None],
                 on_exit: Callable[[int], None]) -> Any:
        j = json.loads(job)
        self.jobs.append(j)
        if self.mode == "oserror":
            raise OSError("python is missing")
        handle = Stub()
        if self.mode == "port":
            on_line({"type": "error", "message": "OSError: [Errno 48] Address already in use"})
        elif self.mode == "exit":
            on_exit(1)
        elif self.mode == "silent":
            pass
        else:
            handle = Server(self.decoder, j["max_batch"], on_line, j["port"])
            on_line({"type": "ready", "model": MODEL, "device": "mps", "weight_error": 0.094 if j["weights"] != "as-trained"
                     else 0.0})
        self.servers.append(handle)
        return handle


class Stub:
    def __init__(self) -> None:
        self.stopped = False

    def alive(self) -> bool:
        return not self.stopped

    def stop(self) -> None:
        self.stopped = True


def make(tmp_path: Path, launcher: Any = None, packager: Any = None,
         installed: bool = True) -> tuple[TestClient, LoraServing, LoraService]:
    settings = Settings(port=8000, budget_usd=0.0, generated_dir=tmp_path, frontend_dist=tmp_path / "dist",
                        models_dir=tmp_path / "no-models")
    app = create_app(settings, client=ScriptedClient([]))
    python = tmp_path / "python"
    if installed:
        python.write_text("")
    streamer = RunStreamer(RunRegistry(), 0.05)
    lora = LoraService(tmp_path / "lora", streamer, venv_python=python, runner=lambda *a: 0)
    folder = lora.adapters_dir / ADAPTER
    folder.mkdir(parents=True)
    (folder / "result.json").write_text(json.dumps({"model_id": "HuggingFaceTB/SmolLM2-135M-Instruct"}))
    service = LoraServing(lora, streamer, runner=packager or FakePackager(), launcher=launcher or FakeLauncher(),
                          port=free_port())
    app.dependency_overrides[deps.lora] = lambda: lora
    app.dependency_overrides[deps.lora_serving] = lambda: service
    return TestClient(app, base_url="http://localhost:8000"), service, lora


def events(response: Any) -> list[dict]:
    return [json.loads(line) for line in response.text.splitlines() if line.strip()]


START = {"adapter_id": ADAPTER, "device": "gpu", "dtype": "float32", "max_batch": 8, "kv_cache": "full",
         "weights": "as-trained", "activations": "as-trained", "p": 0.5}


def test_package_serve_stream_and_replay(tmp_path: Path) -> None:
    launcher = FakeLauncher()
    client, service, _ = make(tmp_path, launcher)
    assert client.get("/api/lora/serve", headers=LAB).json()["state"] == "stopped"
    assert client.post("/api/lora/serve", headers=LAB, json=START).status_code == 409  # not packaged yet

    got = events(client.post(f"/api/lora/adapters/{ADAPTER}/package", headers=LAB))
    assert [e["type"] for e in got] == ["run", "progress", "file", "check", "result", "done"]
    [pkg] = client.get("/api/lora/serve", headers=LAB).json()["packages"]
    assert pkg["adapter_id"] == ADAPTER and pkg["model"] == MODEL and pkg["ok"] and pkg["files"][0]["bytes"] == 10

    status = client.post("/api/lora/serve", headers=LAB, json=START).json()
    assert status["state"] == "running" and status["model"] == MODEL and status["config"]["max_batch"] == 8
    assert launcher.jobs[0]["package_dir"].endswith(f"packages/{ADAPTER}") and launcher.jobs[0]["port"] == service.port

    streamed = events(client.post("/api/lora/serve/chat", headers=LAB, json={"email": TEST[0]["email"]}))
    assert "".join(e["text"] for e in streamed if e["type"] == "delta") == TEST[0]["target"]
    done = streamed[-1]
    assert done["type"] == "done" and done["parsed"] == TEST[0]["answer"] and done["finish_reason"] == "stop"
    assert done["ttft_ms"] is not None and done["tokens"] > 1 and done["tok_s"] is not None

    replay = events(client.post("/api/lora/serve/replay", headers=LAB, json={"requests": 12, "levels": [6, 1, 6]}))
    rows = [e for e in replay if e["type"] == "request"]
    summaries = [e for e in replay if e["type"] == "summary"]
    assert replay[-1] == {"type": "done"} and [s["concurrency"] for s in summaries] == [1, 6]  # sorted, once each
    assert len(rows) == 24 and all(r["ok"] for r in rows) and rows[-1]["done"] == 12
    summary = summaries[1]
    assert summary["all_fields"] == 1.0 and summary["errors"] == 0 and summary["config"]["dtype"] == "float32"
    assert summary["ttft_p50_ms"] <= summary["ttft_p90_ms"] and summary["tok_s_total"] > summary["tok_s_output"] > 0
    assert summary["interactivity_p90"] == round(1000 / summary["itl_p90_ms"], 1)  # tokens a second for one user
    assert summary["batches"] >= 1 and summary["max_batch_seen"] >= 1
    assert client.get("/api/lora/serve", headers=LAB).json()["batches"]

    assert client.delete("/api/lora/serve", headers=LAB).json()["state"] == "stopped"
    assert not launcher.servers[0].alive()
    assert client.post("/api/lora/serve/chat", headers=LAB, json={"email": TEST[0]["email"]}).status_code == 409
    assert client.post("/api/lora/serve/replay", headers=LAB, json={}).status_code == 409


def test_starting_again_replaces_the_running_endpoint_and_deleting_the_adapter_stops_it(tmp_path: Path) -> None:
    launcher = FakeLauncher()
    client, service, _ = make(tmp_path, launcher)
    events(client.post(f"/api/lora/adapters/{ADAPTER}/package", headers=LAB))
    client.post("/api/lora/serve", headers=LAB, json=START)
    client.post("/api/lora/serve", headers=LAB, json={**START, "dtype": "bfloat16", "max_batch": 1})
    assert not launcher.servers[0].alive() and launcher.servers[1].alive()
    assert service.status()["config"] == {"device": "gpu", "dtype": "bfloat16", "max_batch": 1, "kv_cache": "full",
                                          "weights": "as-trained", "activations": "as-trained", "p": 0.5}
    assert client.delete(f"/api/lora/adapters/{ADAPTER}", headers=LAB).json() == {"deleted": ADAPTER}
    assert not launcher.servers[1].alive() and service.status()["state"] == "stopped"
    assert service.packages() == [] and not (service.packages_dir / ADAPTER).exists()


def test_an_endpoint_that_dies_shows_as_stopped_and_the_shutdown_hook_stops_it(tmp_path: Path) -> None:
    launcher = FakeLauncher()
    client, service, _ = make(tmp_path, launcher)
    events(client.post(f"/api/lora/adapters/{ADAPTER}/package", headers=LAB))
    client.post("/api/lora/serve", headers=LAB, json=START)
    launcher.servers[0].stop()  # as if the process had crashed
    status = client.get("/api/lora/serve", headers=LAB).json()
    assert status["state"] == "stopped" and "by itself" in status["message"]
    assert client.post("/api/lora/serve/chat", headers=LAB, json={"email": TEST[0]["email"]}).status_code == 409
    client.post("/api/lora/serve", headers=LAB, json=START)
    service.shutdown()
    assert not launcher.servers[1].alive() and service.status()["state"] == "stopped"


@pytest.mark.parametrize("mode, words", [
    ("port", "is in use by another program"),
    ("exit", "stopped while loading (exit code 1)"),
    ("oserror", "Could not start the LoRA environment"),
])
def test_a_failed_start_says_why(tmp_path: Path, mode: str, words: str) -> None:
    client, service, _ = make(tmp_path, FakeLauncher(mode=mode))
    events(client.post(f"/api/lora/adapters/{ADAPTER}/package", headers=LAB))
    r = client.post("/api/lora/serve", headers=LAB, json=START)
    assert r.status_code == 502 and words in r.json()["error"]["message"]
    assert service.status()["state"] == "failed"


def test_a_start_that_never_answers_times_out(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(serving_module, "START_TIMEOUT_S", 0.05)
    launcher = FakeLauncher(mode="silent")
    client, _, _ = make(tmp_path, launcher)
    events(client.post(f"/api/lora/adapters/{ADAPTER}/package", headers=LAB))
    r = client.post("/api/lora/serve", headers=LAB, json=START)
    assert r.status_code == 502 and "did not start in time" in r.json()["error"]["message"]
    assert launcher.servers[0].stopped


def test_serving_configurations_are_checked(tmp_path: Path) -> None:
    client, service, _ = make(tmp_path)
    events(client.post(f"/api/lora/adapters/{ADAPTER}/package", headers=LAB))
    cpu_half = client.post("/api/lora/serve", headers=LAB, json={**START, "device": "cpu", "dtype": "float16"})
    assert cpu_half.status_code == 400 and "float16" in cpu_half.json()["error"]["message"]
    assert client.post("/api/lora/serve", headers=LAB, json={**START, "device": "tpu"}).status_code in (400, 422)
    assert client.post("/api/lora/serve", headers=LAB, json={**START, "max_batch": 500}).status_code in (400, 422)
    with pytest.raises(ApiError):
        service.start(ADAPTER, "gpu", "float32", 8, "sliding")
    with pytest.raises(ApiError):
        service.start(ADAPTER, "gpu", "float32", 8, "full", "int3")
    with pytest.raises(ApiError):
        service.start(ADAPTER, "gpu", "float32", 8, "full", "fp4", "int3")
    with pytest.raises(ApiError):
        service.start(ADAPTER, "gpu", "float32", 8, "full", "fp4", "vr-sparsequant", 2.0)
    assert client.post("/api/lora/serve", headers=LAB, json={**START, "weights": "int3"}).status_code in (400, 422)
    rounded = client.post("/api/lora/serve", headers=LAB,
                          json={**START, "weights": "fp4", "activations": "vr-sparsequant", "p": 0.4}).json()
    assert rounded["config"] == {**{k: v for k, v in START.items() if k != "adapter_id"}, "weights": "fp4",
                                 "activations": "vr-sparsequant", "p": 0.4}
    assert rounded["weight_error"] == 0.094
    assert client.post("/api/lora/serve", headers=LAB, json={**START, "p": 3}).status_code in (400, 422)
    assert client.post("/api/lora/serve", json=START).status_code in (400, 403)  # the lab-page guard
    assert client.post("/api/lora/serve/replay", headers=LAB, json={"requests": 61}).status_code in (400, 422)
    assert client.post("/api/lora/serve/replay", headers=LAB, json={"levels": [64]}).status_code in (400, 422)
    assert client.post("/api/lora/serve/replay", headers=LAB, json={"levels": []}).status_code in (400, 422)


def test_a_failing_model_is_reported_in_the_chat_and_counted_in_the_replay(tmp_path: Path) -> None:
    client, _, _ = make(tmp_path, FakeLauncher(FakeDecoder(fail=True)))
    events(client.post(f"/api/lora/adapters/{ADAPTER}/package", headers=LAB))
    client.post("/api/lora/serve", headers=LAB, json=START)
    chat_events = events(client.post("/api/lora/serve/chat", headers=LAB, json={"email": TEST[0]["email"]}))
    assert chat_events[-1]["type"] == "error" and "out of memory" in chat_events[-1]["message"]
    summary = events(client.post("/api/lora/serve/replay", headers=LAB, json={"requests": 3, "levels": [2]}))[-2]
    assert summary["errors"] == 3 and summary["all_fields"] == 0 and summary["ttft_p50_ms"] is None
    assert summary["interactivity_p90"] is None
    assert summary["mean_batch"] is not None


def test_one_replay_and_one_package_at_a_time(tmp_path: Path) -> None:
    gate = threading.Event()
    hold = threading.Event()
    client, service, _ = make(tmp_path, FakeLauncher(FakeDecoder(hold=gate)), FakePackager(hold=hold))
    first_package = threading.Thread(target=lambda: events(client.post(f"/api/lora/adapters/{ADAPTER}/package",
                                                                       headers=LAB)))
    first_package.start()
    for _ in range(200):
        if service.gpu.locked():
            break
        time.sleep(0.01)
    assert client.post(f"/api/lora/adapters/{ADAPTER}/package", headers=LAB).status_code == 409
    hold.set()
    first_package.join(5)

    client.post("/api/lora/serve", headers=LAB, json=START)
    replaying = threading.Thread(target=lambda: events(client.post("/api/lora/serve/replay", headers=LAB,
                                                                   json={"requests": 2, "levels": [1]})))
    replaying.start()
    for _ in range(200):
        if service.gpu.locked():
            break
        time.sleep(0.01)
    assert client.post("/api/lora/serve/replay", headers=LAB, json={}).status_code == 409
    swap = client.post("/api/lora/serve", headers=LAB, json=START)  # found in review: it took the replay's endpoint
    assert swap.status_code == 409 and "GPU is busy" in swap.json()["error"]["message"]
    assert service.status()["state"] == "running"
    gate.set()
    replaying.join(5)
    assert not service.gpu.locked()


def test_stopping_the_endpoint_ends_the_replay_using_it(tmp_path: Path) -> None:
    gate = threading.Event()
    client, service, _ = make(tmp_path, FakeLauncher(FakeDecoder(hold=gate)))
    events(client.post(f"/api/lora/adapters/{ADAPTER}/package", headers=LAB))
    client.post("/api/lora/serve", headers=LAB, json=START)
    got: list[dict] = []
    replaying = threading.Thread(target=lambda: got.extend(events(client.post(
        "/api/lora/serve/replay", headers=LAB, json={"requests": 6, "levels": [1, 2]}))))
    replaying.start()
    for _ in range(200):
        if service._replay is not None:
            break
        time.sleep(0.01)
    threading.Timer(0.2, gate.set).start()
    assert service.stop()["state"] == "stopped"
    replaying.join(10)
    assert not any(e["type"] in ("summary", "done") for e in got)  # found in review: it went on, counting errors
    assert "endpoint stopped" in got[-1]["message"] and not service.gpu.locked()


def test_a_lock_taken_between_the_check_and_the_work_is_reported_in_the_stream(tmp_path: Path) -> None:
    client, service, _ = make(tmp_path)
    events(client.post(f"/api/lora/adapters/{ADAPTER}/package", headers=LAB))
    stream = service.package(ADAPTER)  # made before the endpoint serves this adapter, which would refuse it
    client.post("/api/lora/serve", headers=LAB, json=START)
    replay = service.replay(2, [1])
    assert service.gpu is service.lora.gpu  # one GPU, one lock across the labs
    service.lora.gpu.acquire()
    try:
        assert "GPU is busy" in "".join(stream)
        assert "GPU is busy" in "".join(replay)
    finally:
        service.lora.gpu.release()


def test_a_replay_whose_page_goes_stops_sending(tmp_path: Path) -> None:
    gate = threading.Event()
    decoder = FakeDecoder(hold=gate)
    client, service, _ = make(tmp_path, FakeLauncher(decoder))
    events(client.post(f"/api/lora/adapters/{ADAPTER}/package", headers=LAB))
    client.post("/api/lora/serve", headers=LAB, json=START)
    stream = service.replay(6, [1, 2])
    assert json.loads(next(stream))["type"] == "run"
    for _ in range(200):
        if decoder.sizes:
            break
        time.sleep(0.01)
    stream.close()  # the page went: the run is cancelled
    gate.set()
    for _ in range(300):
        if not service.gpu.locked():
            break
        time.sleep(0.01)
    assert not service.gpu.locked() and len(decoder.sizes) < 6  # it stopped before sending them all


def test_packaging_failures_are_reported(tmp_path: Path) -> None:
    client, _, _ = make(tmp_path, packager=FakePackager(fail=True))
    got = events(client.post(f"/api/lora/adapters/{ADAPTER}/package", headers=LAB))
    assert got[-1] == {"type": "error", "message": "RuntimeError: the adapter does not fit this model"}
    client2, _, _ = make(tmp_path / "b", packager=FakePackager(oserror=True))
    assert "Could not start" in events(client2.post(f"/api/lora/adapters/{ADAPTER}/package", headers=LAB))[-1][
        "message"]
    assert client2.post("/api/lora/adapters/000000000000/package", headers=LAB).status_code == 404
    client3, _, _ = make(tmp_path / "c", installed=False)
    assert client3.post(f"/api/lora/adapters/{ADAPTER}/package", headers=LAB).status_code == 503
    assert client3.post("/api/lora/serve", headers=LAB, json=START).status_code == 503


def test_a_package_that_exits_without_a_result_or_is_cancelled_says_so(tmp_path: Path) -> None:
    _, service, _ = make(tmp_path, packager=lambda *a: 3)
    assert "exit code 3" in "".join(service.package(ADAPTER))

    def cancelled(argv: list[str], job: str, on_line: Callable, cancelled: threading.Event, t: float) -> int:
        cancelled.set()
        return -9

    service.runner = cancelled
    assert "Cancelled." in "".join(service.package(ADAPTER))
    service.streamer = None
    with pytest.raises(ApiError):
        service.package(ADAPTER)
    with pytest.raises(ApiError):
        service.replay(1, [1])


def test_a_broken_manifest_is_not_listed(tmp_path: Path) -> None:
    _, service, _ = make(tmp_path)
    (service.packages_dir / ADAPTER).mkdir(parents=True)
    (service.packages_dir / ADAPTER / "manifest.json").write_text("{not json")
    assert service.packages() == []


def test_the_training_set_downloads_as_conversational_jsonl(tmp_path: Path) -> None:
    client, _, _ = make(tmp_path)
    r = client.get("/api/lora/training.jsonl", headers=LAB)
    rows = [json.loads(line) for line in r.text.splitlines()]
    assert len(rows) == len(TRAIN) and r.headers["content-type"].startswith("application/jsonl")
    assert [m["role"] for m in rows[0]["messages"]] == ["system", "user", "assistant"]
    assert rows[0]["messages"][2]["content"] == TRAIN[0]["target"]


def test_percentiles_by_nearest_rank() -> None:
    assert percentile([], 50) is None
    assert percentile([5.0], 95) == 5.0
    assert percentile([float(v) for v in range(1, 101)], 50) == 50.0
    assert percentile([float(v) for v in range(1, 101)], 95) == 95.0


def test_the_server_process_passes_lines_on_and_stops_when_its_stdin_closes(tmp_path: Path) -> None:
    script = tmp_path / "server.py"
    script.write_text(textwrap.dedent("""
        import json, sys
        job = json.loads(sys.stdin.readline())
        print("a warning from a library", flush=True)
        print(json.dumps({"type": "ready", "port": job["port"]}), flush=True)
        sys.stdin.read()
    """))
    lines: list[dict] = []
    exited = threading.Event()
    codes: list[int] = []
    proc = ServerProcess([sys.executable, str(script)], json.dumps({"port": 1}), lines.append,
                         lambda code: (codes.append(code), exited.set()), cwd=tmp_path, env=None)
    for _ in range(500):
        if lines:
            break
        time.sleep(0.01)
    assert lines == [{"type": "ready", "port": 1}] and proc.alive()
    proc.stop()
    assert exited.wait(5) and codes == [0] and not proc.alive()
    proc.stop()  # stopping twice is harmless


def test_a_server_whose_stdin_cannot_be_closed_is_still_stopped(tmp_path: Path) -> None:
    script = tmp_path / "server.py"
    script.write_text("import sys\nsys.stdin.readline()\nsys.stdin.read()\n")
    proc = ServerProcess([sys.executable, str(script)], "{}", lambda e: None, lambda code: None, cwd=tmp_path)

    class Broken:
        def close(self) -> None:
            raise OSError("broken pipe")

    real = proc.proc.stdin
    proc.proc.stdin = Broken()  # type: ignore[assignment]
    real.close()  # the child still sees its stdin end, as it would when the backend goes
    proc.stop()
    assert not proc.alive()


def test_a_server_process_that_ignores_its_stdin_is_killed(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    script = tmp_path / "stubborn.py"
    script.write_text("import signal, time\nprint('[1]', flush=True)\ntime.sleep(60)\n")
    monkeypatch.setattr(ServerProcess, "STOP_WAIT_S", 0.2)
    proc = ServerProcess([sys.executable, str(script)], "{}", lambda e: None, lambda code: None, cwd=tmp_path)
    proc.stop()
    assert not proc.alive() and proc.proc.returncode != 0


# ----- review findings -----

def test_a_refused_request_closes_its_connection_so_its_body_is_not_read_as_the_next_request(server: Server) -> None:
    body = json.dumps(chat()).encode()
    with socket.create_connection(("127.0.0.1", server.port)) as sock:  # found in review
        sock.sendall(b"POST /v1/chat/completions HTTP/1.1\r\nHost: 127.0.0.1:%d\r\nContent-Type: text/plain\r\n"
                     b"Content-Length: %d\r\n\r\n" % (server.port, len(body)) + body)
        reply = b""
        while chunk := sock.recv(4096):  # the server closes: recv returns nothing rather than waiting
            reply += chunk
    assert reply.startswith(b"HTTP/1.1 415") and b"Connection: close" in reply


def test_start_takes_only_a_saved_adapters_id(tmp_path: Path) -> None:
    _, service, _ = make(tmp_path)
    (service.packages_dir / ".." / "elsewhere").mkdir(parents=True)
    (service.packages_dir / ".." / "elsewhere" / "manifest.json").write_text("{}")
    with pytest.raises(ApiError) as e:  # found in review: the id was joined to a path unchecked
        service.start("../elsewhere", "gpu", "float32", 8, "full")
    assert e.value.status == 404


def test_stop_does_not_wait_for_a_loading_endpoint(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    launcher = FakeLauncher(mode="silent")  # never says it is ready
    client, service, _ = make(tmp_path, launcher)
    events(client.post(f"/api/lora/adapters/{ADAPTER}/package", headers=LAB))
    outcome: list[Any] = []

    def start() -> None:
        try:
            service.start(ADAPTER, "gpu", "float32", 8, "full")
        except ApiError as exc:
            outcome.append(exc)

    thread = threading.Thread(target=start)
    thread.start()
    for _ in range(200):
        if service.status()["state"] == "starting":
            break
        time.sleep(0.01)
    began = time.monotonic()
    assert service.stop()["state"] == "stopped"  # found in review: this waited for the whole load
    thread.join(5)
    assert time.monotonic() - began < 2 and outcome and outcome[0].status == 409
    assert launcher.servers[0].stopped


def test_the_adapter_being_served_or_packaged_is_left_alone(tmp_path: Path) -> None:
    hold = threading.Event()
    client, service, _ = make(tmp_path, packager=FakePackager(hold=hold))
    packaging = threading.Thread(target=lambda: events(client.post(f"/api/lora/adapters/{ADAPTER}/package",
                                                                   headers=LAB)))
    packaging.start()
    for _ in range(200):
        if service._packaging_id == ADAPTER:
            break
        time.sleep(0.01)
    deleting = client.delete(f"/api/lora/adapters/{ADAPTER}", headers=LAB)  # found in review
    assert deleting.status_code == 409 and "being packaged" in deleting.json()["error"]["message"]
    starting = client.post("/api/lora/serve", headers=LAB, json=START)  # found in review: it read half-written files
    assert starting.status_code == 409 and "being packaged" in starting.json()["error"]["message"]
    hold.set()
    packaging.join(5)
    client.post("/api/lora/serve", headers=LAB, json=START)
    again = client.post(f"/api/lora/adapters/{ADAPTER}/package", headers=LAB)
    assert again.status_code == 409 and "being served" in again.json()["error"]["message"]
    with pytest.raises(ApiError) as wrong:
        service.forget("..")  # not an adapter's id: refused before anything is stopped or removed
    assert wrong.value.status == 404 and service.lora.root.exists()


def test_deleting_a_missing_adapter_leaves_the_endpoint_and_packages_alone(tmp_path: Path) -> None:
    client, service, lora = make(tmp_path)
    events(client.post(f"/api/lora/adapters/{ADAPTER}/package", headers=LAB))
    client.post("/api/lora/serve", headers=LAB, json=START)
    (lora.adapters_dir / ADAPTER / "result.json").unlink()  # its adapter has gone, its package and endpoint remain
    r = client.delete(f"/api/lora/adapters/{ADAPTER}", headers=LAB)
    assert r.status_code == 404  # found in review: the endpoint was stopped and the package removed first
    assert service.status()["state"] == "running" and (service.packages_dir / ADAPTER).exists()


def test_an_endpoint_that_died_does_not_block_packaging_its_adapter(tmp_path: Path) -> None:
    launcher = FakeLauncher()
    client, service, _ = make(tmp_path, launcher=launcher)
    events(client.post(f"/api/lora/adapters/{ADAPTER}/package", headers=LAB))
    client.post("/api/lora/serve", headers=LAB, json=START)
    launcher.servers[0].stop()  # it crashed: the page shows it stopped
    assert service.status()["state"] == "stopped"
    again = events(client.post(f"/api/lora/adapters/{ADAPTER}/package", headers=LAB))
    assert again[-1]["type"] == "done"  # found in review: refused as "being served"


def test_an_unreadable_result_is_refused_cleanly(tmp_path: Path) -> None:
    client, service, lora = make(tmp_path)
    (lora.adapters_dir / ADAPTER / "result.json").write_text("{half written")
    r = client.post(f"/api/lora/adapters/{ADAPTER}/package", headers=LAB)
    assert r.status_code == 409 and "cannot be read" in r.json()["error"]["message"]


def test_a_chat_waits_for_a_replay_so_it_is_not_counted_in_it(tmp_path: Path) -> None:
    client, service, _ = make(tmp_path)
    events(client.post(f"/api/lora/adapters/{ADAPTER}/package", headers=LAB))
    client.post("/api/lora/serve", headers=LAB, json=START)
    service.gpu.acquire()
    try:
        r = client.post("/api/lora/serve/chat", headers=LAB, json={"email": TEST[0]["email"]})
        assert r.status_code == 409 and "GPU is busy" in r.json()["error"]["message"]  # found in review
    finally:
        service.gpu.release()
