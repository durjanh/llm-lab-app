"""From checkpoint to endpoint: package a trained LoRA adapter, serve it as an OpenAI-compatible endpoint on this
machine's GPU, and replay held-out traffic against it to measure quality, first-token latency and speed.

examples/lora/serve_lora.py does the work in the LoRA environment (PyTorch). Packaging is a short job, like
training. Serving is a long-lived child process on 127.0.0.1:PORT that this service starts, watches and stops (it
exits by itself when its stdin closes, so it never outlives the backend). The backend calls the endpoint through the
`openai` client (gateways/local_endpoint.py), as any application would. Everything is local and costs nothing.
"""
from __future__ import annotations

import collections
import json
import shutil
import statistics
import subprocess
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any, Callable, Iterator, Protocol

from ..core.child_env import child_env
from ..core.errors import ApiError
from ..gateways.local_endpoint import ChatEndpoint, OpenAIEndpoint
from .lora import FOLDER, LoraService, data, run_job
from .observability import percentile
from .runs import Run, RunStreamer

PORT = 8097
PACKAGE_TIMEOUT_S = 600
START_TIMEOUT_S = 180
REQUEST_TIMEOUT_S = 120
REPLAY_TOKENS = 128
DEVICES = ("gpu", "cpu")
DTYPES = ("float32", "float16", "bfloat16")
KV_POLICIES = ("full", "off")
WEIGHTS = ("as-trained", "fp4")  # number formats, simulated: see serve_lora.py
ACTIVATIONS = ("as-trained", "fp4", "paired-4-8", "elementwise-2-4", "vr-sparsequant")
BATCHES_KEPT = 400
NOT_RUNNING = "The endpoint is not running. Start it first."

Runner = Callable[[list[str], str, Callable[[dict], None], threading.Event, float], int]


class Handle(Protocol):
    def stop(self) -> None: ...

    def alive(self) -> bool: ...


Launcher = Callable[[list[str], str, Callable[[dict], None], Callable[[int], None]], Handle]


class ServerProcess:
    """The serving script as a child process: the job goes in on stdin, which stays open (closing it stops the
    server), and each JSON line it prints is passed on. `on_exit` hears the exit code once it has gone."""

    STOP_WAIT_S = 10.0  # how long it may take to finish its batch and exit, once told, before it is killed

    def __init__(self, argv: list[str], job: str, on_line: Callable[[dict], None], on_exit: Callable[[int], None],
                 cwd: Path = FOLDER, env: dict[str, str] | None = None):
        self.proc = subprocess.Popen(argv, cwd=cwd, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                     stderr=subprocess.DEVNULL, text=True, bufsize=1,
                                     env=env if env is not None else child_env())  # none of our keys
        assert self.proc.stdin and self.proc.stdout
        self.proc.stdin.write(job + "\n")
        self.proc.stdin.flush()

        def read() -> None:
            assert self.proc.stdout
            for line in self.proc.stdout:
                try:
                    event = json.loads(line)
                except json.JSONDecodeError:
                    continue  # warnings from the libraries
                if isinstance(event, dict):
                    on_line(event)
            on_exit(self.proc.wait())

        threading.Thread(target=read, daemon=True).start()

    def alive(self) -> bool:
        return self.proc.poll() is None

    def stop(self) -> None:
        try:
            assert self.proc.stdin
            self.proc.stdin.close()
        except (OSError, ValueError):
            pass
        try:
            self.proc.wait(self.STOP_WAIT_S)
        except subprocess.TimeoutExpired:
            self.proc.kill()
            self.proc.wait()


