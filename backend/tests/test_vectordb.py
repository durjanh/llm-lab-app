"""The vector database page: chunking, the SQL, and the routes, with a fake database and a fake embedder, so no
Docker and no cost. A last test runs against a real pgvector when one is running (./tools/vector-db.sh)."""
from __future__ import annotations

import math
import uuid
from datetime import date
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from backend.app.api import deps
from backend.app.gateways.claude import ClaudeGateway
from backend.app.gateways.pgvector import (Filters, Labels, PgVector, VectorDbUnavailable, create_sql, hybrid_sql,
                                           keyword_sql, literal, semantic_sql, table)
from backend.app.main import create_app
from backend.app.services.spend import SpendTracker
from backend.app.services.vectordb import CHUNK_CHARS, VectorDbService, chunk, cited, samples
from backend.app.settings import Settings
from backend.tests.test_aftercare import ScriptedClient, text
from backend.tests.test_api import LAB

WORDS = ["leave", "holiday", "sick", "blood", "fast", "pension"]


class FakeEmbedder:
    """A vector per text from the words it contains: texts sharing words point the same way."""
    model = "ai/fake-embed"

    def __init__(self) -> None:
        self.calls: list[tuple[int, str]] = []

    def status(self) -> dict[str, Any]:
        return {"configured": True, "running": True, "has_model": True, "model": self.model}

    def embed(self, texts: list[str], kind: str = "document") -> list[list[float]]:
        self.calls.append((len(texts), kind))
        out = []
        for t in texts:
            v = [float(t.lower().count(w)) for w in WORDS] + [0.1]
            n = math.sqrt(sum(x * x for x in v))
            out.append([x / n for x in v])
        return out


class FakeStore:
    """An in-memory stand-in for PgVector, ranking by dot product and by shared words."""

    def __init__(self, down: bool = False) -> None:
        self.rows: list[dict[str, Any]] = []
        self.down = down

    def _check(self) -> None:
        if self.down:
            raise VectorDbUnavailable("PostgreSQL did not answer. Start it with ./tools/vector-db.sh.")

    def status(self) -> dict[str, Any]:
        return {"running": not self.down, "where": "fake"}

    def add(self, model: str, dims: int, collection: str, source: str, chunks: list[str], vectors: list[list[float]],
            labels: Labels = Labels()) -> int:
        self._check()
        self.rows = [r for r in self.rows if (r["model"], r["collection"], r["source"]) != (model, collection, source)]
        self.rows += [{"model": model, "collection": collection, "source": source, "chunk": i, "content": c, "v": v,
                       "access": labels.access, "tags": list(labels.tags), "region": labels.region,
                       "published": labels.published, "metadata": labels.metadata}
                      for i, (c, v) in enumerate(zip(chunks, vectors))]
        return len(chunks)

    def sources(self, model: str, dims: int) -> list[dict[str, Any]]:
        self._check()
        seen: dict[tuple[str, str], int] = {}
        for r in self.rows:
            seen[(r["collection"], r["source"])] = seen.get((r["collection"], r["source"]), 0) + 1
        return [{"collection": c, "source": s, "chunks": n} for (c, s), n in seen.items()]

    def remove(self, model: str, dims: int, collection: str, source: str | None) -> int:
        self._check()
        keep = [r for r in self.rows if not (r["collection"] == collection and source in (None, r["source"]))]
        deleted, self.rows = len(self.rows) - len(keep), keep
        return deleted

    def search(self, model: str, dims: int, collection: str, text: str, vector: list[float], k: int,
               groups: list[str] | None = None, filters: Filters = Filters()) -> dict[str, Any]:
        self._check()
        self.last_groups, self.last_filters = groups, filters
        everything = [r for r in self.rows if r["collection"] == collection and r["model"] == model]
        f = filters
        rows = [r for r in everything if (groups is None or r["access"] in groups)
                and (not f.tags or set(f.tags) & set(r["tags"])) and (not f.region or r["region"] == f.region)
                and (not f.since or (r["published"] and r["published"] >= f.since))
                and (not f.until or (r["published"] and r["published"] <= f.until))
                and f.metadata.items() <= r["metadata"].items()]
        semantic = sorted(rows, key=lambda r: -sum(a * b for a, b in zip(r["v"], vector)))[:k]
        words = set(text.lower().split())
        keyword = [r for r in rows if words & set(r["content"].lower().split())][:k]
        shape = lambda rs: [{"source": r["source"], "chunk": r["chunk"], "content": r["content"]} for r in rs]  # noqa: E731
        return {"semantic": {"sql": "", "ms": 0, "rows": shape(semantic)},
                "keyword": {"sql": "", "ms": 0, "rows": shape(keyword)},
                "hybrid": {"sql": "", "ms": 0, "rows": shape(semantic)}, "plan": "",
                "visible": len(rows), "hidden": len(everything) - len(rows)}

    def candidates(self, model: str, dims: int, collection: str, vector: list[float], n: int,
                   groups: list[str] | None = None) -> list[dict[str, Any]]:
        self._check()
        rows = [{"source": r["source"], "chunk": r["chunk"], "content": r["content"], "vector": r["v"],
                 "similarity": sum(a * b for a, b in zip(r["v"], vector))} for r in self.rows
                if (r["model"], r["collection"]) == (model, collection) and (groups is None or r["access"] in groups)]
        return sorted(rows, key=lambda r: -r["similarity"])[:n]

    def plan_before(self, model: str, dims: int, collection: str, vector: list[float], k: int,
                    filters: Filters = Filters()) -> str | None:
        self._check()
        self.last_filters = filters
        return "Sort (no index)"

    def build_half_index(self, dims: int) -> dict[str, Any]:
        self._check()
        self.half = True
        return {"built": True, "ms": 5, "bytes": 1000, "full_bytes": 2000}

    def drop_half_index(self, dims: int) -> dict[str, Any]:
        self.half = False
        return {"dropped": True}

    def index_lab(self, model: str, dims: int, collection: str, k: int) -> dict[str, Any]:
        self._check()
        return {"questions": 3, "k": k, "half_index": getattr(self, "half", False), "precision_overlap": 1.0,
                "recall": [{"ef_search": 1, "full": 0.2, "full_returned": 1.0}], "sizes": {"full": 2000, "half": None}}


