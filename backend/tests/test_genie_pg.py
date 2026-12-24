"""Genie's views and reader against a real PostgreSQL (./tools/vector-db.sh): the reader can only read the views,
writes and escapes are refused by the database as well as by the checks, slow queries stop, and errors read well.
Each test gets its own throwaway shop and Genie schemas and reader, dropped afterwards, so no other lab's tables are
touched. Skipped, with the reason, when no database answers."""
from __future__ import annotations

import secrets
from typing import Iterator

import psycopg
import pytest

from backend.app.gateways.pgvector import VectorDbUnavailable
from backend.app.services import genie_db as gdb
from backend.app.services.genie_db import GenieDb, GenieSqlError
from backend.app.services.shop_schema import create_sql as shop_sql
from backend.app.services.shop_schema import drop_sql as shop_drop
from backend.tests.test_shop_pg import SKIP, URL

pytestmark = pytest.mark.skipif(SKIP is not None, reason=SKIP or "")


@pytest.fixture
def db() -> Iterator[GenieDb]:
    tag = secrets.token_hex(4)
    shop, genie = f"shop_gt_{tag}", f"genie_gt_{tag}"
    with psycopg.connect(URL, autocommit=True) as conn:
        conn.execute(shop_sql(shop, 4))
        conn.execute(f"""INSERT INTO {shop}.products (id, title, brand, category, subcategory, description, attributes,
                             price_pence, stock, rating) VALUES
            ('p1', 'Tent', 'Tamsel', 'Outdoor', 'Tents', 'A tent', '{{"colour": "green"}}', 12999, 0, 4.5),
            ('p2', 'Mug', 'Ashcombe', 'Home', 'Mugs', 'A mug', '{{}}', 899, 40, 4.0)""")
        conn.execute(f"""INSERT INTO {shop}.customers (customer_id, display_name, email, preferences)
                         VALUES ('c1', 'Ada', 'ada@example.com', '{{"budget": "value", "likes": ["Home"]}}')""")
        conn.execute(f"""INSERT INTO {shop}.orders (id, customer_id, status, subtotal_pence, total_pence)
                         VALUES ('o1', 'c1', 'delivered', 13898, 13898)""")
    store = GenieDb(URL, schema=genie, source=shop)
    try:
        yield store
    finally:
        store.drop()
        with psycopg.connect(URL, autocommit=True) as conn:
            conn.execute(shop_drop(shop))


def test_the_views_read_every_shoppers_rows_in_pounds_without_personal_columns(db: GenieDb) -> None:
    with pytest.raises(GenieSqlError, match="reader is not set up"):
        db.run("SELECT 1")
    assert not db.ready()
    made = db.ensure()
    assert made["readers"][0] == f"{db.schema}_reader_andrew" and db.ready()
    r = db.run("SELECT category, price_gbp, stock, colour FROM products ORDER BY product_id")
    assert r["rows"] == [{"category": "Outdoor", "price_gbp": 129.99, "stock": 0, "colour": "green"},
                         {"category": "Home", "price_gbp": 8.99, "stock": 40, "colour": None}]
    assert db.run("SELECT * FROM customers")["columns"] == ["customer_id", "name", "budget", "favourite_category"]
    assert db.run("SELECT total_gbp, placed_at FROM orders")["rows"][0]["total_gbp"] == 138.98
    assert db.run("SELECT current_user AS u")["rows"] == [{"u": f"{db.schema}_reader_andrew"}]
    assert db.run("SELECT product_id FROM products", limit=1)["truncated"]
    db.ensure()  # again: the views are made afresh and the reader keeps working
    assert db.run("SELECT count(*) AS n FROM orders")["rows"] == [{"n": 1}]


def test_writes_escapes_and_other_schemas_are_refused_by_the_database(db: GenieDb) -> None:
    db.ensure()
    with pytest.raises(GenieSqlError, match="data-modifying statement"):
        db.run("WITH d AS (DELETE FROM orders RETURNING 1) SELECT * FROM d")
    for sql in (f"SELECT * FROM {db.source}.customers", "SELECT set_config('role', 'lab', false)",
                "SELECT pg_read_file('/etc/passwd')", "SELECT * FROM pg_catalog.pg_authid"):
        with pytest.raises(GenieSqlError, match="can only read"):
            db.run(sql)
    with pytest.raises(GenieSqlError, match='column "nope" does not exist'):
        db.run("SELECT nope FROM orders")
    with pytest.raises(GenieSqlError, match="5 seconds"):
        db.run("SELECT pg_sleep(6)")


