"""The kept-open connections against a real PostgreSQL: used again, found as new, and honest about a stopped database."""
from __future__ import annotations

import secrets
import time
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from typing import Any

import psycopg
import pytest

from backend.app.gateways import pg_pool
from backend.app.gateways.pg_pool import Pool, Tables
from backend.app.gateways.pgvector import VectorDbUnavailable, connect, refusal
from backend.tests.test_shop_pg import SKIP, URL

DOWN = "postgresql://lab:lab@127.0.0.1:1/vectors"
pg = pytest.mark.skipif(SKIP is not None, reason=SKIP or "")


@pytest.fixture
def pool() -> Iterator[Pool]:
    made = Pool(URL, 1)
    with made.connection():  # opened directly; the next ones are kept
        pass
    yield made
    made.close()


def pid(pool: Pool) -> int:
    with pool.connection() as conn:
        return conn.execute("SELECT pg_backend_pid()").fetchone()[0]


def test_a_stopped_database_is_reported_at_once_every_time() -> None:
    down = Pool(DOWN, 2, timeout_s=3)
    started = time.monotonic()
    for _ in range(3):
        with pytest.raises(VectorDbUnavailable, match="vector-db.sh"), down.connection():
            pass
    assert time.monotonic() - started < 2 and down._pool is None
    down.close()  # nothing to close


@pg
def test_a_connection_is_used_again_and_found_as_new(pool: Pool) -> None:
    first = pid(pool)
    with pool.connection() as conn:
        conn.execute("SELECT set_config('work_mem', '999MB', false), set_config('app.user', 'ada', false), "
                     "pg_advisory_lock(4242, 1)")
        conn.execute("CREATE TEMP TABLE left_over (n int)")
    with pool.connection() as conn:
        assert conn.execute("SELECT pg_backend_pid()").fetchone()[0] == first
        setting, user, table = conn.execute("SELECT current_setting('work_mem'), current_setting('app.user', true), "
                                            "to_regclass('pg_temp.left_over')").fetchone()
        assert setting != "999MB" and not user and table is None
        assert conn.execute("SELECT count(*) FROM pg_locks WHERE locktype = 'advisory' AND classid = 4242").fetchone()[0] == 0


@pg
def test_an_error_or_a_lost_connection_does_not_reach_the_next_borrower(pool: Pool) -> None:
    with pytest.raises(psycopg.errors.UndefinedColumn), pool.connection() as conn, conn.transaction():
        conn.execute("SELECT nope")
    gone = pid(pool)
    with psycopg.connect(URL, autocommit=True) as conn:  # as a restart of the database would
        conn.execute("SELECT pg_terminate_backend(%s, 2000)", (gone,))
    assert pid(pool) != gone


@pg
def test_no_more_are_lent_than_allowed_and_a_full_pool_says_so(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(pg_pool, "WAIT_S", 0.2)
    small = Pool(URL, 1, timeout_s=1)
    with small.connection():
        with pytest.raises(VectorDbUnavailable, match="busy"), small.connection():
            pass
    with small.connection():
        small.close()  # while it is out
    with small.connection() as again:
        assert again.execute("SELECT 1").fetchone() == (1,)
    small.close()


@pg
def test_a_crowd_opens_no_more_than_the_pool_allows() -> None:
    pool = Pool(URL, 3)
    with pool.connection():
        pass
    with ThreadPoolExecutor(12) as crowd:
        pids = set(crowd.map(lambda _: pid(pool), range(60)))
    pool.close()
    assert 1 <= len(pids) <= 3


@pg
def test_a_full_database_does_not_cost_the_pool_its_connections(pool: Pool, monkeypatch: pytest.MonkeyPatch) -> None:
    kept = pid(pool)

    def full(*a: Any, **k: Any) -> Any:
        raise VectorDbUnavailable("The database did not answer.", "full")

    monkeypatch.setattr(pg_pool, "connect", full)
    monkeypatch.setattr(pool, "_borrow", lambda _: None)
    with pytest.raises(VectorDbUnavailable), pool.connection():
        pass
    monkeypatch.undo()
    assert pid(pool) == kept


@pg
def test_a_database_that_stops_later_is_reported_and_then_not_waited_for(pool: Pool) -> None:
    pid(pool)
    pool.url = pool._pool.conninfo = DOWN
    pool.timeout_s = 1
    pool._pool.drain()
    with pytest.raises(VectorDbUnavailable), pool.connection():
        pass
    started = time.monotonic()
    with pytest.raises(VectorDbUnavailable), pool.connection():
        pass
    assert time.monotonic() - started < 0.5


def test_why_the_database_said_no() -> None:
    for said, reason in (('FATAL: too many connections for role "r"', "full"), ("sorry, too many clients already", "full"),
                         ("remaining connection slots are reserved", "full"), ("connection refused", "down"),
                         ('password authentication failed for user "r"', "login"), ('role "r" does not exist', "login"),
                         ('database "vectors" does not exist', "down")):
        assert refusal(said) == reason, said


@pg
def test_a_refused_login_is_not_a_stopped_database() -> None:
    with pytest.raises(VectorDbUnavailable) as no:
        connect(URL.replace("://lab:", "://nobody_here:"), 3)
    assert no.value.reason == "login"


@pg
def test_tables_are_made_when_needed_and_again_when_dropped() -> None:
    schema = f"tables_t_{secrets.token_hex(4)}"
    pool = Pool(URL, 4)
    tables = Tables(pool, schema, lambda s: f"CREATE SCHEMA IF NOT EXISTS {s}; CREATE TABLE IF NOT EXISTS {s}.t (n int)", 5)

    def count(_: int = 0) -> int:
        with tables.connection() as conn:
            assert conn.execute("SHOW statement_timeout").fetchone()[0] == "5s"
            return conn.execute(f"SELECT count(*) FROM {schema}.t").fetchone()[0]

    try:
        with ThreadPoolExecutor(4) as crowd:  # all find them missing at once
            assert set(crowd.map(count, range(4))) == {0}
        tables.done.add("filled")
        with psycopg.connect(URL, autocommit=True) as conn:
            conn.execute(f"DROP SCHEMA {schema} CASCADE")
        with pytest.raises(psycopg.errors.UndefinedTable):
            count()
        assert count() == 0 and not tables.done
    finally:
        pool.close()
        with psycopg.connect(URL, autocommit=True) as conn:
            conn.execute(f"DROP SCHEMA IF EXISTS {schema} CASCADE")
