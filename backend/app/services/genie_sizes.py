"""How big each Genie space's data is: the records in every source table, the space they take on disk, and how long
PostgreSQL took to count them, so the speed of an answer can be read against the amount of data behind it.

The counts are exact, because PostgreSQL's own estimates can be far out (none at all for a table that was loaded and
never analysed). Counting reads every row, so it is done at most twice a day, when somebody looks and the last
measurement is over 12 hours old (or asks for it), and is kept in the database and read from there the rest of the time. The figures are
the whole table's, whoever looks: they say how much there is, and nothing about any row.
"""
from __future__ import annotations

import json
import threading
import time
from collections.abc import Callable
from typing import Any

from ..core.errors import ApiError
from ..gateways import pg_locks as locks
from ..gateways.pg_pool import Pool, Tables
from .genie_db import tables_changed
from .shop_schema import check_schema

SCHEMA = "genie_sizes"
MEASURE_EVERY_S = 12 * 3600.0
AGAIN_AFTER_S = 60.0  # when asked for: sooner than this, only if the data has changed
TIMEOUT_MS = 60_000  # for one table's count

Found = tuple[dict[str, Any], float, str | None]  # what was measured, when, and the data's version then

TABLES_SQL = """SELECT c.relname, pg_table_size(c.oid), pg_indexes_size(c.oid)
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = %s AND c.relkind = 'r' ORDER BY c.relname"""


def create_sql(schema: str) -> str:
    s = check_schema(schema)
    return f"""CREATE SCHEMA IF NOT EXISTS {s};
CREATE TABLE IF NOT EXISTS {s}.measured (
  source text PRIMARY KEY,  -- the schema that was measured
  at float8 NOT NULL,       -- seconds since 1970
  version text,             -- of the data, then
  body json NOT NULL        -- the database's size, and each table's records, bytes and time to count
);"""


def drop_sql(schema: str) -> str:
    """Removes the measurements (tests)."""
    return f"DROP SCHEMA IF EXISTS {check_schema(schema)} CASCADE;"


def measure(conn: Any, source: str) -> dict[str, Any]:
    """Counts every table in the schema, one at a time, and asks PostgreSQL for their sizes."""
    from psycopg import sql

    conn.execute(f"SET LOCAL statement_timeout = {TIMEOUT_MS}")
    tables = []
    for name, data, indexes in conn.execute(TABLES_SQL, (source,)).fetchall():
        started = time.perf_counter()
        rows = conn.execute(sql.SQL("SELECT count(*) FROM {}").format(sql.Identifier(source, name))).fetchone()[0]
        tables.append({"table": name, "rows": rows, "data_bytes": data, "index_bytes": indexes,
                       "count_ms": round((time.perf_counter() - started) * 1000, 1)})
    tables.sort(key=lambda t: (-t["rows"], t["table"]))
    return {"database_bytes": conn.execute("SELECT pg_database_size(current_database())").fetchone()[0],
            "rows": sum(t["rows"] for t in tables), "data_bytes": sum(t["data_bytes"] for t in tables),
            "index_bytes": sum(t["index_bytes"] for t in tables), "tables": tables}


class Sizes:
    """The last measurement of each schema, and a new one when it is due."""

    def __init__(self, pool: Pool, schema: str = SCHEMA, every_s: float = MEASURE_EVERY_S):
        self.pool, self.schema, self.every_s = pool, check_schema(schema), every_s
        self.tables = Tables(pool, self.schema, create_sql)
        self._lock = threading.Lock()  # so people waiting for one measurement do not each hold a connection

    def get(self, source: str, version: str | None = None, fresh: bool = False) -> dict[str, Any]:
        """The schema's stored size, measured now if that is due, or asked for (`fresh`). `version` is the data's as it
        is now, so an old measurement can say that the data has changed since."""
        import psycopg

        asked = time.time()

        def good(found: Found | None) -> bool:
            if not found:
                return False
            _, at, then = found
            if fresh:  # one taken while this waited for its turn, or a moment ago of the same data
                return at >= asked or (version is not None and then == version and at >= asked - AGAIN_AFTER_S)
            return at >= asked - self.every_s

        try:
            found = self._read(source)
            if not good(found):
                with self._lock:
                    found = self._read(source)
                    if not good(found):
                        found = self._measure(source, version, good)
        except psycopg.Error as exc:  # a table being replaced at this moment, or one too big to count in time
            raise ApiError(503, "not_measured", "The database could not be measured just now. Try again in a "
                                                "minute.") from exc
        body, at, then = found
        return {**body, "at": at, "stale": tables_changed(then, version)}

    def _read(self, source: str) -> Found | None:
        """The last measurement, if there has been one."""
        with self.tables.connection() as conn:
            return self._found(conn, source)

    def _found(self, conn: Any, source: str) -> Found | None:
        return conn.execute(f"SELECT body, at, version FROM {self.schema}.measured WHERE source = %s",
                            (source,)).fetchone()

    def _measure(self, source: str, version: str | None, good: Callable[[Found | None], bool]) -> Found:
        """Takes the measurement under a lock in the database, so another backend or tools/genie.sh does not count the
        same tables at the same time; whoever waited uses what the other one found."""
        with self.tables.connection() as conn, conn.transaction():
            locks.xact_lock(conn, "genie", self.schema, source)
            found = self._found(conn, source)
            if found and good(found):
                return found
            at, body = time.time(), measure(conn, source)
            conn.execute(f"INSERT INTO {self.schema}.measured VALUES (%s, %s, %s, %s) ON CONFLICT (source) DO UPDATE "
                         "SET at = EXCLUDED.at, version = EXCLUDED.version, body = EXCLUDED.body",
                         (source, at, version, json.dumps(body)))
            return body, at, version
