"""Northwind for Genie's second space: the download and its pinned hash, the invented orders, the load test, and
loading and scaling against a real PostgreSQL in a throwaway schema, with a small Northwind written here (the real file
is downloaded by tools/northwind.sh and not kept in the repository). The database tests are skipped when no database
answers; the rest need none."""
from __future__ import annotations

import hashlib
import importlib.util
import io
import secrets
import threading
from pathlib import Path
from typing import Any, Iterator

import psycopg
import pytest

from backend.app.services import northwind as nw
from backend.app.services.genie_db import GenieDb, GenieSqlError
from backend.app.services.genie_spaces import NORTHWIND
from backend.app.settings import Settings
from backend.tests.test_shop_pg import SKIP, URL

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("northwind_tool", ROOT / "tools" / "northwind.py")
tool = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tool)

# A small Northwind with the same tables and columns as the real one (unqualified names, as the real file has).
MINI = """SET client_min_messages = warning;
DROP TABLE IF EXISTS order_details;
DROP TABLE IF EXISTS orders;
CREATE TABLE categories (category_id smallint PRIMARY KEY, category_name varchar(15) NOT NULL, description text, picture bytea);
CREATE TABLE suppliers (supplier_id smallint PRIMARY KEY, company_name varchar(40) NOT NULL, contact_name varchar(30),
  contact_title varchar(30), address varchar(60), city varchar(15), region varchar(15), postal_code varchar(10),
  country varchar(15), phone varchar(24), fax varchar(24), homepage text);
CREATE TABLE products (product_id smallint PRIMARY KEY, product_name varchar(40) NOT NULL, supplier_id smallint,
  category_id smallint, quantity_per_unit varchar(20), unit_price real, units_in_stock smallint, units_on_order smallint,
  reorder_level smallint, discontinued integer NOT NULL);
CREATE TABLE customers (customer_id varchar(5) PRIMARY KEY, company_name varchar(40) NOT NULL, contact_name varchar(30),
  contact_title varchar(30), address varchar(60), city varchar(15), region varchar(15), postal_code varchar(10),
  country varchar(15), phone varchar(24), fax varchar(24));
CREATE TABLE employees (employee_id smallint PRIMARY KEY, last_name varchar(20) NOT NULL, first_name varchar(10) NOT NULL,
  title varchar(30), title_of_courtesy varchar(25), birth_date date, hire_date date, address varchar(60),
  city varchar(15), region varchar(15), postal_code varchar(10), country varchar(15), home_phone varchar(24),
  extension varchar(4), photo bytea, notes text, reports_to smallint, photo_path varchar(255));
CREATE TABLE shippers (shipper_id smallint PRIMARY KEY, company_name varchar(40) NOT NULL, phone varchar(24));
CREATE TABLE region (region_id smallint PRIMARY KEY, region_description varchar(60) NOT NULL);
CREATE TABLE territories (territory_id varchar(20) PRIMARY KEY, territory_description varchar(60) NOT NULL,
  region_id smallint NOT NULL);
CREATE TABLE employee_territories (employee_id smallint NOT NULL, territory_id varchar(20) NOT NULL,
  PRIMARY KEY (employee_id, territory_id));
CREATE TABLE orders (order_id smallint PRIMARY KEY, customer_id varchar(5), employee_id smallint, order_date date,
  required_date date, shipped_date date, ship_via smallint, freight real, ship_name varchar(40), ship_address varchar(60),
  ship_city varchar(15), ship_region varchar(15), ship_postal_code varchar(10), ship_country varchar(15));
CREATE TABLE order_details (order_id smallint NOT NULL REFERENCES orders, product_id smallint NOT NULL,
  unit_price real NOT NULL, quantity smallint NOT NULL, discount real NOT NULL, PRIMARY KEY (order_id, product_id));
INSERT INTO categories VALUES (1, 'Beverages', 'Soft drinks', NULL), (2, 'Condiments', 'Sauces', NULL);
INSERT INTO suppliers (supplier_id, company_name, country) VALUES (1, 'Exotic Liquids', 'UK'), (2, 'Tokyo Traders', 'Japan');
INSERT INTO products VALUES (1, 'Chai', 1, 1, '10 boxes', 18, 39, 0, 10, 0), (2, 'Aniseed Syrup', 2, 2, '12 bottles', 10, 0, 70, 25, 0);
INSERT INTO customers (customer_id, company_name, city, country) VALUES ('ALFKI', 'Alfreds', 'Berlin', 'Germany'),
  ('BONAP', 'Bon app', 'Marseille', 'France');
INSERT INTO employees (employee_id, last_name, first_name, title) VALUES (1, 'Davolio', 'Nancy', 'Sales Representative');
INSERT INTO shippers VALUES (1, 'Speedy Express', NULL), (2, 'United Package', NULL);
INSERT INTO region VALUES (1, 'Eastern');
INSERT INTO territories VALUES ('01581', 'Westboro', 1);
INSERT INTO employee_territories VALUES (1, '01581');
INSERT INTO orders (order_id, customer_id, employee_id, order_date, required_date, shipped_date, ship_via, freight,
  ship_city, ship_country) VALUES
  (10248, 'ALFKI', 1, '1997-01-02', '1997-01-30', '1997-01-10', 1, 32.38, 'Berlin', 'Germany'),
  (10249, 'BONAP', 1, '1997-02-02', '1997-02-16', '1997-02-20', 2, 11.61, 'Marseille', 'France');
INSERT INTO order_details VALUES (10248, 1, 18, 10, 0), (10249, 2, 10, 5, 0.1);
"""


