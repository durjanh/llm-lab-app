"""Where each model runs, and the residency rule that uses it: fixed facts decided by code, not a model."""
from __future__ import annotations

from backend.app.services.sovereignty import EU_REGIONS, RESIDENCY, Locator, meets

LOCAL, GPT = "ai/qwen3.5:9b-q4_K_XL", "gpt-5.4-mini"


def locate(region: str = "", deployment: str = "standard") -> Locator:
    return Locator(region, local_model=LOCAL, claude_models=["claude-haiku-5-5"], gpt_models=[GPT],
                   deployment_type=deployment)


def test_a_local_model_never_leaves_the_machine() -> None:
    info = locate()(LOCAL)
    assert info["local"] and not info["us_law"] and info["runs_in"] == "This machine"
    assert not info["in_eu"]  # it satisfies the EU rule by not leaving, not by being in the EU
    assert meets(info, "local") and meets(info, "eu") and meets(info, "any")


def test_claude_runs_in_the_united_states_under_us_law() -> None:
    for model in ("claude-haiku-5-5", "claude-some-later-one"):
        info = locate("swedencentral")(model)
        assert info["kind"] == "claude" and not info["in_eu"] and info["us_law"]
        assert not meets(info, "eu") and not meets(info, "local") and meets(info, None)


def test_gpt_follows_the_azure_region_but_stays_under_us_law() -> None:
    eu = locate("swedencentral")(GPT)
    assert eu["in_eu"] and eu["us_law"] and "Sweden" in eu["runs_in"] and "not sovereign" in eu["note"]
    assert meets(eu, "eu") and not meets(eu, "local")
    uk = locate("uksouth")(GPT)
    assert not uk["in_eu"] and "not in the EU" in uk["note"]  # Europe, but not the EU
    us = locate("eastus")(GPT)
    assert not us["in_eu"] and us["runs_in"] == "Azure eastus"
    unset = locate("")(GPT)
    assert not unset["in_eu"] and "AZURE_OPENAI_REGION" in unset["note"]
    assert locate("")("gpt-other")["kind"] == "gpt"  # any gpt- deployment


def test_a_global_deployment_is_never_counted_as_in_the_eu_and_a_data_zone_one_is() -> None:
    # Found in review: a Global deployment's resource region was taken as where it is processed, so the EU rule let
    # through a model that may be served from the United States.
    for kind in ("global", "Global Standard", "", "something-else"):  # unset or unknown reads as global
        info = locate("swedencentral", kind)(GPT)
        assert not info["in_eu"] and "any Azure region" in info["note"] and not meets(info, "eu")
        assert info["runs_in"] == "Any Azure region (Global deployment; resource in swedencentral)"
    zone = locate("swedencentral", "data_zone")(GPT)
    assert zone["in_eu"] and zone["runs_in"] == "Azure EU data zone (resource in swedencentral)" and meets(zone, "eu")
    assert not locate("eastus", "datazone")(GPT)["in_eu"]
    assert "AZURE_OPENAI_REGION" in locate("", "global")(GPT)["note"]  # no region: say to set it first
    assert Locator("swedencentral", gpt_models=[GPT])(GPT)["in_eu"] is False  # the default is global


def test_azd_writes_the_region_and_deployment_type_it_provisions() -> None:
    # Found in review: azd wrote the GPT endpoint but not its region, so an EU rule refused every GPT model after
    # `azd up` until .env was edited by hand.
    import importlib.util
    from pathlib import Path

    root = Path(__file__).resolve().parents[2]
    spec = importlib.util.spec_from_file_location("write_env", root / "infra" / "hooks" / "write_env.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    bicep = (root / "infra" / "main.bicep").read_text()
    for key in ("AZURE_OPENAI_REGION", "AZURE_OPENAI_DEPLOYMENT_TYPE"):
        assert key in module.KEYS and f"output {key} string" in bicep
    assert "sku: { name: 'GlobalStandard'" in (root / "infra" / "resources.bicep").read_text()  # so 'global' is right


def test_an_unknown_model_is_let_through_by_no_rule() -> None:
    info = locate()("mystery-model")
    assert info["kind"] == "unknown" and not meets(info, "eu") and not meets(info, "local") and meets(info, "any")


def test_the_tables_cover_what_the_page_offers() -> None:
    assert set(RESIDENCY) == {"any", "eu", "local"}
    assert "uksouth" not in EU_REGIONS and "swedencentral" in EU_REGIONS
    assert Locator()("claude-haiku-5-5")["kind"] == "claude"  # the defaults come from the server's settings
