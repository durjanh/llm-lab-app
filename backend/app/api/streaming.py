"""One way to stream newline-delimited JSON, so every page's stream has the same media type and headers."""
from __future__ import annotations

from typing import Iterable

from fastapi.responses import StreamingResponse


def ndjson(lines: Iterable[str] | Iterable[bytes]) -> StreamingResponse:
    """Streams the lines as NDJSON, uncached, so the page sees each event as it is made."""
    return StreamingResponse(lines, media_type="application/x-ndjson", headers={"Cache-Control": "no-store"})