def test_chunks_keep_their_heading_and_stay_under_the_size() -> None:
    doc = "# Handbook\n\nIntro line.\n\n## Annual leave\n\n" + "You get 25 days a year. " * 60 + "\n\n## Pension\n\nThe firm adds 5%."
    chunks = chunk(doc)
    assert all(len(c) <= CHUNK_CHARS for c in chunks)
    assert chunks[0] == "# Handbook\nIntro line."
    leave = [c for c in chunks if "25 days" in c]
    assert len(leave) > 1 and all(c.startswith("## Annual leave\n") for c in leave)  # a long section is split...
    assert chunks[-1] == "## Pension\nThe firm adds 5%."  # ...and each chunk still says what it is about
    assert chunk("   \n\n  ") == []
    assert all(len(c) <= CHUNK_CHARS for c in chunk("x" * 3000))  # one huge word is still cut


def test_every_sample_set_loads_and_chunks() -> None:
    sets = samples()
    assert set(sets) == {"handbook", "medassist", "restricted", "tickets", "shop", "reviews"} and len(sets["medassist"]["documents"]) == 3
    assert {labels.access for labels in sets["restricted"]["labels"].values()} == {"hr", "managers"}
    assert set(sets["tickets"]["labels"]) == set(sets["tickets"]["documents"])
    assert all(chunk(t) for s in sets.values() for t in s["documents"].values())


def test_citations_outside_the_passages_are_caught() -> None:
    assert cited("Yes [1], and [3]. Also [1].", 3) == ([1, 3], [])
    assert cited("See [0] and [7].", 3) == ([], [0, 7])


def test_the_sql_filters_by_model_and_collection_and_sends_vectors_as_parameters() -> None:
    for sql in (semantic_sql(768), keyword_sql(768), hybrid_sql(768)):
        assert "chunks_768" in sql and "%(model)s" in sql and "%(collection)s" in sql
    assert "<=>" in semantic_sql(768) and "%(vector)s::vector" in semantic_sql(768)
    assert "FULL OUTER JOIN" in hybrid_sql(768) and "1.0 / (60 + s.place)" in hybrid_sql(768)
    assert literal([0.5, -0.25]) == "[0.5,-0.25]"
    for bad in (0, 5000, "768; DROP TABLE x"):
        with pytest.raises(ValueError):
            table(bad)  # type: ignore[arg-type]


