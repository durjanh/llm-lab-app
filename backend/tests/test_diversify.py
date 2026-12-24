"""Diversified search on the vector database page: the sampling rules on small pools worked out by hand, the route with
a fake database and embedder, and the pool read from a real pgvector when one is running (./tools/vector-db.sh)."""
from __future__ import annotations

import uuid
from pathlib import Path
from typing import Any

import numpy as np
import pytest
from fastapi.testclient import TestClient

from backend.app.gateways.pgvector import Labels, PgVector
from backend.app.services import diversify, reviews_sample
from backend.app.services.vectordb import chunk, samples
from backend.tests.test_api import LAB
from backend.tests.test_vectordb import FakeEmbedder, FakeStore, make

# One topic (0) crowding out two others: the nearest four are all topic 0.
RELEVANCE = [0.80, 0.78, 0.76, 0.74, 0.70, 0.60, 0.50]
TOPICS = [0, 0, 0, 0, 1, 2, 1]


def test_topic_sampling_lets_in_other_topics_within_the_factor_of_the_leaders_candidate() -> None:
    # Round 1: topic 0 gives 0.80, so the floor at 0.2 is 0.64: topic 1 (0.70) is in, topic 2 (0.60) is not. Rounds 2
    # and 3 (floors 0.624 and 0.608) let in neither. Round 4: 0.74, floor 0.592: topic 2 is in.
    assert diversify.diverse(RELEVANCE, TOPICS, 7, 0.2) == [0, 4, 1, 2, 3, 5, 6]
    assert diversify.diverse(RELEVANCE, TOPICS, 3, 1) == [0, 4, 5]  # everything may come in: one of each
    assert diversify.diverse([], [], 5, 0.2) == []


def test_a_factor_of_zero_is_plain_similarity_order_whatever_the_topics() -> None:
    """Microsoft says so of its own. Found while testing: with the floor set by the candidate after the leader's, a
    topic's best could go ahead of a better one still waiting in another topic."""
    rng = np.random.default_rng(3)
    for _ in range(50):
        relevance = sorted(rng.uniform(-1, 1, 30).tolist(), reverse=True)  # below zero too
        topics = rng.integers(0, 5, 30).tolist()
        assert diversify.diverse(relevance, topics, 30, 0) == list(range(30))
        for factor in (0.2, 1):  # and a higher factor only reorders: nothing is lost or repeated
            assert sorted(diversify.diverse(relevance, topics, 30, factor)) == list(range(30))


def test_balanced_takes_the_nearest_and_the_sampled_in_turn_each_once() -> None:
    # nearest 0 1 2 3, sampled 0 4 1 2: 0, 0, 1, 4, 2, 1, 3, 2 without the repeats
    assert diversify.balanced(RELEVANCE, TOPICS, 4) == [0, 1, 4, 2]
    assert diversify.balanced([0.5], [0], 4) == [0]


def test_mmr_marks_down_what_is_like_a_result_already_picked() -> None:
    vectors = np.array([[1, 0], [1, 0.01], [0.6, 0.8]])
    relevance = [0.9, 0.89, 0.7]
    assert diversify.mmr(vectors, relevance, 2, 0.5) == [0, 2]  # the near copy waits
    assert diversify.mmr(vectors, relevance, 3, 1) == [0, 1, 2]  # relevance only
    assert diversify.mmr(vectors, relevance, 9, 0) == [0, 2, 1]  # variety only, and no more than there are


def test_groups_are_found_from_the_vectors_alone_and_are_the_same_every_time() -> None:
    rng = np.random.default_rng(1)
    lean = np.full(8, 5.0)  # every vector leans the same way, as text embeddings do
    vectors = np.array([lean + 3 * np.eye(8)[i % 3] + rng.normal(0, 0.05, 8) for i in range(30)])
    groups = diversify.grouped(vectors, 3)
    assert groups == [f"Group {i % 3 + 1}" for i in range(30)]
    assert diversify.grouped(vectors, 3) == groups
    names, middles = diversify.centres(vectors, groups)
    assert names == ["Group 1", "Group 2", "Group 3"]
    assert diversify.nearest(vectors, middles).tolist() == [i % 3 for i in range(30)]


def test_fewer_different_vectors_than_groups_is_not_an_error() -> None:
    assert diversify.grouped(np.ones((5, 4)), 3) == ["Group 1"] * 5
    assert diversify.grouped(np.array([[1.0, 0], [0, 1], [1, 0]]), 8) == ["Group 1", "Group 2", "Group 1"]
    assert diversify.grouped(np.array([[1.0, 2.0]]), 4) == ["Group 1"]


