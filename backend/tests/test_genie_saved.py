"""Genie for many people at once, with a scripted Claude and the saved answers held in memory: a question asked again is
served without the model, and only when it should be; two people asking together pay once; the dashboard keeps its rows until it is refreshed;
questions wait in line; queries asked for together run together; and one question cannot spend past its cap. The saved
answers' own table is tested on PostgreSQL in test_genie_cache.py."""
from __future__ import annotations

import json
import threading
import time
from pathlib import Path
from typing import Any

import pytest

from backend.app.core.waiting_line import WaitingLine
from backend.app.gateways.pgvector import VectorDbUnavailable
from backend.app.services import genie_cache as gc
from backend.app.services.genie_cache import GenieCache, Saved
from backend.app.services.genie_spaces import SHOP
from backend.app.services.shop_agent import normalise
from backend.tests.test_api import LAB
from backend.tests.test_dataagent import reply, text, use
from backend.tests.test_genie import SALES_SQL, app, events, of, stop, tools_run
from backend.tests.test_genie_files import answer, box, python, sql, store  # noqa: F401 - box is a fixture

Q = "What were monthly sales for every brand?"


class Memory(GenieCache):
    """The table as a dictionary: the leases and the waiting are the real ones."""

    def __init__(self) -> None:
        super().__init__("postgresql://unused", 3600)
        self.entries: dict[str, dict[str, Any]] = {}
        self.leases: dict[str, str] = {}
        self.lock = threading.Lock()

    def get(self, keys: tuple[str, ...]) -> dict[str, Saved]:
        return {k: Saved(json.loads(e["body"]), e["at"], e["chat"]) for k in keys
                if (e := self.entries.get(k)) and e["at"] >= time.time() - self.keep_s}

    def put(self, bodies: dict, space: str, question: str, retrieved: float, chat_id: str = "") -> None:
        for k, body in bodies.items():
            self.entries[k] = {"body": json.dumps(body), "at": retrieved, "chat": chat_id, "space": space, "q": question}

    def forget(self, space: str, question: str = "", chat_id: str = "") -> None:
        self.entries = {k: e for k, e in self.entries.items() if not (
            e["space"] == space and (e["chat"] == chat_id if chat_id else e["q"] == normalise(question)))}

    def _claim(self, key: str, space: str, question: str, holder: str) -> bool:
        with self.lock:
            return self.leases.setdefault(key, holder) == holder

    def _release(self, key: str, holder: str) -> None:
        with self.lock:
            self.leases.pop(key, None)

    def _holder(self, key: str) -> str | None:
        return self.leases.get(key)


def saving(tmp_path: Path, replies: list) -> tuple[Any, Any, Any, Memory]:
    client, fake, db, _ = app(tmp_path, replies)
    service = client.app.state.container.genie
    service.cache = Memory()
    return client, fake, db, service.cache


def sales(words: str = "Sales were highest in January.") -> list:
    return [sql(), reply(text(words))]


def chat_of(evts: list[dict]) -> str:
    return of(evts, "chat")[0]["chat_id"]


# ----- the same question again -----
def test_the_same_question_is_served_from_the_database_with_when_it_was_retrieved(tmp_path: Path) -> None:
    client, fake, db, _ = saving(tmp_path, sales())
    before = time.time()
    first = answer(client, Q)
    asked = of(first, "done")[0]
    assert before <= asked["at"] <= time.time() and asked["cost_usd"] > 0
    again = answer(client, "  what were monthly sales for every BRAND ")
    turn = of(again, "turn")[0]["turn"]
    assert len(fake.requests) == 2 and db.ran == [SALES_SQL]  # neither the model nor the data was asked again
    assert turn["answer"] == "Sales were highest in January." and turn["result"]["sql"] == SALES_SQL and turn["chart"]
    assert turn["question"] == "what were monthly sales for every BRAND" and turn["at"] == asked["at"]
    assert turn["cached"] == {"ms": asked["ms"], "cost_usd": asked["cost_usd"]} and turn["cost_usd"] == 0
    assert [s["label"] for s in turn["steps"]] == ["Served from the database"] and turn["steps"][0]["sql"] == SALES_SQL
    done = of(again, "done")[0]
    assert done["cost_usd"] == 0 and done["total_usd"] == 0
    saved = client.get(f"/api/genie/chats/{chat_of(again)}", headers=LAB).json()["turns"]
    assert saved == [turn]  # and the chat opens again as it was shown