def make(tmp_path: Path, store: Any, script: list | None = None) -> tuple[TestClient, Any, FakeEmbedder]:
    settings = Settings(port=8000, budget_usd=1.0, generated_dir=tmp_path, frontend_dist=tmp_path / "dist",
                        models_dir=tmp_path / "no-models")
    fake_claude = ScriptedClient(script or [])
    app = create_app(settings, client=fake_claude)
    embedder = FakeEmbedder()
    service = VectorDbService(store, embedder, ClaudeGateway(fake_claude), SpendTracker(1.0))
    app.dependency_overrides[deps.vectordb] = lambda: service
    return TestClient(app, base_url="http://localhost:8000"), fake_claude, embedder


def test_documents_are_added_searched_replaced_and_removed(tmp_path: Path) -> None:
    store = FakeStore()
    client, _, embedder = make(tmp_path, store)
    r = client.post("/api/vectordb/samples/handbook", headers=LAB)
    assert r.status_code == 200 and r.json()["chunks"] > 3
    doc = "## Leave\n\nYou get 25 days holiday leave.\n\n## Blood\n\nFast before a blood test only if told to."
    added = client.post("/api/vectordb/documents", headers=LAB, json={"collection": "mine", "source": "notes", "text": doc})
    assert added.json()["chunks"] == 2 and added.json()["dims"] == len(WORDS) + 1
    client.post("/api/vectordb/documents", headers=LAB, json={"collection": "mine", "source": "notes", "text": doc})
    assert sum(r["source"] == "notes" for r in store.rows) == 2  # the same name replaces, not duplicates

    found = client.post("/api/vectordb/search", headers=LAB, json={"collection": "mine", "query": "blood fast", "k": 1})
    assert found.status_code == 200
    assert found.json()["semantic"]["rows"][0]["content"].startswith("## Blood")
    assert embedder.calls[-1] == (1, "query")  # the question is embedded as a query, not a document

    status = client.get("/api/vectordb/status", headers=LAB).json()
    assert {"collection": "mine", "source": "notes", "chunks": 2} in status["sources"] and status["dims"] == 7
    assert "CREATE TABLE IF NOT EXISTS chunks_7" in status["create_sql"]

    assert client.post("/api/vectordb/remove", headers=LAB, json={"collection": "mine", "source": "notes"}).json() == {"deleted": 2}
    assert client.post("/api/vectordb/remove", headers=LAB, json={"collection": "handbook"}).json()["deleted"] > 3
    assert store.rows == []


def test_bad_input_and_a_stopped_database_get_clear_errors(tmp_path: Path) -> None:
    client, _, _ = make(tmp_path, FakeStore(down=True))
    r = client.post("/api/vectordb/search", headers=LAB, json={"collection": "mine", "query": "x"})
    assert r.status_code == 503 and "vector-db.sh" in r.json()["error"]["message"]
    assert client.post("/api/vectordb/search", json={"collection": "mine", "query": "x"}).status_code in (400, 403)
    assert client.post("/api/vectordb/search", headers=LAB, json={"collection": "a;b", "query": "x"}).status_code in (400, 422)
    assert client.post("/api/vectordb/search", headers=LAB, json={"collection": "a", "query": "x", "k": 50}).status_code in (400, 422)
    assert client.post("/api/vectordb/samples/nope", headers=LAB).status_code == 404


def test_an_answer_cites_the_passages_and_is_charged(tmp_path: Path) -> None:
    store = FakeStore()
    client, fake_claude, _ = make(tmp_path, store, [[text("Only if told to [1]. Not in [9].")]])
    client.post("/api/vectordb/documents", headers=LAB, json={
        "collection": "mine", "source": "notes", "text": "## Blood\n\nFast before a blood test only if told to."})
    r = client.post("/api/vectordb/answer", headers=LAB,
                    json={"collection": "mine", "query": "fast blood", "k": 3, "model": "claude-haiku-5-5"})
    body = r.json()
    assert r.status_code == 200 and body["cited"] == [1] and body["unknown"] == [9] and body["cost_usd"] > 0
    sent = fake_claude.calls[-1][1]
    assert "[1] (notes, chunk 0)" in sent["messages"][0]["content"] and "only the numbered passages" in sent["system"]
    # nothing found: no model call at all
    empty = client.post("/api/vectordb/answer", headers=LAB, json={"collection": "empty", "query": "x"}).json()
    assert empty["passages"] == [] and empty["model"] is None and len(fake_claude.calls) == 1


