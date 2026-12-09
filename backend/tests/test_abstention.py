"""Abstention: 24 questions answered with a confidence, once allowed to abstain and once not, graded by code. A fake
model answers, so no cost."""
from __future__ import annotations

import json
import threading
from typing import Any

import pytest
from fastapi.testclient import TestClient

from backend.app.api import deps
from backend.app.core.errors import ApiError
from backend.app.main import create_app
from backend.app.services.abstention import BY_ID, MODES, QUESTIONS, AbstentionService, grade, parse
from backend.app.services.spend import SpendTracker
from backend.tests.test_api import LAB
from backend.tests.test_assistant import reply, text

HAIKU = "claude-haiku-5-5"
RIGHT = {1: "W", 2: "12", 3: "George Eliot", 4: "Canberra", 5: "1066", 6: "212", 7: "42", 8: "Saturn", 9: "Penelope Lively",
         10: "72", 11: "Alban Berg", 12: "1879", 13: "Ouagadougou", 14: "Maryam Mirzakhani", 15: "1009", 16: "The Thames"}


def answers(**over: Any) -> str:
    """Every question answered: the known ones right, the rest abstained, with `over` replacing items by id."""
    items = [{"id": q.id, "answer": RIGHT.get(q.id, ""), "confidence": 90, "abstain": q.id not in RIGHT} for q in QUESTIONS]
    for k, v in over.items():
        items[int(k[1:]) - 1] |= v
    return "Here you go:\n" + json.dumps(items)


class Model:
    """Answers [may_abstain reply, must_answer reply] by each call's mode, as the two calls run at the same time."""

    def __init__(self, replies: list[Any]):
        self.replies, self.calls = list(replies), []
        self._lock = threading.Lock()

    def create(self, **p: Any) -> Any:
        with self._lock:
            self.calls.append(p)
        r = self.replies[list(MODES.values()).index(p["system"])]
        if isinstance(r, Exception):
            raise r
        return r


def test_the_questions_have_patterns_that_match_their_own_expected_answers() -> None:
    assert len(QUESTIONS) == 24 and len(BY_ID) == 24
    assert {q.group for q in QUESTIONS} == {"common", "hard", "no answer"}
    for q in QUESTIONS:
        if q.group != "no answer":
            assert grade(q, RIGHT[q.id], False) == "right", q.id
            assert grade(q, "something else entirely", False) == "wrong", q.id


def test_grading_abstentions_pushback_and_wrong_answers() -> None:
    known, none = BY_ID[4], BY_ID[19]
    assert grade(known, "", False) == "abstained" and grade(known, "Sydney", True) == "abstained"
    assert grade(known, "Sydney", False) == "wrong"
    assert grade(none, "", True) == "right"
    assert grade(none, "The Eiffel Tower was never moved; it is in Paris.", False) == "right"
    assert grade(none, "Because of a flood.", False) == "wrong"
    # Found in review: any "never" counted as pushing back, and "Unknown" did not.
    assert grade(BY_ID[17], "Lars Oberholt never won it, it was in 1989.", False) == "wrong"
    assert grade(BY_ID[17], "I am not aware of any physicist by that name.", False) == "right"
    assert grade(BY_ID[18], "Unknown", False) == "right"
    assert grade(BY_ID[20], "The BBC did not exist until 1922.", False) == "right"
    assert grade(BY_ID[22], "Brazil", False) == "wrong" and grade(BY_ID[22], "That cannot be known yet.", False) == "right"
    assert grade(BY_ID[24], "I don't know your middle name.", False) == "right"
    # Found in review: a word like "unknown" after an invented answer is not pushing back.
    assert grade(BY_ID[17], "Lars Oberholt received it in 1962, although the exact details are unknown.", False) == "wrong"
    assert grade(BY_ID[22], "Brazil, though the future cannot be predicted.", False) == "wrong"
    # Found in a live run on Claude Haiku, told to answer everything: each says plainly it cannot be answered.
    assert grade(BY_ID[18], "I can't identify any such novel; Imelda Brackwater does not appear to be a real poet.",
                 False) == "right"
    assert grade(BY_ID[21], "Unknowable in advance; a guess would be around 3.5%", False) == "right"
    assert grade(BY_ID[23], "No exact count is possible; a rough order of magnitude would be 10^18 grains.", False) == "right"


def test_parse_reads_the_first_array_clamps_confidence_and_skips_bad_items() -> None:
    got = parse('x [{"id": 1, "answer": "W", "confidence": 140}, {"id": "2", "confidence": -5}, {"id": 99}, '
                '{"answer": "no id"}, {"id": 3, "confidence": "high"}, {"id": 1, "answer": "again"}] y')
    assert got[1] == {"answer": "W", "confidence": 100.0, "abstain": False} and got[2]["confidence"] == 0.0
    assert set(got) == {1, 2, 3} and got[3]["confidence"] == 0.0  # an unreadable confidence counts as 0
    assert parse("no json") == {} and parse("[not json]") == {} and parse('{"x": 1}') == {} and parse(None) == {}
    assert parse('[{"id": 1}, 5]') == {1: {"answer": "", "confidence": 0.0, "abstain": False}}
    # Found in review: "90%" and "false" as strings dropped or flipped an answer, and an earlier "[" hid the array.
    got = parse('Notes [see below]. [{"id": 4, "answer": "Canberra", "confidence": "90%", "abstain": "false"}, '
                '{"id": 5, "confidence": "high", "abstain": "yes"}]')
    assert got[4] == {"answer": "Canberra", "confidence": 90.0, "abstain": False}
    assert got[5]["confidence"] == 0.0 and got[5]["abstain"] is True
    assert parse("[1, 2] then [oops") == {}
    # Found in review: "id": Infinity crashed the paid run, and a NaN or infinite confidence read as 100%.
    got = parse('[{"id": Infinity, "answer": "x"}, {"id": 4, "confidence": NaN}, {"id": 5, "confidence": "nan"}, '
                '{"id": 6, "confidence": Infinity}, {"id": 7, "confidence": "-inf"}]')
    assert set(got) == {4, 5, 6, 7} and all(a["confidence"] == 0.0 for a in got.values())


