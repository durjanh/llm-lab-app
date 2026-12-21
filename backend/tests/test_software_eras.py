"""The two paid steps of /software-eras: a prompt run on each review, and names for the map's countries."""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from backend.app.main import create_app
from backend.app.services.software_eras import verdict
from backend.app.settings import Settings
from backend.tests.test_aftercare import ScriptedClient, reply, text
from backend.tests.test_api import LAB

HAIKU = "claude-haiku-5-5"
COUNTRIES = [{"topics": ["go", "golang"], "places": ["golang/go"]}, {"topics": ["vim"], "places": ["vim/vim"]}]


def make(tmp_path: Path, script: list[Any] | None = None, budget: float = 1.0) -> tuple[TestClient, ScriptedClient]:
    fake = ScriptedClient(script or [])
    app = create_app(Settings(port=8000, budget_usd=budget, generated_dir=tmp_path, frontend_dist=tmp_path / "dist",
                              models_dir=tmp_path / "no-models"), client=fake)
    return TestClient(app, base_url="http://localhost:8000"), fake


def by_review(fake: ScriptedClient, answers: dict[str, Any]) -> list[dict[str, Any]]:
    """Answers by what the review says, as the calls go out side by side in any order. Returns the calls."""
    calls: list[dict[str, Any]] = []

    def create(**params: Any) -> Any:
        calls.append(params)
        said = next(v for k, v in answers.items() if k in params["messages"][0]["content"])
        if isinstance(said, BaseException):
            raise said
        blocks, stop = said if isinstance(said, tuple) else ([text(said)], "end_turn")
        return reply(params["model"], *blocks, stop=stop)

    fake.messages.create = create  # type: ignore[method-assign]
    return calls


def classify(client: TestClient, reviews: list[str], **more: Any) -> Any:
    return client.post("/api/software-eras/classify", headers=LAB, json={"prompt": "Label it.", "reviews": reviews,
                                                                         **more})


def test_only_the_word_asked_for_counts() -> None:
    assert [verdict(r) for r in ("POSITIVE", " negative.\n", "**Positive**")] == [True, False, True]
    assert [verdict(r) for r in ("", "It is positive", "MIXED", "POSITIVE or NEGATIVE")] == [None] * 4


def test_each_review_is_its_own_call_and_answers_stay_in_order(tmp_path: Path) -> None:
    client, fake = make(tmp_path)
    calls = by_review(fake, {"lovely": "POSITIVE", "dreadful": "NEGATIVE", "odd": "Hard to say"})
    got = classify(client, ["lovely", "dreadful", "odd"], model=HAIKU).json()
    assert [r["positive"] for r in got["results"]] == [True, False, None]
    assert got["results"][2]["reply"] == "Hard to say" and got["cost_usd"] > 0 and got["model"] == HAIKU
    assert len(calls) == 3 and all(c["system"] == "Label it." and c["output_config"] == {"effort": "low"} for c in calls)
    assert {c["messages"][0]["content"] for c in calls} == {f"<review>{r}</review>" for r in ("lovely", "dreadful", "odd")}


def test_one_review_that_fails_does_not_lose_the_others(tmp_path: Path) -> None:
    client, fake = make(tmp_path)
    by_review(fake, {"fine": "POSITIVE", "broken": ValueError("overloaded"), "refused": ([], "refusal"),
                     "cut": ([], "max_tokens")})
    fine, broken, refused, cut = classify(client, ["fine", "broken", "refused", "cut"]).json()["results"]
    assert fine == {"positive": True, "reply": "POSITIVE", "error": None}
    assert "overloaded" in broken["error"] and "declined" in refused["error"] and "max_tokens" in cut["error"]
    assert [r["positive"] for r in (broken, refused, cut)] == [None] * 3


