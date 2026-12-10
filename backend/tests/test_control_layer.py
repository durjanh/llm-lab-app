"""The control layer: policies per consumer, the spending ledger, guardrails, virtual keys and the proxy. A fake
client stands in for the model, so nothing here costs anything or touches the network."""
from __future__ import annotations

import json
import os
import stat
import threading
from pathlib import Path
from typing import Any

import pytest
from anthropic.types import Message
from fastapi.testclient import TestClient

from backend.app.core.errors import ApiError
from backend.app.core.telemetry import use_area
from backend.app.main import create_app
from backend.app.services.control_layer import ControlLayer, ControlledClient, find_secret, mask_request
from backend.app.services.sovereignty import Locator
from backend.app.settings import MODELS, Settings

HAIKU, SONNET, OPUS = "claude-haiku-5-5", "claude-sonnet-5-5", "claude-opus-5-5"
LAB = {"x-llm-lab": "1", "host": "localhost:8000"}
REAL_KEY = "sk-ant-api03-REAL-LAB-KEY-that-must-never-leave-the-server-000000"
DAY = 86400.0
T0 = 1_795_000_000.0  # a fixed moment, 2026-11-18 in UTC


class Clock:
    def __init__(self, at: float = T0):
        self.at = at

    def __call__(self) -> float:
        return self.at


def message(model: str = HAIKU, text: str = "Hello.", input_tokens: int = 1000, output_tokens: int = 100) -> Message:
    return Message.model_validate({
        "id": "msg_test", "type": "message", "role": "assistant", "model": model,
        "content": [{"type": "text", "text": text}], "stop_reason": "end_turn", "stop_sequence": None,
        "usage": {"input_tokens": input_tokens, "output_tokens": output_tokens}})


class FakeStream:
    def __init__(self, final: Message):
        self.final = final
        self.current_message_snapshot = None

    def __enter__(self) -> "FakeStream":
        return self

    def __exit__(self, *exc: Any) -> None:
        return None

    def __iter__(self):
        yield {"type": "message_start", "message": {"id": "msg_test", "type": "message", "role": "assistant",
                                                    "model": self.final.model, "content": [], "usage": {
                                                        "input_tokens": 1000, "output_tokens": 0}}}
        yield {"type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": ""}}
        yield {"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": "Hello."}}
        yield {"type": "text", "text": "Hello.", "snapshot": "Hello."}  # the SDK helper's own event: not sent on
        yield {"type": "content_block_stop", "index": 0}
        yield {"type": "message_delta", "delta": {"stop_reason": "end_turn"}, "usage": {"output_tokens": 100}}
        yield {"type": "message_stop"}

    def get_final_message(self) -> Message:
        return self.final


class FakeMessages:
    def __init__(self, owner: "FakeClient"):
        self.owner = owner

    def create(self, **p: Any) -> Message:
        self.owner.requests.append(json.loads(json.dumps(p, default=str)))
        return message(p["model"])

    def stream(self, **p: Any) -> FakeStream:
        self.owner.requests.append(json.loads(json.dumps(p, default=str)))
        return FakeStream(message(p["model"]))

    def count_tokens(self, **p: Any) -> Any:
        return type("Count", (), {"input_tokens": 42})()


class FakeClient:
    api_key = REAL_KEY  # as the real SDK client holds it: it must never reach a response

    def __init__(self) -> None:
        self.requests: list[dict] = []
        self.messages = FakeMessages(self)
        self.beta = type("Beta", (), {"messages": FakeMessages(self)})()
        self.models = type("Models", (), {"retrieve": lambda _s, model: {"id": model}})()


def control(tmp_path: Path, clock: Clock | None = None) -> ControlLayer:
    return ControlLayer(tmp_path / "control-layer", lambda: list(MODELS), clock or Clock())


def ask(model: str = HAIKU, text: str = "Hi", effort: str | None = None, max_tokens: int = 1000) -> dict[str, Any]:
    p: dict[str, Any] = {"model": model, "max_tokens": max_tokens, "messages": [{"role": "user", "content": text}]}
    if effort:
        p["output_config"] = {"effort": effort}
    return p


# ---------- policies ----------

