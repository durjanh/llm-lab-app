"""The /tracing lab: a small answer API to trace, and the backend's own telemetry as the tables Application Insights
keeps (AppRequests, AppDependencies, AppExceptions, AppMetrics), for the page's KQL to query.

The answer API is two services in one process. /telemetry/answer calls /telemetry/retrieve over real HTTP, passing
the trace on in a traceparent header (or not, to show what an orphan looks like), then calls a stand-in model that
fails as often as you choose. Nothing here calls a real model, so it costs nothing.
"""
from __future__ import annotations

import random
import threading
import time
from collections import Counter
from typing import Any, Callable

import httpx
from opentelemetry.trace import SpanKind, Status, StatusCode

from ..core.errors import ApiError
from ..core.otel import Otel, current_trace
from ..core.parallel import run_parallel
from .runs import RunGuard

STUB_MODELS = ("stub-small", "stub-large")
WORKERS = 4  # drill requests in flight at once, as a few users would send them
Post = Callable[[str, dict[str, Any], dict[str, str]], tuple[int, Any]]


class ModelUnavailable(Exception):
    """What the stand-in model raises when it is set to fail."""


def target(attrs: dict[str, Any], name: str) -> str:
    """Where a dependency call went, as Application Insights names it."""
    return str(attrs.get("server.address") or attrs.get("gen_ai.response.model") or name)


def dependency_type(attrs: dict[str, Any]) -> str:
    if "gen_ai.operation.name" in attrs:
        return "GenAI"
    return "HTTP" if "http.request.method" in attrs else "InProc"


