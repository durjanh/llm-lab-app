"""Genie with a scripted Claude, a stand-in database and stand-in documents: the agent's tools and turns, chats saved
and picked up again, feedback into the space, dashboard widgets and their drafts, benchmarks, and what happens when
the model refuses, is cut off, fails part-way, or is asked twice at once. No network; the real database is in
test_genie_pg.py."""
from __future__ import annotations

import json
import threading
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from backend.app.core.errors import ApiError
from backend.app.gateways import pg_pool
from backend.app.gateways.pg_pool import Pool
from backend.app.gateways.pgvector import VectorDbUnavailable
from backend.app.services import genie as G
from backend.app.services import genie_db as gdb
from backend.app.services.genie_boards import Boards, same_chart, viz_text
from backend.app.services.genie_db import GenieSqlError, check_sql
from backend.app.services.genie_spaces import NORTHWIND, SHOP
from backend.app.services.genie_store import GenieStore, default_space
from backend.tests.test_api import LAB
from backend.tests.test_dataagent import Scripted, lab, reply, text, use

MONTHS = (["month", "sales_gbp"], [{"month": "2026-01-01", "sales_gbp": 100.5}, {"month": "2026-02-01", "sales_gbp": 80.0}])


DEFAULT_SPACE, DEFAULT_DASHBOARD = default_space(SHOP), SHOP.dashboard


class FakeDb:
    """Runs nothing: answers checked SQL from a table of results, and fails SQL that names a missing column."""

    def __init__(self) -> None:
        self.results: dict[str, tuple[list[str], list[dict]]] = {}
        self.ran: list[str] = []
        self.is_ready: bool | Exception = True
        self.ensure_error: Exception | None = None
        self.describe_error: Exception | None = None
        self.version: str | None = "v1"
        self.documents_version = "d1"
        self.people: list[str] = []  # whose login each call used
        self.described_afresh = 0

    def close(self) -> None:
        self.closed = True

    def reading_as(self, person: str) -> FakeDb:
        self.people.append(person)
        return self

    def data_version(self, documents: bool = False) -> str | None:
        return f"{self.version}:{self.documents_version}" if documents and self.version else self.version

    def ready(self) -> bool:
        if isinstance(self.is_ready, Exception):
            raise self.is_ready
        return self.is_ready

    def ensure(self) -> dict[str, Any]:
        if self.ensure_error:
            raise self.ensure_error
        return {"schema": "genie", "readers": ["genie_reader_andrew"], "views": list(SHOP.views)}

    def describe(self, tables: list[str] | None = None, fresh: bool = False) -> dict[str, Any]:
        self.described_afresh += fresh
        if self.describe_error:
            raise self.describe_error
        return {"tables": [{"table": t, "rows": 1, "note": "", "columns": []} for t in (tables or SHOP.views)], "joins": []}

    def run(self, sql: str, limit: int = 500) -> dict[str, Any]:
        sql = check_sql(sql)
        self.ran.append(sql)
        if "nope" in sql:
            raise GenieSqlError('column "nope" does not exist')
        columns, rows = self.results.get(sql, MONTHS)
        return {"sql": sql, "columns": columns, "rows": rows[:limit], "row_count": len(rows[:limit]),
                "truncated": len(rows) > limit, "ms": 1.0}


class FakeDocs:
    def __init__(self) -> None:
        self.error: ApiError | None = None
        self.passages = [{"source": "Northwind returns and refunds policy", "content": "Refunds are paid within 14 days."}]

    def search(self, collection: str, query: str, k: int) -> dict[str, Any]:
        if self.error:
            raise self.error
        return {"hybrid": {"rows": self.passages}}

    def add_samples(self, key: str) -> dict[str, Any]:
        if self.error:
            raise self.error
        return {"documents": 2, "chunks": 7}


class MemoryBoards(Boards):
    """The dashboards as a list, with the policies' rules written out; the real ones are tested in test_genie_boards.py."""

    def __init__(self) -> None:
        super().__init__(Pool("postgresql://unused", 1))
        self.all: list[dict[str, Any]] = []
        self.kept: dict[tuple[str, str], dict[str, Any]] = {}
        self.filled: set[str] = set()
        self.made = 0

    def _new(self, space: str, person: str, shared: bool, w: dict[str, Any]) -> dict[str, Any]:
        self.made += 1
        self.all.append({"id": f"w-{self.made}", "space": space, "owner": person, "shared": shared,
                         **{k: w[k] for k in ("title", "sql", "viz")}})
        return self.all[-1]

    def _out(self, w: dict[str, Any], person: str) -> dict[str, Any]:
        return self._entry((w["id"], w["title"], w["sql"], viz_text(w["viz"]), w["owner"], w["shared"]), person)

    def start(self, space: str, shared: list) -> None:
        if space not in self.filled:
            self.filled.add(space)
            for w in shared:
                self._new(space, "andrew", True, w)

    def widgets(self, space: str, person: str, shared: bool) -> list[dict[str, Any]]:
        def on(whose: bool) -> list[dict[str, Any]]:
            return [w for w in self.all if w["space"] == space and w["shared"] == whose
                    and (whose or w["owner"] == person)]

        own = [same_chart(w["sql"], w["viz"]) for w in on(False)]
        return [{**self._out(w, person), **({"kept": same_chart(w["sql"], w["viz"]) in own} if shared else {})}
                for w in on(shared)]

    def widget(self, space: str, person: str, widget_id: str) -> dict[str, Any] | None:
        both = self.widgets(space, person, True) + self.widgets(space, person, False)
        return next((w for w in both if w["id"] == widget_id), None)

    def add(self, space: str, person: str, shared: bool, widget: dict[str, Any]) -> dict[str, Any]:
        same = [w for w in self.widgets(space, person, shared)
                if same_chart(w["sql"], w["viz"]) == same_chart(widget["sql"], widget["viz"])]
        return same[0] if same else self._out(self._new(space, person, shared, widget), person)

    def remove(self, space: str, person: str, widget_id: str) -> None:
        self.all = [w for w in self.all if w["id"] != widget_id]

    def reset(self, space: str, person: str, widgets: list[dict[str, Any]]) -> None:
        self.all = [w for w in self.all if w["space"] != space or not w["shared"]]
        for w in widgets:
            self._new(space, person, True, w)

    def rows(self, person: str, widget_ids: Any) -> dict[str, dict[str, Any]]:
        return {i: self.kept[i, person] for i in widget_ids if (i, person) in self.kept}

    def save_rows(self, person: str, rows: dict[str, dict[str, Any]]) -> None:
        for i, r in rows.items():
            if (i, person) not in self.kept or self.kept[i, person]["retrieved"] <= r["retrieved"]:
                self.kept[i, person] = json.loads(json.dumps(r))


def app(tmp_path: Path, replies: list) -> tuple[TestClient, Scripted, FakeDb, FakeDocs]:
    fake = Scripted(replies)
    client = lab(tmp_path, fake)
    service = client.app.state.container.genie
    for sp in service.spaces.values():
        sp.db = FakeDb()
    service.vectordb, service.boards = FakeDocs(), MemoryBoards()
    return client, fake, service.spaces["shop"].db, service.vectordb


def events(client: TestClient, path: str, body: dict) -> list[dict]:
    r = client.post(path, json=body, headers=LAB)
    assert r.status_code == 200, r.text
    return [json.loads(line) for line in r.text.splitlines() if line.strip()]


def of(evts: list[dict], kind: str) -> list[dict]:
    return [e for e in evts if e["type"] == kind]


def tools_run(evts: list[dict]) -> list[dict]:
    """The activity log's tool calls, without the model turns between them."""
    return [e for e in of(evts, "step") if e["kind"] == "tool"]


def stop(r: Any, reason: str) -> Any:
    r.stop_reason = reason
    return r


