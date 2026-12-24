"""The vector database page: documents split into chunks, embedded by the open model on this machine, kept in
PostgreSQL with pgvector, and searched three ways (by meaning, by words, and both fused). A model can then answer a
question from the chunks found, citing them by number.

Each document carries metadata: an access group (who may read it), tags, a region, a date and free-form key-value
metadata, each with an index to filter by. Searches and answers run as a chosen reader, and PostgreSQL's row-level
security hides what that reader may not see, so a restricted chunk can never reach the model's prompt for them.

Code does the retrieval and checks the citations; the model only writes the answer from what it was given.
"""
from __future__ import annotations

import re
import time
from collections import Counter
from datetime import date
from typing import Any

import numpy as np

from ..core.errors import ApiError, to_api_error
from ..gateways.claude import ClaudeGateway
from ..gateways.local_embeddings import LocalEmbedder, LocalEmbeddingsUnavailable
from ..gateways.pgvector import Filters, Labels, VectorDbUnavailable, VectorStore, create_sql
from ..shared import DEFAULT_MODEL, HANDBOOK, ROOT, text_of
from . import diversify, genie_docs, reviews_sample
from .spend import SpendTracker

CHUNK_CHARS = 700  # about 150 words: small enough to be about one thing, big enough to make sense alone
MAX_DOCUMENT_CHARS = 200_000
HEADING = re.compile(r"^#{1,6}\s+\S")
ACCESS = ["everyone", "hr", "managers"]  # who may read a document
REGIONS = ["UK", "EU", "US"]  # the regions a document can belong to, to filter by
POOL = 1000  # the nearest chunks diversified search picks from: Azure AI Search's default pool size
READERS: dict[str, list[str]] = {  # the people a search can run as, and the groups each belongs to
    "Sam (staff)": ["everyone"],
    "Priya (HR)": ["everyone", "hr"],
    "Alex (manager)": ["everyone", "managers"],
}

# Invented restricted documents for the handbook collection: what permissions are for.
RESTRICTED = {
    "Salary bands 2026": ("""# Salary bands 2026 (HR only)

## Engineering
Junior engineer: £38,000 to £46,000. Engineer: £50,000 to £64,000. Senior engineer: £70,000 to £85,000.
Principal engineer: £90,000 to £110,000. Annual pay review in April; increases above 6% need HR director approval.

## Operations
Coordinator: £30,000 to £36,000. Operations manager: £52,000 to £62,000.""", "hr", ["pay"]),
    "Restructure plan (board)": ("""# Restructure plan, board only

## Proposal
Merge the Leeds and Bristol support teams into one team in Leeds by the end of Q2. About 14 roles are affected; the
plan offers relocation or voluntary redundancy. Staff are not to be told until consultation starts on 3 March.

## Budget
Relocation support up to £8,000 per person. Redundancy pay at twice the statutory rate.""", "managers", ["plans"]),
}


def _ticket(ref: str, title: str, body: str, region: str, opened: str, product: str, priority: str,
            channel: str) -> tuple[str, str, Labels]:
    return (f"{ref} {title}", f"# {ref}: {title}\n\n{body}",
            Labels(region=region, published=date.fromisoformat(opened),
                   metadata={"product": product, "priority": priority, "channel": channel}))