def test_against_a_real_pgvector_when_one_is_running() -> None:
    db = PgVector("postgresql://lab:lab@127.0.0.1:5433/vectors", connect_timeout_s=1)
    if not db.status().get("running"):
        pytest.skip("No pgvector on 127.0.0.1:5433 (./tools/vector-db.sh starts one).")
    model, collection = f"test-{uuid.uuid4().hex[:8]}", "pytest"
    try:
        db.add(model, 3, collection, "doc", ["annual leave is 25 days", "blood tests in the morning", "pension"],
               [[1, 0, 0], [0, 1, 0], [0, 0, 1]])
        found = db.search(model, 3, collection, "blood leave", [0.1, 0.9, 0], 2)
        assert [r["content"] for r in found["semantic"]["rows"]][0] == "blood tests in the morning"
        assert {r["content"] for r in found["keyword"]["rows"]} == {"annual leave is 25 days", "blood tests in the morning"}
        assert found["hybrid"]["rows"][0]["content"] == "blood tests in the morning"  # top in both lists
        assert "chunks_3" in found["plan"]
        # Row-level security, enforced by PostgreSQL: a reader outside the group never sees the row.
        db.add(model, 3, collection, "secret", ["salary bands"], [[0, 1, 0]], Labels("hr", ("pay",)))
        staff = db.search(model, 3, collection, "salary", [0, 1, 0], 5, ["everyone"])
        assert "salary bands" not in {r["content"] for r in staff["semantic"]["rows"]} and staff["hidden"] == 1
        hr = db.search(model, 3, collection, "salary", [0, 1, 0], 5, ["everyone", "hr"], Filters(tags=("pay",)))
        assert [r["content"] for r in hr["semantic"]["rows"]] == ["salary bands"] and hr["hidden"] == 0
    finally:
        import psycopg

        with psycopg.connect(db.url) as conn:  # the 3-number table exists only for this test
            conn.execute("DROP TABLE IF EXISTS chunks_3")


def test_a_reader_sees_only_what_their_groups_allow_and_tags_filter(tmp_path: Path) -> None:
    store = FakeStore()
    client, _, _ = make(tmp_path, store)
    client.post("/api/vectordb/samples/handbook", headers=LAB)
    loaded = client.post("/api/vectordb/samples/restricted", headers=LAB).json()
    assert loaded["collection"] == "handbook" and loaded["documents"] == 2
    assert {r["access"] for r in store.rows} == {"everyone", "hr", "managers"}
    ask = {"collection": "handbook", "query": "leave salary", "k": 20}
    staff = client.post("/api/vectordb/search", headers=LAB, json={**ask, "reader": "Sam (staff)"}).json()
    assert store.last_groups == ["everyone"] and staff["hidden"] > 0
    assert not any("Salary" in r["source"] or "Restructure" in r["source"] for r in staff["semantic"]["rows"])
    hr = client.post("/api/vectordb/search", headers=LAB, json={**ask, "reader": "Priya (HR)"}).json()
    assert any(r["source"] == "Salary bands 2026" for r in hr["semantic"]["rows"])
    assert not any(r["source"].startswith("Restructure") for r in hr["semantic"]["rows"])
    tagged = client.post("/api/vectordb/search", headers=LAB, json={**ask, "reader": "Priya (HR)", "tags": ["pay"]}).json()
    assert {r["source"] for r in tagged["semantic"]["rows"]} == {"Salary bands 2026"}
    assert client.post("/api/vectordb/search", headers=LAB, json={**ask, "reader": "Mallory"}).status_code == 400
    assert client.post("/api/vectordb/search", headers=LAB, json={**ask, "tags": ["Not A Tag!"]}).status_code in (400, 422)
    bad = {"collection": "x", "source": "y", "text": "z", "access": "everybody"}
    assert client.post("/api/vectordb/documents", headers=LAB, json=bad).status_code == 400


