"""The delivery handbook task 9 retrieves from: eight short invented passages, and one shared retriever.

Every SDK gets the same passages and the same ranking, so the difference between the examples is how each
framework wires retrieval in (a graph node, a context provider, a tool...), not the search itself. The retriever
embeds with the lab's Azure OpenAI embedding deployment (AZURE_OPENAI_EMBEDDING_DEPLOYMENT, Entra sign-in) when
it is set (or the local embedding model with SDK_MODEL=local), and otherwise ranks by shared words, so the task also
runs without one.
"""
from __future__ import annotations

import hashlib
import json
import math
import os
import re
import tempfile
import urllib.request

from . import config

PASSAGES = [
    {"id": "HB-1", "title": "Opening an engagement",
     "text": "Every engagement gets an id like ENG-123 and a partner before work starts. The partner approves the "
             "budget and the plan, and the engagement is reviewed at the end of each month."},
    {"id": "HB-2", "title": "Logging a risk",
     "text": "Log a risk as soon as it is known. Each risk entry must include a one-sentence title, a severity of "
             "low, medium or high, a named owner, and the date it was raised."},
    {"id": "HB-3", "title": "Escalating high-severity risks",
     "text": "When a risk becomes high severity, tell the delivery director within 24 hours and add a mitigation "
             "plan with a due date to the risk entry. The partner must be copied in."},
    {"id": "HB-4", "title": "Budget alerts",
     "text": "When an engagement has used more than 80% of its budget, the partner must agree a revised forecast "
             "with the client before more work is done."},
    {"id": "HB-5", "title": "Client updates",
     "text": "Send the client a short written update every Friday: progress, budget used, and open risks with their "
             "owners. Do not share internal margin figures."},
    {"id": "HB-6", "title": "Change requests",
     "text": "Any change to scope, dates or fees needs a change request signed by the client and the partner before "
             "the work begins."},
    {"id": "HB-7", "title": "Expenses",
     "text": "Travel is booked through the travel desk. Rail is standard class; flights need the partner's approval."},
    {"id": "HB-8", "title": "Closing an engagement",
     "text": "Close an engagement within ten working days of the last deliverable: archive the files, close the "
             "open risks, and record lessons learned."},
]

EMBEDDING_DEPLOYMENT = os.environ.get("AZURE_OPENAI_EMBEDDING_DEPLOYMENT", "").strip()
# The passages' vectors, kept between runs (generated/ is not in git), so a run embeds only its question. Named by a
# hash of the embedding model and the passages, so a change to either embeds them again.
CACHE_DIR = config.ROOT / "generated" / "sdk-handbook"
_vectors: dict[str, list[float]] = {}


def _embed(texts: list[str]) -> list[list[float]]:
    if config.LOCAL:  # the local server's OpenAI-compatible embeddings, no sign-in
        request = urllib.request.Request(f"{config.LOCAL_OPENAI_URL}/embeddings", method="POST", headers={
            "Content-Type": "application/json"}, data=json.dumps({"model": config.LOCAL_EMBED_MODEL, "input": texts}).encode())
        with urllib.request.urlopen(request, timeout=120) as response:
            return [item["embedding"] for item in json.load(response)["data"]]
    url = (f"{config.AZURE_ENDPOINT}/openai/deployments/{EMBEDDING_DEPLOYMENT}/embeddings"
           f"?api-version={config.AZURE_API_VERSION}")
    request = urllib.request.Request(url, data=json.dumps({"input": texts}).encode(), method="POST", headers={
        "Content-Type": "application/json", "Authorization": f"Bearer {config.azure_token()}"})
    with urllib.request.urlopen(request, timeout=30) as response:
        return [item["embedding"] for item in json.load(response)["data"]]


def _passage_vectors() -> dict[str, list[float]]:
    """Each passage's vector, by id: from this run, else from the cache file, else embedded now and saved."""
    if _vectors:
        return _vectors
    model = config.LOCAL_EMBED_MODEL if config.LOCAL else f"{config.AZURE_ENDPOINT}/{EMBEDDING_DEPLOYMENT}"
    texts = [f"{p['title']}. {p['text']}" for p in PASSAGES]
    path = CACHE_DIR / f"{hashlib.sha256(json.dumps([model, texts]).encode()).hexdigest()[:16]}.json"
    try:
        _vectors.update(json.loads(path.read_text()))
    except (OSError, ValueError):  # not there yet, or unreadable: embed them
        _vectors.update(zip((p["id"] for p in PASSAGES), _embed(texts)))
        try:  # a unique name, then a rename: two scripts at once never read a half-written file
            CACHE_DIR.mkdir(parents=True, exist_ok=True)
            with tempfile.NamedTemporaryFile("w", dir=CACHE_DIR, suffix=".tmp", delete=False) as out:
                json.dump(_vectors, out)
            os.replace(out.name, path)
        except OSError:
            pass  # a read-only checkout: the cache is only a saving
    return _vectors


def _cosine(a: list[float], b: list[float]) -> float:
    dot = sum(x * y for x, y in zip(a, b))
    return dot / (math.sqrt(sum(x * x for x in a)) * math.sqrt(sum(y * y for y in b)) or 1.0)


def _words(text: str) -> set[str]:
    return {w for w in re.findall(r"[a-z0-9]+", text.lower()) if len(w) > 2}


def search_handbook(query: str, k: int = 3) -> list[dict]:
    """Search the delivery handbook. Returns the k most relevant passages, each with its id, title and text.

    Args:
        query: What to look for, in plain words.
        k: How many passages to return (default 3).
    """
    if config.LOCAL or (EMBEDDING_DEPLOYMENT and config.AZURE_ENDPOINT):
        vectors = _passage_vectors()
        q = _embed([query])[0]
        scored = [(_cosine(q, vectors[p["id"]]), p) for p in PASSAGES]
    else:
        q = _words(query)
        scored = [(len(q & _words(f"{p['title']} {p['text']}")) / (len(q) or 1), p) for p in PASSAGES]
    scored.sort(key=lambda pair: pair[0], reverse=True)
    return [{**p, "score": round(score, 3)} for score, p in scored[:k]]


def as_context(passages: list[dict]) -> str:
    """Passages as one block of text for a prompt, each headed by its id so the model can cite it."""
    return "\n\n".join(f"[{p['id']}] {p['title']}\n{p['text']}" for p in passages)