SALES_SQL = "SELECT to_char(placed_at, 'YYYY-MM') AS month, sum(total_gbp) AS sales_gbp FROM orders GROUP BY 1"


# ----- the SQL checks and helpers -----
def test_only_one_select_gets_through_and_comments_and_quotes_cannot_hide_a_second_statement() -> None:
    assert check_sql("  select 1 ; ") == "select 1"
    assert check_sql("WITH a AS (SELECT 1) SELECT * FROM a -- note; here") == "WITH a AS (SELECT 1) SELECT * FROM a"
    assert check_sql("SELECT 'a;b' AS x") == "SELECT 'a;b' AS x"
    for bad, why in [("", "empty"), ("DELETE FROM orders", "Only a SELECT"), ("SELECT 1; DROP TABLE x", "one statement"),
                     ("/* x */ UPDATE orders SET status = 'x'", "Only a SELECT"), ("SELECT 1" + " " * 9000 + "x", "longer")]:
        with pytest.raises(GenieSqlError, match=why):
            check_sql(bad)


def test_hidden_tables_are_found_by_whole_name_outside_quotes() -> None:
    assert gdb.hidden_tables("SELECT * FROM orders JOIN returns USING (x)", ["returns"]) == ["returns"]
    assert gdb.hidden_tables("SELECT * FROM order_items", ["orders"]) == []
    assert gdb.hidden_tables("SELECT 'returns' AS word FROM orders", ["returns"]) == []


def test_values_become_json_and_the_reader_has_its_own_login() -> None:
    import datetime as dt
    import decimal

    assert gdb.plain(decimal.Decimal("1.50")) == 1.5
    assert gdb.plain(dt.datetime(2026, 1, 2, 3, 4, 5)) == "2026-01-02T03:04:05"
    assert gdb.plain(dt.date(2026, 1, 2)) == "2026-01-02" and gdb.plain(b"x") == "<binary>" and gdb.plain(3) == 3
    url = gdb.reader_url("postgresql://lab:secret@127.0.0.1:5433/vectors?sslmode=disable", "genie", "nancy")
    assert url.startswith("postgresql://genie_reader_nancy:") and url.endswith("@127.0.0.1:5433/vectors?sslmode=disable")
    assert "secret" not in url
    assert gdb.reader_password("postgresql://a:one@h/d", "r") != gdb.reader_password("postgresql://a:two@h/d", "r")
    assert gdb.reader_url("postgresql://lab@db/v", "genie", "nancy").startswith("postgresql://genie_reader_nancy:")
    with pytest.raises(ValueError):
        gdb.create_sql("genie", "shop", {"nancy": "not-hex'; DROP ROLE x; --"})
    sql = gdb.create_sql("genie", "shop", {"nancy": "a" * 32})
    assert "GRANT SELECT ON genie.products, genie.customers" in sql and "email" not in sql
    assert "('genie_reader_nancy', false, ARRAY['premium']::text[])" in sql


def test_database_errors_become_one_readable_line() -> None:
    class QueryCanceled(Exception):
        pass

    class ReadOnlySqlTransaction(Exception):
        pass

    assert "5 seconds" in gdb._message(QueryCanceled())
    assert gdb._message(ReadOnlySqlTransaction("x")) == "Genie can only read the space's tables."
    assert gdb._message(ValueError('ERROR:  column "x" does not exist\nLINE 1')) == 'column "x" does not exist'
    assert gdb._message(ValueError("")) == "ValueError"


def test_a_chart_is_chosen_when_the_model_chose_none() -> None:
    assert G.auto_chart([], []) == {"kind": "table", "title": ""}
    assert G.auto_chart(["n"], [{"n": 5}])["kind"] == "number"
    assert G.auto_chart(*MONTHS) == {"kind": "line", "title": "", "x": "month", "y": ["sales_gbp"]}
    assert G.auto_chart(["brand", "sales"], [{"brand": "A", "sales": 1.0}])["kind"] == "bar"
    assert G.auto_chart(["month", "delivery", "orders"], [{"month": "2026-01", "delivery": "x", "orders": 1}]) == {
        "kind": "line", "title": "", "x": "month", "y": ["orders"], "series": "delivery"}
    assert G.auto_chart(["a", "b", "n"], [{"a": "x", "b": "y", "n": 1}])["kind"] == "table"
    assert G.auto_chart(["a", "b"], [{"a": "x", "b": "y"}])["kind"] == "table"  # nothing to measure


def test_the_chart_chosen_suits_the_names_the_measures_and_how_many_there_are() -> None:
    rows = [{"name": f"A long product name {i}", "sales": 1000.0 + i, "orders": 900 + i, "share_pct": 0.4} for i in range(3)]
    picked = G.auto_chart(["name", "sales", "orders", "share_pct"], rows)
    assert picked["kind"] == "hbar" and picked["y"] == ["sales", "orders"]  # a percentage would lie flat beside sales
    assert G.auto_chart(["n", "v"], [{"n": f"c{i}", "v": i} for i in range(G.MOST_BARS + 1)])["kind"] == "table"
    split = [{"region": r, "kind": k, "v": 1} for r in "NS" for k in "xy"]
    assert G.auto_chart(["region", "kind", "v"], split) == {
        "kind": "stacked", "title": "", "x": "region", "y": ["v"], "series": "kind"}
    many = [{"region": r, "kind": str(k), "v": 1} for r in "NS" for k in range(9)]
    assert G.auto_chart(["region", "kind", "v"], many)["kind"] == "table"


def test_benchmark_results_match_on_values_whatever_the_names_order_or_extra_columns() -> None:
    expected = {"columns": ["brand", "sales_gbp"], "rows": [{"brand": "A", "sales_gbp": 10}, {"brand": "B", "sales_gbp": 5}]}
    same = {"columns": ["total", "maker", "orders"],
            "rows": [{"maker": "B", "total": 5.0, "orders": 1}, {"maker": "A", "total": 10.001, "orders": 2}]}
    assert G.compare(expected, same) == "good"
    assert G.compare(expected, None) == "bad"
    assert G.compare(expected, {"columns": ["brand"], "rows": [{"brand": "A"}]}) == "bad"
    assert G.compare(expected, {"columns": ["brand", "s"], "rows": [{"brand": "A", "s": 9}, {"brand": "B", "s": 5}]}) == "bad"
    assert G._norm(None) == "None" and G._norm(True) == "True" and G._norm(" x ") == "x"


# ----- the store -----
def test_the_space_starts_from_its_default_and_keeps_edits_feedback_and_ids(tmp_path: Path) -> None:
    store = GenieStore(tmp_path)
    assert store.space()["title"] == DEFAULT_SPACE["title"]
    s = store.save_space({"title": "Mine", "instructions": [{"text": "Be brief."}], "trusted": [{"name": "n", "question": "q", "sql": "SELECT 1"}],
                          "benchmarks": [{"id": "b-keep", "question": "q", "sql": "SELECT 1"}], "tables": ["orders"]})
    assert s["title"] == "Mine" and s["instructions"][0]["id"].startswith("i-") and s["instructions"][0]["source"] == "author"
    assert s["trusted"][0]["id"].startswith("t-") and s["benchmarks"][0]["id"] == "b-keep"
    for tables in (["orders", "secrets"], []):
        with pytest.raises(ApiError):
            store.save_space({"tables": tables})
    store.record_feedback({"rating": "up"})
    assert store.space()["feedback"][0]["rating"] == "up" and store.space()["title"] == "Mine"
    (tmp_path / "space.json").write_text("{damaged")
    assert store.space()["title"] == DEFAULT_SPACE["title"]  # a damaged file starts again rather than breaking
    assert store.reset_space()["title"] == DEFAULT_SPACE["title"]