def test_the_database_itself_refuses_a_second_statement(db: GenieDb, monkeypatch: pytest.MonkeyPatch) -> None:
    db.ensure()
    assert db.run("SELECT 'x -- y' AS s, 'it''s; fine' AS t")["rows"] == [{"s": "x -- y", "t": "it's; fine"}]
    monkeypatch.setattr(gdb, "check_sql", lambda sql: sql)  # as if the checks had missed it
    with pytest.raises(GenieSqlError, match="multiple commands"):
        db.run("SELECT 1) AS a; COMMIT; SET statement_timeout = 0; SELECT * FROM (SELECT pg_sleep(6)")


def test_describe_gives_notes_counts_and_short_value_lists_and_keeps_them(db: GenieDb) -> None:
    db.ensure()
    tables = {t["table"]: t for t in db.describe()["tables"]}
    assert tables["products"]["rows"] == 2 and "current price" in tables["products"]["note"]
    category = next(c for c in tables["products"]["columns"] if c["name"] == "category")
    assert category["values"] == ["Home", "Outdoor"] or category["values"] == ["Outdoor", "Home"]
    assert "Clothing" in category["note"]
    assert "order_items.order_id = orders.order_id" in db.describe()["joins"]
    narrow = db.describe(["orders", "customers"])
    assert [t["table"] for t in narrow["tables"]] == ["customers", "orders"] or [t["table"] for t in narrow["tables"]] == ["orders", "customers"]
    assert narrow["joins"] == ["orders.customer_id = customers.customer_id"]  # only joins between the tables given
    before = db._described[2]

    def expire() -> None:
        db._described = (db._described[0] - gdb.DESCRIBE_TTL_S - 1, *db._described[1:])

    expire()
    db.describe()
    assert db._described[2] is before  # old, but the data is the same: nothing is counted again
    with psycopg.connect(URL, autocommit=True) as conn:
        conn.execute(f"DELETE FROM {db.source}.products WHERE id = 'p2'")
    expire()
    assert {t["table"]: t["rows"] for t in db.describe()["tables"]}["products"] == 1
    db.describe(fresh=True)
    assert db._described[2] is not before


def test_a_column_whose_name_needs_quotes_is_described(db: GenieDb) -> None:
    db.ensure()
    with psycopg.connect(URL, autocommit=True) as conn:
        conn.execute(f'ALTER VIEW {db.schema}.products RENAME COLUMN colour TO "Main ""colour"""')
    products = next(t for t in db.describe()["tables"] if t["table"] == "products")
    assert next(c for c in products["columns"] if c["name"] == 'Main "colour"')["values"] == ["green"]


def test_a_view_that_goes_while_the_tables_are_read_is_said_plainly(db: GenieDb) -> None:
    db.ensure()
    with psycopg.connect(URL, autocommit=True) as conn:
        conn.execute(f"DROP VIEW {db.schema}.returns")
    with pytest.raises(GenieSqlError, match="returns"):
        db.describe()


def test_postgresql_stops_at_the_limit_and_keeps_the_querys_order(db: GenieDb) -> None:
    db.ensure()
    # Ten million rows would take far longer than this, and gigabytes here, if they were all sent
    r = db.run("SELECT n, n AS n2 FROM generate_series(1, 10000000) AS n", limit=3)
    assert [x["n"] for x in r["rows"]] == [1, 2, 3] and r["truncated"] and r["ms"] < 4000
    r = db.run("WITH t AS (SELECT * FROM products) SELECT product_id FROM t ORDER BY product_id DESC -- newest", limit=5)
    assert [x["product_id"] for x in r["rows"]] == ["p2", "p1"] and not r["truncated"]
    r2 = db.run("SELECT 1 AS n, 2 AS n, 3")  # two columns of one name, and one with none
    assert r2["columns"] == ["n", "n_2", "?column?"] and r2["rows"] == [{"n": 1, "n_2": 2, "?column?": 3}]
    assert r["sql"].startswith("WITH t") and "answer" not in r["sql"]  # shown as it was written


def test_no_shop_tables_and_a_stopped_database_say_what_to_run() -> None:
    missing = GenieDb(URL, schema=f"genie_gt_{secrets.token_hex(4)}", source=f"shop_none_{secrets.token_hex(4)}")
    with pytest.raises(GenieSqlError, match="shop-data.sh"):
        missing.ensure()
    down = GenieDb("postgresql://lab:lab@127.0.0.1:1/vectors", connect_timeout_s=1)
    with pytest.raises(VectorDbUnavailable):
        down.run("SELECT 1")