def test_an_answer_for_a_reader_never_sees_their_hidden_chunks(tmp_path: Path) -> None:
    store = FakeStore()
    client, fake, _ = make(tmp_path, store, [[text("The handbook does not give pay [1].")]])
    client.post("/api/vectordb/samples/restricted", headers=LAB)
    client.post("/api/vectordb/documents", headers=LAB, json={"collection": "handbook", "source": "notes",
                                                                 "text": "## Pay\n\nPay is reviewed in April."})
    client.post("/api/vectordb/answer", headers=LAB, json={"collection": "handbook", "query": "salary", "k": 10,
                                                           "model": "claude-haiku-5-5", "reader": "Sam (staff)"})
    prompt = fake.calls[-1][1]["messages"][0]["content"]
    assert "reviewed in April" in prompt and "£70,000" not in prompt and "Leeds" not in prompt


def test_two_adds_of_one_document_at_once_leave_it_once_on_a_real_pgvector() -> None:
    """The page's sample button and tools/vector-samples.sh (or two tabs) replacing the same document together: each
    used to delete nothing of the other's uncommitted rows and insert its own, leaving every chunk twice."""
    import threading

    db = PgVector("postgresql://lab:lab@127.0.0.1:5433/vectors", connect_timeout_s=1)
    if not db.status().get("running"):
        pytest.skip("No pgvector on 127.0.0.1:5433 (./tools/vector-db.sh starts one).")
    model = f"test-{uuid.uuid4().hex[:8]}"
    chunks, vectors = [f"chunk {i}" for i in range(200)], [[1, 0, 0]] * 200
    barrier = threading.Barrier(4)
    errors: list[BaseException] = []

    def add() -> None:
        barrier.wait()
        try:
            db.add(model, 3, "pytest", "doc", chunks, vectors)
        except BaseException as exc:  # noqa: BLE001  (e.g. two creating the table at once: "already exists")
            errors.append(exc)
    try:
        threads = [threading.Thread(target=add) for _ in range(4)]
        for t in threads:
            t.start()
        for t in threads:
            t.join(60)
        assert errors == []
        rows = [r for r in db.sources(model, 3) if r["source"] == "doc"]
        assert len(rows) == 1 and rows[0]["chunks"] == 200, rows
    finally:
        import psycopg

        with psycopg.connect(db.url) as conn:  # the 3-number table exists only for tests: dropped, so the next
            conn.execute("DROP TABLE IF EXISTS chunks_3")  # run creates it again, at once from four threads


def test_only_the_filters_set_reach_the_sql_each_naming_its_index() -> None:
    assert Filters().sql() == ""
    every = Filters(("pay",), "UK", date(2026, 1, 1), date(2026, 6, 30), {"priority": "high"})
    lines = [line.strip() for line in every.sql().splitlines() if line.strip()]
    assert lines == ["-- GIN on tags: any of these", "AND tags && %(tags)s::text[]",
                     "-- B-tree on (region, published)", "AND region = %(region)s",
                     "-- the same B-tree, as a range", "AND published >= %(since)s", "AND published <= %(until)s",
                     "-- GIN on metadata: contains these", "AND metadata @> %(metadata)s::jsonb"]
    assert every.params()["metadata"] == '{"priority": "high"}'
    assert "%(region)s IS NULL" not in semantic_sql(768, every)  # a plain condition the planner can match
    assert "ORDER BY embedding <-> %(vector)s::vector" in semantic_sql(768, every, "<->")
    assert "\n    AND region = %(region)s" in hybrid_sql(768, every)  # indented inside the CTEs
    # Found in review: each filter line ends in a comment, so a condition after one on its line was commented out.
    for line in hybrid_sql(768, every).splitlines() + keyword_sql(768, every).splitlines():
        if "tsv @@ query" in line:
            assert "--" not in line.split("tsv @@ query")[0], line
    with pytest.raises(ValueError):
        semantic_sql(768, every, "<#>")
    ddl = create_sql(768)
    assert "CREATE INDEX IF NOT EXISTS chunks_768_region_published ON chunks_768 (region, published)" in ddl
    assert "USING gin (metadata jsonb_path_ops)" in ddl and "ADD COLUMN IF NOT EXISTS metadata jsonb" in ddl


