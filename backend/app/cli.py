"""What the command-line scripts in tools/ share (tools/shop_data.py, tools/vector_samples.py, tools/vector_index.py):
the local embedding model built from the lab's settings, the vector database page's service, and turning the failures a person can fix (the database down, a refused input,
a missing file) into one line on stderr and exit code 1, rather than a traceback."""
from __future__ import annotations

import sys
from typing import TYPE_CHECKING, Callable

from .core.errors import ApiError
from .gateways.local_embeddings import LocalEmbeddings
from .gateways.pgvector import VectorDbUnavailable
from .settings import Settings

if TYPE_CHECKING:
    from .services.vectordb import VectorDbService

# What a tool says when it needs embeddings and none are set up
NO_EMBED_MODEL = "No embedding model is set: run ./tools/local-model.sh --embed and set LLM_LAB_LOCAL_EMBED_MODEL in .env."


def local_embedder(settings: Settings) -> LocalEmbeddings:
    return LocalEmbeddings(settings.local_embed_model, settings.local_openai_url)


def vector_service(settings: Settings) -> "VectorDbService":
    """The vector database page's service, without a model client: loading, listing and the index lab never call one."""
    from .gateways.pgvector import PgVector
    from .services.vectordb import VectorDbService

    return VectorDbService(PgVector(settings.pgvector_url), local_embedder(settings), None, None)  # type: ignore[arg-type]


def run(command: Callable[[], int]) -> int:
    """Runs one command and returns its exit code; a failure the message explains is printed, not raised."""
    try:
        return command()
    except (ApiError, VectorDbUnavailable) as exc:
        print(str(exc), file=sys.stderr)
    except OSError as exc:
        print(f"{exc.strerror}: {exc.filename}" if exc.filename else str(exc), file=sys.stderr)
    return 1
