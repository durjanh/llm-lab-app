"""OpenTelemetry in the backend, and the /tracing lab: spans for requests and model calls, the W3C traceparent in and
out, the practice answer API, and the telemetry as Application Insights' tables."""
from __future__ import annotations

import sys
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from backend.app.core.otel import Otel, azure_exporters
from backend.app.main import create_app
from backend.app.settings import Settings
from backend.tests.test_aftercare import ScriptedClient
from backend.tests.test_api import LAB

TRACE = "4bf92f3577b34da6a3ce929d0e0e4736"


def make(tmp_path: Path, raise_errors: bool = True) -> tuple[TestClient, Any]:
    app = create_app(Settings(port=8000, budget_usd=1.0, generated_dir=tmp_path, frontend_dist=tmp_path / "dist",
                              models_dir=tmp_path / "no-models"), client=ScriptedClient([]))
    client = TestClient(app, base_url="http://localhost:8000", raise_server_exceptions=raise_errors)
    lab = app.state.container.tracing

    def post(path: str, body: dict, headers: dict) -> tuple[int, Any]:  # the second service, through the test client
        reply = client.post("/api" + path, json=body, headers={**LAB, **headers})
        return reply.status_code, reply.json()

    lab.post = post
    return client, app.state.container


def tables(client: TestClient) -> dict[str, list[dict]]:
    return client.get("/api/telemetry/tables", headers=LAB).json()


def test_a_request_continues_the_trace_it_was_sent_and_says_which_it_is(tmp_path: Path) -> None:
    client, _ = make(tmp_path)
    sent = f"00-{TRACE}-00f067aa0ba902b7-01"
    reply = client.post("/api/telemetry/retrieve", json={"slow_ms": 0}, headers={**LAB, "traceparent": sent})
    assert reply.json()["trace"] == TRACE and reply.headers["traceparent"].startswith(f"00-{TRACE}-")
    [request] = [r for r in tables(client)["AppRequests"] if r["OperationId"] == TRACE]
    assert request["ParentId"] == "00f067aa0ba902b7" and request["Name"] == "POST /telemetry/retrieve"
    assert request["ResultCode"] == "200" and request["Success"] is True
    [custom] = [d for d in tables(client)["AppDependencies"] if d["Name"] == "retrieve"]
    assert custom["ParentId"] == request["Id"] and custom["Properties"] == {"app.top_k": 5, "app.index": "handbook"}
    assert custom["DependencyType"] == "InProc"
    fresh = client.post("/api/telemetry/retrieve", json={}, headers=LAB).json()["trace"]
    assert fresh != TRACE and len(fresh) == 32  # nothing sent: a new trace


def test_the_answer_api_passes_the_trace_on_or_leaves_an_orphan(tmp_path: Path) -> None:
    client, _ = make(tmp_path)
    joined = client.post("/api/telemetry/answer", json={"slow_ms": 5}, headers=LAB).json()
    assert joined["retrieval_trace"] == joined["trace"]
    alone = client.post("/api/telemetry/answer", json={"propagate": False}, headers=LAB).json()
    assert alone["retrieval_trace"] != alone["trace"]  # retrieval started a trace of its own
    t = tables(client)
    roots = [r for r in t["AppRequests"] if not r["ParentId"]]
    assert sorted(r["Name"] for r in roots) == ["POST /telemetry/answer"] * 2 + ["POST /telemetry/retrieve"]
    calls = [d for d in t["AppDependencies"] if d["OperationId"] == joined["trace"]]
    assert {(d["Target"], d["DependencyType"]) for d in calls} == {("retrieval", "HTTP"), ("retrieve", "InProc"),
                                                                  ("model-endpoint", "GenAI")}
    assert [m["Properties"] for m in t["AppMetrics"]] == [{"model": "stub-small"}] * 2


def test_a_failing_model_fails_the_request_and_is_recorded_once_where_it_happened(tmp_path: Path) -> None:
    client, _ = make(tmp_path)
    reply = client.post("/api/telemetry/answer", json={"fail_rate": 1, "model": "stub-large"}, headers=LAB)
    assert reply.status_code == 502
    t = tables(client)
    [request] = t["AppRequests"][-1:]
    assert request["Success"] is False and request["ResultCode"] == "502"
    [model] = [d for d in t["AppDependencies"] if d["Target"] == "model-endpoint"]
    assert model["Success"] is False and model["Properties"]["gen_ai.request.model"] == "stub-large"
    [exc] = t["AppExceptions"]  # found in review: it was recorded on the request too, counting each failure twice
    assert exc["ProblemId"] == "ModelUnavailable at chat stub-large"
    assert exc["OperationName"] == "POST /telemetry/answer"
    assert t["AppMetrics"] == []  # nothing was served


