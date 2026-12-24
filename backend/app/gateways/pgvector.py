"""PostgreSQL with pgvector: the lab's own vector database, in Docker on this machine (tools/vector-db.sh), or Azure
Database for PostgreSQL, which runs the same SQL.

Each chunk is a row: its text, the vector the embedding model made from it, and a full-text index of the same text, so
one database answers by meaning (cosine distance on an HNSW index), by words (Postgres full-text search) and by both
(reciprocal rank fusion of the two lists, in SQL). Vectors from different models cannot be compared, so the table is
chosen by vector length (chunks_768) and every row records the model that made it; searches match on both.

Who may read a chunk is enforced by PostgreSQL itself, with row-level security: each chunk has an access group, and a
search sets the reader's groups for its transaction (app.groups), so rows outside them are invisible to every query,
whatever the SQL says. The server's own connections are trusted and see everything (app.groups = '*'); a connection
that sets nothing sees nothing.

Every part of a search has an index: HNSW on the embedding ranks by distance, a B-tree on (region, published) serves
the region and date filters, and GIN indexes serve the tags (&&) and the jsonb metadata (@>). A filter is written into
the SQL only when it is set, so the planner sees plain conditions it can match to an index.

The SQL each search ran is returned with its results, so the page can show it, with plans for the search by meaning
the one PostgreSQL chose; the plan once the index ranks the rows, and once the filters' indexes narrow them first,
as on a large table; and the same search sorted by Euclidean distance, which the cosine index cannot serve. On
request (plan_before), the plan with no HNSW index at all: the index is dropped inside a transaction that is always
rolled back, so it is never really gone.
"""
from __future__ import annotations

import json
import logging
import re
import time
from collections.abc import Iterator, Mapping
from contextlib import contextmanager
from dataclasses import dataclass, field
from datetime import date
from types import MappingProxyType
from typing import Any, Protocol
from urllib.parse import urlsplit
from . import pg_locks as locks

log = logging.getLogger("llm_lab")

DISTANCE_INDEX = "hnsw"  # graph index: fast, approximate nearest neighbours, with no training step (unlike IVFFlat)
RRF_K = 60  # reciprocal rank fusion: score = 1/(60 + rank) per list, so a top place in either list counts


class VectorDbUnavailable(RuntimeError):
    """The database is not running, or does not have pgvector. `reason` says which kind of no it was, for callers that
    treat them differently: "down", "full" (it has no connection to spare) or "login" (it refused the name or password)."""

    def __init__(self, message: str, reason: str = "down"):
        super().__init__(message)
        self.reason = reason


def refusal(said: str) -> str:
    """The reason in PostgreSQL's words. A refused connection has no error code to go by, only its text."""
    if "too many" in said or "remaining connection slots" in said:
        return "full"
    if "password authentication failed" in said or re.search(r'role "[^"]*" does not exist', said):
        return "login"
    return "down"


@dataclass(frozen=True)
class Labels:
    """What a document carries besides its text: who may read it, tags, a region, a date and free-form metadata."""
    access: str = "everyone"
    tags: tuple[str, ...] = ()
    region: str | None = None
    published: date | None = None
    metadata: Mapping[str, str] = field(default_factory=dict)

    def __post_init__(self) -> None:  # read-only, so a shared default instance cannot be changed by one caller
        object.__setattr__(self, "metadata", MappingProxyType(dict(self.metadata)))


@dataclass(frozen=True)
class Filters:
    """What a search keeps: any of these tags, one region, a date range and metadata to contain. Unset parts add no
    condition at all, rather than an "x IS NULL OR" the planner cannot match to an index."""
    tags: tuple[str, ...] = ()
    region: str | None = None
    since: date | None = None
    until: date | None = None
    metadata: Mapping[str, str] = field(default_factory=dict)

    def __post_init__(self) -> None:  # read-only, so a shared default instance cannot be changed by one caller
        object.__setattr__(self, "metadata", MappingProxyType(dict(self.metadata)))

    def sql(self, indent: str = "  ") -> str:
        """The conditions to add to a WHERE clause, each under a comment naming the index that serves it. The comment
        has its own line, so nothing a caller adds after a condition can end up commented out."""
        parts = []
        if self.tags:
            parts += ["-- GIN on tags: any of these", "AND tags && %(tags)s::text[]"]
        if self.region:
            parts += ["-- B-tree on (region, published)", "AND region = %(region)s"]
        if self.since:
            parts += ["-- the same B-tree, as a range", "AND published >= %(since)s"]
        if self.until:
            parts += ["AND published <= %(until)s"]
        if self.metadata:
            parts += ["-- GIN on metadata: contains these", "AND metadata @> %(metadata)s::jsonb"]
        return "".join(f"\n{indent}{p}" for p in parts)

    def params(self) -> dict[str, Any]:
        return {"tags": list(self.tags), "region": self.region, "since": self.since, "until": self.until,
                "metadata": json.dumps(dict(self.metadata))}


