"""The kernel lab's four boards, after GPU MODE's beginner leaderboards: each a classic GPU pattern with a fixed
operation, buffers, input sizes, a reference and a check. Plain Python, so the backend reads it too (for the model's
instructions and to check a plan) and the harness, run_kernel.py, needs nothing else to know a board.

Every kernel takes the same four buffers, which the harness fills: buffer(0) the input, buffer(1) the output,
buffer(2) n (a uint), buffer(3) a scratch buffer of n + 4096 elements. Output and scratch are zeroed before every
run. A submission is Metal source plus a plan: the kernels to dispatch, in order, each with its thread count (an
expression in n) and its threadgroup size.
"""
from __future__ import annotations

import ast
import re
from typing import Any

MAX_THREADS = 1 << 26
GROUPS = (32, 64, 128, 256, 512, 1024)
MAX_DISPATCHES = 6
MAX_SOURCE = 40_000

BOARDS: dict[str, dict[str, Any]] = {
    "vectorsum": {
        "title": "VectorSum",
        "pattern": "Reduction",
        "operation": "Add every element of x to produce one sum.",
        "input": "float32 x[n], values uniform in [0, 1)",
        "output": "float32 out[1]: the sum",
        "scratch": "float32",
        "sizes": [1024, 1 << 20, 1 << 24],
        "check": "relative error under 1e-4 against torch.sum in float64 (the order of a float sum changes its "
                 "last bits)",
        "starter": {
            "source": """#include <metal_stdlib>
using namespace metal;
// One thread adds everything: correct, and as slow as a GPU can be.
kernel void sum_serial(device const float* x [[buffer(0)]], device float* out [[buffer(1)]],
                       constant uint& n [[buffer(2)]], device float* scratch [[buffer(3)]],
                       uint i [[thread_position_in_grid]]) {
  if (i != 0) return;
  float s = 0;
  for (uint j = 0; j < n; ++j) s += x[j];
  out[0] = s;
}
""",
            "plan": [{"kernel": "sum_serial", "threads": "1", "group": 32}],
        },
    },
    "prefixsum": {
        "title": "PrefixSum",
        "pattern": "Inclusive scan",
        "operation": "Return the running total at every position: y[i] = x[0] + ... + x[i].",
        "input": "int32 x[n], values 0 to 9",
        "output": "int32 y[n]",
        "scratch": "int32",
        "sizes": [1024, 1 << 20, 1 << 24],
        "check": "every position exactly equal to torch.cumsum",
        "starter": {
            "source": """#include <metal_stdlib>
using namespace metal;
// One thread walks the array: correct, with no parallelism at all.
kernel void scan_serial(device const int* x [[buffer(0)]], device int* y [[buffer(1)]],
                        constant uint& n [[buffer(2)]], device int* scratch [[buffer(3)]],
                        uint i [[thread_position_in_grid]]) {
  if (i != 0) return;
  int s = 0;
  for (uint j = 0; j < n; ++j) { s += x[j]; y[j] = s; }
}
""",
            "plan": [{"kernel": "scan_serial", "threads": "1", "group": 32}],
        },
    },
    "grayscale": {
        "title": "Grayscale",
        "pattern": "Per-pixel transform",
        "operation": "Convert colour pixels to grayscale: y = 0.2989 R + 0.5870 G + 0.1140 B.",
        "input": "float32 rgb[3n]: n pixels, interleaved R, G, B, each in [0, 1)",
        "output": "float32 y[n]",
        "scratch": "float32",
        "sizes": [64 * 64, 1024 * 1024, 4096 * 4096],
        "check": "every pixel within 1e-5 of the reference",
        "starter": {
            "source": """#include <metal_stdlib>
using namespace metal;
// One thread per pixel: already parallel. Faster versions read wider and do more per thread.
kernel void gray(device const float* rgb [[buffer(0)]], device float* y [[buffer(1)]],
                 constant uint& n [[buffer(2)]], device float* scratch [[buffer(3)]],
                 uint i [[thread_position_in_grid]]) {
  if (i >= n) return;
  y[i] = 0.2989f * rgb[3 * i] + 0.5870f * rgb[3 * i + 1] + 0.1140f * rgb[3 * i + 2];
}
""",
            "plan": [{"kernel": "gray", "threads": "n", "group": 256}],
        },
    },
    "histogram": {
        "title": "Histogram",
        "pattern": "Counting into bins",
        "operation": "Count how many values fall in each of 256 bins: counts[v] += 1 for every value v.",
        "input": "int32 x[n], values 0 to 255, skewed so a few bins are hot",
        "output": "int32 counts[256]",
        "scratch": "int32",
        "sizes": [1024, 1 << 20, 1 << 24],
        "check": "every bin exactly equal to torch.bincount",
        "starter": {
            "source": """#include <metal_stdlib>
using namespace metal;
// One atomic add per value, straight to device memory: correct, but threads queue on the hot bins.
kernel void hist_atomic(device const int* x [[buffer(0)]], device atomic_int* counts [[buffer(1)]],
                        constant uint& n [[buffer(2)]], device int* scratch [[buffer(3)]],
                        uint i [[thread_position_in_grid]]) {
  if (i >= n) return;
  atomic_fetch_add_explicit(&counts[x[i]], 1, memory_order_relaxed);
}
""",
            "plan": [{"kernel": "hist_atomic", "threads": "n", "group": 256}],
        },
    },
}


