"""Task 8 with the OpenAI Agents SDK: the workflow is ordinary async code around Runner.run.

The SDK's own advice for fixed steps is to orchestrate in code: asyncio.gather runs client_update and risk_note in
parallel, the reviewer is an Agent with output_type=tasks.Review, and a plain loop revises until it approves.
"""
import asyncio
import json

from _common import model
from agents import Agent, Runner
from shared import checks, engagements, tasks

writer = Agent(name="writer", instructions=tasks.SYSTEM, model=model())
reviewer = Agent(name="reviewer", instructions=tasks.REVIEW, model=model(), output_type=tasks.Review)


async def write(step: str, prompt: str) -> str:
    checks.step(step)
    return (await Runner.run(writer, prompt)).final_output


async def main() -> None:
    checks.step("gather")  # plain code: no model needed to fetch a record
    facts = json.dumps(engagements.get_engagement(tasks.WORKFLOW_ENGAGEMENT))
    update, note = await asyncio.gather(write("client_update", f"{tasks.CLIENT_UPDATE}\n\nFacts: {facts}"),
                                        write("risk_note", f"{tasks.RISK_NOTE}\n\nFacts: {facts}"))
    for attempt in range(1, tasks.MAX_REVIEWS + 1):
        checks.step("review")
        verdict = (await Runner.run(reviewer, f"Facts: {facts}\n\nUpdate:\n{update}")).final_output
        print(f"    approved={verdict.approved} {verdict.feedback}")
        if verdict.approved or attempt == tasks.MAX_REVIEWS:
            break
        update = await write("revise", f"{tasks.CLIENT_UPDATE}\n\nFacts: {facts}\n\nDraft:\n{update}\n\nFix this: {verdict.feedback}")
    print(f"\nClient update:\n{update}\n\nInternal note:\n{note}")
    checks.workflow_ok(update, note)


asyncio.run(main())
