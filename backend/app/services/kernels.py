"""The kernel lab: GPU kernels for four classic operations, written by a person or by the model, checked and timed on
this machine's GPU, after the workflow Nebius described for its GPU MODE submissions. 01, define the operation:
examples/kernels/boards.py fixes each board's buffers, sizes, reference and check. 02, generate candidates: the
model writes Metal source and a dispatch plan, and improves it from what the harness reports. 03, check and submit:
examples/kernels/run_kernel.py checks every output position, then times the kernel against PyTorch; the best correct
kernels per board are kept on a leaderboard.

The model's output is Metal source and a plan of thread counts, never code that runs on the CPU: the fixed harness
compiles it, in a child process with none of the backend's keys, with a time limit. One harness run at a time, so
timings do not share the GPU.
"""
from __future__ import annotations

import importlib.util
import json
import sys
import threading
import time
from pathlib import Path
from typing import Any, Callable, Iterator

from ..core.child_env import child_env, run_json_lines
from ..core.errors import ApiError, describe
from ..core.files import write_atomic
from ..gateways.claude import ClaudeGateway
from ..settings import MODELS
from ..shared import DEFAULT_MODEL, ROOT, text_of
from .lora import LoraService
from .runs import Run, RunStreamer
from .spend import BUDGET_OUT, SpendTracker

FOLDER = ROOT / "examples" / "kernels"
CHECK_TIMEOUT_S = 180
KEPT = 5  # kernels kept per board on the leaderboard

Runner = Callable[[list[str], str, Callable[[dict], None], threading.Event, float], int]


def _load_boards() -> Any:
    """examples/kernels/boards.py: the boards, shared with the harness."""
    name = "_kernel_boards"
    if name in sys.modules:
        return sys.modules[name]
    spec = importlib.util.spec_from_file_location(name, FOLDER / "boards.py")
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


boards = _load_boards()


def harness_runner(argv: list[str], job: str, on_line: Callable[[dict], None], cancelled: threading.Event,
                   timeout_s: float) -> int:
    """Runs the harness beside boards.py, with none of our keys; the time limit stops a kernel that never ends."""
    code, _ = run_json_lines(argv, job, on_line, cancelled, timeout_s, FOLDER, child_env())
    return code


SYSTEM = """You write Metal compute kernels for an Apple-silicon GPU (an M-series chip, Metal 4) for one operation,
and improve them from what a fixed harness reports. Correct first, then fast.

The contract, which the harness enforces:
- Every kernel takes the same four buffers: buffer(0) the input, buffer(1) the output, buffer(2) `constant uint& n`,
  buffer(3) a scratch buffer of n + 4096 elements of the board's scratch type. Output and scratch are zero before
  every run. Declare all four in every kernel, in that order.
- The plan lists the kernels to dispatch, in order (at most 6): each with "kernel" (its name), "threads" (the
  total thread count, an expression using only n, whole numbers, + - * // and cdiv(a, b), a/b rounded up) and
  "group" (threads per threadgroup: 32, 64, 128, 256, 512 or 1024). Dispatches run one after another, so a later
  one sees what an earlier one wrote: use that to combine results across threadgroups.
- Threadgroups give no guarantee of running at the same time or in any order, so never wait in one for another.

Useful on Apple GPUs: SIMD groups of 32 with simd_sum, simd_prefix_inclusive_sum and simd_prefix_exclusive_sum;
threadgroup memory with threadgroup_barrier(mem_flags::mem_threadgroup); atomic_int and atomic_float in device or
threadgroup memory with atomic_fetch_add_explicit(..., memory_order_relaxed); wide loads (float4, int4); each
thread handling several elements. Memory bandwidth usually sets the limit.

Answer with JSON only: "explanation" (two or three sentences: the idea, and what changed since the last try),
"source" (the whole Metal source, with #include <metal_stdlib> and using namespace metal) and "plan"."""

SCHEMA = {
    "type": "object",
    "properties": {
        "explanation": {"type": "string"},
        "source": {"type": "string"},
        "plan": {"type": "array", "items": {
            "type": "object",
            "properties": {"kernel": {"type": "string"}, "threads": {"type": "string"}, "group": {"type": "integer"}},
            "required": ["kernel", "threads", "group"], "additionalProperties": False}},
    },
    "required": ["explanation", "source", "plan"],
    "additionalProperties": False,
}


def board_brief(board: str) -> str:
    b = boards.BOARDS[board]
    return (f"Board: {b['title']} ({b['pattern']}). {b['operation']}\nInput: {b['input']}\nOutput: {b['output']}\n"
            f"Scratch type: {b['scratch']}\nSizes: n = {', '.join(f'{n:,}' for n in b['sizes'])}\n"
            f"Checked: {b['check']}. Scored: the geometric mean, over the sizes, of PyTorch's time divided by yours.")