class VectorStore(Protocol):
    def status(self) -> dict[str, Any]: ...
    def add(self, model: str, dims: int, collection: str, source: str, chunks: list[str],
            vectors: list[list[float]], labels: Labels = Labels()) -> int: ...
    def sources(self, model: str, dims: int) -> list[dict[str, Any]]: ...
    def remove(self, model: str, dims: int, collection: str, source: str | None) -> int: ...
    def search(self, model: str, dims: int, collection: str, text: str, vector: list[float],
               k: int, groups: list[str] | None = None, filters: Filters = Filters()) -> dict[str, Any]: ...
    def candidates(self, model: str, dims: int, collection: str, vector: list[float], n: int,
                   groups: list[str] | None = None) -> list[dict[str, Any]]: ...
    def plan_before(self, model: str, dims: int, collection: str, vector: list[float], k: int,
                    filters: Filters = Filters()) -> str | None: ...
    def build_half_index(self, dims: int) -> dict[str, Any]: ...
    def drop_half_index(self, dims: int) -> dict[str, Any]: ...
    def index_lab(self, model: str, dims: int, collection: str, k: int) -> dict[str, Any]: ...


def table(dims: int) -> str:
    """The table for vectors of this length. dims is checked as an int, so the name is safe to put in SQL."""
    if not isinstance(dims, int) or not 1 <= dims <= 4000:
        raise ValueError("A vector length must be between 1 and 4000 (the HNSW index's limit for vector).")
    return f"chunks_{dims}"


def literal(vector: list[float]) -> str:
    """pgvector's text form, '[0.1,0.2,...]', sent as a parameter and cast with ::vector."""
    return "[" + ",".join(f"{x:.7g}" for x in vector) + "]"


def create_sql(dims: int) -> str:
    t = table(dims)
    return f"""CREATE EXTENSION IF NOT EXISTS vector;
CREATE TABLE IF NOT EXISTS {t} (
  id         bigserial PRIMARY KEY,
  model      text NOT NULL,          -- the embedding model that made the vector
  collection text NOT NULL,
  source     text NOT NULL,          -- the document the chunk came from
  chunk      int  NOT NULL,          -- its place in that document
  content    text NOT NULL,
  embedding  vector({dims}) NOT NULL,
  tsv        tsvector GENERATED ALWAYS AS (to_tsvector('english', content)) STORED,
  added      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS {t}_embedding ON {t} USING {DISTANCE_INDEX} (embedding vector_cosine_ops);
CREATE INDEX IF NOT EXISTS {t}_tsv ON {t} USING gin (tsv);
CREATE INDEX IF NOT EXISTS {t}_scope ON {t} (model, collection, source);
-- Metadata: who may read each chunk, and labels to filter by.
ALTER TABLE {t} ADD COLUMN IF NOT EXISTS access text NOT NULL DEFAULT 'everyone';
ALTER TABLE {t} ADD COLUMN IF NOT EXISTS tags text[] NOT NULL DEFAULT '{{}}';
CREATE INDEX IF NOT EXISTS {t}_tags ON {t} USING gin (tags);
-- Filters for the whole query: a B-tree on region and date (equality, then a range), and GIN on jsonb metadata,
-- which answers containment (metadata @> '{{"priority": "high"}}'); jsonb_path_ops is smaller and faster for @>.
ALTER TABLE {t} ADD COLUMN IF NOT EXISTS region text;
ALTER TABLE {t} ADD COLUMN IF NOT EXISTS published date;
ALTER TABLE {t} ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{{}}';
CREATE INDEX IF NOT EXISTS {t}_region_published ON {t} (region, published);
CREATE INDEX IF NOT EXISTS {t}_metadata ON {t} USING gin (metadata jsonb_path_ops);
-- Row-level security: PostgreSQL hides every row outside the reader's groups, in every query. Searches run as
-- vector_reader, a role with no other rights; superusers always skip row-level security, so they must not search
-- as themselves. FORCE applies the policy to the table's owner too. Only a trusted connection ('*') may write.
DO $$ BEGIN CREATE ROLE vector_reader NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
GRANT vector_reader TO CURRENT_USER;
GRANT SELECT ON {t} TO vector_reader;
ALTER TABLE {t} ENABLE ROW LEVEL SECURITY;
ALTER TABLE {t} FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS {t}_readers ON {t};
CREATE POLICY {t}_readers ON {t}
  USING (current_setting('app.groups', true) = '*'
         OR access = ANY (string_to_array(current_setting('app.groups', true), ',')))
  WITH CHECK (current_setting('app.groups', true) = '*');
-- websearch_to_tsquery joins the words with & (all of them); a search box wants any of them, ranked by how many.
CREATE OR REPLACE FUNCTION any_words(q text) RETURNS tsquery LANGUAGE sql IMMUTABLE AS
  $$ SELECT replace(websearch_to_tsquery('english', q)::text, ' & ', ' | ')::tsquery $$;"""