def test_a_group_emptied_part_way_keeps_its_centre(monkeypatch: pytest.MonkeyPatch) -> None:
    real, calls = diversify.nearest, []

    def nearest(vectors: np.ndarray, middles: np.ndarray) -> np.ndarray:
        calls.append(len(middles))
        return np.zeros(len(vectors), dtype=int) if len(calls) == 1 else real(vectors, middles)
    monkeypatch.setattr(diversify, "nearest", nearest)
    assert set(diversify.grouped(np.array([[1.0, 0], [0, 1], [1, 0.1]]), 2)) == {"Group 1", "Group 2"}


def test_each_sample_review_is_one_chunk_and_the_battery_leads() -> None:
    sample = samples()["reviews"]
    counts = {name: len(chunk(text)) for name, text in sample["documents"].items()}
    assert counts == {name: len(reviews) for name, reviews in reviews_sample.REVIEWS.items()}
    assert counts["Battery"] > 2 * max(n for name, n in counts.items() if name != "Battery")


def app(tmp_path: Path) -> tuple[TestClient, FakeStore]:
    store = FakeStore()  # the same point six times, and two others once
    store.add("ai/fake-embed", 7, "notes", "Leave", [f"leave holiday {i}" for i in range(6)],
              FakeEmbedder().embed(["leave holiday"] * 6))
    store.add("ai/fake-embed", 7, "notes", "Sick", ["sick leave"], FakeEmbedder().embed(["sick leave"]))
    store.add("ai/fake-embed", 7, "notes", "Pay", ["pension leave"], FakeEmbedder().embed(["pension leave"]),
              Labels(access="hr"))
    client = make(tmp_path, store)[0]
    client.headers.update(LAB)
    return client, store


ASK = {"collection": "notes", "query": "leave holiday", "k": 4}


def test_the_route_returns_five_ways_with_topics_and_what_variety_costs(tmp_path: Path) -> None:
    client, _ = app(tmp_path)
    got = client.post("/api/vectordb/diversify", json={**ASK, "factor": 0.6, "weight": 0.3}).json()
    assert got["pool"] == 8
    assert [(t["name"], t["chunks"]) for t in got["topics"]] == [("Leave", 6), ("Pay", 1), ("Sick", 1)]
    assert got["topics"][0]["example"].startswith("leave holiday")
    assert [(m["kind"], m["setting"]) for m in got["methods"]] == [
        ("none", None), ("diverse", 0.2), ("diverse", 0.6), ("balanced", 0.2), ("mmr", 0.3)]
    plain, _, wide, _, mmr = got["methods"]
    assert plain["topics"] == 1 and [r["place"] for r in plain["rows"]] == [1, 2, 3, 4]
    assert wide["topics"] == 3 and mmr["topics"] == 3
    assert wide["similarity"] < plain["similarity"]
    assert wide["rows"][0] == {"place": 1, "topic": "Leave", "content": "leave holiday 0",
                               "similarity": plain["rows"][0]["similarity"]}


def test_the_default_factor_is_shown_once(tmp_path: Path) -> None:
    """Found in review: with the slider at 0.2, two columns were the same."""
    client, _ = app(tmp_path)
    got = client.post("/api/vectordb/diversify", json={**ASK, "factor": 0.2}).json()
    assert [m["kind"] for m in got["methods"]] == ["none", "diverse", "balanced", "mmr"]


def test_topics_come_only_from_what_the_reader_may_see(tmp_path: Path) -> None:
    client, _ = app(tmp_path)
    got = client.post("/api/vectordb/diversify", json={**ASK, "factor": 1, "reader": "Sam (staff)"}).json()
    assert got["pool"] == 7 and "Pay" not in str(got) and "pension" not in str(got)
    hr = client.post("/api/vectordb/diversify", json={**ASK, "factor": 1, "reader": "Priya (HR)"}).json()
    assert "Pay" in {t["name"] for t in hr["topics"]}


def test_topics_can_be_groups_found_from_the_vectors(tmp_path: Path) -> None:
    client, _ = app(tmp_path)
    got = client.post("/api/vectordb/diversify", json={**ASK, "groups": 3}).json()
    assert [(t["name"], t["chunks"]) for t in got["topics"]][0] == ("Group 1", 6)
    assert len(got["topics"]) == 3