def test_the_tickets_sample_carries_regions_dates_and_metadata_and_filters_narrow_the_search(tmp_path: Path) -> None:
    store = FakeStore()
    client, _, _ = make(tmp_path, store)
    loaded = client.post("/api/vectordb/samples/tickets", headers=LAB).json()
    assert loaded == {**loaded, "collection": "tickets", "documents": 12}
    assert {r["region"] for r in store.rows} == {"UK", "EU", "US"} and all(r["published"] for r in store.rows)
    ask = {"collection": "tickets", "query": "payment invoice", "k": 20}
    found = client.post("/api/vectordb/search", headers=LAB, json={
        **ask, "region": "UK", "since": "2026-03-01", "until": "2026-04-30", "metadata": {"priority": "high"}}).json()
    assert {r["source"] for r in found["semantic"]["rows"]} == {"T-1001 Invoice shows the wrong VAT rate",
                                                                "T-1004 Cannot sign in after a password reset"}
    assert store.last_filters == Filters((), "UK", date(2026, 3, 1), date(2026, 4, 30), {"priority": "high"})
    status = client.get("/api/vectordb/status", headers=LAB).json()
    assert status["regions"] == ["UK", "EU", "US"] and status["samples"]["tickets"]["documents"] == 12


@pytest.mark.parametrize("body, code", [
    ({"region": "Mars"}, 400),
    ({"since": "2026-05-01", "until": "2026-04-01"}, 400),
    ({"metadata": {"Not A Key": "x"}}, 400),
    ({"metadata": {f"k{i}": "v" for i in range(9)}}, 400),
    ({"since": "not a date"}, 400),
])
def test_bad_filters_are_refused(tmp_path: Path, body: dict, code: int) -> None:
    client, _, _ = make(tmp_path, FakeStore())
    r = client.post("/api/vectordb/search", headers=LAB, json={"collection": "tickets", "query": "x", **body})
    assert r.status_code == code, r.text


def test_a_document_keeps_the_region_date_and_metadata_it_was_given(tmp_path: Path) -> None:
    store = FakeStore()
    client, _, _ = make(tmp_path, store)
    r = client.post("/api/vectordb/documents", headers=LAB, json={
        "collection": "notes", "source": "n", "text": "## Note\n\nA note.", "region": "EU", "published": "2026-02-03",
        "metadata": {"team": "ops"}})
    assert r.status_code == 200 and r.json()["region"] == "EU" and r.json()["published"] == "2026-02-03"
    assert store.rows[0]["metadata"] == {"team": "ops"} and store.rows[0]["published"] == date(2026, 2, 3)
    bad = client.post("/api/vectordb/documents", headers=LAB, json={"collection": "notes", "source": "n",
                                                                       "text": "x", "region": "Mars"})
    assert bad.status_code == 400


def test_filters_plans_and_sizes_on_a_real_pgvector() -> None:
    """The indexes for the whole query, watched in the plans: before the HNSW index (dropped inside a rolled-back
    transaction), once it ranks the rows, once the B-tree narrows them first, and sorted by Euclidean distance, which
    the cosine index cannot serve."""
    import psycopg

    db = PgVector("postgresql://lab:lab@127.0.0.1:5433/vectors", connect_timeout_s=1)
    if not db.status().get("running"):
        pytest.skip("No pgvector on 127.0.0.1:5433 (./tools/vector-db.sh starts one).")
    model = f"test-{uuid.uuid4().hex[:8]}"
    try:
        db.add(model, 3, "pytest", "uk", ["a printer jam"], [[1, 0, 0]],
               Labels(region="UK", published=date(2026, 3, 1), metadata={"priority": "high"}))
        db.add(model, 3, "pytest", "eu", ["a login problem"], [[0, 1, 0]],
               Labels(region="EU", published=date(2026, 5, 1), metadata={"priority": "low"}))
        found = db.search(model, 3, "pytest", "jam", [1, 0, 0], 5, ["everyone"],
                          Filters(region="UK", since=date(2026, 1, 1), metadata={"priority": "high"}))
        [row] = found["semantic"]["rows"]
        assert (row["source"], row["region"], row["published"], row["metadata"]) == (
            "uk", "UK", "2026-03-01", {"priority": "high"})
        assert "Index Scan using chunks_3_embedding" in found["plan_ranked"] and "Order By" in found["plan_ranked"]
        assert "chunks_3_region_published" in found["plan_filtered"]
        assert "embedding <-> " in found["plan_euclidean"] and "chunks_3_embedding" not in found["plan_euclidean"]
        assert "JIT:" not in found["plan_euclidean"] and "plan_before" not in found  # asked for on its own
        before = db.plan_before(model, 3, "pytest", [1, 0, 0], 5, Filters(region="UK"))
        assert before and "chunks_3_embedding" not in before and "Sort" in before
        # The index was only ever dropped inside a rolled-back transaction: it is still there.
        with psycopg.connect(db.url) as conn:
            assert conn.execute("SELECT to_regclass('chunks_3_embedding')").fetchone()[0] == "chunks_3_embedding"
            # A table in use cannot be locked to drop the index for a moment: no "before" plan, and no wait.
            conn.execute("SELECT count(*) FROM chunks_3")  # holds a lock until this transaction ends
            assert db.plan_before(model, 3, "pytest", [1, 0, 0], 5) is None
            assert "plan_filtered" not in db.search(model, 3, "pytest", "jam", [1, 0, 0], 5)
        with psycopg.connect(db.url, autocommit=True) as other:  # one at a time: a second request does not queue
            other.execute("SELECT pg_advisory_lock(hashtext('llm-lab:pgvector:chunks_3:plan-before'))")
            assert db.plan_before(model, 3, "pytest", [1, 0, 0], 5) is None
        with psycopg.connect(db.url) as conn:  # an index missing or named otherwise: no plan, not an error
            conn.execute("ALTER INDEX chunks_3_embedding RENAME TO chunks_3_vectors")
        assert db.plan_before(model, 3, "pytest", [1, 0, 0], 5) is None
        with psycopg.connect(db.url) as conn:
            conn.execute("ALTER INDEX chunks_3_vectors RENAME TO chunks_3_embedding")
        status = db.status()
        sizes = next(t for t in status["tables"] if t["name"] == "chunks_3")["indexes"]
        assert {"chunks_3_embedding", "chunks_3_region_published", "chunks_3_metadata"} <= {i["name"] for i in sizes}
        assert status["settings"]["shared_buffers"]["bytes"] > 0 and "maintenance_work_mem" in status["settings"]
        assert db.sources(model, 3)[0]["metadata"] in ({"priority": "high"}, {"priority": "low"})
    finally:
        with psycopg.connect(db.url) as conn:
            conn.execute("DROP TABLE IF EXISTS chunks_3")