def test_a_follow_up_to_a_saved_answer_knows_what_was_shown(tmp_path: Path) -> None:
    client, fake, _, _ = saving(tmp_path, [
        *sales(), reply(use("set_chart", {"kind": "pie", "title": "Sales"})), reply(text("As a pie."))])
    answer(client, Q)
    second = chat_of(answer(client, Q))
    pie = answer(client, "Show that as a pie chart", second)
    assert of(pie, "chart")[0]["chart"]["kind"] == "pie" and of(pie, "result")[0]["sql"] == SALES_SQL
    sent = fake.requests[2]["messages"]
    assert [m["role"] for m in sent] == ["user", "assistant", "user"]
    note = sent[0]["content"][1]["text"]
    assert SALES_SQL in note and "2026-01-01" in note and "inputs/q1.csv" in note
    assert sent[1]["content"][0]["text"] == "Sales were highest in January."
    # The same follow-up, in the same place in another conversation, is a repeat too.
    third = chat_of(answer(client, Q))
    assert of(answer(client, "show that as a pie chart.", third), "turn") and len(fake.requests) == 4


def test_ask_again_goes_to_the_model_and_replaces_the_saved_answer(tmp_path: Path) -> None:
    client, fake, _, _ = saving(tmp_path, [*sales("Old."), *sales("New.")])
    chat = chat_of(answer(client, Q))
    fresh = events(client, "/api/genie/ask", {"question": Q, "chat_id": chat, "fresh": True})
    assert not of(fresh, "turn") and of(fresh, "text")[0]["text"] == "New."
    assert of(answer(client, Q), "turn")[0]["turn"]["answer"] == "New." and len(fake.requests) == 4


@pytest.mark.parametrize("change", ["data", "space", "model", "expired", "wrong", "deleted", "off", "no views", "down", "error"])
def test_a_saved_answer_is_not_used_once_anything_it_rests_on_has_changed(tmp_path: Path, change: str) -> None:
    client, fake, db, cache = saving(tmp_path, [*sales(), *sales()])
    chat, body = chat_of(answer(client, Q)), {"question": Q}
    if change == "data":
        db.version = "v2"
    elif change == "space":
        client.post("/api/genie/space/instructions", json={"text": "Sales leave out returns."}, headers=LAB)
    elif change == "model":
        body["model"] = "claude-sonnet-5-5"
    elif change == "expired":
        for e in cache.entries.values():
            e["at"] -= 3601
    elif change == "wrong":
        client.post("/api/genie/feedback", json={"chat_id": chat, "turn": 0, "rating": "down"}, headers=LAB)
    elif change == "deleted":
        client.delete(f"/api/genie/chats/{chat}", headers=LAB)
    elif change == "off":
        cache.on = False
        cache.entries.clear()
    elif change == "no views":
        db.version = None
    else:
        def down(documents: bool = False) -> str:
            raise VectorDbUnavailable("not running")
        db.data_version = down
    assert not of(events(client, "/api/genie/ask", body), "turn") and len(fake.requests) == 4


def test_an_old_result_charted_again_keeps_its_time_and_is_not_saved_as_new(tmp_path: Path) -> None:
    # found in review: yesterday's rows, drawn as a pie today, were shown as retrieved now and given to others
    pie = [reply(use("set_chart", {"kind": "pie", "title": "Sales"})), reply(text("As a pie."))]
    client, _, db, cache = saving(tmp_path, [*sales(), *pie, *pie])
    first = answer(client, Q)
    chat, then = chat_of(first), of(first, "done")[0]["at"]
    db.version = "v2"
    before = dict(cache.entries)
    assert of(answer(client, "Show that as a pie chart", chat), "done")[0]["at"] == then
    assert cache.entries == before
    db.version = "v1"  # while the data is the same, it is saved, with the time the rows were read
    assert of(answer(client, "Show that as a pie chart, please", chat), "done")[0]["at"] == then
    assert len(cache.entries) == len(before) + 1 and {e["at"] for e in cache.entries.values()} == {then}