def test_a_drill_sends_separate_users_and_is_not_traced_itself(tmp_path: Path) -> None:
    client, container = make(tmp_path)
    got = client.post("/api/telemetry/drill", json={"requests": 6, "fail_rate": 0.5, "slow_every": 3, "slow_ms": 5},
                      headers=LAB).json()
    assert got["sent"] == 6 and sum(got["codes"].values()) == 6 and set(got["codes"]) <= {"200", "502"}
    t = tables(client)
    answers = [r for r in t["AppRequests"] if r["Name"] == "POST /telemetry/answer"]
    assert len(answers) == 6 and len({r["OperationId"] for r in answers}) == 6  # six users, six traces
    assert not [r for r in t["AppRequests"] if "drill" in r["Name"] or "tables" in r["Name"]]
    assert client.get("/api/telemetry/status", headers=LAB).json()["spans"] == len(container.otel.store.all())
    cleared = client.post("/api/telemetry/clear", headers=LAB).json()
    assert cleared["spans"] == 0 and cleared["points"] == 0 and tables(client)["AppRequests"] == []
    assert client.post("/api/telemetry/drill", json={"requests": 61}, headers=LAB).status_code == 400
    assert client.post("/api/telemetry/answer", json={"model": "gpt"}, headers=LAB).status_code == 400
    assert client.get("/api/telemetry/tables").status_code == 403  # the lab header, as every route here


def test_the_tables_keep_only_the_time_asked_for(tmp_path: Path) -> None:
    client, container = make(tmp_path)
    client.post("/api/telemetry/answer", json={}, headers=LAB)
    for row in container.otel.store.rows:
        row["start"] -= 3 * 3_600_000  # three hours ago
    for point in container.otel.points:
        point["at"] -= 3 * 3_600_000
    t = tables(client)
    assert t["AppRequests"] == [] and t["AppMetrics"] == []
    longer = client.get("/api/telemetry/tables", params={"minutes": 240}, headers=LAB).json()
    assert len(longer["AppRequests"]) == 2 and len(longer["AppMetrics"]) == 1


def test_every_model_call_is_a_client_span_inside_its_request(tmp_path: Path) -> None:
    _, container = make(tmp_path)
    log = container.spend.call_log
    with container.otel.tracer.start_as_current_span("GET /diet/chat") as request:
        log.add(kind="create", status="ok", model="claude-haiku-5-5", asked="claude-sonnet-5-5", fallback=True,
                started=1_800_000_000.0, latency_ms=850, input_tokens=120, output_tokens=40, cost_usd=0.001)
        log.add(kind="stream", status="error", error="RateLimitError", model="claude-haiku-5-5", latency_ms=20)
        log.add(kind="untimed", status="ok", model="claude-haiku-5-5")  # charged with no timing: ends when logged
    ok, failed, untimed = [s for s in container.otel.store.all() if s["kind"] == "client"]
    assert untimed["ms"] == 0 and abs(untimed["start"] - log.calls()[2]["at"] * 1000) < 5
    assert ok["parent"] == f"{request.get_span_context().span_id:016x}" and ok["name"] == "chat claude-haiku-5-5"
    assert ok["ms"] == 850 and ok["start"] == 1_800_000_000_000
    assert ok["attrs"]["gen_ai.request.model"] == "claude-sonnet-5-5" and ok["attrs"]["app.fallback"] is True
    assert ok["attrs"]["gen_ai.usage.input_tokens"] == 120 and ok["ok"] is True
    assert failed["ok"] is False and failed["exceptions"] == ["RateLimitError"]
    assert [p["attrs"]["model"] for p in container.otel.all_points()] == ["claude-haiku-5-5"] * 3
    log.add(started="not a time", status="ok")  # monitoring must never break the call it watches
    assert len(log.calls()) == 4
    before = len(container.otel.store.all())
    log.charged_usd("Azure neural voice", 0.002)  # found in review: a dollar charge is not a model call
    assert len(container.otel.store.all()) == before and len(container.otel.all_points()) == 3