COLUMNS = "id, source, chunk, content, access, tags, region, published, metadata"
# A small table is read straight through and sorted whatever its indexes, so these plans price out the steps a large
# table makes too costly. Ranking first: no sequential scan and no sort, so the order has to come from an index.
Settings = tuple[tuple[str, str], ...]  # planner settings: (name, value) pairs, set for one savepoint by planner()
RANK_FIRST: Settings = (("enable_seqscan", "off"), ("enable_sort", "off"))
FILTER_FIRST: Settings = (("enable_seqscan", "off"),)  # an index on the filters narrows the rows, then they are sorted
INDEX_SETTINGS = ("shared_buffers", "effective_cache_size", "maintenance_work_mem", "work_mem")
EF_SEARCH = (1, 5, 10, 20, 40, 100)  # hnsw.ef_search values the index lab measures recall at (40 is the default)
LAB_QUESTIONS = 20  # chunks of the collection used as questions when measuring recall
EXACT: Settings = (("enable_indexscan", "off"), ("enable_bitmapscan", "off"))  # every row compared: the truth


@contextmanager
def planner(conn: Any, settings: Settings) -> Iterator[None]:
    """A savepoint with these planner settings, put back as they were when it ends. Settings made for the transaction
    (set_config(..., true), like SET LOCAL) outlive a released savepoint, so without putting them back they would
    leak into the rest of the transaction; a savepoint rolled back by an error undoes them by itself."""
    with conn.transaction():
        before = [(name, conn.execute("SELECT current_setting(%s, true)", (name,)).fetchone()[0])
                  for name, _ in settings]
        for name, value in settings:
            conn.execute("SELECT set_config(%s, %s, true)", (name, value))
        yield
        for name, value in before:
            conn.execute("SELECT set_config(%s, %s, true)", (name, value or ""))


def mean_overlap(got: list[list[int]], truth: list[list[int]]) -> float:
    """How much of each true top k came back, on average (recall), 0 to 1."""
    return round(sum(len(set(g) & set(w)) / max(1, len(w)) for g, w in zip(got, truth)) / max(1, len(truth)), 3)


def half_index(dims: int) -> str:
    """The half-precision HNSW index's name: the same vectors cast to halfvec, 2 bytes a number instead of 4."""
    return f"{table(dims)}_embedding_half"


def half_sql(dims: int) -> str:
    """Builds the half-precision index beside the full one. CONCURRENTLY lets searches and writes carry on while it
    builds (it cannot run inside a transaction); IF NOT EXISTS makes a second run do nothing."""
    return (f"CREATE INDEX CONCURRENTLY IF NOT EXISTS {half_index(dims)} ON {table(dims)} "
            f"USING hnsw ((embedding::halfvec({dims})) halfvec_cosine_ops)")
DISTANCES = {"<=>": "cosine distance", "<->": "Euclidean distance"}


def semantic_sql(dims: int, filters: Filters = Filters(), operator: str = "<=>") -> str:
    """By meaning. The HNSW index is built with vector_cosine_ops, so it serves <=> only: sorted by <-> (Euclidean),
    the same query reads every row and sorts them, which the page shows with its plan."""
    t = table(dims)
    if operator not in DISTANCES:
        raise ValueError(f"operator must be one of {', '.join(DISTANCES)}")
    return f"""SELECT {COLUMNS},
       1 - (embedding <=> %(vector)s::vector) AS similarity   -- <=> is cosine distance
FROM {t}
WHERE model = %(model)s AND collection = %(collection)s{filters.sql()}
ORDER BY embedding {operator} %(vector)s::vector                    -- {DISTANCES[operator]}
LIMIT %(k)s"""


