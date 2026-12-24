"""How big Genie's data is, against a real PostgreSQL: exact counts, kept and read back, measured again only when due."""
from __future__ import annotations

import secrets
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from typing import Any

import psycopg
import pytest

from backend.app.core.errors import ApiError
from backend.app.gateways.pg_pool import Pool
from backend.app.services import genie_sizes as gs
from backend.app.services.genie_sizes import Sizes
from backend.tests.test_shop_pg import SKIP, URL

pytestmark = pytest.mark.skipif(SKIP is not None, reason=SKIP or "")


@pytest.fixture
def made() -> Iterator[tuple[Sizes, str]]:
    tag = secrets.token_hex(4)
    sizes, source = Sizes(Pool(URL, 4), f"genie_sizes_t_{tag}"), f"genie_source_t_{tag}"
    with psycopg.connect(URL, autocommit=True) as conn:
        conn.execute(f"""CREATE SCHEMA {source};
            CREATE TABLE {source}.orders (id int PRIMARY KEY);
            CREATE TABLE {source}."Odd name" (id int);
            CREATE VIEW {source}.a_view AS SELECT 1 AS n;
            INSERT INTO {source}.orders SELECT generate_series(1, 300);
            INSERT INTO {source}."Odd name" VALUES (1)""")
        try:
            yield sizes, source
        finally:
            sizes.pool.close()
            conn.execute(f"{gs.drop_sql(sizes.schema)} DROP SCHEMA {source} CASCADE")


def add_one(source: str, n: int = 301) -> None:
    with psycopg.connect(URL, autocommit=True) as conn:
        conn.execute(f"INSERT INTO {source}.orders VALUES ({n})")


def test_every_table_is_counted_exactly_and_the_largest_comes_first(made: tuple[Sizes, str]) -> None:
    sizes, source = made
    s = sizes.get(source, "v1")
    assert [(t["table"], t["rows"]) for t in s["tables"]] == [("orders", 300), ("Odd name", 1)]  # and no view
    assert s["rows"] == 301 and s["tables"][0]["index_bytes"] > 0 and s["tables"][1]["index_bytes"] == 0
    assert s["data_bytes"] == sum(t["data_bytes"] for t in s["tables"]) < s["database_bytes"]
    assert not s["stale"]


def test_the_measurement_is_read_from_the_database_until_it_is_due_or_asked_for(made: tuple[Sizes, str]) -> None:
    sizes, source = made
    first = sizes.get(source, "v1")
    add_one(source)
    later = Sizes(sizes.pool, sizes.schema).get(source, "v2")  # another backend, or this one after a restart
    assert later == {**first, "stale": True}
    assert not sizes.get(source, None)["stale"]  # said only when known
    assert not sizes.get(source, "v1:other documents")["stale"]  # they are not what was counted
    assert Sizes(sizes.pool, sizes.schema, every_s=0).get(source, "v2")["rows"] == 302
    add_one(source, 302)
    again = sizes.get(source, "v3", fresh=True)
    assert again["rows"] == 303 and again["at"] > first["at"] and not again["stale"]


def test_asking_again_and_again_counts_once_until_the_data_changes_or_a_minute_passes(
        made: tuple[Sizes, str], monkeypatch: pytest.MonkeyPatch) -> None:
    sizes, source = made
    first = sizes.get(source, "v1", fresh=True)["at"]
    assert sizes.get(source, "v1", fresh=True)["at"] == first  # impatient clicks
    changed = sizes.get(source, "v2", fresh=True)["at"]
    assert changed > first
    unknown = sizes.get(source, None, fresh=True)["at"]
    assert sizes.get(source, None, fresh=True)["at"] > unknown > changed  # nobody can say that it is the same data
    changed = sizes.get(source, "v2", fresh=True)["at"]
    monkeypatch.setattr(gs, "AGAIN_AFTER_S", 0)
    assert sizes.get(source, "v2", fresh=True)["at"] > changed


def test_a_table_too_big_to_count_is_said_and_the_old_figures_stay(made: tuple[Sizes, str],
                                                                   monkeypatch: pytest.MonkeyPatch) -> None:
    sizes, source = made
    first = sizes.get(source, "v1")

    def slow(conn: Any, s: str) -> dict[str, Any]:
        raise psycopg.errors.QueryCanceled("canceling statement due to statement timeout")

    monkeypatch.setattr(gs, "measure", slow)
    with pytest.raises(ApiError, match="could not be measured just now"):
        sizes.get(source, "v2", fresh=True)
    assert sizes.get(source, "v1") == first


def test_a_crowd_waits_for_one_measurement(made: tuple[Sizes, str], monkeypatch: pytest.MonkeyPatch) -> None:
    sizes, source = made
    counted: list[str] = []
    real = gs.measure

    def slow(conn: Any, s: str) -> dict[str, Any]:
        counted.append(s)
        conn.execute("SELECT pg_sleep(0.3)")
        return real(conn, s)

    monkeypatch.setattr(gs, "measure", slow)
    other = Sizes(Pool(URL, 4), sizes.schema)  # another backend: the lock in the database covers it
    with ThreadPoolExecutor(8) as crowd:
        seen = list(crowd.map(lambda i: (sizes, other)[i % 2].get(source)["at"], range(8)))
    other.pool.close()
    assert counted == [source] and len(set(seen)) == 1