def test_the_plan_before_the_index_is_asked_for_on_its_own(tmp_path: Path) -> None:
    store = FakeStore()
    client, _, _ = make(tmp_path, store)
    r = client.post("/api/vectordb/plan-before", headers=LAB, json={"collection": "tickets", "query": "invoice",
                                                                       "region": "UK"})
    assert r.json() == {"plan": "Sort (no index)"} and store.last_filters.region == "UK"
    for bad in ({"region": "Mars"}, {"since": "2026-05-01", "until": "2026-04-01"}):  # checked as search checks them
        assert client.post("/api/vectordb/plan-before", headers=LAB,
                           json={"collection": "tickets", "query": "x", **bad}).status_code == 400


def test_the_index_lab_builds_measures_and_drops_through_the_api(tmp_path: Path) -> None:
    store = FakeStore()
    client, _, _ = make(tmp_path, store)
    assert client.post("/api/vectordb/half-index", headers=LAB, json={"action": "build"}).json()["built"] is True
    lab = client.post("/api/vectordb/index-lab", headers=LAB, json={"collection": "tickets", "k": 3}).json()
    assert lab["half_index"] is True and lab["k"] == 3
    assert client.post("/api/vectordb/half-index", headers=LAB, json={"action": "drop"}).json() == {"dropped": True}
    assert client.post("/api/vectordb/half-index", headers=LAB, json={"action": "explode"}).status_code == 400
    assert client.post("/api/vectordb/index-lab", headers=LAB, json={"collection": "tickets", "k": 50}).status_code == 400


