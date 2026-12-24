"""Genie's dashboards against a real PostgreSQL: whose is whose, what everybody sees, and that the database, not the
code, keeps people apart."""
from __future__ import annotations

import secrets
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from typing import Any

import psycopg
import pytest

from backend.app.core.errors import ApiError
from backend.app.gateways.pg_pool import Pool
from backend.app.services import genie_boards as gb
from backend.app.services.genie_boards import Boards
from backend.tests.test_shop_pg import SKIP, URL

pytestmark = pytest.mark.skipif(SKIP is not None, reason=SKIP or "")
PIE = {"title": "Sales", "sql": "SELECT 1 AS n", "viz": {"kind": "pie", "x": "a", "y": ["n"]}}
BAR = {**PIE, "viz": {"kind": "bar"}}


def rows(n: int, at: float) -> dict[str, Any]:
    return {"columns": ["n"], "rows": [{"n": n}], "truncated": False, "retrieved": at, "version": "v1"}


@pytest.fixture
def boards() -> Iterator[Boards]:
    made = Boards(Pool(URL, 4), f"genie_boards_t_{secrets.token_hex(4)}")
    try:
        yield made
    finally:
        made.pool.close()
        with psycopg.connect(URL, autocommit=True) as conn:
            conn.execute(gb.drop_sql(made.schema))


def test_your_own_dashboard_is_yours_and_the_shared_one_is_everybodys(boards: Boards) -> None:
    mine = boards.add("shop", "nancy", False, PIE)
    shared = boards.add("shop", "nancy", True, PIE)
    assert mine["removable"] and "by" not in mine and shared["by"] == "Nancy Davolio"
    assert [w["id"] for w in boards.widgets("shop", "nancy", False)] == [mine["id"]]
    assert boards.widgets("shop", "andrew", False) == [] and boards.widget("shop", "andrew", mine["id"]) is None
    for who in ("andrew", "steven", "anne"):
        assert [w["id"] for w in boards.widgets("shop", who, True)] == [shared["id"]]
    assert boards.widgets("northwind", "nancy", True) == [] and boards.widget("northwind", "nancy", shared["id"]) is None


def test_the_same_chart_is_on_a_dashboard_once_even_when_added_twice_at_once(boards: Boards) -> None:
    boards.ensure()
    with ThreadPoolExecutor(4) as crowd:
        ids = {w["id"] for w in crowd.map(lambda _: boards.add("shop", "nancy", False, PIE), range(8))}
    assert len(ids) == 1
    assert boards.add("shop", "nancy", False, BAR)["id"] not in ids and len(boards.widgets("shop", "nancy", False)) == 2


