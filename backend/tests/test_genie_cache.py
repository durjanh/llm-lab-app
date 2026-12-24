"""Genie's saved answers. The keys, with no database: which questions may share an answer, and which may not. Then the
table on a real PostgreSQL (./tools/vector-db.sh), in a throwaway schema: kept for a time, forgotten, asked once by
several people at once, and never in the way when the database is down. The service's use of it is in
test_genie_saved.py."""
from __future__ import annotations

import secrets
import threading
import time
from typing import Any, Iterator

import psycopg
import pytest

from backend.app.services import genie_cache as gc
from backend.app.services.genie_cache import GenieCache, Keys, answer_keys, stands_alone
from backend.tests.test_shop_pg import SKIP, URL

SCOPE = ["shop", "claude-haiku-5-5", "v1"]


def turn(question: str, sql: str | None = "SELECT 1") -> dict[str, Any]:
    return {"question": question, "result": {"sql": sql} if sql else None}


# ----- which questions share an answer -----
@pytest.mark.parametrize("question", ["which five customers have the highest sales", "how many orders were placed this month",
                                      "which products cost more than £50", "show sales by category and month as a chart"])
def test_a_question_that_says_enough_stands_alone(question: str) -> None:
    assert stands_alone(question)


@pytest.mark.parametrize("question", ["show that as a pie chart", "and for germany", "what about returns in may",
                                      "only the top five brands", "the next ten customers", "as a pie chart",
                                      "split by region", "break down by category", "sort by quantity", "just germany",
                                      "germany too", "make the title bigger", "exclude cancelled orders",
                                      "show quantity by region", "put it in an excel workbook", "make the chart bigger and blue", "why did sales fall", "sales"])
def test_a_question_that_leans_on_the_conversation_does_not(question: str) -> None:
    assert not stands_alone(question)


def shared(asked: Keys, saved: Keys) -> bool:
    """Whether an answer kept under `saved` is found by somebody asking with `asked`."""
    return bool(set(asked.find) & set(saved.keep))


def test_the_same_question_is_found_in_a_new_chat_and_later_in_its_own() -> None:
    first = answer_keys("Which 5 customers have the highest sales?", [], "a", SCOPE)
    assert shared(answer_keys("  which 5 customers have the  highest sales", [], "b", SCOPE), first)
    # but not part-way through another chat, where something said before may still apply (found in review)
    assert not shared(answer_keys("Which 5 customers have the highest sales?", [turn("Sales in Germany")], "b", SCOPE), first)
    # asked again in the same chat, straight away and later on, even when it was not the chat's first question
    second = answer_keys("Which 5 customers have the highest sales", [turn("Orders by month")], "a", SCOPE)
    later = [turn("Orders by month"), turn("Which 5 customers have the highest sales"), turn("Returns by reason")]
    assert shared(answer_keys("Which 5 customers have the highest sales", later[:2], "a", SCOPE), second)
    assert shared(answer_keys("Which 5 customers have the highest sales", later, "a", SCOPE), second)
    assert not shared(answer_keys("Which 5 customers have the highest sales", later, "b", SCOPE), second)  # another chat's context


def test_a_change_to_the_last_answer_never_finds_one_from_another_conversation() -> None:
    # found in review: "Split by region" as one chat's first words answered another chat's follow-up
    split = "Split by region"
    opening = answer_keys(split, [], "a", SCOPE)
    assert not shared(answer_keys(split, [turn("Sales by supplier")], "b", SCOPE), opening)
    after_sales = answer_keys(split, [turn("Sales by supplier")], "a", SCOPE)
    later = [turn("Sales by supplier"), turn(split), turn("Products by supplier")]
    assert not shared(answer_keys(split, later, "a", SCOPE), after_sales)


def test_near_neighbours_other_scopes_and_other_conversations_are_not_the_same_question() -> None:
    first = answer_keys("Sales in March by brand", [], "a", SCOPE)
    assert not shared(answer_keys("Sales in May by brand", [], "a", SCOPE), first)
    assert not shared(answer_keys("Sales in March by brand", [], "a", ["shop", "claude-haiku-5-5", "v2"]), first)
    pie = "Show that as a pie chart"
    after = answer_keys(pie, [turn("Sales by brand", "SELECT brand")], "a", SCOPE)
    assert shared(answer_keys(pie, [turn("sales by brand", "SELECT brand")], "b", SCOPE), after)
    assert not shared(answer_keys(pie, [turn("Sales by brand", "SELECT brand LIMIT 5")], "b", SCOPE), after)
    assert not shared(answer_keys(pie, [turn("Sales by month", None)], "a", SCOPE), after)
    assert shared(answer_keys(pie, [turn("Sales by brand", "SELECT brand"), turn(pie)], "a", SCOPE), after)