@pytest.fixture
def mini(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """The small Northwind as the downloaded file, with its own hash as the reviewed one."""
    path = tmp_path / "northwind.sql"
    path.write_text(MINI)
    monkeypatch.setattr(nw, "SHA256", hashlib.sha256(MINI.encode()).hexdigest())
    return path


# ----- no database -----
def test_the_file_is_downloaded_once_and_refused_when_its_hash_differs(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list[str] = []

    def opener(url: str) -> io.BytesIO:
        calls.append(url)
        return io.BytesIO(MINI.encode())
    monkeypatch.setattr(nw, "SHA256", hashlib.sha256(MINI.encode()).hexdigest())
    path = tmp_path / "nw" / "northwind.sql"
    assert nw.fetch(path, opener) == path and nw.fetch(path, opener) == path
    assert calls == [nw.URL] and path.read_text() == MINI  # downloaded once
    path.write_text(MINI + "DROP TABLE customers;")
    with pytest.raises(nw.NorthwindError, match="not the reviewed Northwind file"):
        nw.fetch(path, opener)

    def offline(url: str) -> Any:
        raise OSError("no network")
    with pytest.raises(nw.NorthwindError, match="Could not download"):
        nw.fetch(tmp_path / "other.sql", offline)


def test_invented_orders_are_the_same_for_the_same_id_and_use_real_rows() -> None:
    ref = {"customers": [("ALFKI", "Berlin", "Germany"), ("BONAP", "Marseille", "France")], "employees": [1, 2],
           "shippers": [1, 2, 3], "products": [(1, 18.0), (2, 10.0), (3, 22.0), (4, 21.35), (5, 25.0)]}
    one, again = nw.make_order(100123, ref), nw.make_order(100123, ref)
    assert one == again and one != nw.make_order(100124, ref)
    orders = [nw.make_order(i, ref) for i in range(100000, 101000)]
    for (order_id, customer, employee, day, required, shipped, shipper, freight, city, country), lines in orders:
        assert (customer, city, country) in ref["customers"] and employee in ref["employees"]
        assert nw.FIRST_DAY <= day <= nw.LAST_DAY and required > day and freight > 0
        assert 1 <= len(lines) <= 5 and len({pid for _, pid, *_ in lines}) == len(lines)
    late = sum(1 for (o, _) in orders if o[5] and o[5] > o[4])
    unshipped = sum(1 for (o, _) in orders if o[5] is None)
    assert 30 < late < 200 and 0 < unshipped < 80


def test_the_load_test_times_each_query_and_counts_failures() -> None:
    seen: list[str] = []
    lock = threading.Lock()

    def run(sql: str) -> None:
        with lock:
            seen.append(sql)
        if sql == "bad":
            raise GenieSqlError("The query took longer than 5 seconds and was stopped.")
    r = nw.load_test(run, {"fast": "SELECT 1", "slow": "bad"}, concurrency=3, rounds=4)
    assert len(seen) == 8 and r["concurrency"] == 3 and r["rounds"] == 4
    assert r["queries"]["fast"]["ok"] == 4 and r["queries"]["fast"]["median_ms"] is not None
    assert r["queries"]["slow"] == {"ok": 0, "failed": 4, "errors": ["The query took longer than 5 seconds and was stopped."],
                                    "median_ms": None, "p95_ms": None, "max_ms": None}


def test_a_negative_size_is_refused() -> None:
    with pytest.raises(nw.NorthwindError, match="cannot be negative"):
        nw.scale(URL, -1)


# ----- a real database -----
db_test = pytest.mark.skipif(SKIP is not None, reason=SKIP or "")


@pytest.fixture
def schemas() -> Iterator[tuple[str, str]]:
    tag = secrets.token_hex(4)
    source, genie = f"nw_t_{tag}", f"genie_nwt_{tag}"
    try:
        yield source, genie
    finally:
        GenieDb(URL, NORTHWIND, schema=genie, source=source).drop()
        with psycopg.connect(URL, autocommit=True) as conn:
            conn.execute(f"DROP SCHEMA IF EXISTS {source} CASCADE")


@db_test
def test_load_then_scale_then_genie_reads_both_old_and_invented_orders(mini: Path, schemas: tuple[str, str]) -> None:
    source, genie = schemas
    assert nw.status(URL, source) == {"loaded": False}
    first = nw.load(URL, mini, schema=source)
    assert first == {"loaded": True, "orders": 2, "lines": 2, "extra_orders": 0, "extra_lines": 0}
    assert nw.load(URL, mini, schema=source)["loaded"] is False  # already there: not loaded twice
    db = GenieDb(URL, NORTHWIND, schema=genie, source=source)
    db.ensure()
    late = db.run("SELECT order_id, late, days_to_ship, freight_usd FROM orders ORDER BY 1")["rows"]
    assert late == [{"order_id": 10248, "late": False, "days_to_ship": 8, "freight_usd": 32.38},
                    {"order_id": 10249, "late": True, "days_to_ship": 18, "freight_usd": 11.61}]
    assert db.run("SELECT sum(line_total_usd) AS s FROM order_lines")["rows"] == [{"s": 225.0}]  # 180 + 50 less 10%
    assert db.run("SELECT discontinued FROM products WHERE product_id = 1")["rows"] == [{"discontinued": False}]
    with pytest.raises(GenieSqlError, match="can only read"):
        db.run(f"SELECT phone FROM {source}.customers")

    progress: list[tuple[int, int]] = []
    r = nw.scale(URL, 500, lambda done, total: progress.append((done, total)), schema=source)
    assert r["extra_lines"] == 500 - nw.BASE_LINES if 500 > nw.BASE_LINES else r["extra_lines"] == 0
    monkey_base = nw.BASE_LINES
    try:
        nw.BASE_LINES = 2  # this Northwind has 2 lines of its own
        r = nw.scale(URL, 300, lambda done, total: progress.append((done, total)), schema=source)
        assert r["extra_lines"] == 298 and progress[-1] == (300, 300)
        assert db.run("SELECT count(*) AS n FROM order_lines")["rows"] == [{"n": 300}]
        assert db.run("SELECT min(order_id) AS m FROM orders WHERE order_id >= 100000")["rows"] == [{"m": 100000}]
        again = nw.scale(URL, 300, schema=source)  # the same size: nothing to add
        assert again["extra_lines"] == 298
        smaller = nw.scale(URL, 100, schema=source)  # smaller: start again to the new size
        assert smaller["extra_lines"] == 98
        assert nw.scale(URL, 0, schema=source)["extra_lines"] == 0
    finally:
        nw.BASE_LINES = monkey_base
    assert nw.status(URL, source)["loaded"] is True
    db.ensure()  # a second set-up over the same data works (the order ids are already int)
    reloaded = nw.load(URL, mini, reload=True, schema=source)
    assert reloaded["loaded"] is True and reloaded["extra_lines"] == 0


@db_test
def test_scaling_needs_northwind_and_waits_for_another_load(mini: Path, schemas: tuple[str, str]) -> None:
    source, _ = schemas
    with pytest.raises(nw.NorthwindError, match="not loaded yet"):
        nw.scale(URL, 10, schema=source)
    nw.load(URL, mini, schema=source)
    from backend.app.gateways import pg_locks as locks

    with psycopg.connect(URL, autocommit=True) as other, locks.held(other, source, "load") as got:
        assert got
        with pytest.raises(nw.NorthwindError, match="Another load or scale"):
            nw.scale(URL, 10, schema=source)


# ----- tools/northwind.py -----
def settings(tmp_path: Path) -> Settings:
    return Settings(port=8000, budget_usd=1.0, frontend_dist=tmp_path, models_dir=tmp_path, sites_dir=tmp_path,
                    casework_dir=tmp_path, generated_dir=tmp_path / "generated")


class FakeNorthwindDb:
    def __init__(self, error: Exception | None = None, slow: bool = False) -> None:
        self.error, self.slow = error, slow

    def ensure(self) -> dict[str, Any]:
        if self.error:
            raise self.error
        return {"schema": "genie_northwind", "readers": ["genie_northwind_reader_andrew"], "views": list(NORTHWIND.views)}

    def run(self, sql: str, limit: int = 500) -> dict[str, Any]:
        if self.slow and "line_total_usd" in sql:
            raise GenieSqlError("The query took longer than 5 seconds and was stopped.")
        return {"rows": []}


def test_the_tool_sets_up_reports_scales_and_load_tests(tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: Any) -> None:
    s = settings(tmp_path)
    counts = {"loaded": True, "orders": 830, "lines": 2155, "extra_orders": 10, "extra_lines": 30}
    monkeypatch.setattr(tool.nw, "load", lambda url, path, reload=False: {**counts, "loaded": not reload or True})
    monkeypatch.setattr(tool.nw, "status", lambda url: counts)
    monkeypatch.setattr(tool.nw, "scale", lambda url, lines, progress: (progress(lines, lines), counts)[1])
    assert tool.main([], FakeNorthwindDb(), s) == 0
    assert "830 orders and 2,155 lines, plus 30 invented lines" in capsys.readouterr().out
    assert tool.main(["reload"], FakeNorthwindDb(), s) == 0
    assert tool.main(["status"], FakeNorthwindDb(), s) == 0
    assert "10 invented orders with 30 lines" in capsys.readouterr().out
    assert tool.main(["scale", "2185"], FakeNorthwindDb(), s) == 0
    assert "Northwind now has 2,185 order lines (30 invented)" in capsys.readouterr().out
    assert tool.main(["load", "--concurrency", "2", "--rounds", "1"], FakeNorthwindDb(), s) == 0
    out = capsys.readouterr().out
    assert "7 queries x 1 rounds, 2 at once" in out and "waiting for a turn" not in out
    assert tool.main(["load", "--concurrency", "9", "--rounds", "1"], FakeNorthwindDb(), s) == 0
    assert "One person runs 8 at a time, so these times include waiting for a turn." in capsys.readouterr().out
    assert tool.main(["load"], FakeNorthwindDb(slow=True), s) == 1
    out = capsys.readouterr().out
    assert "none finished" in out and "longer than 5 seconds" in out


def test_the_tool_says_what_to_run_when_something_is_missing(tmp_path: Path, monkeypatch: pytest.MonkeyPatch,
                                                             capsys: Any) -> None:
    s = settings(tmp_path)
    monkeypatch.setattr(tool.nw, "status", lambda url: {"loaded": False})
    assert tool.main(["status"], FakeNorthwindDb(), s) == 1
    assert "Run ./tools/northwind.sh" in capsys.readouterr().out

    def refuse(*a: Any, **k: Any) -> Any:
        raise nw.NorthwindError("Northwind is not loaded yet. Run ./tools/northwind.sh first.")
    monkeypatch.setattr(tool.nw, "scale", refuse)
    monkeypatch.setattr(tool.nw, "load", refuse)
    assert tool.main(["scale", "10"], FakeNorthwindDb(), s) == 1
    assert tool.main(["setup"], FakeNorthwindDb(), s) == 1
    assert capsys.readouterr().err.count("not loaded yet") == 2
    assert tool.file_path(s) == tmp_path / "generated" / "northwind" / "northwind.sql"