def test_a_dashboard_has_a_limit(boards: Boards, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(gb, "MAX_WIDGETS", 1)
    boards.add("shop", "nancy", False, PIE)
    boards.add("shop", "anne", False, PIE)  # her own limit
    with pytest.raises(ApiError, match="already has 1"):
        boards.add("shop", "nancy", False, BAR)


def test_only_who_shared_a_widget_or_the_curator_may_remove_it(boards: Boards) -> None:
    first, second = boards.add("shop", "nancy", True, PIE), boards.add("shop", "nancy", True, BAR)
    own = boards.add("shop", "nancy", False, PIE)
    assert not next(w for w in boards.widgets("shop", "steven", True))["removable"]
    with pytest.raises(ApiError, match="Only the person who shared"):
        boards.remove("shop", "steven", first["id"])
    boards.remove("shop", "steven", own["id"])  # he cannot see it, so there is nothing to say and nothing goes
    assert boards.widget("shop", "nancy", own["id"])
    boards.remove("northwind", "steven", first["id"])  # not in that space: nothing to say, and nothing goes
    boards.remove("shop", "nancy", first["id"])
    boards.remove("shop", "andrew", second["id"])
    assert boards.widgets("shop", "nancy", True) == []


def test_rows_belong_to_whoever_read_them_and_the_newest_stay(boards: Boards) -> None:
    w = boards.add("shop", "andrew", True, PIE)["id"]
    boards.save_rows("andrew", {w: rows(100, 20.0)})
    boards.save_rows("nancy", {w: rows(7, 10.0), "w-gone": rows(1, 10.0)})
    assert boards.rows("andrew", [w])[w]["rows"] == [{"n": 100}] and boards.rows("nancy", [w])[w]["rows"] == [{"n": 7}]
    assert boards.rows("steven", [w]) == {} and boards.rows("nancy", ["w-gone"]) == {}
    boards.save_rows("nancy", {w: rows(6, 5.0)})  # it read first and finished last
    assert boards.rows("nancy", [w])[w]["rows"] == [{"n": 7}]
    boards.remove("shop", "andrew", w)
    assert boards.rows("nancy", [w]) == {}


def test_the_database_refuses_what_the_code_would_never_ask(boards: Boards) -> None:
    w = boards.add("shop", "nancy", False, PIE)["id"]
    b = boards.schema
    for sql in (f"INSERT INTO {b}.widgets (id, space, owner, shared, title, sql, viz) "
                "VALUES ('w-x', 'shop', 'nancy', false, 't', 's', '{}')",
                f"INSERT INTO {b}.rows VALUES ('{w}', 'nancy', '{{}}', 1, null)",
                f"INSERT INTO {b}.rows VALUES ('{w}', 'anne', '{{}}', 1, null)",  # hers, but on a widget she cannot see
                f"UPDATE {b}.widgets SET owner = 'anne'", f"INSERT INTO {b}.curators VALUES ('anne')"):
        with pytest.raises(psycopg.errors.InsufficientPrivilege), boards._as("anne") as conn:
            conn.execute(sql)
    with boards._as("anne") as conn:
        assert conn.execute(f"SELECT count(*) FROM {b}.widgets").fetchone()[0] == 0
        assert conn.execute(f"DELETE FROM {b}.widgets").rowcount == 0
    with boards._as("") as conn:  # nobody
        assert conn.execute(f"SELECT count(*) FROM {b}.widgets").fetchone()[0] == 0


def test_the_shared_dashboard_is_filled_once(boards: Boards) -> None:
    for _ in range(2):
        boards.start("shop", [PIE, BAR])
    again = Boards(boards.pool, boards.schema)  # another backend, or this one after a restart
    again.start("shop", [PIE, BAR])
    assert [w["by"] for w in boards.widgets("shop", "nancy", True)] == ["Andrew Fuller"] * 2
    assert boards.widgets("shop", "andrew", False) == []


def test_dashboards_dropped_while_running_are_made_and_filled_again(boards: Boards) -> None:
    boards.start("shop", [PIE])
    with psycopg.connect(URL, autocommit=True) as conn:
        conn.execute(gb.drop_sql(boards.schema))
    with pytest.raises(psycopg.Error):
        boards.widgets("shop", "nancy", True)  # the call that finds out
    boards.start("shop", [PIE])
    assert len(boards.widgets("shop", "nancy", True)) == 1


def test_a_shared_widget_says_whether_you_have_kept_it(boards: Boards) -> None:
    boards.start("shop", [PIE, BAR])
    boards.add("shop", "nancy", False, PIE)
    boards.add("northwind", "nancy", False, BAR)  # on another space's dashboard
    assert [w["kept"] for w in boards.widgets("shop", "nancy", True)] == [True, False]
    assert [w["kept"] for w in boards.widgets("shop", "anne", True)] == [False, False]
    assert "kept" not in boards.widgets("shop", "nancy", False)[0]


def test_a_chart_saved_from_a_chat_is_the_same_as_the_shared_one(boards: Boards) -> None:
    boards.start("shop", [PIE, BAR])
    chat = {**PIE, "title": "Sales?", "viz": {**PIE["viz"], "title": "Sales by category", "series": None}}
    saved = boards.add("shop", "nancy", False, chat)
    assert saved["viz"]["title"] == "Sales by category"  # kept, for the enlarged chart
    assert [w["kept"] for w in boards.widgets("shop", "nancy", True)] == [True, False]
    assert boards.add("shop", "nancy", False, PIE)["id"] == saved["id"]  # so the star adds no second copy


def test_only_the_curator_resets_the_shared_dashboard(boards: Boards) -> None:
    boards.add("shop", "nancy", True, BAR)
    boards.add("shop", "nancy", False, BAR)
    with pytest.raises(ApiError, match="can reset it"):
        boards.reset("shop", "nancy", [PIE])
    boards.reset("shop", "andrew", [PIE])
    assert [w["viz"]["kind"] for w in boards.widgets("shop", "nancy", True)] == ["pie"]
    assert len(boards.widgets("shop", "nancy", False)) == 1


def test_a_missing_right_is_an_error_and_a_missing_widget_is_not(boards: Boards,
                                                                 monkeypatch: pytest.MonkeyPatch) -> None:
    w = boards.add("shop", "nancy", False, PIE)["id"]
    andrews = boards.add("shop", "andrew", False, PIE)["id"]
    boards.save_rows("nancy", {"w-gone": rows(1, 1.0), andrews: rows(1, 1.0), w: rows(2, 1.0)})
    assert list(boards.rows("nancy", [w, andrews, "w-gone"])) == [w]
    with monkeypatch.context() as m:  # the widget goes between the policy's look and the row's own check
        m.setattr(boards, "_keep", lambda *a: (_ for _ in ()).throw(psycopg.errors.ForeignKeyViolation("gone")))
        boards.save_rows("nancy", {w: rows(9, 9.0)})
    assert boards.rows("nancy", [w])[w]["rows"] == [{"n": 2}]
    with psycopg.connect(URL, autocommit=True) as conn:
        conn.execute(f"REVOKE INSERT ON {boards.schema}.rows FROM {boards.schema}_member")
    with pytest.raises(psycopg.errors.InsufficientPrivilege, match="permission denied"):
        boards.save_rows("nancy", {w: rows(3, 2.0)})