def test_asking_for_more_or_giving_the_chat_a_rule_is_never_a_repeat() -> None:
    more = "Show the next ten customers"
    first = answer_keys(more, [turn("Top ten customers")], "a", SCOPE)
    assert not shared(answer_keys(more, [turn("Top ten customers"), turn(more)], "a", SCOPE), first)
    plain = answer_keys("Which 5 customers have the highest sales", [], "a", SCOPE)
    ruled = [turn("From now on leave Germany out", None)]
    assert not shared(answer_keys("Which 5 customers have the highest sales", ruled, "a", SCOPE), plain)


# ----- when there is no database -----
def test_with_no_database_or_no_time_to_keep_it_is_off(caplog: Any) -> None:
    for off in (GenieCache("", 3600), GenieCache(URL, 0)):
        assert not off.on and off.get(("k",)) == {}
        off.put({"k": {"a": 1}}, "shop", "q", time.time())
        off.forget("shop", "q")
    down = GenieCache("postgresql://lab:lab@127.0.0.1:1/vectors", 3600, connect_timeout_s=1)
    with down.first(Keys(("k",), ("k",)), "shop", "q", threading.Event(), pytest.fail) as found:
        assert found is None  # so the question is asked
    assert "saved answers could not be used" in caplog.text
    with down.first(Keys(), "shop", "q", threading.Event(), pytest.fail) as found:
        assert found is None


# ----- the table -----
pg = pytest.mark.skipif(SKIP is not None, reason=SKIP or "")
K = Keys(("k1", "k2"), ("k1", "k2"))


@pytest.fixture
def cache() -> Iterator[GenieCache]:
    schema = f"genie_cache_t_{secrets.token_hex(4)}"
    made = GenieCache(URL, 3600, schema)
    try:
        yield made
    finally:
        made.pool.close()
        with psycopg.connect(URL, autocommit=True) as conn:
            conn.execute(f"DROP SCHEMA IF EXISTS {schema} CASCADE")


def rows(cache: GenieCache) -> list[tuple]:
    with psycopg.connect(URL, autocommit=True) as conn:
        return conn.execute(f"SELECT key, body IS NOT NULL, holder IS NOT NULL FROM {cache.schema}.entries ORDER BY 1").fetchall()


@pg
def test_an_answer_is_kept_for_its_time_in_column_order_and_then_cleared(cache: GenieCache) -> None:
    cache.ensure()
    now = time.time()
    cache.put({"k1": {"z": 1, "a": "£"}}, "shop", "q", now - 60, "c1")
    got = cache.get(("k1", "other"))
    assert list(got) == ["k1"] and list(got["k1"].body) == ["z", "a"] and got["k1"].chat_id == "c1"
    assert got["k1"].retrieved == pytest.approx(now - 60, abs=0.01)
    cache.put({"k1": {"z": 2}}, "shop", "q", now - 3601)  # over it, and just too old
    assert cache.get(("k1",)) == {} and rows(cache) == []


@pg
def test_a_wrong_answer_and_a_deleted_chats_answers_are_forgotten(cache: GenieCache) -> None:
    now = time.time()
    cache.put({"k1": {}, "k2": {}}, "shop", "top brands", now, "c1")
    cache.put({"k3": {}}, "northwind", "top brands", now, "c2")
    cache.forget("shop", "Top  brands?")
    assert [r[0] for r in rows(cache)] == ["k3"]
    cache.forget("northwind", chat_id="c1")
    assert [r[0] for r in rows(cache)] == ["k3"]
    cache.forget("northwind", chat_id="c2")
    assert rows(cache) == []


@pg
def test_people_asking_together_get_one_answer(cache: GenieCache, monkeypatch: Any) -> None:
    monkeypatch.setattr(gc, "POLL_S", 0.02)
    asked, waited, answers = [], [], []
    everyone_is_here = threading.Barrier(5)

    def person() -> None:
        everyone_is_here.wait(5)
        with cache.first(K, "shop", "q", threading.Event(), lambda: waited.append(1)) as found:
            if found is None:
                asked.append(1)
                time.sleep(0.3)
                cache.put(dict.fromkeys(K.keep, {"answer": 42}), "shop", "q", time.time())
                answers.append(42)
            else:
                answers.append(found.body["answer"])

    people = [threading.Thread(target=person) for _ in range(5)]
    for t in people:
        t.start()
    for t in people:
        t.join(10)
    assert answers == [42] * 5 and len(asked) == 1 and 1 <= len(waited) <= 4
    assert rows(cache) == [("k1", True, False), ("k2", True, False)]  # and the lease was given back


