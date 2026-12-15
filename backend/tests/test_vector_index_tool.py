"""tools/vector_index.py and vector-index.sh, which build, drop or measure the half-precision HNSW indexes without the
web server, on the vector page's fake store and embedder: every table gets its index, a second run is harmless, a
running build is reported, and recall prints as a table."""
from __future__ import annotations

import importlib.util
import subprocess
from pathlib import Path
from typing import Any

import pytest

from backend.app.services.vectordb import VectorDbService
from backend.tests.test_vectordb import FakeEmbedder, FakeStore

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("vector_index_tool", ROOT / "tools" / "vector_index.py")
tool = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tool)


class Store(FakeStore):
    def __init__(self, tables: list[str], build: dict[str, Any] | None = None, error: str = "") -> None:
        super().__init__()
        self.tables, self.build, self.error, self.calls = tables, build, error, []

    def status(self) -> dict[str, Any]:
        return {"error": self.error} if self.error else {"running": True, "tables": [{"name": t} for t in self.tables]}

    def build_half_index(self, dims: int) -> dict[str, Any]:
        self.calls.append(("build", dims))
        return self.build or super().build_half_index(dims)

    def drop_half_index(self, dims: int) -> dict[str, Any]:
        self.calls.append(("drop", dims))
        return super().drop_half_index(dims)


def svc(store: FakeStore, model: str = "nomic") -> VectorDbService:
    embedder = FakeEmbedder()
    embedder.model = model
    return VectorDbService(store, embedder, None, None)  # type: ignore[arg-type]


def test_build_and_drop_cover_every_vector_table(capsys: pytest.CaptureFixture[str]) -> None:
    store = Store(["chunks_768", "chunks_3", "shop_products"])
    assert tool.main(["build"], svc(store)) == 0
    assert tool.main(["drop"], svc(store)) == 0
    assert store.calls == [("build", 768), ("build", 3), ("drop", 768), ("drop", 3)]
    out = capsys.readouterr().out
    assert "chunks_768: half-precision index 1 KB (full 2 KB)" in out and "chunks_3: half-precision index dropped" in out


@pytest.mark.parametrize("build, said", [
    ({"built": False, "busy": True}, "another build is running"),
    ({"built": False, "error": "There is no chunks_768 table yet"}, "There is no chunks_768 table yet"),
])
def test_a_build_that_cannot_run_says_why(capsys: pytest.CaptureFixture[str], build: dict, said: str) -> None:
    assert tool.main(["build"], svc(Store(["chunks_768"], build))) == 0
    assert said in capsys.readouterr().out


def test_no_tables_and_a_stopped_database(capsys: pytest.CaptureFixture[str]) -> None:
    assert tool.main(["build"], svc(Store([]))) == 0
    assert "No vector tables yet" in capsys.readouterr().out
    assert tool.main(["build"], svc(Store([], error="PostgreSQL did not answer. Start it."))) == 1
    assert "Start it." in capsys.readouterr().err


def test_recall_prints_a_table_and_needs_the_embedding_model(capsys: pytest.CaptureFixture[str]) -> None:
    store = Store(["chunks_768"])
    store.half = True
    assert tool.main(["recall", "tickets", "--k", "3"], svc(store)) == 0
    out = capsys.readouterr().out
    assert "3 questions from tickets, top 3" in out and "agree 100%" in out and "     1     20%" in out
    assert tool.main(["recall", "tickets"], svc(store, model="")) == 1
    assert "./tools/local-model.sh --embed" in capsys.readouterr().err
    assert tool.size(None) == "none" and tool.size(2048) == "2 KB"


def test_the_script_prints_its_help_without_the_environment() -> None:
    r = subprocess.run(["bash", str(ROOT / "tools" / "vector-index.sh"), "--help"], capture_output=True, text=True)
    assert r.returncode == 0 and "recall tickets" in r.stdout and "CONCURRENTLY" not in r.stderr
    assert "vector_index.py build" in (ROOT / "tools" / "setup-local.sh").read_text()


def test_it_builds_its_service_from_the_settings_and_runs_as_a_script(monkeypatch: pytest.MonkeyPatch) -> None:
    import runpy
    import sys

    from backend.app.settings import Settings

    from backend.app.gateways.pgvector import PgVector

    monkeypatch.setattr(tool.cli, "local_embedder", lambda settings: FakeEmbedder())
    built = tool.cli.vector_service(Settings.from_env())  # shared with tools/vector_samples.py
    assert isinstance(built, VectorDbService) and isinstance(built.store, PgVector)
    monkeypatch.setattr(sys, "argv", ["vector_index.py", "--help"])
    with pytest.raises(SystemExit) as done:
        runpy.run_path(str(ROOT / "tools" / "vector_index.py"), run_name="__main__")
    assert done.value.code == 0


def test_a_drop_during_a_build_and_a_collection_with_nothing_to_measure(capsys: pytest.CaptureFixture[str]) -> None:
    class Busy(Store):
        def drop_half_index(self, dims: int) -> dict[str, Any]:
            return {"dropped": False, "busy": True}

        def index_lab(self, model: str, dims: int, collection: str, k: int) -> dict[str, Any]:
            return {"questions": 0, "k": k, "half_index": False, "precision_overlap": None, "recall": [],
                    "sizes": {"full": None, "half": None}}
    store = Busy(["chunks_768"])
    assert tool.main(["drop"], svc(store)) == 0
    assert "a build is running" in capsys.readouterr().out
    assert tool.main(["recall", "nosuch"], svc(store)) == 1
    assert "No chunks in collection nosuch" in capsys.readouterr().out


def test_recall_shows_the_rows_each_index_returned(capsys: pytest.CaptureFixture[str]) -> None:
    class Both(Store):
        def index_lab(self, model: str, dims: int, collection: str, k: int) -> dict[str, Any]:
            return {"questions": 2, "k": k, "half_index": True, "precision_overlap": 1.0,
                    "recall": [{"ef_search": 1, "full": 0.2, "full_returned": 1.0, "half": 0.0, "half_returned": 0.0}],
                    "sizes": {"full": 2048, "half": 1024}}
    assert tool.main(["recall", "tickets"], svc(Both(["chunks_768"]))) == 0
    assert "1.0 / 0.0" in capsys.readouterr().out


def test_recall_says_when_another_measurement_is_running(capsys: pytest.CaptureFixture[str]) -> None:
    class Busy(Store):
        def index_lab(self, model: str, dims: int, collection: str, k: int) -> dict[str, Any]:
            return {"busy": True}
    assert tool.main(["recall", "tickets"], svc(Busy(["chunks_768"]))) == 1
    assert "Another recall measurement is running" in capsys.readouterr().out