def test_a_new_query_after_an_old_chart_has_its_own_time(tmp_path: Path) -> None:
    # found in review: the old rows' time stuck to fresh rows read later in the same turn
    chart = reply(use("set_chart", {"kind": "pie", "title": "Sales"}))
    client, _, db, cache = saving(tmp_path, [*sales(), chart, sql(), reply(text("Read again."))])
    first = answer(client, Q)
    db.version, before = "v2", dict(cache.entries)
    second = answer(client, "As a pie, with the newest figures", chat_of(first))
    assert of(second, "done")[0]["at"] > of(first, "done")[0]["at"] and len(cache.entries) > len(before)
    turn = client.get(f"/api/genie/chats/{chat_of(first)}", headers=LAB).json()["turns"][1]
    assert "own" not in turn


def test_an_answer_from_a_stand_in_model_is_not_saved_as_the_asked_ones(tmp_path: Path) -> None:
    client, _, _, cache = saving(tmp_path, sales())  # the replies say Haiku, as when Sonnet is overloaded
    evts = events(client, "/api/genie/ask", {"question": Q, "model": "claude-sonnet-5-5"})
    assert of(evts, "done") and cache.entries == {}


def test_a_thumbs_up_keeps_the_saved_answer(tmp_path: Path) -> None:
    client, _, _, _ = saving(tmp_path, sales())
    chat = chat_of(answer(client, Q))
    client.post("/api/genie/feedback", json={"chat_id": chat, "turn": 0, "rating": "up"}, headers=LAB)
    turn = of(answer(client, Q), "turn")[0]["turn"]
    assert "feedback" not in turn  # one person's rating is not shown as another's


def test_answers_that_are_not_whole_or_rest_on_nothing_are_not_saved(tmp_path: Path) -> None:
    client, _, _, cache = saving(tmp_path, [
        reply(text("Hello! Ask me about sales.")),
        sql(), stop(reply(text("Half a")), "max_tokens"),
        sql(), sql("SELECT nope"), reply(text("The second query failed."))])
    for question in ("Hello there Genie friend", "Sales for every month", "Sales for every nope"):
        answer(client, question)
    assert cache.entries == {}


def test_files_are_copied_to_the_new_chat_and_a_missing_one_means_asking_again(tmp_path: Path) -> None:
    make = "open('outputs/sales.csv', 'w').write('1')"
    client, fake, _, cache = saving(tmp_path, [
        sql(), python(make), reply(text("Made it.")), sql(), python(make), reply(text("Made it again."))])
    question = "Export monthly sales to a spreadsheet"
    first = answer(client, question)
    original = of(first, "files")[0]["files"][0]
    second = answer(client, question)
    copy = of(second, "turn")[0]["turn"]["files"][0]
    assert chat_of(second) in copy["url"] and client.get(copy["url"]).text == "1"
    same = of(answer(client, question, chat_of(first)), "turn")[0]["turn"]["files"][0]
    assert same["url"] == original["url"]
    assert len(fake.requests) == 3
    note = client.app.state.container.genie.sessions[chat_of(second)].messages[0]["content"][1]["text"]
    assert "Files given to the user: sales.csv." in note
    store(client).remove_file(chat_of(first), original["id"])
    assert of(answer(client, question), "text")[0]["text"] == "Made it again."
    assert client.get(copy["url"]).text == "1"  # the copy did not depend on the first chat


def test_a_file_that_goes_while_it_is_copied_means_asking_again(tmp_path: Path) -> None:
    make = python("open('outputs/a.csv', 'w').write('1')")
    client, fake, _, _ = saving(tmp_path, [make, reply(text("Made.")), make, reply(text("Made."))])
    answer(client, "Export monthly sales to a spreadsheet")
    kept = store(client)
    kept.file = lambda chat_id, file_id: tmp_path / "gone.csv"  # there when looked for, gone when read
    assert not of(answer(client, "Export monthly sales to a spreadsheet"), "turn") and len(fake.requests) == 4