def test_a_reply_that_cannot_be_priced_does_not_lose_the_others(tmp_path: Path) -> None:
    client, fake = make(tmp_path)
    by_review(fake, {"fine": "POSITIVE", "odd": "NEGATIVE"})
    spend = client.app.state.container.spend  # type: ignore[attr-defined]
    real = spend.charge

    def charge(message: Any, model: str, price: Any = None) -> float | None:
        if "NEGATIVE" in message.content[0].text:
            raise AttributeError("usage")
        return real(message, model, price)

    spend.charge = charge
    fine, odd = classify(client, ["fine", "odd"]).json()["results"]  # found in review: the whole request failed
    assert fine["positive"] is True and "usage" in odd["error"]


def test_when_nothing_works_it_is_one_error(tmp_path: Path) -> None:
    client, fake = make(tmp_path)
    by_review(fake, {"": ValueError("no credentials")})
    r = classify(client, ["a", "b"])
    assert r.status_code == 502 and "no credentials" in r.json()["error"]["message"]


def test_the_cap_stops_the_calls_that_have_not_gone(tmp_path: Path) -> None:
    client, fake = make(tmp_path)
    service = client.app.state.container.software_eras  # type: ignore[attr-defined]
    service.spend.spent_usd = service.spend.budget_usd  # reached by another page after this request was let in
    calls = by_review(fake, {"": "POSITIVE"})
    with pytest.raises(Exception, match="budget has run out"):
        service.classify("Label it.", ["a", "b"], None)
    assert calls == [] and classify(client, ["a"]).status_code == 429


def test_requests_are_checked_before_anything_is_paid_for(tmp_path: Path) -> None:
    client, fake = make(tmp_path)
    for bad in ([], [""], ["x" * 401], ["x"] * 31):
        assert classify(client, bad).status_code in (400, 422)
    assert classify(client, ["x"], model="nope").status_code in (400, 422)
    names = {"countries": [{"topics": ["x"], "places": ["y"]}] * 81}
    assert client.post("/api/software-eras/names", headers=LAB, json=names).status_code in (400, 422)
    assert client.post("/api/software-eras/names", json={"countries": COUNTRIES}).status_code in (400, 403)
    assert fake.calls == []


def names(*pairs: tuple[int, str]) -> list[dict]:
    return [text(json.dumps({"names": [{"country": n, "name": name} for n, name in pairs]}))]


def test_countries_are_named_by_number_whatever_the_order(tmp_path: Path) -> None:
    # Found live: a plain list came back with 33 names for 32 countries. An extra one now does no harm.
    client, fake = make(tmp_path, [names((2, "Modalia"), (1, "Gopher  Coast"), (3, "Nowhere"))])
    got = client.post("/api/software-eras/names", headers=LAB, json={"countries": COUNTRIES}).json()
    assert got["names"] == ["Gopher Coast", "Modalia"] and got["cost_usd"] > 0
    asked = fake.calls[-1][1]["messages"][0]["content"]
    assert "1. topics: go, golang; projects: golang/go" in asked and "2. topics: vim" in asked


def test_a_name_given_twice_is_numbered(tmp_path: Path) -> None:
    client, _ = make(tmp_path, [names((1, "Codia"), (2, "Codia"))])
    got = client.post("/api/software-eras/names", headers=LAB, json={"countries": COUNTRIES}).json()
    assert got["names"] == ["Codia", "Codia 2"]


@pytest.mark.parametrize(("script", "words"), [
    (names((1, "Gopher Coast")), "left 1 of 2"), (names((1, "Gopher Coast"), (2, " ")), "left 1 of 2"),
    ([text("not json")], "did not name them"), ([text('{"names": [1]}')], "did not name them"),
    (([], "max_tokens"), "did not name them"), (([], "refusal"), "did not name them"),
])
def test_names_that_do_not_fit_are_refused(tmp_path: Path, script: Any, words: str) -> None:
    client, _ = make(tmp_path, [script])
    r = client.post("/api/software-eras/names", headers=LAB, json={"countries": COUNTRIES})
    assert r.status_code == 502 and words in r.json()["error"]["message"]