def test_a_consumer_without_a_policy_is_not_touched(tmp_path: Path) -> None:
    c = control(tmp_path)
    c.set_policy("tutor", {"allowed_models": [HAIKU]})
    params = ask(OPUS)
    sent, ticket = c.admit(params, "assistant")
    assert sent is params and ticket.reserved == 0
    c.settle(ticket, message(OPUS))
    assert c.spent("assistant")[0] > 0  # still counted, so the page can show it


def test_models_and_effort_outside_the_policy_are_refused_with_403(tmp_path: Path) -> None:
    c = control(tmp_path)
    c.set_policy("tutor", {"allowed_models": [HAIKU, SONNET], "max_effort": "medium"})
    with pytest.raises(ApiError) as e:
        c.admit(ask(OPUS), "tutor")
    assert e.value.status == 403 and OPUS in e.value.message
    with pytest.raises(ApiError) as e:
        c.admit(ask(SONNET, effort="high"), "tutor")
    assert e.value.status == 403 and "effort high" in e.value.message
    sent, _ = c.admit(ask(SONNET, effort="low"), "tutor")
    assert sent["model"] == SONNET
    assert [b["status"] for b in c.blocked()] == [403, 403]


LOCAL_M, GPT_EU = "ai/local-test", "gpt-eu-test"


def residency_control(tmp_path: Path) -> ControlLayer:
    """A lab with a local model, Claude, and a GPT deployment in an EU region."""
    where = Locator("swedencentral", local_model=LOCAL_M, claude_models=[HAIKU, SONNET, OPUS], gpt_models=[GPT_EU],
                    deployment_type="standard")
    return ControlLayer(tmp_path / "control-layer", lambda: [LOCAL_M, HAIKU, SONNET, OPUS, GPT_EU], Clock(), where=where)


def test_a_residency_rule_refuses_calls_that_would_leave_the_eu_or_the_machine(tmp_path: Path) -> None:
    c = residency_control(tmp_path)
    c.set_policy("tutor", {"residency": "eu"})
    with pytest.raises(ApiError) as e:
        c.admit(ask(HAIKU), "tutor")
    assert e.value.status == 403 and e.value.kind == "residency_not_allowed" and "United States" in e.value.message
    assert c.admit(ask(GPT_EU), "tutor")[0]["model"] == GPT_EU  # processed in Sweden
    assert c.admit(ask(LOCAL_M), "tutor")[0]["model"] == LOCAL_M
    c.set_policy("tutor", {"residency": "local"})
    with pytest.raises(ApiError):
        c.admit(ask(GPT_EU), "tutor")  # in the EU, but it leaves the machine
    assert c.policies()["tutor"]["residency"] == "local"
    c.set_policy("tutor", {"residency": "any"})
    assert "residency" not in c.policies()["tutor"]  # "any" is the same as no rule


def test_a_residency_rule_is_checked_on_the_model_a_downgrade_switches_to(tmp_path: Path) -> None:
    c = residency_control(tmp_path)
    c.set_policy("tutor", {"residency": "eu", "route_to": GPT_EU})
    assert c.admit(ask(HAIKU), "tutor")[0]["model"] == GPT_EU  # rerouted inside the EU, so let through


def test_a_policy_naming_models_the_rule_would_refuse_is_rejected_when_saved(tmp_path: Path) -> None:
    c = residency_control(tmp_path)
    for raw in ({"residency": "eu", "allowed_models": [GPT_EU, HAIKU]},
                {"residency": "local", "route_to": GPT_EU},
                {"residency": "eu", "daily_usd": 1, "downgrade_at": 0.5, "downgrade_to": SONNET}):
        with pytest.raises(ApiError) as e:
            c.set_policy("tutor", raw)
        assert e.value.status == 400 and "outside the residency rule" in e.value.message
    with pytest.raises(ApiError) as e:
        c.set_policy("tutor", {"residency": "mars"})
    assert "Residency must be one of" in e.value.message
    for odd in (["eu"], {"eu": 1}, 7):  # found in review: an unhashable value raised a TypeError, a 500
        with pytest.raises(ApiError) as e:
            c.set_policy("tutor", {"residency": odd})
        assert e.value.status == 400


def test_requests_per_minute(tmp_path: Path) -> None:
    clock = Clock()
    c = control(tmp_path, clock)
    c.set_policy("tutor", {"rpm": 2})
    for _ in range(2):
        c.settle(c.admit(ask(), "tutor")[1], None)
    with pytest.raises(ApiError) as e:
        c.admit(ask(), "tutor")
    assert e.value.status == 429 and "a minute" in e.value.message
    clock.at += 61
    c.admit(ask(), "tutor")