def feedback(result: dict[str, Any]) -> str:
    """What the harness found, in the words the model needs to fix or speed up its kernel."""
    if result.get("rejected"):
        return "The plan was rejected: " + " ".join(result["rejected"])
    if result.get("compile"):
        return "It did not compile:\n" + result["compile"]
    if result.get("wrong"):
        w = result["wrong"]
        return (f"Wrong at n = {w['n']:,}: position {w['position']} should be {w['expected']} but was {w['got']} "
                f"({w['wrong']:,} positions wrong). Fix it before making it faster.")
    if result.get("error"):
        return "The harness stopped: " + result["error"]
    sizes = "; ".join(f"n = {s['n']:,}: {s['us']} µs against PyTorch's {s['reference_us']} µs ({s['speedup']}x)"
                      for s in result.get("sizes", []))
    return f"Correct. Score {result.get('score')}x PyTorch. {sizes}. Make it faster, and keep it correct."


class KernelLab:
    def __init__(self, claude: ClaudeGateway, spend: SpendTracker, root: Path, lora: LoraService,
                 streamer: RunStreamer | None = None, runner: Runner | None = None):
        self.claude, self.spend, self.root, self.lora, self.streamer = claude, spend, root, lora, streamer
        self.runner = runner or harness_runner
        self.script = FOLDER / "run_kernel.py"
        self.gpu = lora.gpu  # one run on the GPU at a time, across the labs
        self._board_lock = threading.Lock()  # the leaderboard file

    @property
    def board_file(self) -> Path:
        return self.root / "leaderboard.json"

    def leaderboard(self) -> dict[str, list[dict[str, Any]]]:
        try:
            data = json.loads(self.board_file.read_text())
            return data if isinstance(data, dict) else {}
        except (OSError, ValueError):
            return {}

    def info(self) -> dict[str, Any]:
        return {"ready": self.lora.python.exists(), "busy": self.gpu.locked(), "setup": "tools/setup-envs.sh lora",
                "boards": [{"id": k, **{f: v[f] for f in ("title", "pattern", "operation", "input", "output", "check",
                                                          "sizes", "starter")}}
                           for k, v in boards.BOARDS.items()],
                "leaderboard": self.leaderboard()}

    def _record(self, board: str, entry: dict[str, Any]) -> None:
        """Keeps the best correct kernels for a board, fastest first."""
        with self._board_lock:
            data = self.leaderboard()
            kept = [e for e in data.get(board, []) if e.get("source") != entry["source"]] + [entry]
            data[board] = sorted(kept, key=lambda e: -e["score"])[:KEPT]
            self.root.mkdir(parents=True, exist_ok=True)
            write_atomic(self.board_file, json.dumps(data, indent=1))

    def _validate(self, board: str, source: str, plan: Any) -> None:
        if board not in boards.BOARDS:
            raise ApiError(400, "invalid_request", f"Choose one of: {', '.join(boards.BOARDS)}.")
        problems = boards.check_plan(plan, source, boards.BOARDS[board]["sizes"][-1])
        if problems:
            raise ApiError(400, "invalid_request", " ".join(problems))

    def _harness(self, board: str, source: str, plan: list[dict], run: Run, publish: Callable[[dict], None]
                 ) -> dict[str, Any]:
        """Checks and times one kernel, passing each event on; returns what it found."""
        found: dict[str, Any] = {"sizes": []}

        def on_line(event: dict) -> None:
            kind = event.get("type")
            if kind == "rejected":
                found["rejected"] = event["problems"]
            elif kind == "compile" and not event.get("ok"):
                found["compile"] = event.get("message", "")
            elif kind == "wrong":
                found["wrong"] = event
            elif kind == "size":
                found["sizes"].append(event)
            elif kind == "result":
                found.update(correct=event.get("correct"), score=event.get("score"))
            elif kind == "error":
                found["error"] = event.get("message")
            publish({**event, "type": f"check-{kind}"})

        try:
            code = self.runner([str(self.lora.python), str(self.script)],
                               json.dumps({"board": board, "source": source, "plan": plan}), on_line, run.cancelled,
                               CHECK_TIMEOUT_S)
        except OSError as exc:
            found["error"] = f"Could not start the LoRA environment: {exc}"
            return found
        if "correct" not in found and "error" not in found and not run.cancelled.is_set():
            found["error"] = (f"The harness stopped (exit code {code}) before it finished: a kernel that never ends "
                              f"is stopped after {CHECK_TIMEOUT_S} s.")
        return found

    def _stream(self, work: Callable[[Run], None]) -> Iterator[str]:
        self.lora._ready()
        return self.gpu.stream(self.streamer, work)

    def check(self, board: str, source: str, plan: list[dict]) -> Iterator[str]:
        """A person's kernel, checked and timed; on the leaderboard if it is correct. Free: no model is called."""
        self._validate(board, source, plan)

        def work(run: Run) -> None:
            found = self._harness(board, source, plan, run, run.publish)
            if run.cancelled.is_set():  # not a wrong kernel: it was never finished
                run.publish({"type": "error", "message": "Cancelled."})
                return
            if found.get("correct"):
                self._record(board, {"score": found["score"], "source": source, "plan": plan, "by": "you",
                                     "at": time.time(), "sizes": found["sizes"]})
            run.publish({"type": "error", "message": found["error"]} if found.get("error")
                        else {"type": "done", "correct": bool(found.get("correct")), "score": found.get("score")})

        return self._stream(work)

    def agent(self, board: str, rounds: int, model: str | None) -> Iterator[str]:
        """The model writes a kernel, the harness checks it, and the model improves it from what was found, for
        `rounds` tries. Each try is charged; it stops early when the budget runs out or the page goes."""
        if board not in boards.BOARDS:
            raise ApiError(400, "invalid_request", f"Choose one of: {', '.join(boards.BOARDS)}.")
        if model is not None and model not in MODELS:  # the backend calls and prices only the lab's models
            raise ApiError(400, "invalid_request", f"Choose one of the lab's models: {', '.join(MODELS)}.")
        model = model or DEFAULT_MODEL
        starter = boards.BOARDS[board]["starter"]
        best = (self.leaderboard().get(board) or [None])[0]

        def work(run: Run) -> None:
            start = best or {"source": starter["source"], "plan": starter["plan"]}
            prompt = (board_brief(board) + "\n\nThe kernel to beat (" + ("the best on the leaderboard, score "
                      f"{best['score']}x" if best else "the starter: correct but slow") + "):\n"
                      + start["source"] + "\nIts plan: " + json.dumps(start["plan"]))
            messages: list[dict[str, Any]] = [{"role": "user", "content": prompt}]
            cost, top = 0.0, None
            for attempt in range(1, rounds + 1):
                if run.cancelled.is_set():
                    return
                if self.spend.over_budget:
                    run.publish({"type": "error", "message": BUDGET_OUT})
                    return
                run.publish({"type": "attempt", "attempt": attempt, "of": rounds})
                try:
                    response = self.claude.create(model=model, max_tokens=8000, system=SYSTEM, messages=messages,
                                                  output_config={"format": {"type": "json_schema", "schema": SCHEMA}})
                except Exception as exc:  # a refusal, a timeout or an API error: the page says which
                    run.publish({"type": "error", "message": describe(exc)})
                    return
                cost += self.spend.charge(response, model) or 0.0
                text = text_of(response)
                try:
                    answer = json.loads(text)
                    source, plan = str(answer["source"]), answer["plan"]
                except (ValueError, KeyError, TypeError):
                    note = ("The model did not answer with a kernel" + (", and stopped at its length limit"
                            if getattr(response, "stop_reason", "") == "max_tokens" else "") + ".")
                    run.publish({"type": "candidate", "attempt": attempt, "explanation": note, "source": "",
                                 "plan": [], "cost_usd": round(cost, 6)})
                    messages += [{"role": "assistant", "content": text or "(nothing)"},
                                 {"role": "user", "content": note + " Answer with the JSON asked for."}]
                    continue
                run.publish({"type": "candidate", "attempt": attempt, "explanation": str(answer.get("explanation", "")),
                             "source": source, "plan": plan, "cost_usd": round(cost, 6)})
                problems = boards.check_plan(plan, source, boards.BOARDS[board]["sizes"][-1])
                found = ({"rejected": problems} if problems else
                         self._harness(board, source, plan, run, run.publish))
                if run.cancelled.is_set():
                    return
                if found.get("correct"):
                    self._record(board, {"score": found["score"], "source": source, "plan": plan, "by": model,
                                         "at": time.time(), "sizes": found["sizes"]})
                    top = max(top or 0.0, found["score"])
                run.publish({"type": "verdict", "attempt": attempt, "correct": bool(found.get("correct")),
                             "score": found.get("score"), "feedback": feedback(found)})
                messages += [{"role": "assistant", "content": text},
                             {"role": "user", "content": feedback(found)}]
            run.publish({"type": "done", "best": top, "cost_usd": round(cost, 6), "model": model})

        return self._stream(work)

    def cancel(self) -> dict[str, Any]:
        return self.gpu.cancel()