# Invented support tickets for an invented company, each with a region, the day it was opened and metadata: what the
# filters and their indexes (a B-tree on region and date, GIN on the metadata) are for.
TICKETS = [
    _ticket("T-1001", "Invoice shows the wrong VAT rate", "A customer's March invoice charged 20% VAT on a zero-rated "
            "item. They need a corrected invoice before their year end.", "UK", "2026-03-02", "Billing", "high",
            "email"),
    _ticket("T-1002", "Card payment declined twice", "The renewal payment failed twice with the same card, which the "
            "bank says is fine. The account is now in its grace period.", "EU", "2026-03-05", "Billing", "high",
            "phone"),
    _ticket("T-1003", "Asked for a refund after cancelling", "The customer cancelled within the cooling-off period and "
            "wants the annual fee back.", "US", "2026-03-11", "Billing", "normal", "chat"),
    _ticket("T-1004", "Cannot sign in after a password reset", "The reset email arrived and the new password was set, "
            "but signing in still says the password is wrong.", "UK", "2026-03-14", "Accounts", "high", "chat"),
    _ticket("T-1005", "Two-factor codes never arrive", "Text messages with the sign-in code do not arrive on a "
            "French mobile number.", "EU", "2026-04-01", "Accounts", "high", "email"),
    _ticket("T-1006", "Wants to change the account owner", "The person who set up the account has left; the company "
            "wants a colleague to become the owner.", "US", "2026-04-03", "Accounts", "low", "email"),
    _ticket("T-1007", "Label printer jams on every third label", "The warehouse label printer feeds two labels and "
            "jams on the third since the last firmware update.", "UK", "2026-04-09", "Devices", "normal", "phone"),
    _ticket("T-1008", "Scanner will not pair with the tablet", "The handheld scanner shows as found but pairing fails "
            "with a timeout.", "EU", "2026-04-15", "Devices", "normal", "chat"),
    _ticket("T-1009", "Delivery estimate is a week out", "The delivery date shown at checkout moved from two days to "
            "nine days with no explanation.", "US", "2026-04-22", "Orders", "normal", "chat"),
    _ticket("T-1010", "Parcel marked delivered but not received", "Tracking says delivered at 10:14 to the front door; "
            "nothing arrived and the neighbours have nothing.", "UK", "2026-05-03", "Orders", "high", "phone"),
    _ticket("T-1011", "Order arrived with a missing item", "Two of the three items arrived; the packing slip lists "
            "all three.", "EU", "2026-05-06", "Orders", "normal", "email"),
    _ticket("T-1012", "Export to spreadsheet times out", "Exporting a year of orders to a spreadsheet stops after a "
            "minute with a gateway timeout.", "US", "2026-05-12", "Reports", "low", "email"),
]


def samples() -> dict[str, dict[str, Any]]:
    """Sets of example documents, by key: the lab's invented handbook, restricted HR and board documents, MedAssist's
    invented practice documents, the shop's policies, invented support tickets and invented product reviews. A set's
    "labels" give a document its metadata."""
    medassist = ROOT / "examples" / "medassist" / "knowledge"
    return {
        "handbook": {"collection": "handbook", "title": "Northwind employee handbook",
                     "documents": {"Northwind handbook": HANDBOOK}},
        "medassist": {"collection": "medassist", "title": "Harbourside Medical Centre (MedAssist)",
                      "documents": {p.stem: p.read_text() for p in sorted(medassist.glob("*.md"))}},
        "restricted": {"collection": "handbook", "title": "Restricted HR and board documents",
                       "documents": {name: text for name, (text, _, _) in RESTRICTED.items()},
                       "labels": {name: Labels(access=access, tags=tuple(tags))
                                  for name, (_, access, tags) in RESTRICTED.items()}},
        "shop": {"collection": genie_docs.COLLECTION, "title": "Northwind shop policies (Genie's documents)",
                 "documents": genie_docs.DOCUMENTS},
        "tickets": {"collection": "tickets", "title": "Support tickets (regions, dates and metadata)",
                    "documents": {name: text for name, text, _ in TICKETS},
                    "labels": {name: labels for name, _, labels in TICKETS}},
        "reviews": {"collection": reviews_sample.COLLECTION, "title": "Headphone reviews (for diversified search)",
                    "documents": reviews_sample.documents()},
    }