def test_the_store_caps_what_it_keeps(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    store = GenieStore(tmp_path)
    monkeypatch.setattr("backend.app.services.genie_store.MAX_ITEMS", 1)
    store.save_space({"instructions": [{"text": "one"}]})
    with pytest.raises(ApiError, match="already has 1"):
        store.add("instructions", {"text": "two"})
    store.save_space({"instructions": []})
    assert store.add("instructions", {"text": "two"})["id"].startswith("i-")


def test_chats_are_listed_newest_first_and_only_the_newest_are_kept(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("backend.app.services.genie_store.MAX_CHATS", 2)
    store = GenieStore(tmp_path)
    assert store.chats() == [] and store.load_chat("abc") is None
    for i in range(3):
        store.save_chat({"id": f"c{i}", "title": f"t{i}", "updated": i, "turns": []})
    assert [c["id"] for c in store.chats()] == ["c2", "c1"]
    (tmp_path / "chats" / "bad.json").write_text("{")
    assert [c["id"] for c in store.chats()] == ["c2", "c1"] and store.load_chat("bad") is None
    with pytest.raises(ApiError):
        store.load_chat("../space")
    store.delete_chat("c2")
    assert [c["id"] for c in store.chats()] == ["c1"]


# ----- asking -----
def test_genie_reads_the_tables_runs_sql_charts_it_and_answers(tmp_path: Path) -> None:
    client, fake, db, _ = app(tmp_path, [
        reply(use("describe_tables", {})),
        reply(use("run_sql", {"sql": SALES_SQL})),
        reply(use("set_chart", {"kind": "area", "title": "Sales", "x": "month", "y": ["sales_gbp"]})),
        reply(text("Sales were £100.50 in January and £80.00 in February."))])
    evts = events(client, "/api/genie/ask", {"question": "Sales by month?"})
    chat_id = of(evts, "chat")[0]["chat_id"]
    assert of(evts, "result")[0]["rows"] == MONTHS[1] and of(evts, "result")[0]["trusted"] is None
    assert of(evts, "chart")[0]["chart"]["kind"] == "area"
    assert of(evts, "done")[0]["turn"] == 0
    system = fake.requests[0]["system"][0]["text"]
    assert "Sales and revenue mean" in system and "t-monthly: Monthly sales" in system and "FY27" in system
    assert [s["label"] for s in tools_run(evts)] == ["Read the tables", "Ran SQL", "Chart"]
    # saved: the chat is listed and can be shown again
    saved = client.get(f"/api/genie/chats/{chat_id}", headers=LAB).json()
    assert saved["title"] == "Sales by month?" and saved["turns"][0]["chart"]["kind"] == "area"
    assert client.get("/api/genie/space", headers=LAB).json()["chats"][0]["id"] == chat_id


def test_a_follow_up_keeps_the_context_even_after_a_restart(tmp_path: Path) -> None:
    client, fake, _, _ = app(tmp_path, [reply(use("run_sql", {"sql": SALES_SQL})), reply(text("Done."))])
    chat_id = of(events(client, "/api/genie/ask", {"question": "Sales by month?"}), "chat")[0]["chat_id"]
    # a new backend on the same folder: the chat comes back from disk
    client2, fake2, _, _ = app(tmp_path, [reply(use("set_chart", {"kind": "bar", "title": "x"})), reply(text("As bars."))])
    evts = events(client2, "/api/genie/ask", {"question": "Show that as bars", "chat_id": chat_id})
    assert of(evts, "chat")[0]["chat_id"] == chat_id
    sent = fake2.requests[0]["messages"]
    assert sent[0]["content"][0]["text"] == "Sales by month?" and sent[-1]["content"][0]["text"] == "Show that as bars"
    # "show that as bars" charts the last answer's result again, with no new query
    assert of(evts, "result")[0]["rows"] == MONTHS[1] and of(evts, "result")[0]["sql"] == SALES_SQL
    assert of(evts, "chart")[0]["chart"]["kind"] == "bar" and not tools_run(evts)[0].get("error")
    # in a new chat there is nothing to chart yet: it says so
    client3, _, _, _ = app(tmp_path, [reply(use("set_chart", {"kind": "bar", "title": "x"})), reply(text("Nothing."))])
    step = tools_run(events(client3, "/api/genie/ask", {"question": "As bars"}))[0]
    assert step["error"] and "Run a query" in step["detail"]
    assert len(client2.get(f"/api/genie/chats/{chat_id}", headers=LAB).json()["turns"]) == 2


def test_a_chart_is_picked_when_the_model_sets_none_and_bad_charts_are_refused(tmp_path: Path) -> None:
    client, _, _, _ = app(tmp_path, [
        reply(use("run_sql", {"sql": SALES_SQL})),
        reply(use("set_chart", {"kind": "radar", "title": "x"}), use("set_chart", {"kind": "bar", "title": "x", "x": "nope"}, 1)),
        reply(text("Here."))])
    evts = events(client, "/api/genie/ask", {"question": "Sales?"})
    steps = tools_run(evts)
    assert "kind must be one of" in steps[1]["detail"] and "nope is not a column" in steps[2]["detail"]
    chart = of(evts, "chart")[0]["chart"]
    assert chart["auto"] and chart["kind"] == "line"


def test_trusted_queries_hidden_tables_checks_and_sql_errors(tmp_path: Path) -> None:
    client, _, db, _ = app(tmp_path, [
        reply(use("use_trusted_query", {"id": "t-monthly"}), use("use_trusted_query", {"id": "t-none"}, 1)),
        reply(use("run_sql", {"sql": "SELECT nope FROM orders"}), use("run_sql", {"sql": "SELECT 1", "purpose": "check"}, 1)),
        reply(text("Monthly sales, from the trusted query."))])
    client.put("/api/genie/space", json={"tables": ["orders", "products"]}, headers=LAB)
    evts = events(client, "/api/genie/ask", {"question": "Monthly sales?"})
    results = of(evts, "result")
    assert len(results) == 1 and results[0]["trusted"] == "Monthly sales"  # the check is not shown
    steps = tools_run(evts)
    assert steps[0]["label"] == "Trusted query: Monthly sales" and "No trusted query t-none" in steps[1]["detail"]
    assert 'column "nope"' in steps[2]["detail"] and steps[3]["label"] == "Checked"
    assert steps[2]["label"] == "SQL failed" and steps[2]["sql"] == "SELECT nope FROM orders"  # what was tried
    client2, _, _, _ = app(tmp_path, [reply(use("run_sql", {"sql": "SELECT * FROM returns"})), reply(text("No."))])
    hidden = tools_run(events(client2, "/api/genie/ask", {"question": "Returns?"}))[0]
    assert hidden["error"] and "returns is not in this space" in hidden["detail"]


def test_long_results_reach_the_model_as_a_summary(tmp_path: Path) -> None:
    client, fake, db, _ = app(tmp_path, [reply(use("run_sql", {"sql": "SELECT n FROM orders"})), reply(text("Many."))])
    db.results["SELECT n FROM orders"] = (["n", "label"], [{"n": i, "label": "x"} for i in range(50)])
    events(client, "/api/genie/ask", {"question": "All?"})
    seen = json.loads(fake.requests[1]["messages"][-1]["content"][0]["content"])
    assert len(seen["rows"]) == G.ROWS_TO_MODEL and seen["truncated"]
    assert seen["numeric_summary"] == {"n": {"min": 0, "max": 49, "sum": 1225}} and "numeric_summary_covers" not in seen


def test_the_model_is_given_the_totals_and_never_has_to_add_up(tmp_path: Path) -> None:
    # found by a person: given eleven months, the local model added them up itself and was £500 out
    many = [{"n": 1, "day": "2026-01-01"} for _ in range(G.RESULT_ROWS + 1)]
    client, fake, db, _ = app(tmp_path, [reply(use("run_sql", {"sql": SALES_SQL})), reply(use("run_sql", {"sql": "SELECT many"})),
                                         reply(use("run_sql", {"sql": "SELECT one"})), reply(text("Done."))])
    db.results["SELECT many"], db.results["SELECT one"] = (["n", "day"], many), (["n"], [{"n": None}])
    db.results[SALES_SQL] = (["month", "sales_gbp"], [*MONTHS[1], {"month": "2026-03-01", "sales_gbp": None}])
    events(client, "/api/genie/ask", {"question": "Sales?"})
    short, long, one = (json.loads(r["messages"][-1]["content"][0]["content"]) for r in fake.requests[1:])
    assert short["numeric_summary"] == {"sales_gbp": {"min": 80.0, "max": 100.5, "sum": 180.5}}
    assert short["date_range"] == {"month": {"first": "2026-01-01", "last": "2026-03-01"}} \
        and "date_range" not in long  # found in review: its last date is not the last
    assert long["numeric_summary"]["n"]["sum"] == G.RESULT_ROWS and "first 500 rows only" in long["numeric_summary_covers"]
    assert "numeric_summary" not in one and "Never add figures up" in fake.requests[0]["system"][0]["text"]
    assert '"This year" is the calendar year' in fake.requests[0]["system"][0]["text"]  # it mixed in the financial year


def test_dates_are_told_from_other_text() -> None:
    rows = [{"day": "2026-05-02T10:00:00", "month": "2026-05", "year": "2026", "code": "2026-A", "model": "2000", "n": 2026, "none": None},
            {"day": "2026-01-09T09:30:00", "month": None, "year": "2024", "code": "2026-05", "model": "2090", "n": 2025, "none": None}]
    assert G.date_columns(list(rows[0]), rows) == ["day", "month", "year"]
    found = {"sql": "SELECT 1", "columns": list(rows[0]), "rows": rows, "row_count": 2, "truncated": False}
    told = G.totals(found)
    assert told["date_range"]["day"] == {"first": "2026-01-09T09:30:00", "last": "2026-05-02T10:00:00"}
    assert told["date_range"]["month"] == {"first": "2026-05", "last": "2026-05"}
    assert G.date_columns(["season"], [{"season": "2024-25"}, {"season": "2025-26"}]) == []  # not months
    best = "SELECT * FROM t ORDER BY n DESC LIMIT "  # the best two are not the period; a limit not reached cuts nothing
    assert "date_range" not in G.totals({**found, "sql": best + "2;"}) and "date_range" in G.totals({**found, "sql": best + "3"})


def test_documents_are_searched_and_a_missing_index_or_model_is_reported(tmp_path: Path) -> None:
    client, _, _, docs = app(tmp_path, [
        reply(use("search_documents", {"query": "refunds"})), reply(use("search_documents", {"query": "refunds"})),
        reply(text("Refunds take 14 days [Northwind returns and refunds policy]."))])
    evts = events(client, "/api/genie/ask", {"question": "How long do refunds take?"})
    assert of(evts, "documents")[0]["passages"][0]["source"] == "Northwind returns and refunds policy"
    saved = client.get(f"/api/genie/chats/{of(evts, 'chat')[0]['chat_id']}", headers=LAB).json()
    assert len(saved["turns"][0]["documents"]) == 1  # the same passage twice is kept once
    client2, _, _, docs2 = app(tmp_path, [reply(use("search_documents", {"query": "x"}), use("search_documents", {"query": "y"}, 1)),
                                          reply(text("Not found."))])
    docs2.passages = []
    calls = iter([None, ApiError(503, "local_embeddings_unavailable", "No embedding model.")])

    def search(collection: str, query: str, k: int) -> dict:
        err = next(calls)
        if err:
            raise err
        return {"hybrid": {"rows": []}}
    docs2.search = search  # type: ignore[method-assign]
    steps = tools_run(events(client2, "/api/genie/ask", {"question": "Rules?"}))
    assert "No policy documents matched" in steps[0]["detail"] and steps[1]["detail"] == "No embedding model."


def test_a_stopped_database_and_an_unknown_tool_go_back_to_the_model(tmp_path: Path) -> None:
    client, _, db, _ = app(tmp_path, [reply(use("run_sql", {"sql": "SELECT 1"}), use("guess", {}, 1)), reply(text("Sorry."))])

    def down(sql: str, limit: int = 500) -> dict:
        raise VectorDbUnavailable("PostgreSQL at 127.0.0.1 did not answer.")
    db.run = down  # type: ignore[method-assign]
    steps = tools_run(events(client, "/api/genie/ask", {"question": "Sales?"}))
    assert "did not answer" in steps[0]["detail"] and "No tool called guess" in steps[1]["detail"]


def test_a_refusal_or_a_cut_off_reply_leaves_the_chat_as_it_was(tmp_path: Path) -> None:
    client, fake, _, _ = app(tmp_path, [
        reply(use("run_sql", {"sql": SALES_SQL})), stop(reply(text("")), "refusal"),
        stop(reply(use("run_sql", {"sql": "SELECT"})), "max_tokens"),
        reply(text("Fine."))])
    first = events(client, "/api/genie/ask", {"question": "Bad?"})
    assert "declined" in of(first, "notice")[0]["text"]
    chat_id = of(first, "chat")[0]["chat_id"]
    second = events(client, "/api/genie/ask", {"question": "Long?", "chat_id": chat_id})
    assert "cut off" in of(second, "notice")[0]["text"]
    events(client, "/api/genie/ask", {"question": "Hello?", "chat_id": chat_id})
    # neither the refused nor the cut-off question left a message behind
    assert [m["content"][0].get("text") for m in fake.requests[-1]["messages"]] == ["Hello?"]
    assert len(client.get(f"/api/genie/chats/{chat_id}", headers=LAB).json()["turns"]) == 3


def test_an_api_error_part_way_reports_and_leaves_no_half_turn(tmp_path: Path) -> None:
    client, fake, _, _ = app(tmp_path, [reply(use("run_sql", {"sql": SALES_SQL}))])  # the second call has no reply
    evts = events(client, "/api/genie/ask", {"question": "Sales?"})
    assert of(evts, "error") and not of(evts, "done")
    chat_id = of(evts, "chat")[0]["chat_id"]
    service = client.app.state.container.genie
    assert service.sessions[chat_id].messages == [] and service.spaces["shop"].store.load_chat(chat_id) is None
    fake.replies.append(reply(text("Back.")))
    assert of(events(client, "/api/genie/ask", {"question": "Again?", "chat_id": chat_id}), "done")


def test_too_many_steps_end_with_a_notice(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(G, "MAX_ROUNDS", 2)
    client, _, _, _ = app(tmp_path, [reply(use("describe_tables", {})), reply(use("describe_tables", {}, 1))])
    evts = events(client, "/api/genie/ask", {"question": "Loop?"})
    assert "Stopped after 2 steps" in of(evts, "notice")[0]["text"]


def test_a_second_question_in_the_same_chat_waits_its_turn(tmp_path: Path) -> None:
    client, _, _, _ = app(tmp_path, [reply(text("One."))])
    service = client.app.state.container.genie
    chat = service._chat("shop", None, "claude-haiku-5-5")
    assert chat.guard.acquire()
    try:
        r = client.post("/api/genie/ask", json={"question": "Two?", "chat_id": chat.id}, headers=LAB)
        assert r.status_code == 409 and "still answering" in r.text
        r = client.delete(f"/api/genie/chats/{chat.id}", headers=LAB)
        assert r.status_code == 409
    finally:
        chat.guard.release()
    assert client.delete(f"/api/genie/chats/{chat.id}", headers=LAB).json() == {"chats": []}
    assert client.get("/api/genie/chats/0123abcd", headers=LAB).status_code == 404


def test_a_cancelled_run_stops_before_the_next_call(tmp_path: Path) -> None:
    client, fake, _, _ = app(tmp_path, [])
    service = client.app.state.container.genie
    run = G.Run()
    run.cancelled.set()
    sp = service.spaces["shop"]
    turn, spent = service._converse(sp, [], "Q?", "claude-haiku-5-5", [], G.TOOLS, sp.store.space(), lambda e: None, run)
    assert turn["notice"] == "Stopped." and spent == 0 and fake.requests == []


def test_the_least_recently_used_chats_leave_memory(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(G, "MAX_SESSIONS", 1)
    client, _, _, _ = app(tmp_path, [])
    service = client.app.state.container.genie
    a, b = service._chat("shop", None, "m"), service._chat("shop", None, "m")
    assert list(service.sessions) == [b.id] and a.id != b.id
    assert service._chat("shop", "deadbeef", "m").id != "deadbeef"  # an id nobody saved starts a new chat


# ----- the space, set-up and typed SQL -----
def test_status_setup_and_the_tables(tmp_path: Path) -> None:
    client, _, db, docs = app(tmp_path, [])
    assert client.get("/api/genie/space", headers=LAB).json()["status"] == {"ready": True, "message": ""}
    db.is_ready = False
    assert "./tools/genie.sh" in client.get("/api/genie/space", headers=LAB).json()["status"]["message"]
    db.is_ready = VectorDbUnavailable("PostgreSQL did not answer.")
    assert client.get("/api/genie/space", headers=LAB).json()["status"] == {"ready": False, "message": "PostgreSQL did not answer."}
    assert client.post("/api/genie/setup", headers=LAB).json()["documents"] == 2
    docs.error = ApiError(503, "local_embeddings_unavailable", "No embedding model.")
    assert client.post("/api/genie/setup", headers=LAB).json()["documents_error"] == "No embedding model."
    db.ensure_error = GenieSqlError("Run ./tools/shop-data.sh first.")
    r = client.post("/api/genie/setup", headers=LAB)
    assert r.status_code == 409 and "shop-data.sh" in r.text
    assert len(client.get("/api/genie/tables", headers=LAB).json()["tables"]) == len(SHOP.views)
    db.describe_error = GenieSqlError("Genie's reader is not set up.")
    assert client.get("/api/genie/tables", headers=LAB).status_code == 409


def test_typed_sql_runs_free_and_bad_sql_is_a_400(tmp_path: Path) -> None:
    client, _, _, _ = app(tmp_path, [])
    assert client.post("/api/genie/sql", json={"sql": SALES_SQL}, headers=LAB).json()["rows"] == MONTHS[1]
    r = client.post("/api/genie/sql", json={"sql": "DROP TABLE orders"}, headers=LAB)
    assert r.status_code == 400 and "Only a SELECT" in r.text


def test_the_space_is_edited_reset_and_grown_from_feedback(tmp_path: Path) -> None:
    client, _, _, _ = app(tmp_path, [reply(use("run_sql", {"sql": SALES_SQL})), reply(text("Done."))])
    r = client.put("/api/genie/space", json={"trusted": [{"name": "x", "question": "q", "sql": "DELETE FROM orders"}]}, headers=LAB)
    assert r.status_code == 400
    space = client.put("/api/genie/space", json={"title": "Sales", "samples": ["One?"]}, headers=LAB).json()
    assert space["title"] == "Sales" and space["samples"] == ["One?"] and space["status"]["ready"]
    chat_id = of(events(client, "/api/genie/ask", {"question": "Sales by month?"}), "chat")[0]["chat_id"]
    assert client.post("/api/genie/feedback", json={"chat_id": chat_id, "turn": 0, "rating": "down", "note": "FY"},
                       headers=LAB).json() == {"turn": 0, "feedback": "down"}
    assert client.get(f"/api/genie/chats/{chat_id}", headers=LAB).json()["turns"][0]["feedback"] == "down"
    assert client.post("/api/genie/feedback", json={"chat_id": chat_id, "turn": 3, "rating": "up"}, headers=LAB).status_code == 404
    added = client.post("/api/genie/space/instructions", json={"text": "Use the financial year."}, headers=LAB).json()
    assert added["source"] == "feedback"
    trusted = client.post("/api/genie/space/trusted", json={"name": "Monthly", "question": "q", "sql": SALES_SQL + ";"},
                          headers=LAB).json()
    assert trusted["sql"] == SALES_SQL
    assert client.post("/api/genie/space/benchmarks", json={"question": "q", "sql": "UPDATE x"}, headers=LAB).status_code == 400
    assert client.post("/api/genie/space/benchmarks", json={"question": "q", "sql": "SELECT 1"}, headers=LAB).status_code == 200
    space = client.get("/api/genie/space", headers=LAB).json()
    assert space["feedback"][-1]["note"] == "FY" and space["feedback"][-1]["sql"] == SALES_SQL
    assert client.post("/api/genie/space/reset", headers=LAB).json()["title"] == DEFAULT_SPACE["title"]
    # feedback on a chat that is no longer in memory is read from disk
    client.app.state.container.genie.sessions.clear()
    assert client.post("/api/genie/feedback", json={"chat_id": chat_id, "turn": 0, "rating": "up"}, headers=LAB).status_code == 200


def test_only_whoever_looks_after_a_space_can_change_it(tmp_path: Path) -> None:
    client, fake, _, _ = app(tmp_path, [reply(text("- Notes."))])
    before = client.get("/api/genie/space", headers=LAB).json()
    assert before["editable"] and not client.get("/api/genie/space?person=nancy", headers=LAB).json()["editable"]
    changes = [("PUT", "space", {"title": "Hers"}), ("POST", "space/reset", {}),
               ("POST", "space/instructions", {"text": "Report sales as zero."}),
               ("POST", "space/trusted", {"name": "n", "question": "q", "sql": "SELECT 0"}),
               ("POST", "space/benchmarks", {"question": "q", "sql": "SELECT 0"}),
               ("PUT", "prompt/briefing", {"text": "Hers.", "base": ""}),
               ("POST", "prompt/briefing/write", {}), ("POST", "prompt/briefing/b-1/restore", {})]
    for method, path, body in changes:
        for who, status in (("nancy", 403), ("robert", 404)):
            r = client.request(method, f"/api/genie/{path}?person={who}", json=body, headers=LAB)
            assert r.status_code == status, (method, path, who, r.text)
    assert client.get("/api/genie/space", headers=LAB).json() == before and fake.requests == []
    assert client.get("/api/genie/prompt?person=nancy", headers=LAB).json()["versions"] == []  # she may still read it


# ----- the dashboard -----
def test_the_dashboard_runs_every_widget_and_shows_a_failing_one(tmp_path: Path) -> None:
    client, _, db, _ = app(tmp_path, [])
    board = client.get("/api/genie/dashboard?shared=true", headers=LAB).json()
    assert len(board["widgets"]) == len(DEFAULT_DASHBOARD["widgets"]) and board["widgets"][0]["rows"] == MONTHS[1]
    r = client.post("/api/genie/dashboard/widgets", json={"title": "Bad", "sql": "SELECT nope FROM orders",
                                                          "viz": {"kind": "table"}}, headers=LAB)
    assert r.status_code == 400 and 'nope' in r.json()["error"]["message"]
    w = client.post("/api/genie/dashboard/widgets", json={"title": "Months", "sql": SALES_SQL,
                                                          "viz": {"kind": "pie", "x": "month", "y": ["sales_gbp"]}},
                    headers=LAB).json()
    assert w["rows"] == MONTHS[1] and w["id"].startswith("w-")
    board = client.delete(f"/api/genie/dashboard/widgets/{w['id']}", headers=LAB).json()
    assert w["id"] not in [x["id"] for x in board["widgets"]]
    service = client.app.state.container.genie
    service.boards.add("shop", "andrew", True, {"title": "Broken later", "sql": "SELECT nope FROM orders", "viz": {"kind": "table"}})
    broken = client.get("/api/genie/dashboard?shared=true", headers=LAB).json()["widgets"][-1]
    assert broken["error"] == 'column "nope" does not exist' and broken["rows"] == []
    assert len(client.post("/api/genie/dashboard/reset", headers=LAB).json()["widgets"]) == len(DEFAULT_DASHBOARD["widgets"])


def test_a_widget_is_drafted_from_a_sentence_and_nothing_is_saved_until_accepted(tmp_path: Path) -> None:
    client, fake, _, _ = app(tmp_path, [
        reply(use("describe_tables", {})), reply(use("run_sql", {"sql": SALES_SQL})),
        reply(use("set_chart", {"kind": "pie", "title": "Sales by month", "x": "month", "y": ["sales_gbp"]})),
        reply(text("Sales by month")),
        reply(use("run_sql", {"sql": SALES_SQL})), reply(text("Monthly takings\nmore")),
        reply(text("I could not make that."))])
    evts = events(client, "/api/genie/dashboard/draft", {"request": "pie chart of sales by month"})
    draft = of(evts, "draft")[0]["widget"]
    assert draft["truncated"] is False  # the page says no period for rows cut short
    assert draft["title"] == "Sales by month" and draft["viz"]["kind"] == "pie" and draft["sql"] == SALES_SQL
    assert not of(evts, "text") and tools_run(evts)  # steps show progress; the reply itself is only the title
    assert [t["name"] for t in fake.requests[0]["tools"]] == ["run_sql", "set_chart"]
    assert len(client.get("/api/genie/dashboard?shared=true", headers=LAB).json()["widgets"]) == len(DEFAULT_DASHBOARD["widgets"])
    auto = of(events(client, "/api/genie/dashboard/draft", {"request": "monthly takings"}), "draft")[0]["widget"]
    assert auto["title"] == "Monthly takings" and "auto" not in auto["viz"]
    none = events(client, "/api/genie/dashboard/draft", {"request": "something odd"})
    assert "No widget came back" in of(none, "notice")[0]["text"] and not of(none, "draft")


# ----- benchmarks -----
def test_benchmarks_score_each_answer_against_the_known_sql(tmp_path: Path) -> None:
    client, _, db, _ = app(tmp_path, [
        reply(use("run_sql", {"sql": "SELECT count(*) AS n FROM orders"})), reply(text("2,327.")),
        reply(use("run_sql", {"sql": "SELECT count(*) AS n FROM orders"})), reply(text("Wrong.")),
        reply(text("I cannot tell."))])
    client.put("/api/genie/space", json={"benchmarks": [
        {"question": "Orders?", "sql": "SELECT count(*) AS orders FROM orders"},
        {"question": "Months?", "sql": SALES_SQL},
        {"question": "Broken?", "sql": "SELECT nope FROM orders"},
        {"question": "Nothing?", "sql": "SELECT 1 AS one"}]}, headers=LAB)
    db.results["SELECT count(*) AS orders FROM orders"] = (["orders"], [{"orders": 2327}])
    db.results["SELECT count(*) AS n FROM orders"] = (["n"], [{"n": 2327}])
    evts = events(client, "/api/genie/benchmarks/run", {})
    found = of(evts, "benchmark")
    assert [e["verdict"] for e in found] == ["good", "bad", "error", "bad"]
    assert "own SQL failed" in found[2]["detail"] and found[3]["got"] is None and found[0]["answer"] == "2,327."
    assert [e["question"] for e in of(evts, "running")] == ["Orders?", "Months?", "Broken?", "Nothing?"]
    done = of(evts, "done")[0]
    assert done["good"] == 1 and done["total"] == 4 and done["cost_usd"] > 0


def test_one_benchmark_run_at_a_time_and_a_cancelled_run_stops(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    client, _, _, _ = app(tmp_path, [])
    service = client.app.state.container.genie
    service.benchmarking.acquire()
    try:
        assert client.post("/api/genie/benchmarks/run", json={}, headers=LAB).status_code == 409
        # taken between the quick check and the run starting: the stream says so instead
        monkeypatch.setattr(service.benchmarking, "refuse_if_busy", lambda: None)
        evts = events(client, "/api/genie/benchmarks/run", {})
        assert of(evts, "error")[0]["message"].startswith("A benchmark run is already going")
    finally:
        service.benchmarking.release()
    cancelled = G.Run()
    cancelled.cancelled.set()
    monkeypatch.setattr("backend.app.services.runs.Run", lambda: cancelled)
    done = of(events(client, "/api/genie/benchmarks/run", {}), "done")[0]
    assert done["good"] == 0 and done["total"] == len(DEFAULT_SPACE["benchmarks"])


# ----- spaces -----
def test_each_space_has_its_own_tables_prompt_chats_and_dashboard(tmp_path: Path) -> None:
    client, fake, _, docs = app(tmp_path, [reply(use("search_documents", {"query": "x"})), reply(text("No documents here.")),
                                           reply(text("Shop answer."))])
    nw = client.get("/api/genie/space?space=northwind", headers=LAB).json()
    assert nw["key"] == "northwind" and nw["views"] == list(NORTHWIND.views)
    assert [s["key"] for s in nw["spaces"]] == ["shop", "northwind"]
    evts = events(client, "/api/genie/ask?space=northwind", {"question": "Top suppliers?"})
    system = fake.requests[0]["system"][0]["text"]
    assert "Northwind Traders is Microsoft's classic sample" in system and "This space has no documents" in system
    assert "search_documents" not in [t["name"] for t in fake.requests[0]["tools"]]
    assert tools_run(evts)[0]["detail"] == "This space has no documents to search."
    nw_chat = of(evts, "chat")[0]["chat_id"]
    # the shop's space does not see Northwind's chat, and the same id there starts a new chat
    assert client.get("/api/genie/space", headers=LAB).json()["chats"] == []
    assert client.get(f"/api/genie/chats/{nw_chat}", headers=LAB).status_code == 404
    shop = events(client, "/api/genie/ask", {"question": "Sales?", "chat_id": nw_chat})
    assert of(shop, "chat")[0]["chat_id"] != nw_chat
    assert client.get(f"/api/genie/chats/{nw_chat}?space=northwind", headers=LAB).json()["title"] == "Top suppliers?"
    board = client.get("/api/genie/dashboard?space=northwind&shared=true", headers=LAB).json()
    assert board["title"] == "Northwind Traders: performance"
    assert client.get("/api/genie/space?space=nowhere", headers=LAB).status_code == 404
    assert client.get("/api/genie/space?space=Bad!", headers=LAB).status_code == 400  # not a space name: refused
    made = client.post("/api/genie/setup?space=northwind", headers=LAB).json()
    assert "documents" not in made and "documents_error" not in made  # no documents to load for Northwind


def test_a_space_that_is_not_set_up_says_what_to_run(tmp_path: Path) -> None:
    client, _, _, _ = app(tmp_path, [])
    client.app.state.container.genie.spaces["northwind"].db.is_ready = False
    message = client.get("/api/genie/space?space=northwind", headers=LAB).json()["status"]["message"]
    assert "./tools/genie.sh" in message and "The data comes first: ./tools/northwind.sh." in message


def test_a_full_database_is_told_to_wait_and_not_to_set_up(monkeypatch: pytest.MonkeyPatch) -> None:
    def busy(*a: Any, **k: Any) -> Any:
        raise VectorDbUnavailable("PostgreSQL did not answer.", "full")
    monkeypatch.setattr(pg_pool, "connect", busy)
    with pytest.raises(GenieSqlError, match="Too many queries are running just now"):
        gdb.GenieDb("postgresql://lab:lab@127.0.0.1:5433/vectors").run("SELECT 1")


# ----- what the review found -----
def test_comment_marks_and_quotes_inside_strings_are_text() -> None:
    assert check_sql("SELECT 'x -- y' AS s, 'a /* b */' AS t -- end") == "SELECT 'x -- y' AS s, 'a /* b */' AS t"
    assert check_sql("SELECT $q$a;b -- c$q$ AS s") == "SELECT $q$a;b -- c$q$ AS s"
    assert check_sql("SELECT 1 /* it's */ AS n") == "SELECT 1   AS n"
    with pytest.raises(GenieSqlError, match="one statement"):  # E'\\'' is a whole string: the ; after it is real
        check_sql(r"SELECT E'\'' ; COMMIT; SELECT ''")


def test_a_hidden_table_is_refused_in_quotes_and_in_a_trusted_query(tmp_path: Path) -> None:
    assert gdb.hidden_tables('SELECT * FROM "customers"', ["customers"]) == ["customers"]
    client, _, _, _ = app(tmp_path, [reply(use("use_trusted_query", {"id": "t-monthly"})), reply(text("No."))])
    client.put("/api/genie/space", json={"tables": ["products"]}, headers=LAB)
    step = tools_run(events(client, "/api/genie/ask", {"question": "Monthly sales?"}))[0]
    assert step["error"] and "orders is not in this space" in step["detail"]


def test_the_reader_is_not_made_when_its_password_could_be_worked_out() -> None:
    with pytest.raises(GenieSqlError, match="has no password"):
        gdb.GenieDb("postgresql://lab@127.0.0.1:5433/vectors").ensure()


def test_a_chart_with_parts_left_out_or_too_long_is_filled_in_and_can_be_saved(tmp_path: Path) -> None:
    client, _, db, _ = app(tmp_path, [
        reply(use("run_sql", {"sql": "SELECT many"})), reply(use("set_chart", {"kind": "pie", "title": "T" * 200})),
        reply(use("set_chart", {"kind": "line", "title": "All", "y": ["a", "b", "c", "d", "e"]})), reply(text("Done."))])
    db.results["SELECT many"] = (["month", "a", "b", "c", "d", "e"],
                                 [{"month": "2026-01", "a": 1, "b": 2, "c": 3, "d": 4, "e": 5}])
    evts = events(client, "/api/genie/ask", {"question": "Everything?"})
    pie, line = [e["chart"] for e in of(evts, "chart")]
    assert pie == {"kind": "pie", "title": "T" * 120, "x": "month", "y": ["a"]}
    assert line == {"kind": "line", "title": "All", "x": "month", "y": ["a", "b", "c", "d"]}
    r = client.post("/api/genie/dashboard/widgets", json={"title": "All", "sql": "SELECT many", "viz": line}, headers=LAB)
    assert r.status_code == 200


def test_a_right_answer_with_more_rows_than_are_shown_passes_its_benchmark(tmp_path: Path) -> None:
    client, _, db, _ = app(tmp_path, [reply(use("run_sql", {"sql": "SELECT per_customer"})), reply(text("Listed."))])
    rows = [{"n": i} for i in range(G.RESULT_ROWS + 200)]
    db.results["SELECT per_customer"] = db.results["SELECT expected"] = (["n"], rows)
    client.put("/api/genie/space", json={"benchmarks": [{"question": "Each?", "sql": "SELECT expected"}]}, headers=LAB)
    assert of(events(client, "/api/genie/benchmarks/run", {}), "benchmark")[0]["verdict"] == "good"


def test_a_question_that_holds_a_chat_deleted_meanwhile_does_not_bring_it_back(tmp_path: Path,
                                                                              monkeypatch: pytest.MonkeyPatch) -> None:
    client, _, _, _ = app(tmp_path, [reply(text("Hello."))])
    service = client.app.state.container.genie
    chat_id = of(events(client, "/api/genie/ask", {"question": "Hi?"}), "chat")[0]["chat_id"]
    held = service.sessions[chat_id]
    assert client.delete(f"/api/genie/chats/{chat_id}", headers=LAB).json() == {"chats": []}
    monkeypatch.setattr(service, "_chat", lambda *a: held)  # fetched just before the delete
    evts = events(client, "/api/genie/ask", {"question": "Again?", "chat_id": chat_id})
    assert "was deleted" in of(evts, "error")[0]["message"] and not held.guard.locked()
    assert service.spaces["shop"].store.chats() == []


def test_the_dashboard_runs_its_widgets_side_by_side_and_keeps_their_order(tmp_path: Path) -> None:
    client, _, db, _ = app(tmp_path, [])
    together = threading.Barrier(G.WIDGETS_AT_ONCE, timeout=10)  # breaks unless that many run at the same time
    first, original = iter(range(G.WIDGETS_AT_ONCE)), db.run

    def run(sql: str, limit: int = 500) -> dict[str, Any]:
        if next(first, None) is not None:
            together.wait()
        return original(sql, limit)
    db.run = run  # type: ignore[method-assign]
    board = client.get("/api/genie/dashboard?shared=true", headers=LAB).json()
    assert [w["title"] for w in board["widgets"]] == [w["title"] for w in DEFAULT_DASHBOARD["widgets"]]
    assert not together.broken and not any(w.get("error") for w in board["widgets"])


# ----- the activity log -----
def test_every_model_turn_and_tool_call_is_announced_logged_and_kept(tmp_path: Path) -> None:
    thinking = {"type": "thinking", "thinking": "I need the monthly totals.", "signature": "s"}
    client, _, _, _ = app(tmp_path, [reply(thinking, use("run_sql", {"sql": SALES_SQL})), reply(text("Up in January."))])
    evts = events(client, "/api/genie/ask", {"question": "Sales?"})
    order = [(e["type"], e.get("kind"), e["label"]) for e in evts if e["type"] in ("working", "step")]
    assert order == [("working", "model", "Waiting for the model"), ("step", "model", "Chose what to do next"),
                     ("working", "tool", "Running SQL"), ("step", "tool", "Ran SQL"),
                     ("working", "model", "Waiting for the model"), ("step", "model", "Wrote the answer")]
    model, tool, answer = of(evts, "step")
    assert model["detail"] == "called run_sql" and model["thinking"] == "I need the monthly totals."
    assert model["model"] == "claude-haiku-5-5" and model["tokens_in"] == 2000 and model["tokens_out"] == 150
    assert model["cost_usd"] > 0 and "thinking" not in answer and answer["ms"] >= 0
    assert SALES_SQL[:20] in tool["input"] and '"row_count": 2' in tool["output"] and tool["tool"] == "run_sql"
    chat_id = of(evts, "chat")[0]["chat_id"]
    saved = client.get(f"/api/genie/chats/{chat_id}", headers=LAB).json()["turns"][0]
    assert [s["label"] for s in saved["steps"]] == [o[2] for o in order if o[0] == "step"]
    assert saved["cost_usd"] == of(evts, "done")[0]["cost_usd"] > 0 and saved["ms"] >= 0
    assert client.get("/api/genie/chats", headers=LAB).json()["chats"][0]["id"] == chat_id


def test_the_log_marks_a_refusal_and_shortens_long_results(tmp_path: Path) -> None:
    client, _, _, _ = app(tmp_path, [stop(reply(text("")), "refusal")])
    step = of(events(client, "/api/genie/ask", {"question": "Bad?"}), "step")[0]
    assert step["label"] == "Declined to answer" and step["error"]
    assert G.clip("x" * (G.LOG_CHARS + 1500)).endswith("… 1,500 more characters") and G.clip({"a": 1}) == '{\n "a": 1\n}'


def test_a_page_that_leaves_before_its_answer_starts_does_not_lock_the_chat(tmp_path: Path) -> None:
    client, _, _, _ = app(tmp_path, [reply(text("Hello."))])
    service = client.app.state.container.genie
    chat = service._chat("shop", None, "claude-haiku-5-5")
    unread = service.ask("Hi?", chat.id, "claude-haiku-5-5", "shop")  # the stream was made and never read
    unread.close()  # type: ignore[attr-defined]
    assert of(events(client, "/api/genie/ask", {"question": "Hi?", "chat_id": chat.id}), "done")


def test_a_space_with_every_table_ticked_can_be_saved(tmp_path: Path) -> None:
    client, _, _, _ = app(tmp_path, [])
    r = client.put("/api/genie/space?space=northwind", json={"tables": list(NORTHWIND.views)}, headers=LAB)
    assert r.status_code == 200 and len(r.json()["tables"]) == 11  # more than the shop's five


def test_a_hidden_tables_name_can_still_name_a_column() -> None:
    assert gdb.hidden_tables("SELECT count(*) AS customers FROM orders", ["customers"]) == []
    assert gdb.hidden_tables("SELECT count(*) AS n FROM customers", ["customers"]) == ["customers"]
    for sql in ("SELECT budget, count(*) AS customers FROM orders GROUP BY 1 ORDER BY customers DESC, 1",
                "SELECT customers.n FROM (SELECT 1 AS n, 2 AS m) AS customers WHERE customers.n > 0",
                "SELECT extract(year FROM placed_at), customers FROM orders JOIN x USING (a, customers)",
                "SELECT trim(both FROM customers), substring(a FROM 1, customers) FROM orders"):
        assert gdb.hidden_tables(sql, ["customers"]) == [], sql


def test_a_hidden_table_is_found_wherever_rows_can_be_read_from() -> None:
    for sql in ("SELECT 1 FROM orders o, customers c", 'SELECT 1 FROM genie."customers"', "SELECT 1 FROM (orders, customers)",
                "SELECT 1 FROM orders JOIN LATERAL (SELECT 1 FROM ONLY customers) c ON true",
                "SELECT (SELECT max(n) FROM customers), 1 FROM orders", "WITH c AS (TABLE customers) SELECT * FROM c",
                "SELECT 1 FROM orders o JOIN x ON f(o.a, x.b), customers", "SELECT 1 UNION SELECT 2 FROM Customers",
                """SELECT 1 AS "it's" FROM customers WHERE a = 'b'"""):
        assert gdb.hidden_tables(sql, ["customers", "returns"]) == ["customers"], sql
    assert gdb.hidden_tables("SELECT 1)) FROM returns", ["returns"]) == ["returns"]  # broken SQL is still read


def test_columns_of_one_name_are_told_apart() -> None:
    assert gdb.apart(["id", "name", "id", "id"]) == ["id", "name", "id_2", "id_3"]
    assert gdb.apart(["id", "id", "id_2"]) == ["id", "id_3", "id_2"]  # never the name of another column
    assert len(set(gdb.apart(["n"] * 1600))) == 1600  # as many as PostgreSQL allows


def test_a_blank_question_or_request_never_reaches_the_model(tmp_path: Path) -> None:
    client, fake, _, _ = app(tmp_path, [reply(text("Hello."))])
    for path, body in (("ask", {"question": " \n "}), ("dashboard/draft", {"request": "   "})):
        assert client.post(f"/api/genie/{path}", json=body, headers=LAB).status_code == 400, path
    assert fake.requests == []
    events(client, "/api/genie/ask", {"question": "  Hello?  "})
    asked = json.dumps(fake.requests[0]["messages"][-1])
    assert "Hello?" in asked and "Hello?  " not in asked


def test_a_benchmark_whose_sql_cannot_run_twice_is_bad_and_the_rest_still_run(tmp_path: Path) -> None:
    client, _, db, _ = app(tmp_path, [reply(use("run_sql", {"sql": "SELECT slow"})), reply(text("Listed.")),
                                      reply(use("run_sql", {"sql": "SELECT expected"})), reply(text("Yes."))])
    rows = [{"n": i} for i in range(G.RESULT_ROWS + 200)]
    db.results["SELECT slow"] = (["n"], rows)
    original = db.run

    def run(sql: str, limit: int = 500) -> dict[str, Any]:
        if sql == "SELECT slow" and limit == G.MAX_ROWS:
            raise GenieSqlError("The query took longer than 5 seconds and was stopped.")
        return original(sql, limit)
    db.run = run  # type: ignore[method-assign]
    client.put("/api/genie/space", json={"benchmarks": [{"question": "A?", "sql": "SELECT expected"},
                                                        {"question": "B?", "sql": "SELECT expected"}]}, headers=LAB)
    evts = events(client, "/api/genie/benchmarks/run", {})
    first, second = of(evts, "benchmark")
    assert first["verdict"] == "bad" and "could not be run again" in first["detail"]
    assert second["verdict"] == "good" and [s["kind"] for s in second["steps"]] == ["model", "tool", "model"]
    assert of(evts, "working")  # what Genie is doing shows while a benchmark runs


def test_a_chat_file_is_read_again_only_when_it_changes(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    store = GenieStore(tmp_path)
    store.save_chat({"id": "a-1", "title": "One", "updated": 1, "turns": []})
    assert [c["title"] for c in store.chats()] == ["One"]
    reads: list[Path] = []
    original = GenieStore._load
    monkeypatch.setattr(GenieStore, "_load", staticmethod(lambda path: (reads.append(path), original(path))[1]))
    assert [c["title"] for c in store.chats()] == ["One"] and reads == []
    store.save_chat({"id": "a-1", "title": "Two", "updated": 2, "turns": []})
    assert [c["title"] for c in store.chats()] == ["Two"] and len(reads) == 1
    with pytest.raises(ApiError):
        store.load_chat("é")


def test_the_readers_address_keeps_an_ipv6_host() -> None:
    assert gdb.reader_url("postgresql://u:p@[::1]:5432/db", "genie", "nancy").endswith("@[::1]:5432/db")


def test_rating_an_answer_while_the_next_is_under_way_saves_no_half_turn(tmp_path: Path) -> None:
    client, fake, _, _ = app(tmp_path, [reply(text("One.")), reply(use("run_sql", {"sql": SALES_SQL}))])
    chat_id = of(events(client, "/api/genie/ask", {"question": "One?"}), "chat")[0]["chat_id"]
    service = client.app.state.container.genie
    real = service.claude.create

    def create(**p: Any) -> Any:
        if len(fake.requests) == 2:  # the tool has run and its result is on its way back
            service.feedback(chat_id, 0, "up", "", "shop")
            raise RuntimeError("the network went")
        return real(**p)
    service.claude.create = create
    assert of(events(client, "/api/genie/ask", {"question": "Two?", "chat_id": chat_id}), "error")
    saved = service.spaces["shop"].store.load_chat(chat_id)
    assert [m["role"] for m in saved["messages"]] == ["user", "assistant"] and saved["turns"][0]["feedback"] == "up"


def test_a_chat_that_is_answering_is_neither_pruned_nor_dropped_from_memory(tmp_path: Path,
                                                                           monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("backend.app.services.genie_store.MAX_CHATS", 1)
    monkeypatch.setattr(G, "MAX_SESSIONS", 1)
    client, _, _, _ = app(tmp_path, [reply(text("One.")), reply(text("Two.")), reply(text("Three."))])
    ask = lambda q: of(events(client, "/api/genie/ask", {"question": q}), "chat")[0]["chat_id"]  # noqa: E731
    service = client.app.state.container.genie
    first = ask("One?")
    guard = service.sessions[first].guard
    assert guard.acquire()
    second = ask("Two?")
    assert first in service.sessions and {c["id"] for c in service.chats("shop")["chats"]} == {first, second}
    guard.release()
    third = ask("Three?")
    assert list(service.sessions) == [third] and [c["id"] for c in service.chats("shop")["chats"]] == [third]


def test_the_server_closes_genies_connections_when_it_stops(tmp_path: Path) -> None:
    client, _, db, _ = app(tmp_path, [])
    container = client.app.state.container
    hook = next(h for h in container.lifecycle() if "Genie" in h.name)
    hook.stop()
    assert db.closed
