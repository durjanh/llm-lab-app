"""Task 8 with Google ADK: a SequentialAgent of gather, a ParallelAgent, and a LoopAgent that reviews and revises.

    gather -> [client_update | risk_note] (ParallelAgent) -> loop(review -> gate -> revise) (LoopAgent)

Agents share the session state: output_key saves a reply there and {key} in an instruction reads it. The gate
escalates (EventActions.escalate) when the reviewer approves, which is how a LoopAgent exits early; max_iterations
is the other limit. ADK 2.x also has a graph `Workflow`, but it cannot yet be nested in these agents, so this
uses the agent classes (SequentialAgent prints a deprecation warning).
"""
import asyncio
import json

from google.adk.agents import BaseAgent, LlmAgent, LoopAgent, ParallelAgent, SequentialAgent
from google.adk.events import Event, EventActions
from google.adk.runners import InMemoryRunner

from _adk import ask, model
from shared import checks, engagements, tasks


def step(name: str):
    """A before_agent_callback that records the step (returning None lets the agent run)."""
    return lambda callback_context: checks.step(name)


class Gather(BaseAgent):
    """Plain code, no model: fetch the record and put it in the state."""

    async def _run_async_impl(self, ctx):
        checks.step("gather")
        facts = json.dumps(engagements.get_engagement(tasks.WORKFLOW_ENGAGEMENT))
        yield Event(author=self.name, actions=EventActions(state_delta={"facts": facts}))


class Gate(BaseAgent):
    """Read the review from the state; stop the loop when it approved."""

    async def _run_async_impl(self, ctx):
        verdict = tasks.Review.model_validate(ctx.session.state["verdict"])
        print(f"    approved={verdict.approved} {verdict.feedback}")
        yield Event(author=self.name, actions=EventActions(escalate=verdict.approved or None,
                                                           state_delta={"feedback": verdict.feedback}))


async def main() -> None:
    client_update = LlmAgent(name="client_update", model=model(), output_key="update", before_agent_callback=step("client_update"),
                             instruction=f"{tasks.CLIENT_UPDATE}\n\nFacts: {{facts}}")
    risk_note = LlmAgent(name="risk_note", model=model(), output_key="note", before_agent_callback=step("risk_note"),
                         instruction=f"{tasks.RISK_NOTE}\n\nFacts: {{facts}}")
    review = LlmAgent(name="review", model=model(), output_schema=tasks.Review, output_key="verdict",
                      before_agent_callback=step("review"),
                      instruction=f"{tasks.REVIEW}\n\nFacts: {{facts}}\n\nUpdate:\n{{update}}")
    revise = LlmAgent(name="revise", model=model(), output_key="update", before_agent_callback=step("revise"),
                      instruction=f"{tasks.CLIENT_UPDATE}\n\nFacts: {{facts}}\n\nDraft:\n{{update}}\n\nFix this: {{feedback}}")
    pipeline = SequentialAgent(name="pipeline", sub_agents=[
        Gather(name="gather"),
        ParallelAgent(name="drafts", sub_agents=[client_update, risk_note]),
        LoopAgent(name="review_loop", sub_agents=[review, Gate(name="gate"), revise], max_iterations=tasks.MAX_REVIEWS)])
    runner = InMemoryRunner(agent=pipeline, app_name="sdks")
    async for _ in ask(pipeline, "Prepare the update.", runner=runner):
        pass
    state = (await runner.session_service.get_session(app_name="sdks", user_id="u", session_id="s")).state
    print(f"\nClient update:\n{state['update']}\n\nInternal note:\n{state['note']}")
    checks.workflow_ok(state["update"], state["note"])


asyncio.run(main())