def _sentences(text: str, size: int) -> list[str]:
    """A paragraph longer than a chunk, cut at sentence ends (and at spaces when one sentence is too long)."""
    pieces, current = [], ""
    for sentence in re.split(r"(?<=[.!?])\s+", text):
        while len(sentence) > size:
            cut = sentence.rfind(" ", 0, size)
            cut = cut if cut > 0 else size
            pieces.append(sentence[:cut].strip())
            sentence = sentence[cut:].strip()
        if current and len(current) + 1 + len(sentence) > size:
            pieces.append(current)
            current = sentence
        else:
            current = f"{current} {sentence}".strip()
    if current:
        pieces.append(current)
    return pieces


def chunk(text: str, size: int = CHUNK_CHARS) -> list[str]:
    """Splits a document into chunks of whole paragraphs (whole sentences when a paragraph is too long). Each chunk
    starts with the heading it sits under, so it still says what it is about when it is found on its own."""
    chunks: list[str] = []
    heading, body = "", ""

    def flush() -> None:
        nonlocal body
        if body.strip():
            chunks.append(f"{heading}\n{body}".strip() if heading and not body.startswith(heading) else body.strip())
        body = ""

    for block in re.split(r"\n\s*\n", text.replace("\r\n", "\n")):
        block = block.strip()
        if not block:
            continue
        lines = block.split("\n")
        if HEADING.match(lines[0]):
            flush()
            heading = lines[0].strip()
            block = "\n".join(lines[1:]).strip()
            if not block:
                continue
        room = size - len(heading) - 1
        for piece in ([block] if len(block) <= room else _sentences(block, room)):
            if body and len(body) + 2 + len(piece) > room:
                flush()
            body = f"{body}\n\n{piece}" if body else piece
    flush()
    return chunks


def cited(answer: str, count: int) -> tuple[list[int], list[int]]:
    """The chunk numbers an answer cites as [n], and any it cites that it was not given."""
    numbers = sorted({int(n) for n in re.findall(r"\[(\d{1,3})\]", answer)})
    return [n for n in numbers if 1 <= n <= count], [n for n in numbers if not 1 <= n <= count]


ANSWER_SYSTEM = """You answer a question using only the numbered passages you are given, which were found in a
document collection by a search. Cite the passage each statement comes from as [1], [2] and so on. If the passages do
not contain the answer, say so plainly and say what they do cover; do not answer from general knowledge. Be brief:
a few sentences, plain British English."""


