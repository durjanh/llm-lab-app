"""What every CrewAI script here shares: telemetry off, and the LLM pointed at Azure OpenAI with Entra sign-in."""
from __future__ import annotations

import os
import sys
from pathlib import Path

# CrewAI sends anonymous usage telemetry and offers to collect traces on a first run; switch both off.
os.environ.setdefault("CREWAI_DISABLE_TELEMETRY", "true")
os.environ.setdefault("CREWAI_TRACING_ENABLED", "false")
os.environ.setdefault("OTEL_SDK_DISABLED", "true")

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from shared import config  # noqa: E402

from crewai import LLM, Agent, Task  # noqa: E402


def azure_llm() -> LLM:
    """gpt-5.4-mini on Azure OpenAI. With no api_key, CrewAI's native Azure provider signs in with
    DefaultAzureCredential (az login); credential_scopes makes the token one Azure OpenAI accepts. With SDK_MODEL=local,
    the open model on this machine through its OpenAI-compatible API."""
    if config.LOCAL:
        return LLM(model=f"openai/{config.LOCAL_MODEL}", base_url=config.LOCAL_OPENAI_URL, api_key=config.LOCAL_KEY)
    config.check_ready()
    os.environ.pop("AZURE_API_KEY", None)
    return LLM(model=f"azure/{config.AZURE_DEPLOYMENT}", endpoint=config.AZURE_ENDPOINT,
               api_version=config.AZURE_API_VERSION, credential_scopes=[config.AZURE_SCOPE])


def as_tool(func):
    """A shared function as a CrewAI tool with its real argument schema. The shared module uses string annotations
    (PEP 563), which CrewAI's schema builder cannot resolve, so the wrapper carries the resolved signature; without it
    CrewAI sends the model no argument names at all, and it has to guess them."""
    import functools
    import inspect

    from crewai.tools import tool

    @functools.wraps(func)
    def wrapper(*args, **kwargs):
        return func(*args, **kwargs)

    del wrapper.__wrapped__  # else signature inspection follows it back to the string annotations
    wrapper.__signature__ = inspect.signature(func, eval_str=True)
    return tool(func.__name__)(wrapper)


def read_tools() -> list:
    """The shared read-only engagement functions as CrewAI tools."""
    from shared import engagements

    return [as_tool(f) for f in engagements.READ_TOOLS]


def make_analyst(**overrides) -> Agent:
    """The delivery analyst most tasks use: answers from the engagement data with the read tools. `overrides` swap a
    part, such as mcps= for 03_mcp or a goal for 07_memory."""
    from shared import tasks

    return Agent(**{"role": "Delivery analyst", "goal": "Answer questions about engagements from the data",
                    "backstory": tasks.SYSTEM, "llm": azure_llm(), "tools": read_tools(), "max_iter": 8, **overrides})


def question_task(agent: Agent) -> Task:
    """The shared question (which engagements have high risks, and their budget used) as a task for that agent."""
    from shared import tasks

    return Task(description=tasks.QUESTION, agent=agent,
                expected_output="The engagements, their high risks and budget used, in a few sentences")