class LoraServing:
    def __init__(self, lora: LoraService, streamer: RunStreamer | None = None, runner: Runner | None = None,
                 launcher: Launcher | None = None, port: int = PORT,
                 endpoint: Callable[[str], ChatEndpoint] = lambda url: OpenAIEndpoint(url, REQUEST_TIMEOUT_S)):
        self.lora, self.streamer, self.port, self.endpoint = lora, streamer, port, endpoint
        self.runner = runner or lora.runner
        self.launcher: Launcher = launcher or (lambda argv, job, on_line, on_exit: ServerProcess(
            argv, job, on_line, on_exit))
        self.script = FOLDER / "serve_lora.py"
        self._lock = threading.Lock()  # one start or stop at a time
        self.gpu = lora.gpu  # packaging and replays use the GPU: one run on it at a time, across the labs
        self._handle: Handle | None = None
        self._state: dict[str, Any] = {"state": "stopped"}
        self._generation = 0  # goes up with every start and stop, so a start that was overtaken knows it
        self._wake: threading.Event | None = None  # wakes a start waiting for its endpoint, when it is stopped
        self._packaging_id: str | None = None
        self._replay: Run | None = None  # the replay using the endpoint, which ends when the endpoint is stopped
        self._batches: collections.deque[dict[str, Any]] = collections.deque(maxlen=BATCHES_KEPT)

    @property
    def packages_dir(self) -> Path:
        return self.lora.root / "packages"

    @property
    def base_url(self) -> str:
        return f"http://127.0.0.1:{self.port}/v1"

    @staticmethod
    def model_name(adapter_id: str) -> str:
        return f"lab-lora-{adapter_id}"

    def _manifest(self, adapter_id: str) -> dict[str, Any] | None:
        path = self.packages_dir / adapter_id / "manifest.json"
        try:
            return json.loads(path.read_text())
        except (OSError, ValueError):
            return None

    def packages(self) -> list[dict[str, Any]]:
        """Packaged adapters, with their pins' summary and their checks."""
        out = []
        if not self.packages_dir.exists():
            return out
        for folder in sorted(self.packages_dir.iterdir()):
            m = self._manifest(folder.name)
            if m is None:
                continue
            out.append({"adapter_id": folder.name, "model": m.get("model"), "base_model": m.get("base_model"),
                        "files": [{"name": k, **v} for k, v in m.get("files", {}).items()],
                        "runtime": m.get("runtime", {}), "checks": m.get("checks", []),
                        "ok": all(c.get("ok") for c in m.get("checks", [])), "created": m.get("created")})
        return out

    def status(self) -> dict[str, Any]:
        state = dict(self._state)
        if state["state"] == "running" and not (self._handle and self._handle.alive()):
            state = {"state": "stopped", "message": "The endpoint stopped by itself. See the backend log."}
        return {**state, "base_url": self.base_url, "port": self.port, "ready": self.lora.python.exists(),
                "packages": self.packages(), "batches": list(self._batches)[-60:]}

    # ----- 1. package -----

    def package(self, adapter_id: str) -> Iterator[str]:
        """Folds the adapter into the weights, pins every file and checks it, streamed."""
        self.lora._ready()
        folder = self.lora._adapter(adapter_id)
        try:
            model_id = json.loads((folder / "result.json").read_text()).get("model_id")
        except (OSError, ValueError, AttributeError):
            raise ApiError(409, "unreadable", "This adapter's saved result cannot be read. Train it again to package "
                                              "it.") from None
        now = self.status()  # an endpoint that died by itself serves nothing, so it does not hold the files
        if now.get("adapter_id") == adapter_id and now["state"] in ("starting", "running"):
            raise ApiError(409, "serving", "This adapter is being served. Stop the endpoint before packaging it "
                                           "again: the new files would replace the ones it is serving.")
        job = json.dumps({"action": "package", "adapter_dir": str(folder), "model_id": model_id,
                          "models_dir": str(self.lora.models_dir), "out_dir": str(self.packages_dir / adapter_id),
                          "name": self.model_name(adapter_id)})

        def work(run: Run) -> None:
            self._packaging_id = adapter_id
            try:
                self.packages_dir.mkdir(parents=True, exist_ok=True)
                if run_job(self.runner, [str(self.lora.python), str(self.script)], job, run, PACKAGE_TIMEOUT_S,
                           "Packaging") is not None:
                    run.publish({"type": "done", "adapter_id": adapter_id})
            finally:
                self._packaging_id = None

        return self.gpu.stream(self.streamer, work)

    # ----- 2. serve -----

    def start(self, adapter_id: str, device: str, dtype: str, max_batch: int, kv_cache: str,
              weights: str = "as-trained", activations: str = "as-trained", p: float = 0.5) -> dict[str, Any]:
        """Starts the endpoint on a packaged adapter with this serving configuration, replacing any running one."""
        self.lora._ready()
        if (device not in DEVICES or dtype not in DTYPES or kv_cache not in KV_POLICIES or weights not in WEIGHTS
                or activations not in ACTIVATIONS or not 1 <= max_batch <= 64 or not 0.05 <= p <= 1):
            raise ApiError(400, "invalid_request", "That serving configuration is not one the page offers.")
        if device == "cpu" and dtype == "float16":
            raise ApiError(400, "invalid_request", "Half precision (float16) is slow or unsupported on the CPU. "
                                                   "Choose float32 or bfloat16.")
        self.lora._adapter(adapter_id)  # a saved adapter's id, never a path
        if self._packaging_id == adapter_id:
            raise ApiError(409, "busy", "This adapter is being packaged. Wait for it, then start the endpoint.")
        if self._manifest(adapter_id) is None:
            raise ApiError(409, "not_packaged", "Package this adapter first.")
        self.gpu.refuse_if_busy()  # it would take the endpoint from a replay, or load a model during another run
        config = {"device": device, "dtype": dtype, "max_batch": max_batch, "kv_cache": kv_cache, "weights": weights,
                  "activations": activations, "p": p}
        # The lock is held to swap the endpoint, not while it loads, so Stop and shutdown are never kept waiting.
        with self._lock:
            self._stop_locked()
            self._generation += 1
            generation = self._generation
            self._batches.clear()
            got: dict[str, Any] = {}
            settled = threading.Event()
            self._wake = settled

            def on_line(event: dict) -> None:
                if event.get("type") == "batch":
                    self._batches.append({**event, "at": time.time()})
                elif event.get("type") in ("ready", "error") and not settled.is_set():
                    got.update(event)
                    settled.set()

            def on_exit(code: int) -> None:
                got.setdefault("exit", code)
                settled.set()

            job = json.dumps({"action": "serve", "package_dir": str(self.packages_dir / adapter_id),
                              "port": self.port, **config})
            try:
                handle = self.launcher([str(self.lora.python), str(self.script)], job, on_line, on_exit)
            except OSError as exc:
                self._state = {"state": "failed", "message": f"Could not start the LoRA environment: {exc}"}
                raise ApiError(502, "serve_failed", self._state["message"]) from None
            self._handle = handle
            self._state = {"state": "starting", "adapter_id": adapter_id, "config": config}
        settled.wait(START_TIMEOUT_S)
        with self._lock:
            if generation != self._generation:  # stopped, or started again, while it loaded
                handle.stop()
                raise ApiError(409, "stopped", "The endpoint was stopped before it finished loading.")
            if got.get("type") != "ready":
                handle.stop()
                self._handle = None
                message = got.get("message") or ("The endpoint did not start in time." if "exit" not in got else
                                                  f"The endpoint stopped while loading (exit code {got['exit']}).")
                if "Address already in use" in message:
                    message = f"Port {self.port} is in use by another program. Stop it, then start again."
                self._state = {"state": "failed", "adapter_id": adapter_id, "config": config, "message": message}
                raise ApiError(502, "serve_failed", message)
            self._state = {"state": "running", "adapter_id": adapter_id, "config": config, "model": got["model"],
                           "device": got.get("device"), "weight_error": got.get("weight_error"),
                           "started": time.time()}
        return self.status()

    def stop(self) -> dict[str, Any]:
        with self._lock:
            self._stop_locked()
        return self.status()

    def _stop_locked(self) -> None:
        self._generation += 1
        if self._wake is not None:
            self._wake.set()  # a start still waiting for its endpoint gives up at once
        if self._replay is not None:
            self._replay.cancel()  # its remaining requests would only be counted as errors
        if self._handle is not None:
            self._handle.stop()
            self._handle = None
        self._state = {"state": "stopped"}

    def shutdown(self) -> None:
        """Stops the endpoint when the backend stops."""
        self.stop()

    def forget(self, adapter_id: str) -> None:
        """Called before an adapter is deleted: stops it if it is being served, and removes its package. Refused
        while it is being packaged, which would write the package back."""
        self.lora._adapter(adapter_id)  # 404 unless it is a saved adapter: nothing is stopped or removed for a wrong id
        if self._packaging_id == adapter_id:
            raise ApiError(409, "busy", "This adapter is being packaged. Wait for it, then delete it.")
        with self._lock:
            if self._state.get("adapter_id") == adapter_id:
                self._stop_locked()
            shutil.rmtree(self.packages_dir / adapter_id, ignore_errors=True)

    def _client(self) -> tuple[ChatEndpoint, str]:
        state = self._state
        if state.get("state") != "running" or not (self._handle and self._handle.alive()):
            raise ApiError(409, "not_running", NOT_RUNNING)
        return self.endpoint(self.base_url), state["model"]

    def _call(self, client: ChatEndpoint, model: str, email: str,
              on_text: Callable[[str, float], None] | None = None) -> dict[str, Any]:
        """One streamed request, as an application would make it, timed: the first token, the time between tokens
        after it, the end, and the tokens read and made."""
        started = time.perf_counter()
        first: float | None = None
        parts: list[str] = []
        finish, tokens, prompt_tokens = None, None, None
        messages = [{"role": "system", "content": data.SYSTEM}, {"role": "user", "content": email}]
        for piece in client.stream(model, messages, REPLAY_TOKENS):
            if piece.text:
                now = time.perf_counter()
                first = first if first is not None else now
                parts.append(piece.text)
                if on_text:
                    on_text(piece.text, (now - started) * 1000)
            finish = piece.finish_reason or finish
            if piece.completion_tokens is not None:
                tokens, prompt_tokens = piece.completion_tokens, piece.prompt_tokens
        ended = time.perf_counter()
        made = tokens if tokens is not None else len(parts)
        generating = ended - first if first is not None else 0.0
        itl = generating / (made - 1) if made > 1 and generating > 0 else None
        return {"text": "".join(parts), "finish_reason": finish, "tokens": made, "prompt_tokens": prompt_tokens or 0,
                "ttft_ms": round((first - started) * 1000, 1) if first is not None else None,
                "ms": round((ended - started) * 1000, 1),
                "itl_ms": round(itl * 1000, 2) if itl else None, "tok_s": round(1 / itl, 1) if itl else None}

    def chat(self, email: str) -> Iterator[str]:
        """One email through the endpoint, streamed to the page piece by piece, then timed and parsed."""
        client, model = self._client()
        self.gpu.refuse_if_busy()  # a replay would count it; other runs would be slowed

        def lines() -> Iterator[str]:
            events: collections.deque[str] = collections.deque()
            done = threading.Event()
            result: dict[str, Any] = {}

            def work() -> None:
                try:
                    result.update(self._call(client, model, email, lambda text, ms: events.append(
                        json.dumps({"type": "delta", "text": text, "ms": round(ms, 1)}) + "\n")))
                except Exception as exc:  # the endpoint went, or refused: the page shows why
                    result["error"] = f"The endpoint did not answer: {exc}"
                finally:
                    done.set()

            threading.Thread(target=work, daemon=True).start()
            while not done.wait(0.02) or events:
                while events:
                    yield events.popleft()
            if "error" in result:
                yield json.dumps({"type": "error", "message": result["error"]}) + "\n"
                return
            parsed = data.parse(result["text"])
            yield json.dumps({"type": "done", **{k: v for k, v in result.items() if k != "text"}, "model": model,
                              "parsed": parsed if isinstance(parsed, dict) else None}) + "\n"

        return lines()

    # ----- 3. replay -----

    def replay(self, requests: int, levels: list[int]) -> Iterator[str]:
        """Sends held-out emails through the endpoint at each concurrency in `levels` (C requests in flight at
        once), and measures each level as AgentX does: P90 interactivity (one over the 90th percentile of each
        request's time between tokens, so tokens a second for one user after the first token) against total
        throughput (prompt and generated tokens a second, over all requests)."""
        client, model = self._client()
        _, test = data.dataset()
        emails = test[:requests]
        config = dict(self._state.get("config", {}))

        def level(run: Run, concurrency: int) -> dict[str, Any] | None:
            run.publish({"type": "progress", "step": f"C={concurrency}: sending {len(emails)} held-out emails, "
                                                     f"{concurrency} at a time"})
            outputs = [""] * len(emails)
            results: list[dict[str, Any]] = []
            started_at, started = time.time(), time.perf_counter()

            def one(i: int) -> None:
                if run.cancelled.is_set():
                    return
                try:
                    r = self._call(client, model, emails[i]["email"])
                    outputs[i] = r["text"]
                    row = {"i": i, **{k: r[k] for k in ("ttft_ms", "ms", "itl_ms", "tokens", "prompt_tokens", "tok_s",
                                                        "finish_reason")},
                           "ok": data.score_one(r["text"], emails[i]["answer"])["all"]}
                except Exception as exc:  # counted as an error, and the replay carries on
                    row = {"i": i, "error": str(exc)[:200]}
                results.append(row)
                run.publish({"type": "request", "concurrency": concurrency, **row, "done": len(results),
                             "of": len(emails)})

            with ThreadPoolExecutor(concurrency) as pool:
                list(pool.map(one, range(len(emails))))
            wall = time.perf_counter() - started
            if run.cancelled.is_set():
                return None
            good = [r for r in results if "error" not in r]
            sizes = [b["size"] for b in list(self._batches) if b["at"] >= started_at]
            quality = data.score(outputs, [e["answer"] for e in emails])
            ttft = [r["ttft_ms"] for r in good if r["ttft_ms"] is not None]
            itl_p90 = percentile([r["itl_ms"] for r in good if r["itl_ms"]], 90)
            made = sum(r["tokens"] for r in good)
            read = sum(r["prompt_tokens"] for r in good)
            return {"type": "summary", "config": config, "concurrency": concurrency, "requests": len(emails),
                    "errors": len(results) - len(good), "wall_s": round(wall, 2),
                    "ttft_p50_ms": percentile(ttft, 50), "ttft_p90_ms": percentile(ttft, 90),
                    "latency_p50_ms": percentile([r["ms"] for r in good], 50),
                    "itl_p90_ms": itl_p90, "interactivity_p90": round(1000 / itl_p90, 1) if itl_p90 else None,
                    "tok_s_output": round(made / wall, 1) if wall > 0 else None,
                    "tok_s_total": round((made + read) / wall, 1) if wall > 0 else None,
                    "requests_per_s": round(len(good) / wall, 2) if wall > 0 else None,
                    "all_fields": quality["all_fields"], "valid_json": quality["valid_json"],
                    "batches": len(sizes), "mean_batch": round(statistics.mean(sizes), 1) if sizes else None,
                    "max_batch_seen": max(sizes) if sizes else None}

        def work(run: Run) -> None:
            self._replay = run
            try:
                for concurrency in levels:
                    summary = level(run, concurrency)
                    if summary is None:
                        run.publish({"type": "error", "message": "The replay was cancelled, or its endpoint stopped."})
                        return
                    run.publish(summary)
                run.publish({"type": "done"})
            finally:
                self._replay = None

        return self.gpu.stream(self.streamer, work)

    # ----- the task for a hosted fine-tuning job -----

    @staticmethod
    def training_jsonl() -> str:
        """The training emails in the conversational JSONL that hosted fine-tuning services take: one chat per line,
        ending with the answer the model should learn."""
        train, _ = data.dataset()
        return "".join(json.dumps({"messages": [{"role": "system", "content": data.SYSTEM},
                                                {"role": "user", "content": row["email"]},
                                                {"role": "assistant", "content": row["target"]}]}) + "\n"
                       for row in train)
