"""A cached Microsoft Entra access token for the gateways that call Azure over REST, signed in with `az login`."""
from __future__ import annotations

import threading
import time
from collections import defaultdict
from typing import Any

EXPIRY_MARGIN_S = 120


class EntraTokens:
    """Gets tokens per scope from the default credential and reuses each until it is about to expire. Each scope has
    its own lock, so a slow sign-in for one scope never holds up callers of another, and one scope is fetched once."""

    def __init__(self) -> None:
        self._tokens: dict[str, tuple[str, float]] = {}
        self._credential: Any = None
        self._guard = threading.Lock()  # for the credential and the lock table, held only briefly
        self._locks: defaultdict[str, threading.Lock] = defaultdict(threading.Lock)

    def _get_credential(self) -> Any:
        """The default credential, made once; the Azure SDK is imported only when the first token is needed."""
        with self._guard:
            if self._credential is None:
                from azure.identity import DefaultAzureCredential

                self._credential = DefaultAzureCredential()
            return self._credential

    def bearer(self, scope: str) -> str:
        """A token for the scope, fetched again when it is within the margin of expiring."""
        with self._guard:
            lock = self._locks[scope]
        with lock:
            token = self._tokens.get(scope)
            if token is None or token[1] < time.time() + EXPIRY_MARGIN_S:
                t = self._get_credential().get_token(scope)
                token = self._tokens[scope] = (t.token, t.expires_on)
            return token[0]
