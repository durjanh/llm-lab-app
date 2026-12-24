"""Microsoft's Northwind Traders sample database in the lab's PostgreSQL (schema `northwind`), for Genie's second space:
downloaded once, checked against a pinned hash, loaded, and optionally scaled up with invented orders for load tests.

The data is not kept in this repository: its licence is not declared, so each machine downloads it (./tools/northwind.sh)
into generated/northwind/. The file is only run when its SHA-256 matches the one reviewed here, and it runs with
`search_path` set to the `northwind` schema alone, so its unqualified CREATE and DROP statements touch nothing else.

Scaling adds orders and lines to `orders_extra` and `order_details_extra`, which Genie's views read with the originals.
Each order is made from its own id with a seeded generator, so a stopped run carries on and the same size always gives
the same data. Orders get ids from 100000, past Northwind's own.
"""
from __future__ import annotations

import datetime as dt
import hashlib
import random
import time
import urllib.request
from functools import partial
from pathlib import Path
from typing import Any, Callable

from ..core.files import write_atomic
from ..core.parallel import run_parallel
from ..gateways import pg_locks as locks
from ..gateways.pgvector import connect
from .observability import percentile
from .shop_schema import check_schema

URL = "https://raw.githubusercontent.com/pthom/northwind_psql/master/northwind.sql"
SHA256 = "0ee30c01ba282f7194f38bf7f99cd6be0470b7ee5f67d0f7ca41fb058d735e0c"
SCHEMA = "northwind"
FIRST_EXTRA = 100000
BASE_LINES = 2155  # Northwind's own order lines
BATCH_ORDERS = 5000
FIRST_DAY, LAST_DAY = dt.date(1996, 7, 4), dt.date(1998, 5, 6)
DISCOUNTS = (0, 0, 0, 0, 0.05, 0.1, 0.15, 0.2, 0.25)

def extra_sql(schema: str = SCHEMA) -> str:
    """The tables the scaled-up orders go in, and Northwind's own order ids widened to int to match them: with one
    type on both sides, joins over the two together can hash instead of casting, sorting and spilling to disk. Each
    line's value is stored once, rather than worked out in numeric arithmetic for every row of every query."""
    # Only while it is still smallint: a column Genie's views read cannot be altered, even to the type it has.
    return f"""DO $$ BEGIN
  IF (SELECT data_type FROM information_schema.columns
      WHERE table_schema = '{schema}' AND table_name = 'orders' AND column_name = 'order_id') = 'smallint' THEN
    ALTER TABLE {schema}.order_details ALTER COLUMN order_id TYPE int;
    ALTER TABLE {schema}.orders ALTER COLUMN order_id TYPE int;
  END IF;
END $$;
CREATE TABLE IF NOT EXISTS {schema}.orders_extra (
  order_id int PRIMARY KEY, customer_id varchar(5), employee_id smallint, order_date date, required_date date,
  shipped_date date, ship_via smallint, freight real, ship_city varchar(15), ship_country varchar(15));
CREATE TABLE IF NOT EXISTS {schema}.order_details_extra (
  order_id int NOT NULL REFERENCES {schema}.orders_extra ON DELETE CASCADE, product_id smallint NOT NULL,
  unit_price real NOT NULL, quantity smallint NOT NULL, discount real NOT NULL, PRIMARY KEY (order_id, product_id));
CREATE INDEX IF NOT EXISTS orders_extra_date ON {schema}.orders_extra (order_date);
ALTER TABLE {schema}.order_details ADD COLUMN IF NOT EXISTS line_total numeric(12, 2)
  GENERATED ALWAYS AS (round((unit_price * quantity * (1 - discount))::numeric, 2)) STORED;
ALTER TABLE {schema}.order_details_extra ADD COLUMN IF NOT EXISTS line_total numeric(12, 2)
  GENERATED ALWAYS AS (round((unit_price * quantity * (1 - discount))::numeric, 2)) STORED;
CREATE INDEX IF NOT EXISTS order_details_extra_product ON {schema}.order_details_extra (product_id);"""


class NorthwindError(Exception):
    """Something a person can fix: a download that failed or changed, or a database that is not ready."""