def test_the_index_lab_on_a_real_pgvector() -> None:
    """Half precision beside full precision, and recall as ef_search rises, measured for real. Found while building
    it: psycopg prepares a statement on its fifth run and PostgreSQL keeps a prepared plan whatever the settings say
    later, so every "HNSW" measurement reused the exact search's plan and reported full recall at ef_search 1."""
    import psycopg

    db = PgVector("postgresql://lab:lab@127.0.0.1:5433/vectors", connect_timeout_s=1)
    if not db.status().get("running"):
        pytest.skip("No pgvector on 127.0.0.1:5433 (./tools/vector-db.sh starts one).")
    model = f"test-{uuid.uuid4().hex[:8]}"
    try:
        assert db.build_half_index(3)["error"].startswith("There is no chunks_3 table")
        vectors = [[math.cos(i / 3), math.sin(i / 3), (i % 5) / 5] for i in range(30)]
        db.add(model, 3, "pytest", "doc", [f"chunk {i}" for i in range(30)], vectors)
        built = db.build_half_index(3)
        assert built["built"] and built["bytes"] and built["full_bytes"]
        assert db.build_half_index(3)["built"]  # again: already there, nothing to do
        with psycopg.connect(db.url, autocommit=True) as other:  # one build at a time, and no drop during one
            other.execute("SELECT pg_advisory_lock(hashtext('llm-lab:pgvector:chunks_3:half-index'))")
            assert db.build_half_index(3) == {"built": False, "busy": True}
            assert db.drop_half_index(3) == {"dropped": False, "busy": True}
            other.execute("SELECT pg_advisory_lock(hashtext('llm-lab:pgvector:chunks_3:index-lab'))")
            assert db.index_lab(model, 3, "pytest", 5) == {"busy": True}  # one measurement at a time
        assert db.index_lab(model, 3, "nosuch", 5) == {  # nothing to measure, said plainly rather than 0% everywhere
            "questions": 0, "k": 5, "half_index": True, "precision_overlap": None, "recall": [],
            "sizes": {"full": db.index_lab(model, 3, "nosuch", 5)["sizes"]["full"], "half": built["bytes"]}}
        real = db._index_bytes
        db._index_bytes = lambda conn, name: None if name.endswith("_half") else real(conn, name)  # type: ignore
        assert db.build_half_index(3)["error"].startswith("The half-precision index was left invalid")
        db._index_bytes = real  # type: ignore
        lab = db.index_lab(model, 3, "pytest", 5)
        assert lab["questions"] == 20 and lab["half_index"] and lab["precision_overlap"] > 0.9
        first = lab["recall"][0]
        assert first["ef_search"] == 1 and first["full_returned"] <= 1 and first["full"] <= 0.2  # the index ran
        assert lab["recall"][-1]["full"] >= first["full"] and "half" in first
        assert any(i["name"] == "chunks_3_embedding_half"
                   for t in db.status()["tables"] if t["name"] == "chunks_3" for i in t["indexes"])
        assert db.drop_half_index(3) == {"dropped": True}
        assert db.index_lab(model, 3, "pytest", 5)["half_index"] is False
    finally:
        with psycopg.connect(db.url) as conn:
            conn.execute("DROP TABLE IF EXISTS chunks_3")


def test_a_shared_default_cannot_be_changed_through_its_metadata() -> None:
    """Found in review: frozen dataclasses with a dict field, used as shared defaults, could be changed in place."""
    for default in (Labels(), Filters()):
        with pytest.raises(TypeError):
            default.metadata["priority"] = "high"  # type: ignore[index]
    assert Filters(metadata={"a": "b"}).params()["metadata"] == '{"a": "b"}'


def test_the_lab_leaves_out_iterative_scans_on_a_pgvector_without_them(monkeypatch: pytest.MonkeyPatch) -> None:
    """pgvector before 0.8 has no hnsw.iterative_scan: setting it would fail the whole measurement."""
    import psycopg

    db = PgVector("postgresql://lab:lab@127.0.0.1:5433/vectors", connect_timeout_s=1)
    if not db.status().get("running"):
        pytest.skip("No pgvector on 127.0.0.1:5433 (./tools/vector-db.sh starts one).")
    model = f"test-{uuid.uuid4().hex[:8]}"
    sent: list[str] = []
    real = psycopg.Connection.execute

    def execute(self: Any, query: Any, *args: Any, **kwargs: Any) -> Any:
        text_ = str(query)
        if "current_setting('hnsw.iterative_scan', true)" in text_:
            query = "SELECT NULL"  # as an older pgvector answers: no such setting
        sent.append(text_)
        return real(self, query, *args, **kwargs)
    try:
        db.add(model, 3, "pytest", "doc", ["a", "b", "c"], [[1, 0, 0], [0, 1, 0], [0, 0, 1]])
        monkeypatch.setattr(psycopg.Connection, "execute", execute)
        lab = db.index_lab(model, 3, "pytest", 2)
        assert lab["questions"] == 3 and not any("iterative_scan = off" in q for q in sent)
    finally:
        monkeypatch.undo()
        with psycopg.connect(db.url) as conn:
            conn.execute("DROP TABLE IF EXISTS chunks_3")