def test_the_data_version_moves_with_the_data_and_the_views_and_nothing_else(db: GenieDb) -> None:
    assert db.data_version() is None  # no views yet
    db.ensure()
    first = db.data_version()
    db.run("SELECT * FROM orders")
    db.ensure()  # the same views made again
    assert first and db.data_version() == first

    def change(sql: str) -> None:
        with psycopg.connect(URL, autocommit=True) as conn:
            conn.execute(sql)

    seen = {first}
    for sql in (f"UPDATE {db.source}.products SET stock = 5 WHERE id = 'p1'",
                f"DELETE FROM {db.source}.products WHERE id = 'p2'",
                f"TRUNCATE {db.source}.returns",
                f"DROP VIEW {db.schema}.returns"):
        change(sql)
        version = db.data_version()
        assert version not in seen, sql
        seen.add(version)
    tables, _, chunks = db.data_version(documents=True).partition(":")
    assert tables == db.data_version() and chunks  # with the vector database's chunks, whether or not any are loaded
    for view in db.space.views:
        change(f"DROP VIEW IF EXISTS {db.schema}.{view} CASCADE")
    assert db.data_version() is None  # the rights are still recorded, but there is nothing to have a version of


def test_a_version_that_cannot_be_read_is_not_known(db: GenieDb, monkeypatch: pytest.MonkeyPatch) -> None:
    db.ensure()
    monkeypatch.setattr(gdb, "VERSION_SQL", "SELECT nope")
    assert db.data_version() is None


def test_only_the_tables_half_says_that_the_tables_changed() -> None:
    assert gdb.tables_changed("a:1", "b:1") and not gdb.tables_changed("a:1", "a:2") and not gdb.tables_changed("a", "a:2")
    assert not gdb.tables_changed(None, "a") and not gdb.tables_changed("a", None)


def test_queries_over_the_limit_wait_for_a_place(db: GenieDb) -> None:
    from backend.app.core.parallel import run_parallel

    db.ensure()
    n = gdb.CONNECTION_LIMIT + 10  # more than the reader may have open
    results, _, _ = run_parallel([lambda: db.run("SELECT pg_sleep(0.05), 1 AS n")] * n, workers=n)
    assert [r["rows"][0]["n"] for r in results] == [1] * n


def test_what_one_query_sets_never_reaches_the_next(db: GenieDb) -> None:
    db._readers.at_most = 1
    db.ensure()
    who = "SELECT pg_backend_pid() AS pid, current_setting('work_mem') AS mem, current_setting('app.user', true) AS u"
    db.run(who)  # the first connection is opened directly; the next ones are kept
    db.run("SELECT set_config('work_mem', '900MB', false), set_config('app.user', 'someone', false), "
           "set_config('default_transaction_read_only', 'off', false), pg_advisory_lock(777, 1)")
    seen = [db.run(who)["rows"][0] for _ in range(3)]
    assert len({r["pid"] for r in seen}) == 1  # one connection, used again
    assert all(r["mem"] == gdb.WORK_MEM and not r["u"] for r in seen)
    assert db.run("SELECT count(*) AS n FROM pg_locks WHERE locktype = 'advisory' AND classid = 777")["rows"] == [{"n": 0}]
    assert db.run("SELECT order_id FROM orders WHERE false") | {"ms": 0} == {
        "sql": "SELECT order_id FROM orders WHERE false", "columns": ["order_id"], "rows": [], "row_count": 0,
        "truncated": False, "ms": 0}
    db.close()
    assert db.run("SELECT 1 AS n")["rows"] == [{"n": 1}]  # and it starts again


# ----- who sees which rows -----
@pytest.fixture
def people(db: GenieDb) -> GenieDb:
    """Three more shoppers, one in each segment, with an order each."""
    with psycopg.connect(URL, autocommit=True) as conn:
        for n, budget in ((2, "mid"), (3, "premium"), (4, "premium")):
            conn.execute(f"INSERT INTO {db.source}.customers (customer_id, display_name, preferences) VALUES (%s, %s, "
                         "jsonb_build_object('budget', %s::text))", (f"c{n}", f"Shopper {n}", budget))
            conn.execute(f"INSERT INTO {db.source}.orders (id, customer_id, subtotal_pence, total_pence) "
                         "VALUES (%s, %s, 100, 100)", (f"o{n}", f"c{n}"))
            conn.execute(f"INSERT INTO {db.source}.order_items (id, customer_id, order_id, product_id, quantity, "
                         "price_pence) VALUES (%s, %s, %s, 'p2', 1, 100)", (f"i{n}", f"c{n}", f"o{n}"))
    db.ensure()
    return db