def test_an_empty_collection_bad_input_and_a_stopped_database_are_answered_plainly(tmp_path: Path) -> None:
    client, store = app(tmp_path)
    url = "/api/vectordb/diversify"
    assert client.post(url, json={**ASK, "collection": "nosuch"}).json() == {"pool": 0, "topics": [], "methods": []}
    bad: list[dict[str, Any]] = [{"query": "   "}, {"factor": 1.1}, {"weight": -0.1}, {"groups": 1}, {"groups": 9},
                                 {"k": 0}, {"k": 21}, {"collection": "a;b"}]
    assert [client.post(url, json={**ASK, **b}).status_code for b in bad] == [400] * len(bad)
    assert client.post(url, json={**ASK, "reader": "Nobody"}).status_code == 400
    assert client.post(url, json=ASK, headers={"X-LLM-Lab": ""}).status_code == 403
    store.down = True
    assert client.post(url, json=ASK).status_code == 503


def test_the_pool_from_a_real_pgvector_is_nearest_first_and_hides_what_the_reader_may_not_see() -> None:
    db = PgVector("postgresql://lab:lab@127.0.0.1:5433/vectors", connect_timeout_s=1)
    if not db.status().get("running"):
        pytest.skip("No pgvector on 127.0.0.1:5433 (./tools/vector-db.sh starts one).")
    import psycopg

    model = f"test-{uuid.uuid4().hex[:8]}"
    try:
        db.add(model, 3, "pytest", "far", ["far"], [[0, 0, 1]])
        db.add(model, 3, "pytest", "near", [f"near {i}" for i in range(60)], [[1, i / 100, 0] for i in range(60)])
        db.add(model, 3, "pytest", "secret", ["secret"], [[1, 0, 0]], Labels("hr"))
        everyone = db.candidates(model, 3, "pytest", [1, 0, 0], 1000, ["everyone"])
        assert len(everyone) == 61 and everyone[-1]["content"] == "far"  # more than ef_search's 40, and no secret
        assert everyone[0] == {"source": "near", "chunk": 0, "content": "near 0", "vector": [1, 0, 0],
                               "similarity": 1.0}
        likeness = [c["similarity"] for c in everyone]
        assert likeness == sorted(likeness, reverse=True)
        assert "secret" in {c["content"] for c in db.candidates(model, 3, "pytest", [1, 0, 0], 1000, ["hr"])}
        assert len(db.candidates(model, 3, "pytest", [1, 0, 0], 5)) == 5
    finally:
        with psycopg.connect(db.url) as conn:  # the 3-number table exists only for this test
            conn.execute("DROP TABLE IF EXISTS chunks_3")


def test_the_pool_is_whole_on_a_pgvector_that_cannot_keep_walking_the_index(monkeypatch: pytest.MonkeyPatch) -> None:
    """Found in review: before pgvector 0.8 there is no hnsw.iterative_scan, and an index scan ends after ef_search
    rows (40 by default), so the "nearest 1,000" were 40. The planner is made to use the index, as on a large table."""
    db = PgVector("postgresql://lab:lab@127.0.0.1:5433/vectors", connect_timeout_s=1)
    if not db.status().get("running"):
        pytest.skip("No pgvector on 127.0.0.1:5433 (./tools/vector-db.sh starts one).")
    import psycopg

    model, real, plans = f"test-{uuid.uuid4().hex[:8]}", psycopg.Connection.execute, []

    def execute(self: Any, query: Any, params: Any = None, **kwargs: Any) -> Any:
        if "hnsw.iterative_scan" in str(query):
            raise psycopg.errors.UndefinedObject("unrecognized configuration parameter")
        if "AS vector" in str(query):
            plans.append(str(real(self, "EXPLAIN " + query, params).fetchall()))
        return real(self, query, params, **kwargs)
    try:
        db.add(model, 3, "pytest", "doc", [f"chunk {i}" for i in range(200)], [[1, i / 100, 0] for i in range(200)])
        db.url += "?options=-c%20enable_seqscan%3Doff%20-c%20enable_sort%3Doff"
        monkeypatch.setattr(psycopg.Connection, "execute", execute)
        pool = db.candidates(model, 3, "pytest", [1, 0, 0], 1000, ["everyone"])
        assert "chunks_3_embedding" in plans[0]  # the index did the ranking
        assert len(pool) == 200
        found = db.search(model, 3, "pytest", "nothing", [1, 0, 0], 60, ["everyone"])  # the ordinary search too
        assert len(found["semantic"]["rows"]) == 60
    finally:
        monkeypatch.undo()
        with psycopg.connect(db.url) as conn:
            conn.execute("DROP TABLE IF EXISTS chunks_3")
