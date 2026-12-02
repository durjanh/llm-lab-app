"""Where each model the lab can call runs, and who it answers to: the facts behind the residency rules in the control
layer and the /sovereign-ai page.

Three kinds of model reach the lab. An open model in Docker Model Runner runs on this machine, so what it is sent never
leaves it. Claude is called on Anthropic's API, processed in the United States. Where a GPT deployment is processed
depends on its resource's region (AZURE_OPENAI_REGION) and on its deployment type (AZURE_OPENAI_DEPLOYMENT_TYPE): a
Standard deployment stays in that region, a Data Zone one in its zone (the EU zone for an EU region), and a Global one
may be processed in any Azure region, so only the first two can count as in the EU.

Region is not the whole story: a provider headquartered in the United States is subject to US law (the CLOUD Act)
wherever it processes the data, so an EU region keeps data in the EU but does not make the service sovereign. Both facts are kept, and the residency rules use only the first.

Code decides all of this from fixed facts, never a model: a residency rule must give the same answer every time.
"""
from __future__ import annotations

from typing import Any

from ..settings import CLAUDE_MODELS, GPT_MODELS, LOCAL_MODEL

# Azure regions in EU member states. The United Kingdom, Norway and Switzerland are in Europe but not in the EU.
EU_REGIONS = {
    "swedencentral": "Sweden", "westeurope": "the Netherlands", "northeurope": "Ireland",
    "francecentral": "France", "francesouth": "France", "germanywestcentral": "Germany", "germanynorth": "Germany",
    "italynorth": "Italy", "polandcentral": "Poland", "spaincentral": "Spain", "austriaeast": "Austria",
    "belgiumcentral": "Belgium", "denmarkeast": "Denmark",
}
EUROPE_NOT_EU = {"uksouth": "the United Kingdom", "ukwest": "the United Kingdom", "norwayeast": "Norway",
                 "norwaywest": "Norway", "switzerlandnorth": "Switzerland", "switzerlandwest": "Switzerland"}

# Azure OpenAI deployment types, by where each may process a request.
DEPLOYMENT_TYPES = ("global", "datazone", "standard")

# What a consumer may be held to: anywhere, data kept in the EU, or nothing leaving this machine.
RESIDENCY = {
    "any": "Anywhere",
    "eu": "EU only: this machine, or a cloud model processed in an EU region",
    "local": "This machine only: nothing is sent to a cloud",
}


class Locator:
    """Answers where a model runs. Built once from the server's settings, so the residency rules and the page agree."""

    def __init__(self, azure_region: str = "", local_model: str = LOCAL_MODEL,
                 claude_models: list[str] | None = None, gpt_models: list[str] | None = None,
                 deployment_type: str = "global"):
        self.azure_region = (azure_region or "").strip().lower()
        # Anything unrecognised is read as global, the type that promises the least about where a request is processed.
        kind = (deployment_type or "").strip().lower().replace(" ", "").replace("_", "")
        self.deployment_type = kind if kind in DEPLOYMENT_TYPES else "global"
        self.local_model = local_model
        self.claude_models = list(CLAUDE_MODELS if claude_models is None else claude_models)
        self.gpt_models = list(GPT_MODELS if gpt_models is None else gpt_models)

    def __call__(self, model: str) -> dict[str, Any]:
        if model and model == self.local_model:
            return _place(model, "local", "Open model in Docker Model Runner", "None: it runs on your hardware",
                          "This machine", "local", "What it is sent never leaves this machine.", local=True,
                          us_law=False)
        if model in self.claude_models or model.startswith("claude-"):
            return _place(model, "claude", "Anthropic (Claude API)", "United States",
                          "Anthropic's cloud, in the United States", "us",
                          "Sent to the United States, and the provider is subject to US law.")
        if model in self.gpt_models or model.startswith("gpt-"):
            region = self.azure_region
            if region and self.deployment_type == "global":
                where, in_eu = f"Any Azure region (Global deployment; resource in {region})", False
                note = ("A Global deployment may be processed in any Azure region, whatever the resource's region, "
                        "so it is not counted as in the EU. Set AZURE_OPENAI_DEPLOYMENT_TYPE if yours is Data Zone "
                        "or Standard.")
            elif region in EU_REGIONS:
                zone = self.deployment_type == "datazone"
                where = (f"Azure EU data zone (resource in {region})" if zone
                         else f"Azure {region}, in {EU_REGIONS[region]}")
                in_eu = True
                note = "Processed in the EU, but Microsoft is subject to US law: in the EU, not sovereign."
            elif region in EUROPE_NOT_EU:
                where, in_eu = f"Azure {region}, in {EUROPE_NOT_EU[region]}", False
                note = f"{EUROPE_NOT_EU[region].capitalize()} is in Europe but not in the EU."
            elif region:
                where, in_eu = f"Azure {region}", False
                note = "Outside the EU, and the provider is subject to US law."
            else:
                where, in_eu = "Azure, region not set", False
                note = "Set AZURE_OPENAI_REGION to say where it runs; until then it is not counted as in the EU."
            return _place(model, "gpt", "Microsoft (Azure OpenAI)", "United States", where, region or "unknown", note,
                          in_eu=in_eu)
        return _place(model, "unknown", "Unknown", "Unknown", "Unknown", "unknown",
                      "The lab does not know where this model runs, so no residency rule lets it through.", us_law=False)


def _place(model: str, kind: str, provider: str, headquarters: str, runs_in: str, region: str, note: str, *,
           in_eu: bool = False, local: bool = False, us_law: bool = True) -> dict[str, Any]:
    """One model's location, in the same shape whatever kind of model it is."""
    return {"model": model, "kind": kind, "provider": provider, "headquarters": headquarters, "runs_in": runs_in,
            "region": region, "in_eu": in_eu, "local": local, "us_law": us_law, "note": note}


def meets(info: dict[str, Any], residency: str | None) -> bool:
    """Whether a model's location satisfies a residency rule. No rule, or "any", lets everything through."""
    if not residency or residency == "any":
        return True
    if residency == "local":
        return info["local"]
    return info["local"] or info["in_eu"]  # "eu"
