"""The trace task 10 records: one span per model call and per tool call, filled in by each framework's own hooks
(callbacks, middleware, tracing processors, event listeners...), then printed as a timeline."""
from __future__ import annotations

import time
from contextlib import contextmanager
from dataclasses import dataclass, field


@dataclass
class Span:
    kind: str  # "model" or "tool"
    name: str  # the model or tool name
    ms: float = 0.0
    input_tokens: int | None = None
    output_tokens: int | None = None
    detail: str = ""


@dataclass
class Trace:
    spans: list[Span] = field(default_factory=list)

    def add(self, kind: str, name: str, ms: float = 0.0, input_tokens: int | None = None,
            output_tokens: int | None = None, detail: str = "") -> Span:
        span = Span(kind, name, round(ms, 1), input_tokens, output_tokens, detail[:80])
        self.spans.append(span)
        return span

    @contextmanager
    def span(self, kind: str, name: str, detail: str = ""):
        """Time a block of code as one span; set tokens on the yielded span inside the block."""
        start = time.perf_counter()
        span = self.add(kind, name, detail=detail)
        try:
            yield span
        finally:
            span.ms = round((time.perf_counter() - start) * 1000, 1)

    def print(self) -> None:
        print("\nTrace:")
        for i, s in enumerate(self.spans, 1):
            tokens = f"  in={s.input_tokens} out={s.output_tokens}" if s.input_tokens is not None else ""
            print(f"  {i:2}. {s.kind:5} {s.name:22} {s.ms:8.1f} ms{tokens}  {s.detail}")
        model_tokens = [s for s in self.spans if s.kind == "model" and s.input_tokens is not None]
        if model_tokens:
            print(f"  total tokens: in={sum(s.input_tokens or 0 for s in model_tokens)} "
                  f"out={sum(s.output_tokens or 0 for s in model_tokens)}")
