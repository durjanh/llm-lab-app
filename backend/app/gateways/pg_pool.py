"""Connections to PostgreSQL kept open and used again. Opening one costs PostgreSQL a new process and a login, about
5 ms here; borrowing one that is already open costs well under 1 ms, and a crowd opens no more than `at_most`.

Whoever borrows a connection finds it as new. When it comes back, DISCARD ALL clears everything the last borrower left
on it: settings, locks, temporary tables. This matters most for the connections that run SQL a model wrote, where a
SELECT can change a setting for the whole session (set_config). Statements are never kept prepared on them, because
psycopg can lose track of which ones DISCARD ALL has cleared.

A pool opens its connections in the background, so on its own it can only say that none came in time. Here the first
connection is opened directly, and so is one whenever the pool cannot give any: a stopped database or a refused login is
then reported as `connect` reports it, and at once. Either way no more than `at_most` are lent at a time: others wait
for their turn, so nobody may borrow a second while holding one.

`Tables` is a schema of the lab's own on a pool, made when it is first needed.
"""
from __future__ import annotations

import threading
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from typing import Any

from . import pg_locks as locks
from .pgvector import VectorDbUnavailable, connect

MAX_IDLE_S = 120.0  # then an unused connection is closed, so a quiet lab holds none
WAIT_S = 30.0  # for a turn, before saying that the database is busy
MAX_LIFETIME_S = 600.0  # then it is replaced, so a change to a role's settings reaches every connection
OPTIONS = {"autocommit": True, "prepare_threshold": None}


def _reset(conn: Any) -> None:
    conn.execute("DISCARD ALL")


class Pool:
    """At most `at_most` connections with one connection string, opened when first needed."""

    def __init__(self, url: str, at_most: int, timeout_s: int = 3):
        self.url, self.at_most, self.timeout_s = url, at_most, timeout_s
        self._lock = threading.Lock()
        self._pool: Any = None
        self._turns = threading.BoundedSemaphore(at_most)

    @contextmanager
    def connection(self) -> Iterator[Any]:
        """A connection, in autocommit mode, given back at the end. Raises VectorDbUnavailable as `connect` does, or
        when none comes free in time."""
        if not self._turns.acquire(timeout=WAIT_S):
            raise VectorDbUnavailable("The database is busy: every connection the lab may open is in use. Try again in "
                                      "a moment.")
        try:
            with self._lent() as conn:
                yield conn
        finally:
            self._turns.release()

    @contextmanager
    def _lent(self) -> Iterator[Any]:
        pool = self._pool
        conn = self._borrow(pool) if pool else None
        if conn:
            try:
                yield conn
            finally:
                pool.putconn(conn)
            return
        try:
            direct = connect(self.url, self.timeout_s, **OPTIONS)
        except VectorDbUnavailable as exc:
            if exc.reason != "full":  # a full database: the pool's own connections still work
                self.close()  # so the next one asks the database directly, rather than waiting for the pool
            raise
        self._open()
        with direct:
            yield direct

    def _borrow(self, pool: Any) -> Any:
        """One of the pool's connections, checked to be alive, or None when it has none to give in time."""
        from psycopg_pool import PoolClosed, PoolTimeout

        try:
            return pool.getconn(timeout=self.timeout_s)
        except (PoolClosed, PoolTimeout):
            return None

    def _open(self) -> None:
        from psycopg_pool import ConnectionPool

        with self._lock:
            if self._pool is None:
                self._pool = ConnectionPool(
                    self.url, min_size=0, max_size=self.at_most, open=True, reset=_reset,
                    check=ConnectionPool.check_connection, max_idle=MAX_IDLE_S, max_lifetime=MAX_LIFETIME_S,
                    kwargs={**OPTIONS, "connect_timeout": self.timeout_s})

    def close(self) -> None:
        """Closes the connections nobody is using; one in use is closed when it comes back. The next call to
        `connection` starts again."""
        with self._lock:
            pool, self._pool = self._pool, None
        if pool:
            pool.close()


class Tables:
    """Tables of the lab's own, in one schema: made the first time they are needed, and again if somebody drops them
    while the lab is running. `sql` gives the statements for a schema's name; they must be safe to run again."""

    def __init__(self, pool: Pool, schema: str, sql: Callable[[str], str], timeout_s: int | None = None):
        self.pool, self.schema, self.sql, self.timeout_s = pool, schema, sql, timeout_s
        self.made = False
        self.done: set[str] = set()  # what their owner has put in them once, forgotten with them

    def ensure(self) -> None:
        """Makes them now, or brings them up to date."""
        with self.pool.connection() as conn:
            self._make(conn)

    def _make(self, conn: Any) -> None:
        with conn.transaction():
            locks.xact_lock(conn, "tables", self.schema)  # CREATE ... IF NOT EXISTS is not safe from two at once
            conn.execute(self.sql(self.schema))
        self.made = True

    @contextmanager
    def connection(self) -> Iterator[Any]:
        """A connection from the pool, once the tables are there. If they turn out to be gone, this call fails and the
        next one makes them."""
        from psycopg import errors

        with self.pool.connection() as conn:
            if self.timeout_s:
                conn.execute(f"SET statement_timeout = '{self.timeout_s}s'")
            if not self.made:
                self._make(conn)
            try:
                yield conn
            except (errors.UndefinedTable, errors.InvalidSchemaName, errors.InvalidParameterValue):  # the last: its role
                self.made = False
                self.done.clear()
                raise
