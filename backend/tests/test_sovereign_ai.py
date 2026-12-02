"""Sovereign AI: one task on several models side by side, each answer beside where it ran. A fake gateway answers, so
no cost; one model fails, as a residency refusal would."""
from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from backend.app.api import deps
from backend.app.core.errors import ApiError
from backend.app.main import create_app
from backend.app.services.sovereign_ai import MAX_MODELS, SovereignAIService
from backend.app.services.sovereignty import Locator
from backend.app.services.spend import SpendTracker
from backend.app.settings import Settings
from backend.tests.test_api import LAB
from backend.tests.test_assistant import Fake, reply, text

LOCAL, HAIKU, GPT = "ai/local-test", "claude-haiku-5-5", "gpt-eu-test"


class Gateway:
    def __init__(self, refuse: str = "") -> None:
        self.refuse, self.calls = refuse, []

    def create(self, **p: Any) -> Any:
        self.calls.append(p)
        if p["model"] == self.refuse:
            raise ApiError(403, "residency_not_allowed", f"{p['model']} runs outside this consumer's rule.")
        return reply(text(f"Answer from {p['model']}."), model=p["model"])


def service(gateway: Gateway | None = None) -> SovereignAIService:
    where = Locator("swedencentral", local_model=LOCAL, claude_models=[HAIKU], gpt_models=[GPT],
                    deployment_type="standard")
    return SovereignAIService(gateway or Gateway(), SpendTracker(2.0), where, lambda: [LOCAL, HAIKU, GPT])


def test_info_lists_each_model_with_where_it_runs() -> None:
    info = service().info()
    by = {m["model"]: m for m in info["models"]}
    assert by[LOCAL]["local"] and by[HAIKU]["us_law"] and by[GPT]["in_eu"]
    assert info["max_models"] == MAX_MODELS and info["samples"] and "eu" in info["residency"]


def test_a_run_answers_on_each_model_and_shows_a_refusal_beside_the_answers() -> None:
    gw = Gateway(refuse=HAIKU)
    out = service(gw).run("  Say hello.  ", [LOCAL, HAIKU, GPT, LOCAL])  # a repeat is run once
    by = {r["model"]: r for r in out["results"]}
    assert [r["model"] for r in out["results"]] == [LOCAL, HAIKU, GPT]
    assert by[LOCAL]["text"] == f"Answer from {LOCAL}." and by[LOCAL]["where"]["local"]
    assert "outside this consumer's rule" in by[HAIKU]["error"] and "text" not in by[HAIKU]
    assert by[GPT]["output_tokens"] > 0 and by[GPT]["ms"] >= 0
    assert all(c["messages"][0]["content"] == "Say hello." for c in gw.calls)


def test_a_refusal_an_empty_reply_and_a_cut_off_reply_are_each_said_not_shown_as_answers() -> None:
    # Found in review: a refusal showed as an empty answer and a cut-off one as a whole answer, with no word of either.
    class Stops(Gateway):
        def create(self, **p: Any) -> Any:
            return {LOCAL: reply(text("The start of"), stop="max_tokens", model=p["model"]),
                    HAIKU: reply(stop="refusal", model=p["model"]),
                    GPT: reply(model=p["model"])}[p["model"]]

    by = {r["model"]: r for r in service(Stops()).run("Task.", [LOCAL, HAIKU, GPT])["results"]}
    assert by[LOCAL]["cut_off"] is True and by[LOCAL]["text"] == "The start of" and "error" not in by[LOCAL]
    assert "refused" in by[HAIKU]["error"] and by[HAIKU]["cost_usd"] > 0  # still paid for, so the cost shows
    assert by[GPT]["error"] == "The model gave an empty reply." and "cut_off" not in by[GPT]


def test_a_run_needs_a_task_and_up_to_four_known_models() -> None:
    svc = service()
    for task, models, msg in (("", [LOCAL], "Write a task"), ("x", [], "between 1 and"),
                              ("x", [LOCAL, HAIKU, GPT, "a", "b"], "between 1 and"), ("x", ["nope"], "Not one of")):
        with pytest.raises(ApiError) as err:
            svc.run(task, models)
        assert msg in err.value.message


def settings(tmp_path: Path) -> Settings:
    return Settings(port=8000, budget_usd=2.0, generated_dir=tmp_path / "generated", frontend_dist=tmp_path,
                    models_dir=tmp_path / "none")


def test_the_routes_and_the_wiring(tmp_path: Path) -> None:
    app = create_app(settings(tmp_path), client=Fake([]))
    container = app.state.container
    assert deps.sovereign_ai(container) is container.sovereign_ai and container.sovereign_ai.info()["models"]
    app.dependency_overrides[deps.sovereign_ai] = lambda: service()
    client = TestClient(app, base_url="http://localhost:8000")
    assert client.get("/api/sovereign-ai/info", headers=LAB).json()["max_models"] == MAX_MODELS
    r = client.post("/api/sovereign-ai/run", headers=LAB, json={"task": "Hi", "models": [LOCAL, GPT]})
    assert r.status_code == 200 and len(r.json()["results"]) == 2
    assert client.post("/api/sovereign-ai/run", headers=LAB, json={"task": "Hi", "models": []}).status_code == 400
    assert client.post("/api/sovereign-ai/run", json={"task": "Hi", "models": [GPT]}).status_code == 403  # no header


# ----- found in review -----
def test_each_model_call_is_filed_under_the_pages_area_so_its_residency_rule_applies() -> None:
    """Found in review: worker threads lost the request's area, so a rule set on "sovereign-ai" was never applied."""
    from backend.app.core.telemetry import current_area, use_area

    seen: list[str] = []

    class Recording(Gateway):
        def create(self, **p: Any) -> Any:
            seen.append(current_area())
            return super().create(**p)

    with use_area("sovereign-ai"):
        service(Recording()).run("Hi", [LOCAL, HAIKU, GPT])
    assert seen == ["sovereign-ai"] * 3


def test_a_reply_that_cannot_be_charged_loses_only_its_own_answer() -> None:
    class Odd(Gateway):
        def create(self, **p: Any) -> Any:
            return object() if p["model"] == GPT else super().create(**p)  # no usage: charging it fails

    by = {r["model"]: r for r in service(Odd()).run("Hi", [LOCAL, GPT])["results"]}
    assert "error" in by[GPT] and by[LOCAL]["text"] == f"Answer from {LOCAL}."