def fetch(path: Path, opener: Callable[[str], Any] = urllib.request.urlopen) -> Path:
    """The SQL file, downloaded once into `path` and checked: a file whose hash differs from the reviewed one is
    refused, whether it was downloaded now or before."""
    if not path.exists():
        try:
            with opener(URL) as r:
                data = r.read()
        except OSError as exc:
            raise NorthwindError(f"Could not download Northwind from {URL}: {exc}") from exc
        write_atomic(path, data, mode=0o644)
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    if digest != SHA256:
        raise NorthwindError(f"{path.name} is not the reviewed Northwind file (its SHA-256 is {digest[:12]}…), so it "
                             "was not run. Delete it to download it again; if it still differs, the upstream file "
                             "changed and needs reviewing before SHA256 in services/northwind.py is updated.")
    return path


def loaded(conn: Any, schema: str = SCHEMA) -> bool:
    return bool(conn.execute("SELECT to_regclass(%s)", (f"{schema}.orders_extra",)).fetchone()[0])


def load(url: str, path: Path, reload: bool = False, schema: str = SCHEMA) -> dict[str, Any]:
    """Loads the checked file into the `northwind` schema, once; `reload` replaces it (and Genie's views over it, which
    ./tools/genie.sh makes again). Takes the lock the scaling takes, so the two never run at once."""
    schema, sql = check_schema(schema), fetch(path).read_text()
    with connect(url, 5, autocommit=True) as conn:
        with conn.transaction():
            locks.xact_lock(conn, schema, "load")
            fresh = reload or not loaded(conn, schema)
            if reload:
                conn.execute(f"DROP SCHEMA IF EXISTS {schema} CASCADE")
            if fresh:
                conn.execute(f"CREATE SCHEMA IF NOT EXISTS {schema}")
                conn.execute(f"SET LOCAL search_path = {schema}")
                conn.execute(sql)
            conn.execute(extra_sql(schema))  # every time, so a schema loaded by older code is brought up to date
        return {"loaded": fresh, **counts(conn, schema)}


def counts(conn: Any, schema: str = SCHEMA) -> dict[str, int]:
    one = lambda q: conn.execute(q).fetchone()[0]  # noqa: E731
    return {"orders": one(f"SELECT count(*) FROM {schema}.orders"),
            "lines": one(f"SELECT count(*) FROM {schema}.order_details"),
            "extra_orders": one(f"SELECT count(*) FROM {schema}.orders_extra"),
            "extra_lines": one(f"SELECT count(*) FROM {schema}.order_details_extra")}


def status(url: str, schema: str = SCHEMA) -> dict[str, Any]:
    with connect(url, 5, autocommit=True) as conn:
        if not loaded(conn, schema):
            return {"loaded": False}
        return {"loaded": True, **counts(conn, schema)}


def make_order(order_id: int, ref: dict[str, list]) -> tuple[tuple, list[tuple]]:
    """One invented order and its lines, the same every time for the same id: a real customer, employee, shipper and
    products at their list prices, within Northwind's own dates, and about one in ten shipped late."""
    rnd = random.Random(order_id)
    customer, city, country = rnd.choice(ref["customers"])
    day = FIRST_DAY + dt.timedelta(days=rnd.randrange((LAST_DAY - FIRST_DAY).days + 1))
    required = day + dt.timedelta(days=rnd.choice((14, 28, 28, 28, 42)))
    shipped = None if rnd.random() < 0.03 else day + dt.timedelta(days=rnd.choice(
        (1, 2, 3, 4, 5, 6, 7, 8, 9, 10) if rnd.random() < 0.9 else (30, 35, 40, 45)))
    order = (order_id, customer, rnd.choice(ref["employees"]), day, required, shipped, rnd.choice(ref["shippers"]),
             round(rnd.lognormvariate(3.3, 1.0), 2), city, country)
    lines = [(order_id, pid, price, rnd.randint(1, 60), rnd.choice(DISCOUNTS))
             for pid, price in rnd.sample(ref["products"], rnd.randint(1, min(5, len(ref["products"]))))]
    return order, lines