def test_daily_and_monthly_budgets_block_then_roll_over(tmp_path: Path) -> None:
    clock = Clock()
    c = control(tmp_path, clock)
    c.set_policy("coding", {"daily_usd": 0.03})
    c.settle(c.admit(ask(OPUS), "coding")[1], message(OPUS, input_tokens=3000, output_tokens=600))
    with pytest.raises(ApiError) as e:
        c.admit(ask(OPUS), "coding")
    assert e.value.status == 429 and "daily budget" in e.value.message
    clock.at += DAY  # a new day: the daily budget is fresh
    c.admit(ask(OPUS), "coding")
    c2 = control(tmp_path / "m", clock)
    c2.set_policy("coding", {"monthly_usd": 0.03})
    c2.settle(c2.admit(ask(OPUS), "coding")[1], message(OPUS, input_tokens=3000, output_tokens=600))
    with pytest.raises(ApiError):
        c2.admit(ask(OPUS), "coding")
    clock.at += 31 * DAY  # next month
    c2.admit(ask(OPUS), "coding")


def test_two_calls_at_once_cannot_both_pass_a_budget_with_room_for_one(tmp_path: Path) -> None:
    c = control(tmp_path)
    one = ask(OPUS, max_tokens=1000)
    from backend.app.services.control_layer import estimate_cost
    c.set_policy("coding", {"daily_usd": round(estimate_cost(one, OPUS) * 1.5, 6)})
    results: list[str] = []
    gate = threading.Barrier(2)

    def go() -> None:
        gate.wait()
        try:
            c.admit(dict(one), "coding")
            results.append("in")
        except ApiError as exc:
            results.append(str(exc.status))

    threads = [threading.Thread(target=go) for _ in range(2)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert sorted(results) == ["429", "in"]


def test_routing_sends_calls_to_another_model_and_records_the_saving(tmp_path: Path) -> None:
    c = control(tmp_path)
    c.set_policy("tutor", {"route_to": HAIKU})
    sent, ticket = c.admit(ask(OPUS), "tutor")
    assert sent["model"] == HAIKU
    c.settle(ticket, message(HAIKU))
    _, savings, _ = c.ledger()
    assert sum(savings["tutor"].values()) > 0


def test_downgrade_after_a_share_of_the_budget(tmp_path: Path) -> None:
    c = control(tmp_path)
    c.set_policy("assistant", {"daily_usd": 1.0, "downgrade_at": 0.5, "downgrade_to": HAIKU})
    sent, t = c.admit(ask(SONNET), "assistant")
    assert sent["model"] == SONNET
    c.settle(t, message(SONNET, input_tokens=200_000, output_tokens=20_000))  # $0.60 of $1.00
    sent, _ = c.admit(ask(SONNET), "assistant")
    assert sent["model"] == HAIKU


def test_policy_checks(tmp_path: Path) -> None:
    c = control(tmp_path)
    for bad, why in [({"colour": "red"}, "Unknown"), ({"allowed_models": ["gpt-9"]}, "Not one of"),
                     ({"max_effort": "huge"}, "Max effort"), ({"daily_usd": -1}, "above 0"),
                     ({"downgrade_at": 0.5}, "needs both"),
                     ({"downgrade_at": 0.5, "downgrade_to": HAIKU}, "budget to measure"),
                     ({"allowed_models": [SONNET], "route_to": HAIKU}, "not in this policy")]:
        with pytest.raises(ApiError) as e:
            c.set_policy("tutor", bad)
        assert e.value.status == 400 and why in e.value.message, bad
    with pytest.raises(ApiError):
        c.set_policy("Not A Name", {})


# ---------- guardrails ----------

@pytest.mark.parametrize("secret", [
    "sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789", "AKIAABCDEFGHIJKLMNOP", "ghp_" + "a1" * 18,
    "-----BEGIN RSA PRIVATE KEY-----\nMIIEow...", "DefaultEndpointsProtocol=https;AccountKey=" + "A" * 60])
def test_obvious_secrets_are_refused(tmp_path: Path, secret: str) -> None:
    c = control(tmp_path)
    c.set_policy("coding", {"refuse_secrets": True})
    with pytest.raises(ApiError) as e:
        c.admit(ask(text=f"here is my config: {secret}"), "coding")
    assert e.value.status == 403 and secret not in e.value.message


def test_secrets_in_tool_results_count_and_plain_text_does_not() -> None:
    params = {"messages": [{"role": "user", "content": [{"type": "tool_result", "tool_use_id": "t",
                                                         "content": [{"type": "text", "text": "AKIAABCDEFGHIJKLMNOP"}]}]}]}
    assert find_secret(params) == "an AWS access key"
    assert find_secret(ask(text="the sky key is blue; skip-ant-thing")) is None


def test_masking_emails_and_phones_in_what_people_send_only(tmp_path: Path) -> None:
    params = {"system": "Write to help@lab.example", "messages": [
        {"role": "user", "content": "I am jo@example.com, call 07700 900123 or +44 20 7946 0958."},
        {"role": "assistant", "content": "Noted jo@example.com"},
        {"role": "user", "content": [{"type": "text", "text": "Also ann@example.org"}]}]}
    out = mask_request(params)
    assert out["messages"][0]["content"] == "I am [email], call [phone] or [phone]."
    assert out["messages"][1]["content"] == "Noted jo@example.com"  # the model's own words are left
    assert out["messages"][2]["content"][0]["text"] == "Also [email]"
    assert out["system"] == params["system"] and params["messages"][0]["content"].startswith("I am jo@")
    c = control(tmp_path)
    c.set_policy("tutor", {"mask_pii": True})
    sent, _ = c.admit(params, "tutor")
    assert "jo@example.com" not in json.dumps(sent["messages"][0])


# ---------- audit and keys ----------

def test_every_change_is_audited_and_keys_are_kept_only_as_hashes(tmp_path: Path) -> None:
    c = control(tmp_path)
    c.set_policy("tutor", {"allowed_models": [HAIKU]})
    c.set_policy("tutor", {"allowed_models": [HAIKU, SONNET]})
    made = c.create_key("Laptop agent")
    key = made["key"]
    assert key.startswith("llmlab-") and made["prefix"] == key[:13]
    c.revoke_key(made["id"])
    c.remove_policy("tutor")
    actions = [a["action"] for a in c.audit()]
    assert actions == ["policy removed", "key revoked", "key created", "policy changed", "policy set"]
    assert all(a["who"] == "this machine" for a in c.audit())
    stored = (tmp_path / "control-layer" / "keys.json").read_text()
    assert key not in stored and c._hash(key) in stored
    assert stat.S_IMODE(os.stat(tmp_path / "control-layer" / "keys.json").st_mode) == 0o600
    # Only the keys are private: the other files stay readable, as they were before they were written atomically.
    assert stat.S_IMODE(os.stat(tmp_path / "control-layer" / "policies.json").st_mode) == 0o644
    assert key not in (tmp_path / "control-layer" / "audit.jsonl").read_text()
    assert all("hash" not in k and "key" not in k for k in c.keys())


def test_authentication_accepts_only_an_active_key(tmp_path: Path) -> None:
    c = control(tmp_path)
    key = c.create_key("CI")
    assert c.authenticate(key["key"])["id"] == key["id"]
    assert c.authenticate(key["key"] + "x") is None and c.authenticate(None) is None
    assert c.authenticate("llmlab-not-a-real-key") is None
    c.revoke_key(key["id"])
    assert c.authenticate(key["key"]) is None


# ---------- the client wrapper ----------

def test_the_wrapper_applies_the_area_policy_and_settles_streams(tmp_path: Path) -> None:
    c = control(tmp_path)
    c.set_policy("tutor", {"allowed_models": [HAIKU]})
    fake = FakeClient()
    client = ControlledClient(fake, c)
    with use_area("tutor"):
        with pytest.raises(ApiError):
            client.messages.create(**ask(OPUS))
        with client.beta.messages.stream(**ask(HAIKU)) as s:
            list(s)
    with use_area("diet"):  # no policy: passes as asked
        client.messages.create(**ask(OPUS))
    assert [r["model"] for r in fake.requests] == [HAIKU, OPUS]
    assert c.spent("tutor")[0] > 0 and c.spent("diet")[0] > 0
    assert c._reserved.get("tutor", 0) == 0


# ---------- the page and the proxy ----------

def lab(tmp_path: Path, budget: float = 5.0) -> tuple[TestClient, Any, FakeClient]:
    settings = Settings(port=8000, budget_usd=budget, frontend_dist=tmp_path, models_dir=tmp_path / "none",
                        sites_dir=tmp_path / "sites", casework_dir=tmp_path / "casework",
                        generated_dir=tmp_path / "generated")
    fake = FakeClient()
    app = create_app(settings, client=fake)
    return TestClient(app, base_url="http://localhost:8000"), app.state.container, fake


def new_key(client: TestClient, name: str = "Coding agent") -> dict[str, Any]:
    r = client.post("/api/control-layer/keys", headers=LAB, json={"name": name})
    assert r.status_code == 200, r.text
    return r.json()


def test_the_page_routes_need_the_lab_header_and_never_show_a_key(tmp_path: Path) -> None:
    client, _, _ = lab(tmp_path)
    assert client.get("/api/control-layer", headers={"host": "localhost:8000"}).status_code == 403
    made = new_key(client)
    overview = client.get("/api/control-layer", headers=LAB)
    assert overview.status_code == 200
    text = overview.text
    assert made["key"] not in text and '"hash"' not in text and REAL_KEY not in text
    r = client.put("/api/control-layer/policies/tutor", headers=LAB, json={"allowed_models": ["nope"]})
    assert r.status_code == 400
    r = client.put("/api/control-layer/policies/tutor", headers=LAB, json={"max_effort": "low", "rpm": 5})
    assert r.status_code == 200 and r.json()["max_effort"] == "low"
    body = client.get("/api/control-layer", headers=LAB).json()
    assert any(row["id"] == "tutor" and row["policy"]["rpm"] == 5 for row in body["consumers"])
    assert body["audit"][0]["action"] == "policy set"


def test_the_proxy_refuses_missing_wrong_and_revoked_keys_and_other_hosts(tmp_path: Path) -> None:
    client, c, _ = lab(tmp_path)
    body = ask()
    assert client.post("/control/v1/messages", json=body).status_code == 401
    r = client.post("/control/v1/messages", json=body, headers=LAB)  # the lab header alone is not enough
    assert r.status_code == 401 and r.json()["error"]["type"] == "authentication_error"
    assert client.post("/control/v1/messages", json=body, headers={"x-api-key": "llmlab-wrong"}).status_code == 401
    made = new_key(client)
    ok = client.post("/control/v1/messages", json=body, headers={"x-api-key": made["key"]})
    assert ok.status_code == 200
    r = client.post("/control/v1/messages", json=body,
                    headers={"authorization": f"Bearer {made['key']}", "host": "evil.example"})
    assert r.status_code == 403
    client.delete(f"/api/control-layer/keys/{made['id']}", headers=LAB)
    assert client.post("/control/v1/messages", json=body, headers={"x-api-key": made["key"]}).status_code == 401


def test_a_proxied_call_is_charged_and_logged_under_its_key(tmp_path: Path) -> None:
    client, c, fake = lab(tmp_path)
    made = new_key(client)
    r = client.post("/control/v1/messages", json=ask(), headers={"authorization": f"Bearer {made['key']}"})
    assert r.status_code == 200
    reply = r.json()
    assert reply["content"][0]["text"] == "Hello." and REAL_KEY not in r.text
    consumer = f"key:{made['id']}"
    assert c.spend.calls == 1
    assert c.spend.call_log.calls()[-1]["area"] == consumer
    assert c.control.spent(consumer)[0] > 0
    assert made["key"] not in json.dumps(fake.requests)  # the client's key is never passed upstream
    row = next(r for r in client.get("/api/control-layer", headers=LAB).json()["consumers"] if r["id"] == consumer)
    assert row["label"] == "Coding agent" and row["kind"] == "key"


def test_the_proxy_streams_the_wire_events_only(tmp_path: Path) -> None:
    client, c, _ = lab(tmp_path)
    made = new_key(client)
    r = client.post("/control/v1/messages", json={**ask(), "stream": True}, headers={"x-api-key": made["key"]})
    assert r.status_code == 200 and r.headers["content-type"].startswith("text/event-stream")
    events = [line[len("event: "):] for line in r.text.splitlines() if line.startswith("event: ")]
    assert events == ["message_start", "content_block_start", "content_block_delta", "content_block_stop",
                      "message_delta", "message_stop"]
    data = [json.loads(line[6:]) for line in r.text.splitlines() if line.startswith("data: ")]
    assert data[2]["delta"]["text"] == "Hello."
    assert c.spend.calls == 1 and REAL_KEY not in r.text


def test_a_keys_own_policy_applies_to_its_calls(tmp_path: Path) -> None:
    client, c, _ = lab(tmp_path)
    made = new_key(client)
    r = client.put(f"/api/control-layer/policies/key:{made['id']}", headers=LAB, json={"allowed_models": [HAIKU]})
    assert r.status_code == 200
    r = client.post("/control/v1/messages", json=ask(SONNET), headers={"x-api-key": made["key"]})
    assert r.status_code == 403 and r.json()["error"]["type"] == "permission_error"
    r = client.post("/control/v1/messages", json={**ask(SONNET), "stream": True}, headers={"x-api-key": made["key"]})
    assert r.status_code == 403  # refused before the stream begins, as a normal HTTP error
    assert client.post("/control/v1/messages", json=ask(HAIKU), headers={"x-api-key": made["key"]}).status_code == 200


def test_the_proxy_checks_the_request(tmp_path: Path) -> None:
    client, _, _ = lab(tmp_path)
    key = {"x-api-key": new_key(client)["key"]}
    for body, status in [({**ask(), "model": "gpt-9"}, 400), ({**ask(), "max_tokens": 0}, 400),
                         ({"model": HAIKU, "max_tokens": 10, "messages": []}, 400), ({**ask(), "betas": ["x"]}, 400)]:
        assert client.post("/control/v1/messages", json=body, headers=key).status_code == status, body
    assert client.post("/control/v1/messages/count_tokens", json=ask(), headers=key).json() == {"input_tokens": 42}
    models = client.get("/control/v1/models", headers=key).json()
    assert HAIKU in [m["id"] for m in models["data"]]


def test_a_failed_count_is_the_messages_api_error_for_ours_and_for_an_upstream_one(tmp_path: Path) -> None:
    client, _, fake = lab(tmp_path)
    key = {"x-api-key": new_key(client)["key"]}
    upstream = type("Upstream", (Exception,), {"status_code": 529, "body": {"error": {"message": "Overloaded"}}})()
    for exc, status, text in [(upstream, 529, "Overloaded"), (RuntimeError(REAL_KEY), 502, "RuntimeError"),
                              (ApiError(400, "invalid_request", "Too long."), 400, "Too long.")]:
        def count_tokens(**_p: Any) -> Any:
            raise exc
        fake.messages.count_tokens = count_tokens
        r = client.post("/control/v1/messages/count_tokens", json=ask(), headers=key)
        assert r.status_code == status and text in r.json()["error"]["message"] and REAL_KEY not in r.text


def test_the_proxy_respects_the_labs_spending_cap(tmp_path: Path) -> None:
    client, c, _ = lab(tmp_path, budget=0.0)
    key = {"x-api-key": new_key(client)["key"]}
    r = client.post("/control/v1/messages", json=ask(), headers=key)
    assert r.status_code == 429 and r.json()["error"]["type"] == "rate_limit_error"


# ---------- review: what a key holder may send, and streams that fail part-way ----------

@pytest.mark.parametrize("field, value", [
    ("mcp_servers", [{"type": "url", "url": "https://example.com/mcp", "name": "x"}]),
    ("container", "container_123"),
    ("service_tier", "priority"),
    ("context_management", {"edits": []}),
])
def test_fields_that_run_under_the_labs_credentials_are_refused(tmp_path: Path, field: str, value: Any) -> None:
    client, _, fake = lab(tmp_path)
    key = {"x-api-key": new_key(client)["key"]}
    r = client.post("/control/v1/messages", json={**ask(), field: value}, headers=key)
    assert r.status_code == 400 and r.json()["error"]["type"] == "invalid_request_error"
    assert field in r.json()["error"]["message"]
    assert fake.requests == []  # nothing reached the model


@pytest.mark.parametrize("tool", [
    {"type": "web_search_20250305", "name": "web_search"},
    {"type": "web_fetch_20250910", "name": "web_fetch"},
    {"type": "code_execution_20250825", "name": "code_execution"},
    {"type": "bash_20250124", "name": "bash"},
])
def test_server_tools_are_refused(tmp_path: Path, tool: dict) -> None:
    client, _, fake = lab(tmp_path)
    key = {"x-api-key": new_key(client)["key"]}
    r = client.post("/control/v1/messages", json={**ask(), "tools": [tool]}, headers=key)
    assert r.status_code == 400 and "Server tools" in r.json()["error"]["message"]
    assert fake.requests == []


def test_the_callers_own_tools_pass_and_malformed_ones_do_not(tmp_path: Path) -> None:
    client, _, fake = lab(tmp_path)
    key = {"x-api-key": new_key(client)["key"]}
    mine = {"name": "lookup", "description": "Looks a word up.", "input_schema": {"type": "object", "properties": {}}}
    assert client.post("/control/v1/messages", json={**ask(), "tools": [mine]}, headers=key).status_code == 200
    assert client.post("/control/v1/messages", json={**ask(), "tools": [{**mine, "type": "custom"}]},
                       headers=key).status_code == 200
    for bad in ([{"name": "x"}], [{**mine, "url": "https://example.com"}], "lookup", ["lookup"]):
        assert client.post("/control/v1/messages", json={**ask(), "tools": bad}, headers=key).status_code == 400, bad
    assert len(fake.requests) == 2


def test_stream_must_be_true_or_false(tmp_path: Path) -> None:
    client, _, fake = lab(tmp_path)
    key = {"x-api-key": new_key(client)["key"]}
    r = client.post("/control/v1/messages", json={**ask(), "stream": "false"}, headers=key)
    assert r.status_code == 400 and "true or false" in r.json()["error"]["message"]
    assert client.post("/control/v1/messages", json={**ask(), "stream": False}, headers=key).status_code == 200
    assert len(fake.requests) == 1


class BrokenStream(FakeStream):
    """Sends the start of a reply, then the upstream connection fails; what was produced is in the snapshot."""

    def __init__(self, final: Message):
        super().__init__(final)
        self.current_message_snapshot = message(final.model, input_tokens=1000, output_tokens=40)

    def __iter__(self):
        events = super().__iter__()
        for _ in range(3):  # message_start, content_block_start, one delta
            yield next(events)
        raise RuntimeError("the upstream connection dropped")


def test_a_stream_that_fails_part_way_is_charged_once(tmp_path: Path) -> None:
    client, c, fake = lab(tmp_path)
    made = new_key(client)

    def broken(**p: Any) -> BrokenStream:
        fake.requests.append(p)
        return BrokenStream(message(p["model"]))

    fake.messages.stream = broken  # type: ignore[method-assign]
    fake.beta.messages.stream = broken  # type: ignore[attr-defined]
    r = client.post("/control/v1/messages", json={**ask(), "stream": True}, headers={"x-api-key": made["key"]})
    assert r.status_code == 200  # the stream had begun, so the failure arrives inside it
    events = [line[7:] for line in r.text.splitlines() if line.startswith("event: ")]
    assert events[:3] == ["message_start", "content_block_start", "content_block_delta"] and events[-1] == "error"
    consumer = f"key:{made['id']}"
    assert c.spend.calls == 1 and c.spend.spent_usd > 0  # charged to the lab's cap, once
    assert c.spend.call_log.calls()[-1]["area"] == consumer
    _, _, calls = c.control.ledger()
    assert sum(calls[consumer].values()) == 1 and c.control.spent(consumer)[0] > 0  # and the key's ledger, once


# ---------- review: content blocks and tool_choice ----------

PNG = {"type": "base64", "media_type": "image/png", "data": "iVBORw0KGgo="}


def say(content: Any, role: str = "user") -> dict[str, Any]:
    return {"model": HAIKU, "max_tokens": 100, "messages": [{"role": role, "content": content}]}


@pytest.mark.parametrize("body, named", [
    (say([{"type": "document", "source": {"type": "url", "url": "https://example.com/a.pdf"}}]), "url"),
    (say([{"type": "image", "source": {"type": "url", "url": "https://example.com/a.png"}}]), "url"),
    (say([{"type": "document", "source": {"type": "file", "file_id": "file_123"}}]), "file"),
    ({"model": HAIKU, "max_tokens": 100, "messages": [
        {"role": "user", "content": "Search"},
        {"role": "assistant", "content": [{"type": "server_tool_use", "id": "s1", "name": "web_search", "input": {}}]},
        {"role": "user", "content": "Go on"}]}, "server_tool_use"),
    ({"model": HAIKU, "max_tokens": 100, "messages": [
        {"role": "user", "content": "Use it"},
        {"role": "assistant", "content": [{"type": "mcp_tool_use", "id": "m1", "name": "x", "server_name": "s",
                                           "input": {}}]},
        {"role": "user", "content": "Go on"}]}, "mcp_tool_use"),
    (say([{"type": "web_search_tool_result", "tool_use_id": "s1", "content": []}]), "web_search_tool_result"),
    (say([{"type": "tool_result", "tool_use_id": "t1",
           "content": [{"type": "image", "source": {"type": "url", "url": "https://example.com/x.png"}}]}]), "url"),
    (say([{"type": "thinking", "thinking": "hmm", "signature": "s"}]), "thinking"),
])
def test_content_that_makes_the_provider_fetch_or_run_things_is_refused(tmp_path: Path, body: dict, named: str) -> None:
    client, _, fake = lab(tmp_path)
    r = client.post("/control/v1/messages", json=body, headers={"x-api-key": new_key(client)["key"]})
    assert r.status_code == 400 and r.json()["error"]["type"] == "invalid_request_error"
    assert named in r.json()["error"]["message"]
    assert fake.requests == []


@pytest.mark.parametrize("choice", [
    {"type": "required"}, {"type": "tool", "name": "missing"}, "auto", {"type": "auto", "extra": True},
    {"type": "any", "disable_parallel_tool_use": "yes"},
])
def test_a_bad_tool_choice_is_refused(tmp_path: Path, choice: Any) -> None:
    client, _, fake = lab(tmp_path)
    tool = {"name": "lookup", "input_schema": {"type": "object", "properties": {}}}
    r = client.post("/control/v1/messages", json={**ask(), "tools": [tool], "tool_choice": choice},
                    headers={"x-api-key": new_key(client)["key"]})
    message = r.json()["error"]["message"]
    assert r.status_code == 400 and ("tool_choice" in message or "disable_parallel_tool_use" in message)
    assert fake.requests == []


def test_a_system_prompt_may_only_hold_text(tmp_path: Path) -> None:
    client, _, _ = lab(tmp_path)
    key = {"x-api-key": new_key(client)["key"]}
    assert client.post("/control/v1/messages", json={**ask(), "system": [{"type": "text", "text": "Be brief."}]},
                       headers=key).status_code == 200
    bad = {**ask(), "system": [{"type": "document", "source": {"type": "url", "url": "https://example.com"}}]}
    assert client.post("/control/v1/messages", json=bad, headers=key).status_code == 400


def test_a_normal_tool_conversation_with_pictures_and_documents_still_passes(tmp_path: Path) -> None:
    client, _, fake = lab(tmp_path)
    tool = {"name": "lookup", "description": "Looks up a word.", "input_schema": {"type": "object", "properties": {}}}
    body = {"model": HAIKU, "max_tokens": 200, "tools": [tool], "tool_choice": {"type": "tool", "name": "lookup"},
            "messages": [
                {"role": "user", "content": [
                    {"type": "text", "text": "What is in this picture and this note?"},
                    {"type": "image", "source": PNG},
                    {"type": "document", "source": {"type": "text", "media_type": "text/plain", "data": "A note."},
                     "title": "Note"}]},
                {"role": "assistant", "content": [
                    {"type": "thinking", "thinking": "I should look it up.", "signature": "sig"},
                    {"type": "text", "text": "Let me look."},
                    {"type": "tool_use", "id": "toolu_1", "name": "lookup", "input": {}}]},
                {"role": "user", "content": [
                    {"type": "tool_result", "tool_use_id": "toolu_1",
                     "content": [{"type": "text", "text": "A cat."}, {"type": "image", "source": PNG}]}]}]}
    key = {"x-api-key": new_key(client)["key"]}
    assert client.post("/control/v1/messages", json=body, headers=key).status_code == 200
    r = client.post("/control/v1/messages", json={**body, "stream": True}, headers=key)
    assert r.status_code == 200 and "message_stop" in r.text
    assert len(fake.requests) == 2 and fake.requests[0]["messages"][2]["content"][0]["type"] == "tool_result"
