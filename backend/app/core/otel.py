"""OpenTelemetry for the backend: every API request is a server span, every model call a client span inside it, and
the counts that matter are metrics. Spans continue a trace that arrives in a W3C traceparent header and say which trace
they belong to in the response, so a caller, another service or the page can follow one request end to end.

Spans and metric points are kept in memory, where /tracing queries them, and sent to Application Insights as well
when APPLICATIONINSIGHTS_CONNECTION_STRING is set and the Azure Monitor exporter is installed. That export signs in
with your Azure login (Entra ID), not with the key inside the connection string.

What is recorded is counts, names, timings and model names. Never a prompt, a reply or a secret: anyone who can query
the telemetry can read every attribute.
"""
from __future__ import annotations

import logging
import threading
import time
from collections import deque
from collections.abc import Sequence
from typing import Any

from opentelemetry import context as otel_context
from opentelemetry import trace
from opentelemetry.sdk.metrics import MeterProvider
from opentelemetry.sdk.resources import Resource
from opentelemetry.sdk.trace import ReadableSpan, TracerProvider
from opentelemetry.sdk.trace.export import BatchSpanProcessor, SimpleSpanProcessor, SpanExporter, SpanExportResult
from opentelemetry.trace import SpanKind, Status, StatusCode, format_span_id, format_trace_id
from opentelemetry.trace.propagation.tracecontext import TraceContextTextMapPropagator

log = logging.getLogger("llm_lab")
KEEP_SPANS = 20_000
KEEP_POINTS = 20_000
PROPAGATOR = TraceContextTextMapPropagator()


def row(span: ReadableSpan) -> dict[str, Any]:
    """One finished span as a plain record: ids as hex, times in epoch milliseconds."""
    parent = span.parent
    start, end = span.start_time or 0, span.end_time or span.start_time or 0
    return {
        "trace": format_trace_id(span.context.trace_id), "span": format_span_id(span.context.span_id),
        "parent": format_span_id(parent.span_id) if parent else "", "remote_parent": bool(parent and parent.is_remote),
        "name": span.name, "kind": span.kind.name.lower(), "start": start / 1e6, "ms": round((end - start) / 1e6, 2),
        "ok": span.status.status_code != StatusCode.ERROR,
        "attrs": {k: v if isinstance(v, (str, int, float, bool)) else list(v)
                  for k, v in (span.attributes or {}).items()},
        "exceptions": [str((e.attributes or {}).get("exception.type", "Exception")).rsplit(".", 1)[-1]
                       for e in span.events if e.name == "exception"],  # the class, not where it is defined
        "service": str(span.resource.attributes.get("service.name", "")),
    }


class SpanStore(SpanExporter):
    """An exporter that keeps the newest spans in memory, for the page to query."""

    def __init__(self, keep: int = KEEP_SPANS):
        self.rows: deque[dict[str, Any]] = deque(maxlen=keep)
        self._lock = threading.Lock()

    def export(self, spans: Sequence[ReadableSpan]) -> SpanExportResult:
        with self._lock:
            self.rows.extend(row(s) for s in spans)
        return SpanExportResult.SUCCESS

    def all(self) -> list[dict[str, Any]]:
        with self._lock:
            return list(self.rows)

    def clear(self) -> None:
        with self._lock:
            self.rows.clear()


def azure_exporters(connection_string: str) -> tuple[Any, Any] | str:
    """The trace and metric exporters for Application Insights, signed in with Entra ID; or why there are none."""
    try:
        from azure.identity import DefaultAzureCredential
        from azure.monitor.opentelemetry.exporter import AzureMonitorMetricExporter, AzureMonitorTraceExporter
    except ImportError:
        return "Install azure-monitor-opentelemetry-exporter to send telemetry to Application Insights."
    credential = DefaultAzureCredential()  # the role it needs: Monitoring Metrics Publisher on the resource
    try:
        return (AzureMonitorTraceExporter(connection_string=connection_string, credential=credential),
                AzureMonitorMetricExporter(connection_string=connection_string, credential=credential))
    except ValueError as exc:  # a malformed connection string: keep tracing here rather than fail to start
        return f"APPLICATIONINSIGHTS_CONNECTION_STRING is not a connection string Application Insights accepts ({exc})"