def _reference(conn: Any, schema: str = SCHEMA) -> dict[str, list]:
    return {"customers": conn.execute(f"SELECT customer_id, city, country FROM {schema}.customers ORDER BY 1").fetchall(),
            "employees": [r[0] for r in conn.execute(f"SELECT employee_id FROM {schema}.employees ORDER BY 1")],
            "shippers": [r[0] for r in conn.execute(f"SELECT shipper_id FROM {schema}.shippers ORDER BY 1")],
            "products": conn.execute(f"SELECT product_id, unit_price FROM {schema}.products ORDER BY 1").fetchall()}


def scale(url: str, lines: int, progress: Callable[[int, int], None] = lambda done, total: None,
          schema: str = SCHEMA) -> dict[str, Any]:
    """Adds invented orders until there are `lines` order lines in all (Northwind's own 2,155 included). A smaller
    number removes the invented ones and starts again; 0 removes them all. Committed in batches, so a stopped run
    keeps what it made and the same command carries on."""
    if lines < 0:
        raise NorthwindError("The number of order lines cannot be negative.")
    wanted = max(0, lines - BASE_LINES)
    with connect(url, 5, autocommit=True) as conn:
        if not loaded(conn, schema):
            raise NorthwindError("Northwind is not loaded yet. Run ./tools/northwind.sh first.")
        with locks.held(conn, schema, "load") as got:
            if not got:
                raise NorthwindError("Another load or scale of Northwind is running. Wait for it to finish.")
            have = counts(conn, schema)["extra_lines"]
            if wanted < have:
                conn.execute(f"TRUNCATE {schema}.order_details_extra, {schema}.orders_extra")
                have = 0
            ref = _reference(conn, schema)
            next_id = conn.execute(f"SELECT coalesce(max(order_id) + 1, {FIRST_EXTRA}) FROM {schema}.orders_extra"
                                   ).fetchone()[0]
            while have < wanted:
                orders, details = [], []
                while have < wanted and len(orders) < BATCH_ORDERS:
                    order, items = make_order(next_id, ref)
                    items = items[:wanted - have]
                    orders.append(order)
                    details.extend(items)
                    have += len(items)
                    next_id += 1
                with conn.transaction():
                    with conn.cursor().copy(f"COPY {schema}.orders_extra FROM STDIN") as copy:
                        for row in orders:
                            copy.write_row(row)
                    with conn.cursor().copy(f"COPY {schema}.order_details_extra FROM STDIN") as copy:
                        for row in details:
                            copy.write_row(row)
                progress(BASE_LINES + have, BASE_LINES + wanted)
            conn.execute(f"ANALYZE {schema}.orders_extra, {schema}.order_details_extra")
            return counts(conn, schema)


def load_test(run: Callable[[str], Any], queries: dict[str, str], concurrency: int, rounds: int) -> dict[str, Any]:
    """Runs every query `rounds` times, `concurrency` at once, as Genie's reader, and reports each query's times (median,
    95th percentile, slowest) and how many were stopped by the time limit or refused. Free: no model."""
    def timed(sql: str) -> tuple[float, str | None]:
        started = time.perf_counter()
        try:
            run(sql)
            error = None
        except Exception as exc:  # noqa: BLE001 - a refused or stopped query is a result here, not a crash
            error = str(exc)
        return (time.perf_counter() - started) * 1000, error

    names = [name for _ in range(rounds) for name in queries]
    results, wall, _ = run_parallel([partial(timed, queries[name]) for name in names], workers=concurrency,
                                    name="northwind-load")
    report = {}
    for name in queries:
        mine = [r for n, r in zip(names, results) if n == name]
        times = [ms for ms, error in mine if error is None]
        errors = [error for _, error in mine if error is not None]
        report[name] = {"ok": len(times), "failed": len(errors), "errors": sorted(set(errors))[:3],
                        **{key: round(percentile(times, p), 1) if times else None
                           for key, p in (("median_ms", 50), ("p95_ms", 95), ("max_ms", 100))}}
    return {"queries": report, "seconds": round(wall, 2), "concurrency": concurrency, "rounds": rounds}