def candidates_sql(dims: int) -> str:
    """The pool diversified search picks from: the n nearest chunks, each with its vector."""
    return f"""SELECT source, chunk, content, embedding::text AS vector,
       1 - (embedding <=> %(vector)s::vector) AS similarity
FROM {table(dims)}
WHERE model = %(model)s AND collection = %(collection)s
ORDER BY embedding <=> %(vector)s::vector
LIMIT %(n)s"""


def keyword_sql(dims: int, filters: Filters = Filters()) -> str:
    t = table(dims)
    return f"""SELECT {COLUMNS}, ts_rank_cd(tsv, query) AS rank
FROM {t}, any_words(%(text)s) AS query
WHERE model = %(model)s AND collection = %(collection)s{filters.sql()}
  AND tsv @@ query                                           -- answered from the GIN index
ORDER BY rank DESC
LIMIT %(k)s"""


def hybrid_sql(dims: int, filters: Filters = Filters()) -> str:
    t = table(dims)
    scope = f"WHERE model = %(model)s AND collection = %(collection)s{filters.sql('    ')}"
    return f"""WITH semantic AS (
  SELECT id, row_number() OVER (ORDER BY embedding <=> %(vector)s::vector) AS place
  FROM {t}
  {scope}
  ORDER BY embedding <=> %(vector)s::vector
  LIMIT %(pool)s
), keyword AS (
  SELECT id, row_number() OVER (ORDER BY ts_rank_cd(tsv, query) DESC) AS place
  FROM {t}, any_words(%(text)s) AS query
  {scope}
    AND tsv @@ query
  ORDER BY ts_rank_cd(tsv, query) DESC
  LIMIT %(pool)s
)
SELECT {", ".join("c." + c for c in COLUMNS.split(", "))},
       s.place AS semantic_place, k.place AS keyword_place,
       COALESCE(1.0 / ({RRF_K} + s.place), 0) + COALESCE(1.0 / ({RRF_K} + k.place), 0) AS score
FROM semantic s
FULL OUTER JOIN keyword k ON k.id = s.id
JOIN {t} c ON c.id = COALESCE(s.id, k.id)
ORDER BY score DESC
LIMIT %(k)s"""


def where(url: str) -> str:
    """host:port/database, without the user or password, for the page."""
    parts = urlsplit(url)
    return f"{parts.hostname or '?'}:{parts.port or 5432}{parts.path or ''}"


def connect(url: str, timeout_s: int, **options: Any) -> Any:
    """A connection to the lab's PostgreSQL, or VectorDbUnavailable saying what to start. Shared by every store on
    it (this gateway and the shop's store), so they give one message. psycopg is imported here, so the
    backend starts without it until a page that needs a database is used."""
    if not url:
        raise VectorDbUnavailable("No database is set. Set LLM_LAB_PGVECTOR_URL, or run ./tools/vector-db.sh.")
    import psycopg

    try:
        return psycopg.connect(url, connect_timeout=timeout_s, **options)
    except psycopg.OperationalError as exc:
        raise VectorDbUnavailable(f"PostgreSQL at {where(url)} did not answer. Start it with "
                                  "./tools/vector-db.sh (Docker Desktop must be running).", refusal(str(exc))) from exc


