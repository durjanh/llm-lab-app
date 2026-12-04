"""Microsoft Foundry prompt agents (MedAssist, Buddy's team), reached through their project, signed in with your
Azure login.

MedAssist (its model, instructions and tools) is created by examples/medassist/medassist.py; Buddy's agents by
create(), from the Buddy page. This gateway holds conversations with them: start one, send input to a named agent
and get the response, end it. Calls need the Foundry User role on the Foundry resource; the Azure OpenAI roles are
not enough.
"""
from __future__ import annotations

import hashlib
import json
import logging
import threading
from typing import Any, Protocol

from ..core.errors import ApiError

log = logging.getLogger("llm_lab")


class AgentConversations(Protocol):
    model: str

    def version(self) -> str | None: ...

    def start(self, note: str) -> str: ...

    def respond(self, conversation: str, input: Any) -> Any: ...

    def end(self, conversation: str) -> None: ...


class AgentTeam(Protocol):
    """Several agents in one project: Buddy's front agent and its specialists."""
    model: str

    def version(self, agent: str | None = None) -> str | None: ...

    def create(self, agent: str, description: str, instructions: str, tools: list[dict]) -> str: ...

    def start(self, note: str) -> str: ...

    def respond(self, conversation: str, input: Any, agent: str | None = None) -> Any: ...

    def end(self, conversation: str) -> None: ...


# How to create each agent that may be missing; any other is one of Buddy's.
SETUP = {"MedAssist": "Run python examples/medassist/medassist.py create, then try again."}
BUDDY_SETUP = "Press Set up on the Buddy page to create Buddy's agents, then try again."


FINGERPRINT = "llm_lab_definition"  # the metadata key a saved version keeps its definition's fingerprint under


def fingerprint(model: str, description: str, instructions: str, tools: list[dict]) -> str:
    """A short hash of everything an agent is saved from, to tell whether saving it again would change anything."""
    text = json.dumps([model, description, instructions, tools], sort_keys=True)
    return hashlib.sha256(text.encode()).hexdigest()[:32]


def foundry_tool(spec: dict) -> Any:
    """A tool for a prompt agent's definition, from the plain description the services keep."""
    from azure.ai.projects.models import CodeInterpreterTool, FunctionTool, WebSearchTool

    kind = spec["type"]
    if kind == "function":
        return FunctionTool(name=spec["name"], description=spec["description"], parameters=spec["parameters"],
                            strict=False)
    if kind == "web_search":
        return WebSearchTool()
    if kind == "code_interpreter":
        return CodeInterpreterTool()
    raise ValueError(f"Unknown tool type: {kind}")


class FoundryAgent:
    def __init__(self, endpoint: str, model: str, agent: str = "MedAssist"):
        self.endpoint, self.model, self.agent = endpoint, model, agent
        self._project: Any = None
        self._openai: Any = None
        self._building = threading.Lock()  # the page's info and a turn may both ask for the client first

    def _clients(self) -> tuple[Any, Any]:
        with self._building:
            return self._build()

    def _build(self) -> tuple[Any, Any]:
        if self._project is None:
            try:
                from azure.ai.projects import AIProjectClient
                from azure.identity import DefaultAzureCredential
            except ImportError as exc:
                raise ApiError(503, "not_installed", "Install azure-ai-projects: pip install -r backend/requirements.txt") from exc
            try:
                project = AIProjectClient(endpoint=self.endpoint, credential=DefaultAzureCredential())
                self._openai = project.get_openai_client()
            except Exception as exc:  # a malformed endpoint, or no way to sign in at all
                raise ApiError(502, "azure_auth", f"Could not reach the Foundry project: {exc}. Check "
                                                  "FOUNDRY_PROJECT_ENDPOINT in .env and run az login.") from exc
            self._project = project
        return self._project, self._openai

    def _call(self, what: str, fn, agent: str | None = None):
        """Runs one Foundry call and turns its failures into messages the page can show."""
        agent = agent or self.agent
        hint = SETUP.get(agent, BUDDY_SETUP)
        import openai
        from azure.core.exceptions import ClientAuthenticationError, HttpResponseError, ResourceNotFoundError

        try:
            return fn()
        except (ResourceNotFoundError, openai.NotFoundError) as exc:
            if what == "response":  # the agent, or a conversation Foundry has since deleted
                raise ApiError(409, "not_found", f"Foundry could not find the {agent} agent or this conversation. "
                                                 f"Start a new conversation. If that fails too: {hint}") from exc
            if what != "agent lookup":
                raise ApiError(502, "foundry_error", f"Foundry {what} failed: {exc}") from exc
            raise ApiError(409, "agent_missing", f"There is no {agent} agent in the Foundry project yet. "
                                                 f"{hint}") from exc
        except (ClientAuthenticationError, openai.AuthenticationError, openai.PermissionDeniedError) as exc:
            raise ApiError(502, "azure_auth", "Foundry refused the sign-in. Run az login, and check your account has "
                                              "the Foundry User role on the Foundry resource.") from exc
        except openai.RateLimitError as exc:
            raise ApiError(429, "rate_limited", "The Foundry model is busy (rate limited). Wait a moment and try again.") from exc
        except (HttpResponseError, openai.APIError) as exc:
            log.warning("Foundry %s failed: %s", what, exc)
            raise ApiError(502, "foundry_error", f"Foundry {what} failed: {exc}") from exc

    def _latest(self, name: str) -> Any:
        """The agent's latest saved version, or None when it has not been created."""
        project, _ = self._clients()
        try:
            return self._call("agent lookup", lambda: project.agents.get(agent_name=name).versions.latest, name)
        except ApiError as exc:
            if exc.kind == "agent_missing":
                return None
            raise

    def version(self, agent: str | None = None) -> str | None:
        """The agent's latest version, or None when it has not been created."""
        latest = self._latest(agent or self.agent)
        return None if latest is None else str(latest.version)

    def start(self, note: str) -> str:
        _, client = self._clients()
        return self._call("conversation", lambda: client.conversations.create(
            items=[{"type": "message", "role": "developer", "content": note}]).id)

    def create(self, agent: str, description: str, instructions: str, tools: list[dict]) -> str:
        """Saves a new version of an agent on this gateway's model, and returns the version. A definition the
        latest version was saved from already is not saved again, so pressing Set up repeatedly adds no versions."""
        from azure.ai.projects.models import PromptAgentDefinition

        mark = fingerprint(self.model, description, instructions, tools)
        latest = self._latest(agent)
        if latest is not None and (getattr(latest, "metadata", None) or {}).get(FINGERPRINT) == mark:
            return str(latest.version)
        project, _ = self._clients()
        definition = PromptAgentDefinition(model=self.model, instructions=instructions,
                                           tools=[foundry_tool(t) for t in tools])
        made = self._call("agent update", lambda: project.agents.create_version(
            agent_name=agent, description=description, definition=definition, metadata={FINGERPRINT: mark}), agent)
        return str(made.version)

    def respond(self, conversation: str, input: Any, agent: str | None = None) -> Any:
        _, client = self._clients()
        name = agent or self.agent
        reference = {"agent_reference": {"name": name, "type": "agent_reference"}}
        return self._call("response", lambda: client.responses.create(conversation=conversation, input=input,
                                                                      extra_body=reference), name)

    def end(self, conversation: str) -> None:
        _, client = self._clients()
        try:
            client.conversations.delete(conversation)
        except Exception as exc:  # already gone, or the network dropped: nothing to tidy up
            log.info("Could not delete Foundry conversation %s: %s", conversation, exc)