def threads_for(expr: str, n: int) -> int:
    """The thread count an expression gives for n. Only whole numbers, n, + - * // and cdiv(a, b) (a divided by b,
    rounded up) are allowed, so a plan cannot run code."""
    tree = ast.parse(str(expr), mode="eval")

    def ev(node: ast.AST) -> int:
        if isinstance(node, ast.Expression):
            return ev(node.body)
        if isinstance(node, ast.Constant) and isinstance(node.value, int) and not isinstance(node.value, bool):
            return node.value
        if isinstance(node, ast.Name) and node.id == "n":
            return n
        if isinstance(node, ast.BinOp) and isinstance(node.op, (ast.Add, ast.Sub, ast.Mult, ast.FloorDiv)):
            a, b = ev(node.left), ev(node.right)
            if isinstance(node.op, ast.FloorDiv):
                if b == 0:
                    raise ValueError("division by zero")
                return a // b
            return a + b if isinstance(node.op, ast.Add) else a - b if isinstance(node.op, ast.Sub) else a * b
        if (isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id == "cdiv"
                and len(node.args) == 2 and not node.keywords):
            a, b = ev(node.args[0]), ev(node.args[1])
            if b <= 0:
                raise ValueError("cdiv needs a positive divisor")
            return -(-a // b)
        raise ValueError(f"not allowed in a thread count: {ast.dump(node)[:60]}")

    return ev(tree)


def check_plan(plan: Any, source: str, n: int) -> list[str]:
    """What is wrong with a plan for this source, or nothing."""
    if not isinstance(source, str) or not source.strip():
        return ["The source is empty."]
    if len(source) > MAX_SOURCE:
        return [f"The source is longer than {MAX_SOURCE} characters."]
    if not isinstance(plan, list) or not 1 <= len(plan) <= MAX_DISPATCHES:
        return [f"The plan must list 1 to {MAX_DISPATCHES} dispatches."]
    kernels = set(re.findall(r"kernel\s+void\s+(\w+)\s*\(", source))
    problems = []
    for i, step in enumerate(plan, 1):
        if not isinstance(step, dict):
            problems.append(f"Dispatch {i} is not an object.")
            continue
        if step.get("kernel") not in kernels:
            problems.append(f"Dispatch {i} names {step.get('kernel')!r}, which is not a kernel in the source.")
        if step.get("group") not in GROUPS:
            problems.append(f"Dispatch {i}'s threadgroup size must be one of {', '.join(map(str, GROUPS))}.")
        try:
            t = threads_for(step.get("threads", ""), n)
            if not 1 <= t <= MAX_THREADS:
                problems.append(f"Dispatch {i} asks for {t} threads; the most is {MAX_THREADS}.")
        except (ValueError, SyntaxError) as exc:
            problems.append(f"Dispatch {i}'s thread count {step.get('threads')!r} cannot be read: {exc}.")
    return problems