class VectorDbService:
    def __init__(self, store: VectorStore, embedder: LocalEmbedder, claude: ClaudeGateway, spend: SpendTracker):
        self.store, self.embedder, self.claude, self.spend = store, embedder, claude, spend
        self._dims: int | None = None

    def _embed(self, texts: list[str], kind: str) -> tuple[list[list[float]], float]:
        started = time.perf_counter()
        try:
            vectors = self.embedder.embed(texts, kind)  # type: ignore[arg-type]
        except LocalEmbeddingsUnavailable as exc:
            raise ApiError(503, "local_embeddings_unavailable", str(exc)) from exc
        self._dims = len(vectors[0])
        return vectors, round((time.perf_counter() - started) * 1000, 1)

    def _dimensions(self) -> int:
        """The embedding model's vector length, asked once with a one-word text."""
        if self._dims is None:
            self._embed(["dimensions"], "document")
        assert self._dims is not None
        return self._dims

    def _db(self, call: Any, *args: Any) -> Any:
        try:
            return call(*args)
        except VectorDbUnavailable as exc:
            raise ApiError(503, "vector_db_unavailable", str(exc)) from exc

    def status(self) -> dict[str, Any]:
        embedder = self.embedder.status()
        out: dict[str, Any] = {"embedder": embedder, "database": self.store.status(), "chunk_chars": CHUNK_CHARS,
                               "readers": READERS, "access": ACCESS, "regions": REGIONS,
                               "samples": {k: {"title": v["title"], "collection": v["collection"],
                                               "documents": len(v["documents"])} for k, v in samples().items()}}
        ready = embedder.get("has_model") and out["database"].get("running")
        if ready:
            try:
                dims = self._dimensions()
                out["dims"], out["create_sql"] = dims, create_sql(dims)
                out["sources"] = self._db(self.store.sources, self.embedder.model, dims)
            except ApiError as exc:
                out["database"]["error"] = exc.message
        return out

    def add(self, collection: str, source: str, text: str, labels: Labels = Labels()) -> dict[str, Any]:
        if labels.access not in ACCESS:
            raise ApiError(400, "invalid_request", f"Access must be one of: {', '.join(ACCESS)}.")
        if labels.region is not None and labels.region not in REGIONS:
            raise ApiError(400, "invalid_request", f"Region must be one of: {', '.join(REGIONS)}.")
        if len(text) > MAX_DOCUMENT_CHARS:
            raise ApiError(400, "invalid_request", f"A document can be up to {MAX_DOCUMENT_CHARS:,} characters.")
        chunks = chunk(text)
        if not chunks:
            raise ApiError(400, "invalid_request", "The document has no text.")
        vectors, embed_ms = self._embed(chunks, "document")
        started = time.perf_counter()
        self._db(self.store.add, self.embedder.model, len(vectors[0]), collection, source, chunks, vectors, labels)
        return {"source": source, "collection": collection, "chunks": len(chunks), "dims": len(vectors[0]),
                "access": labels.access, "tags": list(labels.tags), "region": labels.region,
                "published": labels.published.isoformat() if labels.published else None, "metadata": dict(labels.metadata),
                "embed_ms": embed_ms, "store_ms": round((time.perf_counter() - started) * 1000, 1),
                "preview": [{"chunk": i, "content": c, "head": [round(x, 4) for x in v[:6]]}
                            for i, (c, v) in enumerate(zip(chunks[:3], vectors[:3]))]}

    def add_samples(self, key: str) -> dict[str, Any]:
        sample = samples().get(key)
        if not sample:
            raise ApiError(404, "not_found", "No such sample set.")
        labels = sample.get("labels", {})
        added = [self.add(sample["collection"], name, text, labels.get(name, Labels()))
                 for name, text in sample["documents"].items()]
        return {"collection": sample["collection"], "documents": len(added), "chunks": sum(a["chunks"] for a in added),
                "embed_ms": round(sum(a["embed_ms"] for a in added), 1)}

    def remove(self, collection: str, source: str | None) -> dict[str, Any]:
        rows = self._db(self.store.remove, self.embedder.model, self._dimensions(), collection, source)
        return {"deleted": rows}

    @staticmethod
    def _check(filters: Filters) -> None:
        """Filters a search can run with: a known region, and a date range that is not back to front."""
        if filters.region is not None and filters.region not in REGIONS:
            raise ApiError(400, "invalid_request", f"Region must be one of: {', '.join(REGIONS)}.")
        if filters.since and filters.until and filters.since > filters.until:
            raise ApiError(400, "invalid_request", "The start date is after the end date.")

    @staticmethod
    def groups_of(reader: str | None) -> list[str] | None:
        """The groups a reader belongs to; None (no reader) searches as the trusted server, seeing everything."""
        if reader is None:
            return None
        if reader not in READERS:
            raise ApiError(400, "invalid_request", f"Reader must be one of: {', '.join(READERS)}.")
        return READERS[reader]

    def search(self, collection: str, query: str, k: int, reader: str | None = None,
               filters: Filters = Filters()) -> dict[str, Any]:
        groups = self.groups_of(reader)
        self._check(filters)
        [vector], embed_ms = self._embed([query], "query")
        found = self._db(self.store.search, self.embedder.model, len(vector), collection, query, vector, k, groups,
                         filters)
        return {**found, "embed_ms": embed_ms, "dims": len(vector), "model": self.embedder.model,
                "query_head": [round(x, 4) for x in vector[:6]], "reader": reader, "groups": groups}

    def plan_before(self, collection: str, query: str, k: int, filters: Filters = Filters()) -> dict[str, Any]:
        """The search by meaning's plan with no HNSW index, for comparing with the plan that uses it."""
        self._check(filters)
        [vector], _ = self._embed([query], "query")
        plan = self._db(self.store.plan_before, self.embedder.model, len(vector), collection, vector, k, filters)
        return {"plan": plan}

    def diversify(self, collection: str, query: str, k: int, reader: str | None, factor: float, weight: float,
                  groups: int | None) -> dict[str, Any]:
        """One question's top k chosen several ways from the same pool: the nearest, topic sampling at the default
        factor and at `factor` (once, if they are the same), balanced, and MMR at `weight`. Topics are the documents,
        or `groups` groups found from the vectors. They are worked out from the chunks this reader may see, so they
        give nothing away about the rest."""
        readers = self.groups_of(reader)
        [vector], _ = self._embed([query], "query")
        pool = self._db(self.store.candidates, self.embedder.model, len(vector), collection, vector, POOL, readers)
        if not pool:
            return {"pool": 0, "topics": [], "methods": []}
        vectors = np.array([c["vector"] for c in pool])
        names, topics = diversify.topics_of(vectors, [c["source"] for c in pool], groups)
        relevance = [c["similarity"] for c in pool]
        ways: list[tuple[str, float | None, list[int]]] = [
            ("none", None, list(range(min(k, len(pool))))),
            *(("diverse", f, diversify.diverse(relevance, topics, k, f))
              for f in dict.fromkeys((diversify.DEFAULT_FACTOR, factor))),
            ("balanced", diversify.DEFAULT_FACTOR, diversify.balanced(relevance, topics, k)),
            ("mmr", weight, diversify.mmr(vectors, relevance, k, weight))]
        return {
            "pool": len(pool),
            "topics": [{"name": names[t], "chunks": size, "example": pool[topics.index(t)]["content"]}
                       for t, size in Counter(sorted(topics)).most_common()],  # largest first, then by name
            "methods": [{"kind": kind, "setting": setting, "topics": len({topics[p] for p in places}),
                         "similarity": round(sum(relevance[p] for p in places) / len(places), 3),
                         "rows": [{"place": p + 1, "topic": names[topics[p]], "content": pool[p]["content"],
                                   "similarity": round(relevance[p], 3)} for p in places]}
                        for kind, setting, places in ways]}

    def index_lab(self, collection: str, k: int) -> dict[str, Any]:
        """Recall at each ef_search for the full and half-precision HNSW indexes, and how often the exact answers at
        the two precisions agree, measured on the collection's own chunks as questions."""
        return self._db(self.store.index_lab, self.embedder.model, self._dimensions(), collection, k)

    def half_index(self, build: bool) -> dict[str, Any]:
        """Builds (or drops) the half-precision HNSW index beside the full one."""
        dims = self._dimensions()
        return self._db(self.store.build_half_index if build else self.store.drop_half_index, dims)

    def answer(self, collection: str, query: str, k: int, model: str | None, reader: str | None = None,
               filters: Filters = Filters()) -> dict[str, Any]:
        found = self.search(collection, query, k, reader, filters)
        passages = found["hybrid"]["rows"]
        if not passages:
            return {"answer": "Nothing in this collection matched the question, so there is nothing to answer from.",
                    "passages": [], "cited": [], "unknown": [], "cost_usd": 0.0, "model": None}
        model = model or DEFAULT_MODEL
        numbered = "\n\n".join(f"[{i}] ({p['source']}, chunk {p['chunk']})\n{p['content']}"
                               for i, p in enumerate(passages, 1))
        try:
            response = self.claude.create(model=model, max_tokens=700, system=ANSWER_SYSTEM, messages=[
                {"role": "user", "content": f"Passages:\n\n{numbered}\n\nQuestion: {query}"}])
        except Exception as exc:
            raise to_api_error(exc) from exc
        cost = self.spend.charge(response, model) or 0.0
        answer = text_of(response).strip()
        good, unknown = cited(answer, len(passages))
        return {"answer": answer, "passages": passages, "cited": good, "unknown": unknown,
                "cost_usd": round(cost, 6), "model": model}