def test_an_error_inside_a_request_is_on_its_span(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    client, container = make(tmp_path, raise_errors=False)

    def broken(slow_ms: int, top_k: int) -> dict:
        raise RuntimeError("the index is missing")

    monkeypatch.setattr(container.tracing, "retrieve", broken)
    assert client.post("/api/telemetry/retrieve", json={}, headers=LAB).status_code == 500
    [request] = tables(client)["AppRequests"]
    assert request["Success"] is False and request["ResultCode"] == "500"
    assert [e["ExceptionType"] for e in tables(client)["AppExceptions"]] == ["RuntimeError"]


def test_a_drill_that_cannot_reach_the_backend_says_so(tmp_path: Path) -> None:
    import httpx

    client, container = make(tmp_path)

    def refused(path: str, body: dict, headers: dict) -> tuple[int, Any]:
        if path == "/telemetry/answer":
            raise httpx.ConnectError("refused")
        return 200, {}

    container.tracing.post = refused
    got = client.post("/api/telemetry/drill", json={"requests": 2}, headers=LAB).json()
    assert got["codes"] == {"0": 2} and "127.0.0.1:8000" in got["unreachable"]  # found in review: a bare 500


def test_a_request_cancelled_before_it_answers_is_not_a_server_failure(tmp_path: Path) -> None:
    import asyncio

    from backend.app.core.telemetry import RequestContext

    _, container = make(tmp_path)

    async def gone(scope: dict, receive: Any, send: Any) -> None:
        raise asyncio.CancelledError  # the client went before any response

    scope = {"type": "http", "path": "/api/diet/chat", "method": "POST", "headers": []}
    with pytest.raises(asyncio.CancelledError):
        asyncio.run(RequestContext(gone, otel=container.otel)(scope, None, None))
    [span] = container.otel.store.all()
    assert span["ok"] is True and span["attrs"]["app.cancelled"] is True  # found in review: it read as a 500
    assert "http.response.status_code" not in span["attrs"]


def test_a_failing_retrieval_fails_the_answer_and_counts_as_a_failed_call(tmp_path: Path) -> None:
    client, container = make(tmp_path)
    container.tracing.post = lambda path, body, headers: (500, {})  # retrieval is down
    reply = client.post("/api/telemetry/answer", json={}, headers=LAB)
    assert reply.status_code == 502 and "retrieval service answered 500" in reply.json()["error"]["message"]
    [call] = [d for d in tables(client)["AppDependencies"] if d["Target"] == "retrieval"]
    assert call["Success"] is False and call["ResultCode"] == "500"  # found in review: it read as a success


def test_one_drill_at_a_time(tmp_path: Path) -> None:
    client, container = make(tmp_path)
    container.tracing.guard.acquire()  # another tab's drill is running
    try:
        reply = client.post("/api/telemetry/drill", json={"requests": 2}, headers=LAB)
        assert reply.status_code == 409 and "already running" in reply.json()["error"]["message"]  # found in review
    finally:
        container.tracing.guard.release()
    assert client.post("/api/telemetry/drill", json={"requests": 1}, headers=LAB).status_code == 200


def test_a_reply_that_is_not_json_still_gives_its_status(monkeypatch: pytest.MonkeyPatch) -> None:
    from backend.app.services.tracing import TracingLab

    class Text:
        status_code = 500

        def json(self) -> Any:
            raise ValueError("Internal Server Error is not JSON")

    monkeypatch.setattr("backend.app.services.tracing.httpx.post", lambda url, **kw: Text())
    assert TracingLab(Otel(), 8000).post("/telemetry/answer", {}, {}) == (500, {})  # found in review: a crash


def test_a_request_joined_from_another_service_is_named_on_its_exceptions(tmp_path: Path) -> None:
    client, _ = make(tmp_path)
    sent = f"00-{TRACE}-00f067aa0ba902b7-01"
    client.post("/api/telemetry/answer", json={"fail_rate": 1}, headers={**LAB, "traceparent": sent})
    [exc] = tables(client)["AppExceptions"]
    assert exc["OperationName"] == "POST /telemetry/answer"  # found in review: its parent is the caller's


def test_the_sampled_flag_is_passed_on_and_only_the_page_s_own_reads_are_untraced(tmp_path: Path) -> None:
    client, container = make(tmp_path)
    unsampled = f"00-{TRACE}-00f067aa0ba902b7-00"
    reply = client.post("/api/telemetry/retrieve", json={}, headers={**LAB, "traceparent": unsampled})
    assert reply.headers["traceparent"].endswith("-00")  # the caller chose not to sample: found in review
    assert container.otel.store.all() == []
    client.get("/api/telemetry/statusx", headers=LAB)  # not the page's own read, though it starts like one
    assert [s["name"] for s in container.otel.store.all()] == ["GET /telemetry/statusx"]


def test_pages_and_files_are_not_traced(tmp_path: Path) -> None:
    client, container = make(tmp_path)
    client.get("/")
    client.get("/api/telemetry/status", headers=LAB)
    assert container.otel.store.all() == []


def test_telemetry_goes_to_application_insights_when_asked(monkeypatch: pytest.MonkeyPatch) -> None:
    from opentelemetry.sdk.trace.export import SpanExportResult

    sent: list[Any] = []

    class Exporter:
        def export(self, spans: Any) -> Any:
            sent.extend(spans)
            return SpanExportResult.SUCCESS

        def shutdown(self) -> None:
            pass

        def force_flush(self, timeout_millis: int = 0) -> bool:
            return True

    from opentelemetry.sdk.metrics.export import InMemoryMetricReader  # noqa: F401  (the SDK is present)
    from opentelemetry.sdk.metrics.export import MetricExporter, MetricExportResult

    class Metrics(MetricExporter):
        def export(self, data: Any, timeout_millis: float = 0, **kw: Any) -> Any:
            return MetricExportResult.SUCCESS

        def force_flush(self, timeout_millis: float = 0) -> bool:
            return True

        def shutdown(self, timeout_millis: float = 0, **kw: Any) -> None:
            pass

    otel = Otel("answer-api", "InstrumentationKey=x", exporters=lambda conn: (Exporter(), Metrics()))
    assert otel.azure.startswith("Sending")
    with otel.tracer.start_as_current_span("work"):
        pass
    otel.shutdown()  # sends what is waiting
    assert [s.name for s in sent] == ["work"] and sent[0].resource.attributes["service.name"] == "answer-api"
    missing = Otel("x", "InstrumentationKey=x", exporters=lambda conn: "Install the exporter.")
    assert missing.azure == "Install the exporter."
    assert Otel().azure.startswith("Not configured")
    monkeypatch.setitem(sys.modules, "azure.monitor.opentelemetry.exporter", None)  # not installed
    assert "azure-monitor-opentelemetry-exporter" in azure_exporters("InstrumentationKey=x")


def test_the_exporters_sign_in_with_entra_id_not_the_key(monkeypatch: pytest.MonkeyPatch) -> None:
    import types

    made: list[tuple[str, dict]] = []
    module = types.ModuleType("azure.monitor.opentelemetry.exporter")
    for name in ("AzureMonitorTraceExporter", "AzureMonitorMetricExporter"):
        setattr(module, name, lambda name=name, **kw: made.append((name, kw)) or name)
    monkeypatch.setitem(sys.modules, "azure.monitor.opentelemetry.exporter", module)
    assert azure_exporters("InstrumentationKey=x") == ("AzureMonitorTraceExporter", "AzureMonitorMetricExporter")
    for name, kw in made:
        assert kw["connection_string"] == "InstrumentationKey=x"
        assert type(kw["credential"]).__name__ == "DefaultAzureCredential"


def test_a_malformed_connection_string_keeps_tracing_here_and_says_why(monkeypatch: pytest.MonkeyPatch) -> None:
    """A connection string the exporter rejects (here one with no key) must not stop the backend starting."""
    import types

    def reject(**kw: Any) -> None:
        raise ValueError("Instrumentation key cannot be none or empty.")

    module = types.ModuleType("azure.monitor.opentelemetry.exporter")
    module.AzureMonitorTraceExporter = module.AzureMonitorMetricExporter = reject  # type: ignore[attr-defined]
    monkeypatch.setitem(sys.modules, "azure.monitor.opentelemetry.exporter", module)
    otel = Otel("x", "IngestionEndpoint=https://example.invalid/")
    assert "not a connection string Application Insights accepts" in otel.azure
    assert "Instrumentation key cannot be none or empty" in otel.azure
    with otel.tracer.start_as_current_span("still traced"):
        pass
    assert [s["name"] for s in otel.store.all()] == ["still traced"]
    otel.shutdown()


def test_the_second_service_is_called_over_real_http(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from backend.app.services.tracing import TracingLab

    seen: dict[str, Any] = {}

    class Reply:
        status_code = 200

        def json(self) -> dict:
            return {"documents": 5}

    monkeypatch.setattr("backend.app.services.tracing.httpx.post",
                        lambda url, **kw: seen.update(url=url, **kw) or Reply())
    lab = TracingLab(Otel(), 8123)
    assert lab.post("/telemetry/retrieve", {"top_k": 5}, {"traceparent": "00-x"}) == (200, {"documents": 5})
    assert seen["url"] == "http://127.0.0.1:8123/api/telemetry/retrieve"
    assert seen["headers"] == {"X-LLM-Lab": "1", "traceparent": "00-x"} and seen["json"] == {"top_k": 5}


def test_the_settings_name_the_service_and_its_destination() -> None:
    from settings import EnvSettings

    env = EnvSettings.from_env({"OTEL_SERVICE_NAME": " answer-api ", "APPLICATIONINSIGHTS_CONNECTION_STRING": "c"})
    assert (env.otel_service_name, env.applicationinsights_connection_string) == ("answer-api", "c")
    assert EnvSettings.from_env({}).otel_service_name == "llm-lab-backend"
    assert Settings.from_env(env).otel_service_name == "answer-api"
