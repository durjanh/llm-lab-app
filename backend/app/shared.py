"""One copy of the model list, prices, refusal-fallback routing and environment settings, shared with the lesson scripts,
and MedAssist's practice systems, shared with examples/medassist.

The scripts in python/ import `common`, `data` and `settings` as top-level modules, so the backend
puts that folder on the import path rather than keeping a second copy. Importing `settings`
(which `common` does) loads the project's .env file.
"""
from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))


def shown_path(path: Path | str) -> str:
    """A path as a page shows it: relative to the repo (config/model-failover.json), so a page never shows where the repo
    sits on this machine or whose home folder it is in. A path outside the repo shows only its folder and name."""
    p = Path(path)
    try:
        return p.resolve().relative_to(ROOT).as_posix()
    except ValueError:
        return "…/" + "/".join(p.parts[-2:])


import importlib  # noqa: E402
import importlib.util  # noqa: E402

from common import (CACHE_WRITE_MULTIPLIER, CLAUDE_CONTEXT_TOKENS, CLAUDE_MODEL, DEFAULT_MODEL, GPT_MODELS, IMAGE_INPUT_PRICE_PER_M, LANGUAGE_PRICE_PER_1K_RECORDS, LOCAL_MODEL, MIN_CACHE_TOKENS, PRICES,  # noqa: E402
                    TOOL_PRICES, ModelUnavailable, NeedsClaude, Refused, cost_usd, create, describe_usage, is_local,
                    make_client, proportion_ci, stream, text_of, ensure_answered)
from local_model import LocalModel, NoVision, fallback_model, local_status, without_fallback  # noqa: E402
from gpt_model import count_gpt_tokens, gpt_pieces  # noqa: E402  (GPT's exact tokens, for the token counter)
import translator  # noqa: E402  (live translation: calls and texts)
from data import HANDBOOK  # noqa: E402
from settings import EnvSettings  # noqa: E402

# The live runs reuse the lesson scripts themselves. Their names start with a digit, so they need importlib.
harness_script = importlib.import_module("11_harness_loop")
skills_script = importlib.import_module("12_agent_skills")
sandbox_skills = importlib.import_module("sandbox_skills")  # skills for GPT and the local model, in the lab's sandbox
coding_script = importlib.import_module("19_coding_agent")
memory_script = importlib.import_module("22_memory_agent")  # its privacy guard, for the agent memory page


def _load_example(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module  # dataclasses look their module up while the class is being made
    spec.loader.exec_module(module)
    return module


def agent_workflows():
    """The workflow examples' runner, examples/agent-framework/workflows/_wf.py. Loaded on first use: it needs Agent Framework."""
    return sys.modules.get("_wf") or _load_example("_wf", ROOT / "examples" / "agent-framework" / "workflows" / "_wf.py")


# MedAssist's practice systems and tool loop, shared with examples/medassist so the page and the command line
# book into the same database under the same rules. Standard library only.
medassist_clinic = _load_example("medassist_clinic", ROOT / "examples" / "medassist" / "clinic.py")
# Its real texts and reminders through Azure Communication Services, when configured.
medassist_sms = _load_example("medassist_sms", ROOT / "examples" / "medassist" / "sms.py")
# The Aftercare follow-up agent's hospital record, rules and tools, shared with examples/aftercare (the Claude and
# Agent Framework command lines). Standard library only.
aftercare_ward = _load_example("aftercare_ward", ROOT / "examples" / "aftercare" / "ward.py")
# The hotel booking agent's hotel, rules and tools, shared with examples/hotel (its command line). Standard library only.
hotel_rules = _load_example("hotel_rules", ROOT / "examples" / "hotel" / "hotel.py")
# The diet planner's targets, checks, tools and files, shared with examples/diet (its command line).
diet_rules = _load_example("diet_rules", ROOT / "examples" / "diet" / "diet.py")

__all__ = ["ROOT", "CLAUDE_MODEL", "DEFAULT_MODEL", "GPT_MODELS", "LOCAL_MODEL", "ModelUnavailable", "NeedsClaude", "NoVision", "is_local",
           "local_status", "translator", "IMAGE_INPUT_PRICE_PER_M", "LANGUAGE_PRICE_PER_1K_RECORDS", "PRICES", "TOOL_PRICES", "HANDBOOK", "EnvSettings", "Refused", "cost_usd", "create", "describe_usage",
           "make_client", "stream", "text_of", "harness_script", "skills_script", "sandbox_skills", "coding_script", "medassist_clinic", "medassist_sms", "aftercare_ward", "hotel_rules", "diet_rules", "gpt_pieces", "count_gpt_tokens"]
