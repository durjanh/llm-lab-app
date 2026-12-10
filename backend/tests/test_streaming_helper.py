"""The shared NDJSON response: the media type and the no-cache header every streamed page relies on."""
from __future__ import annotations

from backend.app.api.streaming import ndjson


def test_ndjson_sets_media_type_and_disables_caching():
    response = ndjson(iter(['{"a": 1}\n']))
    assert response.media_type == "application/x-ndjson"
    assert response.headers["cache-control"] == "no-store"
