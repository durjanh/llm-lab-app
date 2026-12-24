"""tools/genie.py, the script that sets up the Genie lab's spaces without the web server, on stand-ins for the
databases and the documents; and tools/genie.sh, run for real for its help."""
from __future__ import annotations

import importlib.util
import subprocess
from pathlib import Path
from typing import Any

from backend.app.core.errors import ApiError
from backend.app.services.genie_db import GenieSqlError
from backend.tests.test_genie import FakeDb, FakeDocs

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("genie_tool", ROOT / "tools" / "genie.py")
tool = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tool)


class Cache:
    """The table of saved answers, made or not."""
    schema, keep_s, made = "genie_cache", 3600, 0

    def __init__(self, on: bool = True):
        self.on = on

    def ensure(self) -> None:
        self.made += 1


class Boards:
    """The dashboards' tables."""
    schema = "genie_boards"

    def ensure(self) -> None:
        pass


class Sizes:
    """The measurements."""

    def get(self, source: str, version: str | None, fresh: bool) -> dict[str, Any]:
        if version == "too big":
            raise ApiError(503, "not_measured", "The database could not be measured just now.")
        assert version == "v1" and fresh  # the data as it is now, counted now
        return {"rows": 6_666_493, "data_bytes": 436 * 1024 ** 2, "index_bytes": 1024 ** 2,
                "tables": [{"count_ms": 900.0}, {"count_ms": 300.0}]}


def dbs() -> dict[str, FakeDb]:
    made = {"shop": FakeDb(), "northwind": FakeDb()}
    for key, db in made.items():
        db.source = key
    return made


def main(argv: list[str], d: dict[str, FakeDb], docs: Any = None, cache: Any = None) -> int:
    return tool.main(argv, d, docs, cache, Boards(), Sizes())


def test_setup_makes_every_spaces_views_and_loads_the_shops_documents(capsys: Any) -> None:
    assert main(["setup"], dbs(), FakeDocs(), Cache()) == 0
    out = capsys.readouterr().out
    assert "shop: 5 views" in out and "northwind: 5 views" in out
    assert "northwind: 6,666,493 records in 2 tables, 437 MB, counted in 1,200 ms." in out
    assert out.count("policy documents, 2 loaded (7 chunks)") == 1  # only the shop has documents


def test_setup_makes_the_table_of_saved_answers_unless_they_are_switched_off(capsys: Any) -> None:
    cache, off = Cache(), Cache(on=False)
    assert main(["setup"], dbs(), FakeDocs(), cache) == 0 and cache.made == 1
    assert "genie_cache.entries (kept for 60 minutes)" in capsys.readouterr().out
    assert main(["setup"], dbs(), FakeDocs(), off) == 0 and off.made == 0
    assert "Saved answers" not in capsys.readouterr().out


def test_a_space_whose_data_is_missing_is_skipped_with_what_to_run(capsys: Any) -> None:
    d = dbs()
    d["northwind"].ensure_error = GenieSqlError("Northwind is not loaded yet. Run ./tools/northwind.sh first.")
    assert main([], d, FakeDocs(), Cache()) == 0  # the shop still worked
    assert "northwind: skipped. Northwind is not loaded yet" in capsys.readouterr().out
    d["shop"].ensure_error = GenieSqlError("Run ./tools/shop-data.sh first.")
    assert main(["setup"], d, FakeDocs(), Cache()) == 1  # nothing worked
    capsys.readouterr()
    docs = FakeDocs()
    docs.error = ApiError(503, "local_embeddings_unavailable", "The embedding model did not answer.")
    assert main(["setup", "shop"], dbs(), docs, Cache()) == 0
    out = capsys.readouterr().out
    assert "policy documents not loaded: The embedding model did not answer." in out and "northwind" not in out


def test_a_size_that_cannot_be_measured_stops_nothing(capsys: Any) -> None:
    d = dbs()
    d["shop"].version = "too big"
    assert main(["setup"], d, FakeDocs(), Cache()) == 0
    out = capsys.readouterr().out
    assert "shop: size not measured: The database could not be measured just now." in out
    assert "policy documents, 2 loaded" in out and "northwind: 6,666,493 records" in out


def test_status_says_which_spaces_are_set_up(capsys: Any) -> None:
    d = dbs()
    assert main(["status"], d) == 0
    assert all(db.closed for db in d.values())
    assert "shop: products (1 rows)" in capsys.readouterr().out
    d["shop"].describe_error = GenieSqlError("Genie's reader is not set up.")
    d["northwind"].is_ready = False
    assert main(["status"], d) == 1
    out = capsys.readouterr()
    assert "reader is not set up" in out.err and "northwind: views not set up. Run ./tools/genie.sh setup northwind." in out.out


def test_the_shell_scripts_print_their_help() -> None:
    for script, words in (("genie.sh", "Sets up the Genie lab (/genie)"), ("northwind.sh", "Northwind Traders sample")):
        r = subprocess.run(["bash", str(ROOT / "tools" / script), "--help"], capture_output=True, text=True, cwd=ROOT,
                           timeout=30)
        assert r.returncode == 0 and words in r.stdout, script


def test_a_new_machine_gets_northwind_and_genie_from_setup_local() -> None:
    text = (ROOT / "tools" / "setup-local.sh").read_text()
    shop, northwind, genie = (text.index("tools/shop_data.py generate"), text.index("tools/northwind.py setup"),
                              text.index("tools/genie.py setup"))
    assert shop < northwind < genie  # the data first, then Genie's views over it


def test_both_scripts_run_as_programs(monkeypatch: Any, capsys: Any) -> None:
    import runpy

    import pytest

    for script in ("genie.py", "northwind.py"):
        monkeypatch.setattr("sys.argv", [script, "--help"])
        with pytest.raises(SystemExit) as done:
            runpy.run_path(str(ROOT / "tools" / script), run_name="__main__")
        assert done.value.code == 0 and "usage:" in capsys.readouterr().out
