"""The kernel lab's reference harness: compiles a submission's Metal source on this machine's GPU, checks every output
position against the reference at each of the board's sizes, then times it against the reference, run by run in
turn, and reports the speed-up.

The backend runs it with the LoRA environment's Python (it needs PyTorch with MPS), as a subprocess with none of the
backend's keys. It reads one job as a JSON line and writes JSON lines:

    {"board": "prefixsum", "source": "...metal...", "plan": [{"kernel": "scan", "threads": "n", "group": 256}],
     "sizes": [1024, ...] (optional), "runs": 15}

What it runs is Metal source only: a shader can read and write the buffers it is given and nothing else. The backend
also kills it after a time limit, in case a kernel never finishes.
"""
from __future__ import annotations

import json
import sys
import time
from typing import Any

import boards  # beside this script


def emit(event: dict[str, Any]) -> None:
    print(json.dumps(event), flush=True)


def inputs(torch: Any, board: str, n: int, seed: int) -> Any:
    g = torch.Generator().manual_seed(seed)
    if board == "vectorsum":
        return torch.rand(n, generator=g)
    if board == "prefixsum":
        return torch.randint(0, 10, (n,), generator=g, dtype=torch.int32)
    if board == "grayscale":
        return torch.rand(3 * n, generator=g)
    # histogram: skewed, so a few bins are hot and atomics contend, as real data does
    u = torch.rand(n, generator=g)
    return (u ** 3 * 256).to(torch.int32).clamp(0, 255)


def reference(torch: Any, board: str, x: Any) -> Any:
    if board == "vectorsum":
        return x.sum().reshape(1)
    if board == "prefixsum":
        return torch.cumsum(x, 0, dtype=torch.int32)
    if board == "grayscale":
        rgb = x.reshape(-1, 3)
        return 0.2989 * rgb[:, 0] + 0.5870 * rgb[:, 1] + 0.1140 * rgb[:, 2]
    # scatter_add rather than bincount, which is far slower on MPS and would flatter every candidate
    return torch.zeros(256, dtype=torch.int32, device=x.device).scatter_add_(0, x.long(), torch.ones_like(x))


def compare(torch: Any, board: str, x: Any, got: Any) -> dict[str, Any] | None:
    """None when right; otherwise the first wrong position, what it should be and what it was."""
    if board == "vectorsum":
        want = float(x.cpu().double().sum())  # MPS has no float64
        value = float(got[0])
        if abs(value - want) <= 1e-4 * max(1.0, abs(want)):
            return None
        return {"position": 0, "expected": want, "got": value, "wrong": 1}
    want = reference(torch, board, x).cpu()
    got = got.cpu()
    bad = (got - want).abs() > 1e-5 if board == "grayscale" else got != want
    if not bool(bad.any()):
        return None
    i = int(bad.nonzero()[0, 0])
    return {"position": i, "expected": want[i].item(), "got": got[i].item(), "wrong": int(bad.sum())}


def main() -> None:
    job = json.loads(sys.stdin.readline() or "{}")
    try:
        run(job)
    except Exception as exc:  # the page and the model see this
        emit({"type": "error", "message": f"{type(exc).__name__}: {str(exc)[:3000]}"})
        sys.exit(1)


def run(job: dict[str, Any]) -> None:
    import torch

    if not torch.backends.mps.is_available():
        raise RuntimeError("This harness needs an Apple GPU (MPS).")
    board = job["board"]
    spec = boards.BOARDS[board]
    sizes = [n for n in job.get("sizes") or spec["sizes"] if n in spec["sizes"]] or spec["sizes"]
    for n in sizes:
        problems = boards.check_plan(job.get("plan"), job.get("source", ""), n)
        if problems:
            emit({"type": "rejected", "problems": problems})
            emit({"type": "result", "correct": False, "score": None})
            return
    try:
        lib = torch.mps.compile_shader(job["source"])
    except Exception as exc:  # the compiler's own message, for the person or the model to fix
        emit({"type": "compile", "ok": False, "message": str(exc)[:3000]})
        emit({"type": "result", "correct": False, "score": None})
        return
    emit({"type": "compile", "ok": True})
    dev = "mps"
    out_dtype = torch.float32 if spec["scratch"] == "float32" else torch.int32
    runs = int(job.get("runs", 15))
    timings = []
    for n in sizes:
        x = inputs(torch, board, n, seed=n).to(dev)
        out_len = 1 if board == "vectorsum" else 256 if board == "histogram" else n
        out = torch.zeros(out_len, dtype=out_dtype, device=dev)
        scratch = torch.zeros(n + 4096, dtype=out_dtype, device=dev)
        steps = [(getattr(lib, s["kernel"]), boards.threads_for(s["threads"], n), s["group"]) for s in job["plan"]]

        def candidate() -> None:
            for kernel, threads, group in steps:
                kernel(x, out, n, scratch, threads=threads, group_size=group)

        def ref() -> Any:
            return reference(torch, board, x)

        candidate()
        torch.mps.synchronize()
        wrong = compare(torch, board, x, out)
        if wrong:
            emit({"type": "wrong", "n": n, **wrong})
            emit({"type": "result", "correct": False, "score": None})
            return
        mine, theirs = [], []
        for _ in range(runs):  # in turn, so both see the same machine
            out.zero_()
            scratch.zero_()
            torch.mps.synchronize()
            t = time.perf_counter()
            candidate()
            torch.mps.synchronize()
            mine.append(time.perf_counter() - t)
            t = time.perf_counter()
            ref()
            torch.mps.synchronize()
            theirs.append(time.perf_counter() - t)
        m, r = sorted(mine)[runs // 2], sorted(theirs)[runs // 2]
        timings.append(r / m)
        emit({"type": "size", "n": n, "us": round(m * 1e6, 1), "reference_us": round(r * 1e6, 1),
              "speedup": round(r / m, 3)})
    score = 1.0
    for s in timings:
        score *= s
    score = score ** (1 / len(timings))
    emit({"type": "result", "correct": True, "score": round(score, 3)})  # geometric mean speed-up over torch


if __name__ == "__main__":
    main()