class PgVector:
    def __init__(self, url: str, connect_timeout_s: int = 3):
        self.url, self.connect_timeout_s = url, connect_timeout_s
        self._created: set[int] = set()

    def _connect(self) -> Any:
        # Never prepared: psycopg prepares a statement on its fifth run, and PostgreSQL keeps a prepared plan whatever
        # the planner settings say later, so the index lab's searches would all reuse the exact search's plan.
        conn = connect(self.url, self.connect_timeout_s, prepare_threshold=None)
        # The server's own connection is trusted: it sees and writes every row. A search narrows this per transaction.
        conn.execute("SELECT set_config('app.groups', '*', false)")
        conn.commit()
        return conn

    def _ensure(self, conn: Any, dims: int) -> None:
        if dims in self._created:
            return
        import psycopg

        try:
            # CREATE ... IF NOT EXISTS is not safe at once: two first writes (two tabs, a page and
            # tools/vector-samples.sh) both create the table and one fails on "already exists". One at a time, until
            # commit, and the second finds it made.
            locks.xact_lock(conn, "pgvector", "create")
            conn.execute(create_sql(dims))
        except psycopg.errors.FeatureNotSupported as exc:
            raise VectorDbUnavailable("This PostgreSQL has no pgvector extension. Use the pgvector/pgvector image "
                                      "(./tools/vector-db.sh), or allow VECTOR in Azure's azure.extensions.") from exc
        conn.commit()
        self._created.add(dims)

    def status(self) -> dict[str, Any]:
        """Whether the database answers, its pgvector version and what each table holds. Never raises."""
        info: dict[str, Any] = {"where": where(self.url) if self.url else "", "running": False}
        try:
            with self._connect() as conn:
                info["server"] = conn.execute("SHOW server_version").fetchone()[0]
                available = conn.execute(
                    "SELECT default_version FROM pg_available_extensions WHERE name = 'vector'").fetchone()
                installed = conn.execute("SELECT extversion FROM pg_extension WHERE extname = 'vector'").fetchone()
                info.update(running=True, pgvector=(installed or available or [None])[0], has_pgvector=bool(available))
                tables = conn.execute(
                    "SELECT table_name FROM information_schema.tables WHERE table_name ~ '^chunks_[0-9]+$'").fetchall()
                info["tables"] = []
                for (name,) in tables:
                    rows = conn.execute(f"SELECT count(*), pg_total_relation_size('{name}') FROM {name}").fetchone()
                    indexes = conn.execute(
                        "SELECT indexrelname, pg_relation_size(indexrelid) FROM pg_stat_user_indexes "  # search path:
                        "WHERE relid = to_regclass(%s) ORDER BY pg_relation_size(indexrelid) DESC",  # not another
                        (name,)).fetchall()  # schema's table of the same name
                    info["tables"].append({"name": name, "rows": rows[0], "bytes": rows[1],
                                           "indexes": [{"name": i, "bytes": b} for i, b in indexes]})
                # What the index has to share: memory for cached pages, and for building an index.
                info["settings"] = {
                    name: {"value": value, "bytes": int(bytes_)}
                    for name, value, bytes_ in conn.execute(
                        "SELECT name, current_setting(name), "
                        "pg_size_bytes(current_setting(name)) FROM pg_settings WHERE name = ANY(%s)",
                        (list(INDEX_SETTINGS),)).fetchall()}
        except VectorDbUnavailable as exc:
            info["error"] = str(exc)
        except Exception as exc:  # status must not fail the page
            info["error"] = f"{type(exc).__name__}: {exc}"
        return info

    def add(self, model: str, dims: int, collection: str, source: str, chunks: list[str],
            vectors: list[list[float]], labels: Labels = Labels()) -> int:
        """Stores a document's chunks, replacing any earlier copy of the same document, in one transaction."""
        t = table(dims)
        with self._connect() as conn:
            self._ensure(conn, dims)
            with conn.transaction():
                # One writer per document until commit: two adds of the same document at once (the page's sample
                # button and tools/vector-samples.sh, or two tabs) would each delete nothing of the other's and both
                # insert, leaving it twice.
                locks.xact_lock(conn, "pgvector", t, model, collection, source)
                conn.execute(f"DELETE FROM {t} WHERE model = %s AND collection = %s AND source = %s",
                             (model, collection, source))
                with conn.cursor() as cur:
                    cur.executemany(
                        f"INSERT INTO {t} (model, collection, source, chunk, content, embedding, access, tags, region, "
                        "published, metadata) VALUES (%s, %s, %s, %s, %s, %s::vector, %s, %s, %s, %s, %s::jsonb)",
                        [(model, collection, source, i, c, literal(v), labels.access, list(labels.tags),
                          labels.region, labels.published, json.dumps(dict(labels.metadata)))
                         for i, (c, v) in enumerate(zip(chunks, vectors))])
        return len(chunks)

    def sources(self, model: str, dims: int) -> list[dict[str, Any]]:
        """Each document stored for this model: its collection, chunk count, characters and when it was added."""
        t = table(dims)
        with self._connect() as conn:
            self._ensure(conn, dims)
            rows = conn.execute(
                f"SELECT collection, source, count(*), sum(length(content)), max(added), max(access), "
                f"max(array_to_string(tags, ',')), max(region), max(published), (array_agg(metadata))[1] "
                f"FROM {t} WHERE model = %s "
                "GROUP BY collection, source ORDER BY collection, max(added) DESC", (model,)).fetchall()
        return [{"collection": c, "source": s, "chunks": n, "characters": chars, "added": added.isoformat(),
                 "access": access, "tags": [x for x in (tags or "").split(",") if x], "region": region,
                 "published": published.isoformat() if published else None, "metadata": metadata or {}}
                for c, s, n, chars, added, access, tags, region, published, metadata in rows]

    def remove(self, model: str, dims: int, collection: str, source: str | None) -> int:
        """Deletes one document, or the whole collection when source is None. Returns the rows deleted."""
        t = table(dims)
        with self._connect() as conn:
            self._ensure(conn, dims)
            if source is None:
                cur = conn.execute(f"DELETE FROM {t} WHERE model = %s AND collection = %s", (model, collection))
            else:
                cur = conn.execute(f"DELETE FROM {t} WHERE model = %s AND collection = %s AND source = %s",
                                   (model, collection, source))
            return cur.rowcount

    @staticmethod
    def _reach(conn: Any, rows: int) -> None:
        """Lets the HNSW index return this many rows, to the end of the transaction. An index scan stops at ef_search
        rows (40 unless set, 1,000 at most), and the WHERE clause then removes some. pgvector 0.8 can keep walking the
        graph until enough rows match; older versions have no such setting, and a savepoint keeps that failure from
        ending the transaction."""
        conn.execute("SELECT set_config('hnsw.ef_search', %s, true)", (str(min(max(rows, 40), 1000)),))
        try:
            with conn.transaction():
                conn.execute("SET LOCAL hnsw.iterative_scan = strict_order")
        except Exception:
            pass

    @staticmethod
    def _read_as(conn: Any, groups: list[str] | None) -> None:
        """To the end of the transaction, this connection reads as someone in these groups: an unprivileged role, so
        the row-level security policy applies. With None it stays the trusted server, which sees everything."""
        if groups is not None:
            conn.execute("SET LOCAL ROLE vector_reader")
            conn.execute("SELECT set_config('app.groups', %s, true)", (",".join(groups),))

    def candidates(self, model: str, dims: int, collection: str, vector: list[float], n: int,
                   groups: list[str] | None = None) -> list[dict[str, Any]]:
        """The n chunks nearest the vector, nearest first, each with its own vector, read as someone in these groups."""
        with self._connect() as conn:
            self._ensure(conn, dims)
            with conn.transaction():
                self._reach(conn, n)
                self._read_as(conn, groups)
                rows = conn.execute(candidates_sql(dims), {"vector": literal(vector), "model": model,
                                                           "collection": collection, "n": n}).fetchall()
        return [{"source": source, "chunk": place, "content": content, "vector": json.loads(own),
                 "similarity": float(similarity)} for source, place, content, own, similarity in rows]

    def search(self, model: str, dims: int, collection: str, text: str, vector: list[float],
               k: int, groups: list[str] | None = None, filters: Filters = Filters()) -> dict[str, Any]:
        """The top k chunks three ways (by meaning, by words, and both fused), each with its SQL and time, and plans
        for the search by meaning: the one PostgreSQL chose, the ones a large table gets (HNSW ranking, and the
        filters' indexes first when a filter is set), and the same search sorted by Euclidean distance. With groups,
        the search runs as a reader in those groups: row-level security hides every other chunk, and the result says
        how many were hidden."""
        params = {"vector": literal(vector), "model": model, "collection": collection, "text": text, "k": k,
                  "pool": max(20, 4 * k), **filters.params()}
        out: dict[str, Any] = {}
        with self._connect() as conn:
            self._ensure(conn, dims)
            with conn.transaction():
                self._reach(conn, params["pool"])
                count = f"SELECT count(*) FROM {table(dims)} WHERE model = %(model)s AND collection = %(collection)s"
                total = conn.execute(count, params).fetchone()[0]
                self._read_as(conn, groups)
                out["visible"] = conn.execute(count, params).fetchone()[0]
                out["hidden"] = total - out["visible"]
                for name, sql in (("semantic", semantic_sql(dims, filters)), ("keyword", keyword_sql(dims, filters)),
                                  ("hybrid", hybrid_sql(dims, filters))):
                    started = time.perf_counter()
                    cur = conn.execute(sql, params)
                    columns = [d.name for d in cur.description]
                    rows = [dict(zip(columns, r)) for r in cur.fetchall()]
                    out[name] = {"sql": sql, "ms": round((time.perf_counter() - started) * 1000, 2),
                                 "rows": [{**r, "tags": list(r.get("tags") or []), "metadata": r.get("metadata") or {},
                                           "published": r["published"].isoformat() if r.get("published") else None,
                                           **{c: float(r[c]) for c in ("similarity", "rank", "score") if c in r}}
                                          for r in rows]}

                out["plan"] = self._explain(conn, semantic_sql(dims, filters), params, dims)
                out["plan_ranked"] = self._explain(conn, semantic_sql(dims, filters), params, dims, RANK_FIRST)
                out["plan_euclidean"] = self._explain(conn, semantic_sql(dims, filters, "<->"), params, dims,
                                                      RANK_FIRST)
                if filters.sql():
                    out["plan_filtered"] = self._explain(conn, semantic_sql(dims, filters), params, dims,
                                                         FILTER_FIRST)
        return out

    def _index_bytes(self, conn: Any, name: str) -> int | None:
        """An index's size on disk, or None when it does not exist (or a build left it invalid). Looked up through
        the search path, as the queries are, so a same-named index in another schema is never the one measured."""
        row = conn.execute("SELECT pg_relation_size(i.indexrelid), i.indisvalid FROM pg_index i "
                           "WHERE i.indexrelid = to_regclass(%s)", (name,)).fetchone()
        return int(row[0]) if row and row[1] else None

    def build_half_index(self, dims: int) -> dict[str, Any]:
        """Builds the half-precision HNSW index, one build at a time across processes (the page and
        tools/vector-index.sh): a second request is told one is running rather than queue. A build that failed
        part-way leaves an invalid index, which is dropped and built again."""
        started = time.perf_counter()
        t = table(dims)
        with connect(self.url, self.connect_timeout_s, autocommit=True) as conn, \
                locks.held(conn, "pgvector", t, "half-index") as got:
            if not got:
                return {"built": False, "busy": True}
            if conn.execute("SELECT to_regclass(%s)", (t,)).fetchone()[0] is None:
                return {"built": False, "error": f"There is no {t} table yet: add documents first."}
            if self._index_bytes(conn, half_index(dims)) is None:
                conn.execute(f"DROP INDEX CONCURRENTLY IF EXISTS {half_index(dims)}")
            conn.execute(half_sql(dims))
            built = self._index_bytes(conn, half_index(dims))
            if built is None:  # cancelled, or another session left it invalid: not a success
                return {"built": False, "error": "The half-precision index was left invalid. Build it again."}
            return {"built": True, "ms": round((time.perf_counter() - started) * 1000), "bytes": built,
                    "full_bytes": self._index_bytes(conn, f"{t}_embedding")}

    def drop_half_index(self, dims: int) -> dict[str, Any]:
        """Drops the half-precision index, under the build's lock: a drop during a build would wait for it to end
        and then delete what it made, so it is told a build is running instead."""
        with connect(self.url, self.connect_timeout_s, autocommit=True) as conn, \
                locks.held(conn, "pgvector", table(dims), "half-index") as got:
            if not got:
                return {"dropped": False, "busy": True}
            conn.execute(f"DROP INDEX CONCURRENTLY IF EXISTS {half_index(dims)}")
        return {"dropped": True}

    def index_lab(self, model: str, dims: int, collection: str, k: int) -> dict[str, Any]:
        """Measures the indexes on up to LAB_QUESTIONS of the collection's own chunks used as questions: how often the
        exact top k at half precision matches the exact top k at full precision, and the HNSW indexes' recall (the
        share of the exact top k they return) at each ef_search. With iterative scans off, an index returns at most
        ef_search rows before the WHERE clause, so a small ef_search on a table shared by several collections can
        return fewer than k: the result counts what came back. Hundreds of searches, so one run at a time."""
        with self._connect() as conn:
            self._ensure(conn, dims)
            with locks.held(conn, "pgvector", table(dims), "index-lab") as got:
                return self._measure(conn, model, dims, collection, k) if got else {"busy": True}

    def _measure(self, conn: Any, model: str, dims: int, collection: str, k: int) -> dict[str, Any]:
        """index_lab's measuring, under its lock: each set of planner settings is applied once, around all the
        questions, rather than around each one."""
        t = table(dims)
        half = self._index_bytes(conn, half_index(dims))
        sizes = {"full": self._index_bytes(conn, f"{t}_embedding"), "half": half}
        questions = [q for (q,) in conn.execute(
            f"SELECT embedding::text FROM {t} WHERE model = %s AND collection = %s ORDER BY id LIMIT %s",
            (model, collection, LAB_QUESTIONS)).fetchall()]
        if not questions:  # nothing to measure: say so, rather than report 0% everywhere
            return {"questions": 0, "k": k, "half_index": half is not None, "precision_overlap": None,
                    "recall": [], "sizes": sizes}
        scope = "WHERE model = %(model)s AND collection = %(collection)s"
        searches = {"full": f"SELECT id FROM {t} {scope} ORDER BY embedding <=> %(q)s::vector LIMIT %(k)s",
                    "half": f"SELECT id FROM {t} {scope} ORDER BY embedding::halfvec({dims}) <=> "
                            f"%(q)s::halfvec({dims}) LIMIT %(k)s"}

        def top(sql: str, settings: Settings) -> list[list[int]]:
            with planner(conn, settings):
                return [[i for (i,) in conn.execute(sql, {"model": model, "collection": collection, "q": q,
                                                          "k": k}).fetchall()] for q in questions]

        truth = top(searches["full"], EXACT)
        overlap = mean_overlap(top(searches["half"], EXACT), truth)
        # pgvector before 0.8 has no iterative scans (and so no setting to turn them off): leave it out there.
        has_iterative = conn.execute("SELECT current_setting('hnsw.iterative_scan', true)").fetchone()[0]
        iterative_off: Settings = (("hnsw.iterative_scan", "off"),) if has_iterative is not None else ()
        recall = []
        for ef in EF_SEARCH:
            row: dict[str, Any] = {"ef_search": ef}
            for name in ("full", "half") if half else ("full",):
                got = top(searches[name], RANK_FIRST + (("hnsw.ef_search", str(ef)),) + iterative_off)
                row[name] = mean_overlap(got, truth)
                row[f"{name}_returned"] = round(sum(map(len, got)) / len(got), 1)
            recall.append(row)
        return {"questions": len(questions), "k": k, "half_index": half is not None, "precision_overlap": overlap,
                "recall": recall, "sizes": sizes}

    @staticmethod
    def _explain(conn: Any, sql: str, params: dict[str, Any], dims: int, settings: Settings = ()) -> str:
        """EXPLAIN for `sql` under `settings`. The vector is shortened, and JIT's notes (which a priced-out plan's
        huge cost brings on) are left off."""
        with planner(conn, settings):
            lines = [line for (line,) in conn.execute("EXPLAIN " + sql, params).fetchall()]
        if "JIT:" in lines:
            lines = lines[:lines.index("JIT:")]
        return re.sub(r"'\[[^\]]{40,}\]'", f"'[{dims} numbers]'", "\n".join(lines))

    def plan_before(self, model: str, dims: int, collection: str, vector: list[float], k: int,
                    filters: Filters = Filters()) -> str | None:
        """The plan of a search by meaning with no HNSW index, asked for on its own (a button, not every search): the
        index is dropped inside a transaction that is always rolled back, as PostgreSQL's DDL is transactional, so no
        other query ever sees it missing. Dropping it locks the table until the rollback, so a busy table gives up
        after a moment rather than make other searches wait, only one runs at a time, and any failure (an index
        missing or named otherwise, a role that does not own the table) gives no plan rather than an error, with the
        reason logged. None in either case."""
        import psycopg

        class RolledBack(Exception):
            pass

        params = {"vector": literal(vector), "model": model, "collection": collection, "k": k, **filters.params()}
        plan: str | None = None
        with self._connect() as conn:
            self._ensure(conn, dims)
            with locks.held(conn, "pgvector", table(dims), "plan-before") as got:
                if not got:  # another tab is getting one: no plan at once, rather than queue for the table
                    return None
                try:
                    with conn.transaction():
                        conn.execute("SET LOCAL lock_timeout = '300ms'")
                        conn.execute(f"DROP INDEX {table(dims)}_embedding")
                        plan = self._explain(conn, semantic_sql(dims, filters), params, dims, RANK_FIRST)
                        raise RolledBack
                except RolledBack:
                    pass
                except psycopg.Error as exc:
                    log.warning("No plan without the HNSW index for %s: %s", table(dims), exc)
        return plan
