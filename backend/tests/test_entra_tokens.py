"""The shared Entra token cache: one credential, one token per scope, renewed shortly before it expires."""
from __future__ import annotations

import sys
import types

from backend.app.gateways import entra
from backend.app.gateways.entra import EntraTokens


def fake_identity(monkeypatch, lifetimes):
    """Installs a DefaultAzureCredential that hands out numbered tokens living for the given seconds."""
    made = {"credentials": 0, "tokens": []}

    class Credential:
        def __init__(self) -> None:
            made["credentials"] += 1

        def get_token(self, scope):
            made["tokens"].append(scope)
            n = len(made["tokens"])
            return types.SimpleNamespace(token=f"t{n}", expires_on=entra.time.time() + lifetimes[n - 1])

    monkeypatch.setitem(sys.modules, "azure.identity", types.SimpleNamespace(DefaultAzureCredential=Credential))
    return made


def test_token_is_cached_per_scope_with_one_credential(monkeypatch):
    made = fake_identity(monkeypatch, [3600, 3600, 3600])
    tokens = EntraTokens()
    assert tokens.bearer("a") == tokens.bearer("a") == "t1"
    assert tokens.bearer("b") == "t2"
    assert made == {"credentials": 1, "tokens": ["a", "b"]}


def test_token_near_expiry_is_renewed(monkeypatch):
    made = fake_identity(monkeypatch, [entra.EXPIRY_MARGIN_S - 1, 3600])
    tokens = EntraTokens()
    assert tokens.bearer("a") == "t1"
    assert tokens.bearer("a") == "t2"
    assert made["credentials"] == 1


def test_the_rest_gateways_send_a_bearer_token_for_their_own_scope(monkeypatch):
    from backend.app.gateways.azure_language import AzureLanguage
    from backend.app.gateways.azure_search import AzureSearch
    from backend.app.gateways.foundry_tools import ARM, COGNITIVE, FoundryTools

    made = fake_identity(monkeypatch, [3600] * 4)
    assert AzureLanguage("https://lang.example")._headers()["Authorization"] == "Bearer t1"
    assert AzureSearch("https://search.example")._headers()["Authorization"] == "Bearer t2"
    tools = FoundryTools("https://ai.example")
    assert tools._auth() == {"Authorization": "Bearer t3"}
    assert tools._auth(ARM) == {"Authorization": "Bearer t4"}
    assert made["tokens"] == ["https://cognitiveservices.azure.com/.default", "https://search.azure.com/.default",
                              COGNITIVE, ARM]


def test_a_slow_sign_in_for_one_scope_does_not_hold_up_another(monkeypatch):
    """The fetch runs under that scope's lock only, so a cached or quick scope answers while another one waits."""
    import threading

    release = threading.Event()

    class Credential:
        def get_token(self, scope):
            if scope == "slow":
                assert release.wait(5)
            return types.SimpleNamespace(token=f"token-{scope}", expires_on=entra.time.time() + 3600)

    monkeypatch.setitem(sys.modules, "azure.identity", types.SimpleNamespace(DefaultAzureCredential=Credential))
    tokens = EntraTokens()
    slow = threading.Thread(target=tokens.bearer, args=("slow",))
    slow.start()
    try:
        done = threading.Event()
        quick = threading.Thread(target=lambda: tokens.bearer("quick") and done.set())
        quick.start()
        assert done.wait(2), "the quick scope waited behind the slow one"
    finally:
        release.set()
        slow.join(5)
    assert tokens.bearer("slow") == "token-slow"