# ----- many people at once -----
def test_two_people_asking_together_pay_once(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(gc, "POLL_S", 0.02)
    client, fake, db, _ = saving(tmp_path, sales())
    run, going, go_on = db.run, threading.Event(), threading.Event()

    def slow(*args: Any) -> dict:
        going.set()
        go_on.wait(5)
        return run(*args)

    db.run = slow
    got: dict[str, list[dict]] = {}
    people = [threading.Thread(target=lambda n=n: got.update({n: answer(client, Q)})) for n in ("first", "second")]
    people[0].start()
    assert going.wait(5)
    people[1].start()
    service = client.app.state.container.genie
    end = time.monotonic() + 5
    while sum(c.guard.locked() for c in service.sessions.values()) < 2 and time.monotonic() < end:
        time.sleep(0.01)
    time.sleep(0.1)  # long enough for the second to look, and find the first at work
    go_on.set()
    for t in people:
        t.join(10)
    assert "Waiting for the same answer" in [e["label"] for e in of(got["second"], "working")]
    assert of(got["second"], "turn")[0]["turn"]["answer"] == "Sales were highest in January." and len(fake.requests) == 2


def test_a_question_waits_in_line_and_a_saved_answer_does_not(tmp_path: Path) -> None:
    client, _, _, _ = saving(tmp_path, [*sales(), *sales("Returns fell.")])
    answer(client, Q)
    service = client.app.state.container.genie
    service.line = WaitingLine(1, "The line is full.", most_waiting=2)
    got: list[list[dict]] = []
    with service.line.place(threading.Event(), pytest.fail), service_waiter(service):
        assert of(answer(client, Q), "turn")  # served past the line
        t = threading.Thread(target=lambda: got.append(answer(client, "Returns for every brand by month")))
        t.start()
        end = time.monotonic() + 5
        while len(service.line._waiting) < 2 and time.monotonic() < end:
            time.sleep(0.01)
        full = answer(client, "Stock for every brand by month")
        assert "The line is full." in of(full, "error")[0]["message"]
    t.join(10)
    waits = [e["detail"] for e in of(got[0], "working") if e["label"] == "Waiting for a turn"]
    assert waits[0] == "1 ahead" and of(got[0], "text")[0]["text"] == "Returns fell."


class service_waiter:
    """Somebody else already in the line, who gives up when the block ends."""

    def __init__(self, service: Any):
        self.gone = threading.Event()
        self.thread = threading.Thread(target=self.wait, args=(service.line,))
        self.line = service.line

    def wait(self, line: WaitingLine) -> None:
        with line.place(self.gone, lambda n: None):
            pass

    def __enter__(self) -> None:
        self.thread.start()
        while not self.line._waiting:
            time.sleep(0.005)

    def __exit__(self, *_: Any) -> None:
        self.gone.set()
        self.thread.join(5)


def test_a_second_question_cannot_change_the_model_of_one_still_waiting(tmp_path: Path) -> None:
    client, fake, _, _ = saving(tmp_path, [*sales(), *sales()])
    chat = chat_of(answer(client, Q))
    service = client.app.state.container.genie
    service.line = WaitingLine(1, "full")
    got: list[list[dict]] = []
    with service.line.place(threading.Event(), pytest.fail):
        t = threading.Thread(target=lambda: got.append(answer(client, "Which months had the lowest sales?", chat)))
        t.start()
        end = time.monotonic() + 5
        while not service.line._waiting and time.monotonic() < end:
            time.sleep(0.01)
        r = client.post("/api/genie/ask", json={"question": "Me too", "chat_id": chat, "model": "claude-opus-5-5"},
                        headers=LAB)
        assert "still answering" in r.text
    t.join(10)
    assert of(got[0], "done") and {q["model"] for q in fake.requests} == {fake.requests[0]["model"]}


def test_the_budget_is_looked_at_again_after_waiting(tmp_path: Path) -> None:
    client, fake, _, _ = saving(tmp_path, [])
    service = client.app.state.container.genie
    service.line = WaitingLine(1, "full")
    got: list[list[dict]] = []
    with service.line.place(threading.Event(), pytest.fail):
        t = threading.Thread(target=lambda: got.append(answer(client, Q)))
        t.start()
        end = time.monotonic() + 5
        while not service.line._waiting and time.monotonic() < end:
            time.sleep(0.01)
        service.spend.spent_usd = service.spend.budget_usd  # those ahead spent it
    t.join(10)
    assert "budget was spent" in of(got[0], "error")[0]["message"] and fake.requests == []
    assert service.line.running == 0


def test_the_server_has_threads_for_a_full_line_and_everybody_else(tmp_path: Path) -> None:
    import anyio.to_thread

    from backend.app import main

    client, _, _, _ = saving(tmp_path, [])
    with client:  # starts the server's lifespan
        held = client.portal.call(lambda: anyio.to_thread.current_default_thread_limiter().total_tokens)
    assert held == main.STREAM_THREADS > 40


def test_queries_asked_for_together_run_together_and_come_back_in_order(tmp_path: Path) -> None:
    trusted = "SELECT 1 AS trusted"
    client, fake, db, _ = app(tmp_path, [
        reply(use("run_sql", {"sql": "SELECT 1 AS a", "purpose": "check"}, 1), use("run_sql", {"sql": "SELECT nope"}, 2),
              use("use_trusted_query", {"id": "t-x"}, 3), use("use_trusted_query", {"id": "missing"}, 4),
              use("run_sql", {"sql": SALES_SQL}, 5)),
        reply(text("Done."))])
    client.put("/api/genie/space", json={"trusted": [{"id": "t-x", "name": "X", "question": "x", "sql": trusted}]},
               headers=LAB)
    run, together = db.run, threading.Barrier(4)  # broken, and the test fails, unless all four are running at once

    def meet(sql: str, limit: int = 500) -> dict:
        together.wait(5)
        return {**run(sql, limit), "ms": 1234.0}

    db.run = meet
    evts = answer(client, "Compare them")
    assert "Running 4 queries at once" in [e["label"] for e in of(evts, "working")]
    steps = tools_run(evts)
    assert [s["label"] for s in steps] == ["Checked", "SQL failed", "Trusted query: X", "Use trusted query", "Ran SQL"]
    assert steps[0]["ms"] >= 1234 and steps[1]["sql"] == "SELECT nope"  # the time it took beside the others
    back = [json.loads(b["content"]) for b in fake.requests[1]["messages"][-1]["content"]]
    assert ["error" in b for b in back] == [False, True, False, True, False]
    assert [r["sql"] for r in of(evts, "result")] == [trusted, SALES_SQL] and len(db.ran) == 4


def test_one_question_stops_before_it_passes_its_cap(tmp_path: Path) -> None:
    client, fake, _, cache = saving(tmp_path, [sql(), sql(), sql()])
    service = client.app.state.container.genie
    cost = 2000 * 0.1e-6 + 150 * 0.5e-6
    service.run_budget_usd = cost * 2.5  # two turns fit; a third like them would not
    evts = answer(client, Q)
    assert "limit of $0.00 for one question" in of(evts, "notice")[0]["text"]
    assert len(fake.requests) == 2 and of(evts, "result") and cache.entries == {}


# ----- the dashboard -----
def board(client: Any, shared: bool = False, person: str = "andrew") -> dict[str, dict]:
    r = client.get(f"/api/genie/dashboard?shared={shared}&person={person}", headers=LAB)
    return {w["title"]: w for w in r.json()["widgets"]}


def post(client: Any, path: str, body: dict | None = None, shared: bool = False, person: str = "andrew") -> Any:
    return client.post(f"/api/genie/dashboard/{path}?shared={shared}&person={person}", json=body or {}, headers=LAB)


TABLE = {"kind": "table", "title": ""}


def test_an_answer_is_added_to_the_dashboard_exactly_as_it_was_shown(tmp_path: Path) -> None:
    client, _, db, _ = app(tmp_path, sales())
    first = answer(client, Q)
    at, shown = of(first, "done")[0]["at"], of(first, "result")[0]
    db.ran.clear()
    db.results[SALES_SQL] = (["month", "sales_gbp"], [{"month": "2026-01-01", "sales_gbp": 1.0}])  # the data moved on
    db.version = "v2"
    body = {"title": "Months", "sql": shown["sql"], "viz": {"kind": "pie", "title": "", "x": "month", "y": ["sales_gbp"]},
            "chat_id": chat_of(first), "turn": 0}
    added = post(client, "widgets", body).json()
    assert added["rows"] == shown["rows"] and added["retrieved"] == at and added["stale"] and db.ran == []
    assert post(client, "widgets", body).json()["id"] == added["id"]  # added twice, kept once
    db.ran.clear()
    kept = board(client)["Months"]
    assert kept["rows"] == shown["rows"] and kept["retrieved"] == at and kept["viz"]["kind"] == "pie" and db.ran == []
    now = post(client, f"widgets/{added['id']}/refresh").json()
    assert now["rows"][0]["sales_gbp"] == 1.0 and now["retrieved"] > at and not now["stale"] and db.ran == [SALES_SQL]
    assert board(client)["Months"] == now
    # Added again from the old answer: the refreshed figures stay (found in review)
    assert post(client, "widgets", body).json() == now and board(client)["Months"] == now


@pytest.mark.parametrize("change", [{"turn": 7}, {"chat_id": "gone"}, {"sql": "SELECT 2 AS other"}])
def test_sql_that_is_not_the_answers_own_runs_before_it_is_added(tmp_path: Path, change: dict) -> None:
    client, _, db, _ = app(tmp_path, sales())
    chat = chat_of(answer(client, Q))
    db.ran.clear()
    body = {"title": "M", "sql": SALES_SQL, "viz": TABLE, "chat_id": chat, "turn": 0, **change}
    added = post(client, "widgets", body).json()
    assert db.ran == [body["sql"]] and added["rows"] and not added["stale"]


def test_an_answer_saved_without_a_version_is_not_called_out_of_date(tmp_path: Path) -> None:
    client, _, db, _ = app(tmp_path, sales())
    db.version = None
    chat = chat_of(answer(client, Q))
    db.version = "v1"
    added = post(client, "widgets", {"title": "M", "sql": SALES_SQL, "viz": TABLE, "chat_id": chat, "turn": 0}).json()
    assert added["stale"] is False


def test_the_dashboard_changes_only_when_it_is_refreshed(tmp_path: Path) -> None:
    client, _, db, _ = app(tmp_path, [])
    n = len(board(client, True))
    assert len(db.ran) == n
    before = board(client, True)
    assert len(db.ran) == n and not before["Orders"]["stale"]
    db.version = "v2"
    assert board(client, True)["Orders"]["stale"] and len(db.ran) == n  # it says so, and leaves it to the person
    after = {w["title"]: w for w in post(client, "refresh", shared=True).json()["widgets"]}
    assert len(db.ran) == 2 * n and not after["Orders"]["stale"]
    assert after["Orders"]["retrieved"] > before["Orders"]["retrieved"]
    db.version = None  # the database cannot say: nothing is claimed
    assert board(client, True)["Orders"]["stale"] is False


def test_new_policy_documents_age_an_answer_and_not_a_widget(tmp_path: Path) -> None:
    client, _, db, _ = saving(tmp_path, [])
    service = client.app.state.container.genie
    board(client, shared=True)
    before = service._version(service.spaces["shop"])
    db.documents_version = "d2"
    assert service._version(service.spaces["shop"]) != before  # a saved answer may have quoted the old ones
    assert not any(w["stale"] for w in board(client, shared=True).values())  # found live, after ./tools/genie.sh
    db.version = "v2"
    assert all(w["stale"] for w in board(client, shared=True).values())


def test_a_widget_that_cannot_be_refreshed_keeps_what_it_had_and_says_why(tmp_path: Path) -> None:
    client, _, db, _ = app(tmp_path, [])
    had = board(client, True)["Orders"]

    def stopped(sql: str, limit: int = 500) -> dict:
        raise VectorDbUnavailable("PostgreSQL did not answer.")

    db.run = stopped
    now = post(client, f"widgets/{had['id']}/refresh").json()
    assert {**had, **now} == {**had, "error": "PostgreSQL did not answer."}
    assert board(client, True)["Orders"] == had  # the dashboard still opens
    assert post(client, "widgets/w-gone/refresh").status_code == 404


# ----- each person's own, and everybody's -----
def test_each_person_has_their_own_dashboard_and_can_share_or_keep_a_widget(tmp_path: Path) -> None:
    client, _, db, _ = app(tmp_path, [])
    mine = post(client, "widgets", {"title": "Months", "sql": SALES_SQL, "viz": TABLE}, person="nancy").json()
    assert list(board(client, person="nancy")) == ["Months"] and board(client) == {} == board(client, person="anne")
    r = client.get("/api/genie/dashboard?person=nancy", headers=LAB).json()
    assert r["title"] == "Nancy Davolio's dashboard" and not r["shared"] and not r["resettable"]
    # Shared: everybody sees it, with their own rows, and may keep a copy
    shared = post(client, f"widgets/{mine['id']}/copy", shared=True, person="nancy").json()
    assert shared["by"] == "Nancy Davolio" and shared["rows"] == mine["rows"]
    db.ran.clear()
    seen = board(client, True, "anne")["Months"]
    assert seen["id"] == shared["id"] and not seen["removable"] and not seen["kept"] and SALES_SQL in db.ran
    copied = post(client, f"widgets/{seen['id']}/copy", person="anne").json()
    assert copied["id"] != seen["id"] and copied["retrieved"] == seen["retrieved"]
    assert list(board(client, person="anne")) == ["Months"] and board(client, True, "anne")["Months"]["kept"]
    assert post(client, f"widgets/{mine['id']}/copy", person="anne").status_code == 404  # Nancy's own
    assert client.delete(f"/api/genie/dashboard/widgets/{copied['id']}?person=anne", headers=LAB).json()["widgets"] == []
    assert "Months" in board(client, True, "anne")
    assert "Months" not in {w["title"] for w in post(client, "reset").json()["widgets"]}


def test_an_answer_is_saved_only_for_people_with_the_same_rights(tmp_path: Path) -> None:
    client, fake, db, _ = saving(tmp_path, [*sales(), *sales("For premium customers, January.")])
    answer(client, Q)
    nancys = events(client, "/api/genie/ask?person=nancy", {"question": Q})
    assert not of(nancys, "turn") and len(fake.requests) == 4 and "nancy" in db.people
    system = [r["system"][0]["text"] for r in fake.requests]
    assert "may see only part" not in system[0] and "stated budget is premium" in system[2]
    assert "Nancy" not in system[2]  # it names the rights, as the answer may be given to others who have them
    assert of(events(client, "/api/genie/ask?person=nancy", {"question": Q}), "turn")
    assert len(fake.requests) == 4


def test_chats_and_what_is_in_them_are_their_owners(tmp_path: Path) -> None:
    client, fake, _, _ = app(tmp_path, [*sales(), *sales()])
    chat = chat_of(events(client, "/api/genie/ask?person=nancy", {"question": Q}))
    at = f"/api/genie/chats/{chat}"
    assert [c["id"] for c in client.get("/api/genie/chats?person=nancy", headers=LAB).json()["chats"]] == [chat]
    assert client.get("/api/genie/chats", headers=LAB).json()["chats"] == []
    assert client.get(at, headers=LAB).status_code == 404 and client.get(f"{at}?person=nancy", headers=LAB).status_code == 200
    out = tmp_path / "outputs"
    out.mkdir()
    (out / "a.txt").write_text("made")
    file = store(client).save_file(chat, out / "a.txt")
    assert client.get(f"{at}/files/{file['id']}").status_code == 404
    assert client.get(f"{at}/files/{file['id']}?person=nancy").status_code == 200
    client.delete(at, headers=LAB)  # not his to delete
    rating = {"chat_id": chat, "turn": 0, "rating": "up"}
    assert client.post("/api/genie/feedback", json=rating, headers=LAB).status_code == 404
    assert client.post("/api/genie/feedback?person=nancy", json=rating, headers=LAB).status_code == 200
    mine = chat_of(events(client, "/api/genie/ask", {"question": Q, "chat_id": chat}))
    assert mine != chat  # a question sent to somebody else's chat starts one of his own
    client.app.state.container.genie.sessions.clear()  # and the same once it is only on disk
    assert client.get(at, headers=LAB).status_code == 404 and client.get(f"{at}?person=nancy", headers=LAB).status_code == 200
    given = {p: client.get(f"/api/genie/space?person={p}", headers=LAB).json() for p in ("andrew", "nancy", "anne")}
    assert [len(given[p]["feedback"]) for p in given] == [1, 1, 0] and given["anne"]["person"] == "anne"
    assert given["anne"]["people"][2]["sees"].startswith("customers whose stated budget is premium")
    assert client.delete(f"{at}?person=nancy", headers=LAB).json()["chats"] == []


def test_nobody_of_that_name(tmp_path: Path) -> None:
    client, _, _, _ = app(tmp_path, [])
    r = client.get("/api/genie/space?person=robert", headers=LAB)
    assert r.status_code == 404 and "Nobody called robert" in r.text
    client.post("/api/genie/space/instructions", json={"text": "Keep me."}, headers=LAB)
    for call, path, body in ((client.post, "space/reset", {}), (client.put, "space", {"title": "Mine"})):
        assert call(f"/api/genie/{path}?person=robert", json=body, headers=LAB).status_code == 404
    space = store(client).space()  # refused before anything changed (found in review)
    assert space["instructions"][-1]["text"] == "Keep me." and space["title"] != "Mine"


def test_a_file_id_that_is_not_one_finds_nothing(tmp_path: Path) -> None:
    client, _, _, _ = app(tmp_path, [])
    assert store(client).file("abc", "../../secrets") is None


def test_a_chat_from_before_people_is_andrews_and_nobody_elses(tmp_path: Path) -> None:
    client, _, _, _ = app(tmp_path, [])
    st = store(client)
    st.save_chat({"id": "old", "title": "From before", "turns": []})
    assert st.load_chat("old") and st.load_chat("old", "nancy") is None
    assert [c["id"] for c in st.chats()] == ["old"] and st.chats("nancy") == []
    assert client.get("/api/genie/chats/old", headers=LAB).status_code == 200
    assert client.get("/api/genie/chats/old?person=nancy", headers=LAB).status_code == 404


def test_a_saved_answer_cut_short_still_says_that_its_totals_are_partial(tmp_path: Path) -> None:
    # found in review: the warning went with the first answer, so a follow-up could quote part of the total as all of it
    client, fake, db, _ = saving(tmp_path, [*sales(), reply(text("More."))])
    db.results[SALES_SQL] = (["n"], [{"n": 1}] * 501)
    first = answer(client, Q)
    again = answer(client, Q, chat_of(first))
    assert of(again, "turn")
    answer(client, "And what does that come to?", chat_of(first))
    told = json.dumps(fake.requests[-1]["messages"])
    assert told.count("the first 500 rows only") == 2


def test_a_dashboard_reads_each_widgets_rows_once(tmp_path: Path) -> None:
    client, _, db, _ = app(tmp_path, [])
    n = len(board(client, shared=True))
    assert n and len(db.ran) == n
    board(client, shared=True)
    assert len(db.ran) == n  # kept, so nothing ran
    asked: list[int] = []
    boards = client.app.state.container.genie.boards
    real = boards.rows
    boards.rows = lambda person, ids: asked.append(len(ids)) or real(person, ids)
    client.post("/api/genie/dashboard/refresh?shared=true", json={}, headers=LAB)
    assert len(db.ran) == 2 * n and asked == [n]  # the rows it was about to replace were not read first


def test_a_file_still_being_written_is_not_served(tmp_path: Path) -> None:
    client, _, _, _ = app(tmp_path, [])
    st, made = store(client), tmp_path / "chart.png"
    made.write_bytes(b"whole")
    entry = st.save_file("abc", made)
    path = st.file("abc", entry["id"])
    assert path.read_bytes() == b"whole" and path.stat().st_mode & 0o777 == 0o644
    path.rename(path.with_name("chart.png.x1.tmp"))
    assert st.file("abc", entry["id"]) is None


def test_the_settings_reach_genie(monkeypatch: pytest.MonkeyPatch) -> None:
    from backend.app.settings import Settings

    monkeypatch.setenv("LLM_LAB_GENIE_CACHE_S", "60")
    monkeypatch.setenv("LLM_LAB_GENIE_AT_ONCE", "3")
    s = Settings.from_env()
    assert (s.genie_cache_s, s.genie_at_once) == (60, 3)