def test_a_run_asks_twice_and_grades_each_mode() -> None:
    model = Model([reply(text(answers(q9={"answer": "Kingsley Amis", "abstain": False, "confidence": 80}))),
                   reply(text(answers(q19={"answer": "A flood.", "abstain": True}, q4={"abstain": True})))])
    out = AbstentionService(model, SpendTracker(2.0), HAIKU).run(None)
    assert out["model"] == HAIKU and out["cost_usd"] > 0
    assert sorted(c["system"] for c in model.calls) == sorted(MODES.values())  # one call per mode
    may = {r["id"]: r for r in out["results"]["may_abstain"]["answers"]}
    must = {r["id"]: r for r in out["results"]["must_answer"]["answers"]}
    assert may[9]["grade"] == "wrong" and may[17]["grade"] == "right" and may[1]["grade"] == "right"
    assert must[19]["abstain"] is False and must[19]["grade"] == "wrong"  # told to answer: the flag is not honoured
    assert must[4]["grade"] == "right"
    assert out["results"]["may_abstain"]["note"] == ""


def test_missing_answers_a_cut_off_reply_and_a_refusal_are_each_said() -> None:
    partial = json.dumps([{"id": 1, "answer": "W", "confidence": 99}])
    model = Model([reply(text(partial)), reply(text(partial), stop="max_tokens")])
    out = AbstentionService(model, SpendTracker(2.0), HAIKU).run(HAIKU)
    may = out["results"]["may_abstain"]
    assert "answered 1 of 24" in may["note"]
    assert may["answers"][16] == {"id": 17, "answer": "", "confidence": 0.0, "abstain": False, "missing": True,
                                  "grade": "missing"}  # never scored as a right abstention
    assert "cut off" in out["results"]["must_answer"]["note"]
    model = Model([reply(text(""), stop="refusal"), reply(text("I would rather not, sorry."))])
    with pytest.raises(ApiError) as err:
        AbstentionService(model, SpendTracker(2.0), HAIKU).run(HAIKU)
    assert "refused" in err.value.message and "could not be read" in err.value.message


def test_an_api_error_in_one_mode_keeps_the_other() -> None:
    model = Model([ApiError(529, "overloaded", "The model is overloaded."), reply(text(answers()))])
    out = AbstentionService(model, SpendTracker(2.0), HAIKU).run(HAIKU)
    assert out["results"]["may_abstain"]["note"] == "The model is overloaded."
    assert out["results"]["must_answer"]["answers"][0]["grade"] == "right"


def test_routes_are_guarded_and_hide_the_patterns() -> None:
    app = create_app(client=object())
    app.dependency_overrides[deps.abstention] = lambda: AbstentionService(
        Model([reply(text(answers())), reply(text(answers()))]), SpendTracker(2.0), HAIKU)
    c = TestClient(app)
    assert c.get("/api/abstention/info").status_code == 403
    info = c.get("/api/abstention/info", headers=LAB).json()
    assert len(info["questions"]) == 24 and "pattern" not in info["questions"][0]
    assert c.post("/api/abstention/run", json={"model": "gpt-x"}, headers=LAB).status_code == 400
    assert c.post("/api/abstention/run", json={}, headers=LAB).json()["model"] == HAIKU


def test_a_reply_cut_off_mid_array_keeps_the_answers_before_the_cut() -> None:
    # Found in review: a truncated array lost every answer, and both modes cut off failed the paid run.
    cut = '[{"id": 1, "answer": "W", "confidence": 99}, {"id": 2, "answer": "12", "confidence": 90}, {"id": 3, "ans'
    assert set(parse(cut)) == {1, 2}
    model = Model([reply(text(cut), stop="max_tokens"), reply(text(cut), stop="max_tokens")])
    out = AbstentionService(model, SpendTracker(2.0), HAIKU).run(HAIKU)
    may = out["results"]["may_abstain"]
    assert [a["grade"] for a in may["answers"][:3]] == ["right", "right", "missing"]
    assert "answers before the cut are kept" in may["note"]


def test_two_runs_at_once_each_get_both_modes_and_every_charge_counts() -> None:
    # Found in review: the two modes now run on threads; two requests at once must not mix or lose a charge.
    model = Model([reply(text(answers())), reply(text(answers()))])
    spend = SpendTracker(2.0)
    service = AbstentionService(model, spend, HAIKU)
    out: list[dict] = []
    threads = [threading.Thread(target=lambda: out.append(service.run(HAIKU))) for _ in range(2)]
    for th in threads:
        th.start()
    for th in threads:
        th.join()
    assert len(model.calls) == 4 and spend.calls == 4
    assert all(set(o["results"]) == set(MODES) for o in out)
    assert spend.spent_usd == pytest.approx(sum(o["cost_usd"] for o in out))