@pg
def test_when_the_first_fails_or_stops_the_next_one_asks(cache: GenieCache, monkeypatch: Any) -> None:
    monkeypatch.setattr(gc, "POLL_S", 0.02)
    never = threading.Event()
    with pytest.raises(ValueError):
        with cache.first(K, "shop", "q", never, pytest.fail):
            raise ValueError  # the model failed
    assert rows(cache) == []
    with cache.first(K, "shop", "q", never, pytest.fail) as found:
        assert found is None
        # somebody who gives up, and somebody who has waited long enough, while the first is still at it
        gone, told = threading.Event(), []
        gone.set()
        with cache.first(K, "shop", "q", gone, lambda: told.append(1)) as second:
            assert second is None and told == [1]
        monkeypatch.setattr(gc, "WAIT_S", 0.1)
        with cache.first(K, "shop", "q", never, lambda: told.append(1)) as third:
            assert third is None and told == [1, 1]
        assert rows(cache) == [("k1", False, True)]  # neither took the first one's lease
        monkeypatch.setattr(gc, "LEASE_S", 0)
        with psycopg.connect(URL, autocommit=True) as conn:  # the first one's backend stopped long ago
            conn.execute(f"UPDATE {cache.schema}.entries SET lease_until = now() - interval '1 second'")
        with cache.first(K, "shop", "q", never, pytest.fail) as fourth:
            assert fourth is None


@pg
def test_when_the_first_answer_comes_to_nothing_everybody_waiting_goes_ahead_together(cache: GenieCache,
                                                                                    monkeypatch: Any) -> None:
    # found in review: a refusal is never saved, and the people waiting for it then asked strictly one after another
    monkeypatch.setattr(gc, "POLL_S", 0.02)
    monkeypatch.setattr(gc, "SLOWEST_POLL_S", 0.02)
    refused, together, waited = threading.Event(), threading.Barrier(3), []

    def person() -> None:
        with cache.first(K, "shop", "q", threading.Event(), lambda: waited.append(1)) as found:
            assert found is None
            together.wait(5)  # broken unless all three are asking at once

    people = [threading.Thread(target=person) for _ in range(3)]
    with cache.first(K, "shop", "q", refused, pytest.fail) as found:
        assert found is None
        for t in people:
            t.start()
        end = time.monotonic() + 5
        while len(waited) < 3 and time.monotonic() < end:
            time.sleep(0.01)
        time.sleep(0.1)  # each has seen who it is waiting for
    for t in people:
        t.join(10)
    assert not together.broken and rows(cache) == []


@pg
def test_an_answer_saved_between_the_look_and_the_claim_is_used(cache: GenieCache, monkeypatch: Any) -> None:
    claim = cache._claim

    def late(*args: Any) -> bool:
        cache.put({"k2": {"answer": 1}}, "shop", "q", time.time())
        return claim(*args)

    monkeypatch.setattr(cache, "_claim", late)
    with cache.first(K, "shop", "q", threading.Event(), pytest.fail) as found:
        assert found and found.body == {"answer": 1}


@pg
def test_asking_afresh_looks_at_nothing_and_waits_for_nobody(cache: GenieCache) -> None:
    cache.put({"k1": {"answer": 1}}, "shop", "q", time.time())
    never = threading.Event()
    with cache.first(K, "shop", "q", never, pytest.fail, fresh=True) as found:
        assert found is None
        with cache.first(K, "shop", "q", never, pytest.fail, fresh=True) as other:
            assert other is None
        with cache.first(K, "shop", "q", never, pytest.fail) as reader:  # others still get the saved one meanwhile
            assert reader and reader.body == {"answer": 1}


@pg
def test_a_table_dropped_while_running_is_made_again(cache: GenieCache) -> None:
    cache.put({"k1": {"answer": 1}}, "shop", "q", time.time())
    with psycopg.connect(URL, autocommit=True) as conn:
        conn.execute(f"DROP SCHEMA {cache.schema} CASCADE")
    assert cache.get(("k1",)) == {}  # the miss
    cache.put({"k1": {"answer": 2}}, "shop", "q", time.time())
    assert cache.get(("k1",))["k1"].body == {"answer": 2}