class TracingLab:
    def __init__(self, otel: Otel, port: int, post: Post | None = None):
        self.otel, self.port = otel, port
        self.post = post or self._post
        self._count = 0
        self._lock = threading.Lock()
        # One drill at a time: each holds a worker and calls back into this server, so several at once could take
        # every worker in the pool and leave the calls they wait on with none
        self.guard = RunGuard("A drill is already running. Wait for it to finish.")

    def _post(self, path: str, body: dict[str, Any], headers: dict[str, str]) -> tuple[int, Any]:
        """One call to this backend over HTTP, as a second service would make it."""
        reply = httpx.post(f"http://127.0.0.1:{self.port}/api{path}", json=body, timeout=60,
                           headers={"X-LLM-Lab": "1", **headers})
        try:
            return reply.status_code, reply.json()
        except ValueError:  # an error page in plain text: the status still says what happened
            return reply.status_code, {}

    def _next(self) -> random.Random:
        """A random stream for each request, numbered from when the backend started."""
        with self._lock:
            self._count += 1
            return random.Random(self._count)

    # ----- the answer API and its retrieval service -----

    def answer(self, model: str, fail_rate: float, slow_ms: int, propagate: bool) -> dict[str, Any]:
        """Retrieval over HTTP, then the stand-in model. A failed model call fails the request with 502."""
        rng = self._next()
        tracer = self.otel.tracer
        with tracer.start_as_current_span("POST /api/telemetry/retrieve", kind=SpanKind.CLIENT, attributes={
                "http.request.method": "POST", "server.address": "retrieval"}) as call:
            # With propagate off, the call carries no traceparent, so retrieval starts a trace of its own
            status, found = self.post("/telemetry/retrieve", {"slow_ms": slow_ms, "top_k": 5},
                                      self.otel.headers() if propagate else {})
            call.set_attribute("http.response.status_code", status)
            if status >= 400:  # the call failed, whatever came back: it counts as a failed dependency
                call.set_status(Status(StatusCode.ERROR))
        if status >= 400:
            raise ApiError(502, "retrieval_failed", f"The retrieval service answered {status}.")
        with tracer.start_as_current_span(f"chat {model}", kind=SpanKind.CLIENT, attributes={
                "gen_ai.operation.name": "chat", "gen_ai.request.model": model, "gen_ai.response.model": model,
                "server.address": "model-endpoint"}) as call:
            time.sleep(rng.uniform(0.03, 0.09) * (2 if model == "stub-large" else 1))
            failed = rng.random() < fail_rate
            if failed:
                call.record_exception(ModelUnavailable("The model endpoint returned 503."))
                call.set_status(Status(StatusCode.ERROR))
            else:
                call.set_attribute("gen_ai.usage.output_tokens", rng.randint(40, 160))
        if failed:  # raised outside the model's span, so the failure is recorded once, where it happened
            raise ApiError(502, "model_failed", "The model endpoint failed (on purpose: the failure rate).")
        self.otel.count("answers_served", 1, {"model": model})
        return {"answer": f"An answer from {model}, with {found.get('documents', 0)} documents.",
                "trace": current_trace(), "retrieval_trace": found.get("trace", "")}

    def retrieve(self, slow_ms: int, top_k: int) -> dict[str, Any]:
        """The retrieval service: a custom span records the facts an incident needs (counts and names, no text)."""
        with self.otel.tracer.start_as_current_span("retrieve", attributes={"app.top_k": top_k,
                                                                            "app.index": "handbook"}):
            time.sleep(slow_ms / 1000)
        return {"documents": top_k, "trace": current_trace()}

    def drill(self, requests: int, fail_rate: float, slow_every: int, slow_ms: int, propagate: bool,
              model: str) -> dict[str, Any]:
        """Sends requests to the answer API as separate users would: each is its own trace. Every slow_every-th one
        is slow in retrieval."""
        def send(i: int) -> int:
            slow = slow_ms if slow_every and i % slow_every == 0 else 0
            try:
                return self.post("/telemetry/answer", {"model": model, "fail_rate": fail_rate, "slow_ms": slow,
                                                       "propagate": propagate}, {})[0]
            except httpx.HTTPError:  # the backend could not reach itself: counted, not a failed drill
                return 0

        with self.guard.hold():
            results = run_parallel([lambda i=i: send(i) for i in range(1, requests + 1)], WORKERS)[0]
        codes = {str(code): n for code, n in Counter(results).items()}
        out: dict[str, Any] = {"sent": requests, "codes": codes}
        if "0" in codes:
            out["unreachable"] = (f"{codes['0']} could not reach http://127.0.0.1:{self.port}, where this backend "
                                  "was set to listen.")
        return out

    # ----- the tables -----

    def tables(self, minutes: int) -> dict[str, list[dict[str, Any]]]:
        """The telemetry of the last `minutes`, in the shape of Application Insights' tables in Log Analytics."""
        since = (time.time() - minutes * 60) * 1000
        spans = [s for s in self.otel.store.all() if s["start"] >= since]
        local = {s["span"] for s in spans}
        # Each trace's request: a server span whose parent is not here (none, or a caller's span in another service)
        names = {s["trace"]: s["name"] for s in spans if s["kind"] == "server" and s["parent"] not in local}
        requests, dependencies, exceptions = [], [], []
        for s in spans:
            common = {"TimeGenerated": s["start"], "Id": s["span"], "OperationId": s["trace"], "ParentId": s["parent"],
                      "Name": s["name"], "Success": s["ok"], "DurationMs": s["ms"], "AppRoleName": s["service"],
                      "ResultCode": str(s["attrs"].get("http.response.status_code", "" if s["ok"] else "error")),
                      "Properties": s["attrs"]}
            if s["kind"] == "server":
                requests.append(common)
            else:
                dependencies.append({**common, "Target": target(s["attrs"], s["name"]),
                                     "DependencyType": dependency_type(s["attrs"])})
            for kind in s["exceptions"]:
                exceptions.append({"TimeGenerated": s["start"] + s["ms"], "OperationId": s["trace"],
                                   "OperationName": names.get(s["trace"], s["name"]), "ExceptionType": kind,
                                   "ProblemId": f"{kind} at {s['name']}", "AppRoleName": s["service"]})
        metrics = [{"TimeGenerated": p["at"], "Name": p["name"], "Sum": p["value"], "Properties": p["attrs"],
                    "AppRoleName": self.otel.service} for p in self.otel.all_points() if p["at"] >= since]
        return {"AppRequests": requests, "AppDependencies": dependencies, "AppExceptions": exceptions,
                "AppMetrics": metrics}

    def status(self) -> dict[str, Any]:
        return {"service": self.otel.service, "azure": self.otel.azure, "spans": len(self.otel.store.rows),
                "points": len(self.otel.points), "models": list(STUB_MODELS)}

    def clear(self) -> dict[str, Any]:
        self.otel.clear()
        return self.status()

