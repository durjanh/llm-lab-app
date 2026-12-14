"""Task 8 with the Claude API: plain Python orchestration, with asyncio.gather for the parallel steps.

The API has no workflow engine: the steps are ordinary code. The reviewer is one structured-output call returning
tasks.Review, and the loop revises the update until it is approved or MAX_REVIEWS is reached.
"""
import asyncio
import json

from _claude import SETTINGS, async_client, refused, text_of

from shared import checks, engagements, tasks

claude = async_client()


async def ask(system: str, prompt: str) -> str:
    message = await claude.beta.messages.create(
        **SETTINGS, system=system,
        messages=[{"role": "user", "content": prompt}])
    return "" if refused(message) else text_of(message)


async def client_update(facts: str, feedback: str = "") -> str:
    checks.step("client_update")
    return await ask(tasks.CLIENT_UPDATE, facts + (f"\n\nA reviewer asked for this change: {feedback}" if feedback else ""))


async def risk_note(facts: str) -> str:
    checks.step("risk_note")
    return await ask(tasks.RISK_NOTE, facts)


async def review(update: str) -> tasks.Review:
    checks.step("review")
    message = await claude.beta.messages.parse(
        **SETTINGS, system=tasks.REVIEW,
        messages=[{"role": "user", "content": update}], output_format=tasks.Review)
    return message.parsed_output


async def main() -> None:
    checks.step("gather")
    facts = json.dumps(engagements.get_engagement(tasks.WORKFLOW_ENGAGEMENT))
    update, note = await asyncio.gather(client_update(facts), risk_note(facts))  # the two run at the same time
    for _ in range(tasks.MAX_REVIEWS):
        verdict = await review(update)
        print(f"  review: approved={verdict.approved} {verdict.feedback}")
        if verdict.approved:
            break
        checks.step("revise")
        update = await client_update(facts, verdict.feedback)
    print(f"\nUpdate:\n{update}\n\nNote:\n{note}")
    checks.workflow_ok(update, note)


asyncio.run(main())