class Otel:
    """The backend's tracer and meter, and what they have recorded."""

    def __init__(self, service: str = "llm-lab-backend", connection_string: str = "", exporters: Any = None):
        self.service = service
        self.store = SpanStore()
        self.points: deque[dict[str, Any]] = deque(maxlen=KEEP_POINTS)
        self._points_lock = threading.Lock()
        resource = Resource({"service.name": service})  # not create(): its detectors start threads, for nothing here
        self.provider = TracerProvider(resource=resource)
        self.provider.add_span_processor(SimpleSpanProcessor(self.store))
        readers: list[Any] = []
        self.azure = "Not configured: set APPLICATIONINSIGHTS_CONNECTION_STRING to send it to Application Insights."
        if connection_string:
            found = (exporters or azure_exporters)(connection_string)
            if isinstance(found, str):
                self.azure = found
            else:
                from opentelemetry.sdk.metrics.export import PeriodicExportingMetricReader

                self.provider.add_span_processor(BatchSpanProcessor(found[0]))
                readers.append(PeriodicExportingMetricReader(found[1]))
                self.azure = "Sending traces and metrics to Application Insights."
        self.meters = MeterProvider(resource=resource, metric_readers=readers)
        self.tracer = self.provider.get_tracer("llm_lab")
        meter = self.meters.get_meter("llm_lab")
        self._counters = {name: meter.create_counter(name, description=what) for name, what in (
            ("model_calls", "Model calls, by model and lab area"),
            ("answers_served", "Answers the practice answer API returned, by model"))}

    # ----- spans -----

    def extract(self, headers: dict[str, str]) -> Any:
        """The context a caller sent in its traceparent header, or an empty one: a new trace starts."""
        return PROPAGATOR.extract(headers)

    def headers(self) -> dict[str, str]:
        """The traceparent for the span that is running, to send with an outgoing call."""
        out: dict[str, str] = {}
        PROPAGATOR.inject(out)
        return out

    def model_call(self, entry: dict[str, Any]) -> None:
        """A finished model call from the call log, as a client span inside the request that made it. A service billed
        in dollars (speech, translation) is not a model call, so it is left out."""
        if entry.get("kind") == "service":
            return
        try:
            latency = (entry.get("latency_ms") or 0) / 1000
            if entry.get("started"):  # when it began and how long the client measured it took
                start = float(entry["started"])
                end = start + latency
            else:  # only when it was logged: it ended then
                end = float(entry.get("at") or time.time())
                start = end - latency
            model = str(entry.get("model") or "")
            span = self.tracer.start_span(f"chat {model}", kind=SpanKind.CLIENT, start_time=int(start * 1e9),
                                          attributes={
                                              "gen_ai.operation.name": "chat",
                                              "gen_ai.request.model": str(entry.get("asked") or model),
                                              "gen_ai.response.model": model,
                                              "gen_ai.usage.input_tokens": int(entry.get("input_tokens") or 0),
                                              "gen_ai.usage.output_tokens": int(entry.get("output_tokens") or 0),
                                              "app.area": str(entry.get("area") or ""),
                                              "app.cost_usd": float(entry.get("cost_usd") or 0.0),
                                              "app.fallback": bool(entry.get("fallback"))})
            if entry.get("status") == "error":
                span.set_status(Status(StatusCode.ERROR))
                span.add_event("exception", {"exception.type": str(entry.get("error") or "Error")})
            span.end(end_time=int(end * 1e9))
            self.count("model_calls", 1, {"model": model, "area": str(entry.get("area") or "")})
        except Exception:
            log.exception("A model call could not be traced.")  # monitoring must never break what it watches

    # ----- metrics -----

    def count(self, name: str, value: float, attributes: dict[str, str]) -> None:
        """Adds to a counter, and keeps the point for the page. Keep attribute values few, such as model names: each
        distinct value becomes its own series."""
        self._counters[name].add(value, attributes)
        with self._points_lock:
            self.points.append({"at": time.time() * 1000, "name": name, "value": value, "attrs": dict(attributes)})

    def all_points(self) -> list[dict[str, Any]]:
        with self._points_lock:
            return list(self.points)

    def clear(self) -> None:
        self.store.clear()
        with self._points_lock:
            self.points.clear()

    def shutdown(self) -> None:
        """Sends what is waiting before the backend stops."""
        self.provider.shutdown()
        self.meters.shutdown()


def attach(span: Any) -> Any:
    """Makes a span the current one, so what runs next is inside it. Returns the token to detach with."""
    return otel_context.attach(trace.set_span_in_context(span))


def detach(token: Any) -> None:
    otel_context.detach(token)


def current_trace() -> str:
    """The trace id of the span that is running, or an empty string."""
    ctx = trace.get_current_span().get_span_context()
    return format_trace_id(ctx.trace_id) if ctx.is_valid else ""