def ids(db: GenieDb, sql: str) -> list[str]:
    r = db.run(sql)
    return sorted(str(row[r["columns"][0]]) for row in r["rows"])


def test_each_person_sees_only_their_own_rows_in_every_table(people: GenieDb) -> None:
    seen = {who: (ids(db := people.reading_as(who), "SELECT customer_id FROM customers"),
                  ids(db, "SELECT order_id FROM orders"), ids(db, "SELECT item_id FROM order_items"))
            for who in ("andrew", "steven", "nancy", "anne")}
    assert seen == {"andrew": (["c1", "c2", "c3", "c4"], ["o1", "o2", "o3", "o4"], ["i2", "i3", "i4"]),
                    "steven": (["c1", "c2"], ["o1", "o2"], ["i2"]),
                    "nancy": (["c3", "c4"], ["o3", "o4"], ["i3", "i4"]),
                    "anne": (["c1"], ["o1"], [])}
    assert ids(people.reading_as("nancy"), "SELECT product_id FROM products") == ["p1", "p2"]  # everybody's
    rows = {t["table"]: t["rows"] for t in people.reading_as("nancy").describe()["tables"]}
    assert rows["orders"] == 2 and {t["table"]: t["rows"] for t in people.describe()["tables"]}["orders"] == 4
    assert people.reading_as("nancy") is people.reading_as("nancy").reading_as("nancy")


def test_no_sql_can_widen_what_a_person_sees(people: GenieDb) -> None:
    nancy = people.reading_as("nancy")
    # The shop's own policies show the rows of whoever this setting names: not through here.
    for name, value in (("app.customer_id", "c1"), ("app.groups", "*"), ("app.person", "andrew"), ("row_security", "off")):
        sql = (f"WITH s AS MATERIALIZED (SELECT set_config('{name}', '{value}', false) AS v) "
               "SELECT o.order_id FROM s CROSS JOIN orders o WHERE s.v IS NOT NULL")
        try:
            assert ids(nancy, sql) == ["o3", "o4"], name
        except GenieSqlError as exc:
            assert name == "row_security" and "row-level security" in str(exc)
        assert ids(nancy, "SELECT order_id FROM orders") == ["o3", "o4"], name
    andrew = f"{people.schema}_reader_andrew"
    for sql in (f"SELECT set_config('role', '{andrew}', false)", f"SELECT set_config('role', '{people.schema}_owner', false)",
                f"SELECT set_config('session_authorization', '{andrew}', false)",
                f"SELECT * FROM {people.schema}.row_access", f"SELECT * FROM {people.source}.orders"):
        with pytest.raises(GenieSqlError, match="can only read"):
            nancy.run(sql)


def test_the_version_follows_the_rights_the_database_enforces(people: GenieDb) -> None:
    # found in review: rights changed in the code, before set-up ran again, shared answers between different rights
    def versions() -> dict[str, str | None]:
        return {who: people.reading_as(who).data_version() for who in ("andrew", "steven", "nancy", "anne")}

    first = versions()
    assert len(set(first.values())) == 4 and versions() == first
    with psycopg.connect(URL, autocommit=True) as conn:
        conn.execute(f"UPDATE {people.schema}.row_access SET keys = '{{value}}' WHERE login = %s",
                     (f"{people.schema}_reader_nancy",))
    now = versions()
    assert now["nancy"] == now["anne"] == first["anne"]  # the same rights, so the same answers
    assert now["andrew"] == first["andrew"] and now["nancy"] != first["nancy"]


def test_somebody_with_no_rights_recorded_sees_nothing_and_a_change_of_rights_counts_at_once(people: GenieDb) -> None:
    nancy, login = people.reading_as("nancy"), f"{people.schema}_reader_nancy"
    with psycopg.connect(URL, autocommit=True) as conn:
        conn.execute(f"UPDATE {people.schema}.row_access SET keys = '{{mid}}' WHERE login = %s", (login,))
        assert ids(nancy, "SELECT order_id FROM orders") == ["o2"]
        conn.execute(f"DELETE FROM {people.schema}.row_access WHERE login = %s", (login,))
        assert ids(nancy, "SELECT order_id FROM orders") == []
        # The owner and the shop's own pages are as they were
        assert conn.execute(f"SELECT count(*) FROM {people.source}.orders").fetchone()[0] == 4
