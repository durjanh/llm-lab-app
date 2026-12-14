r"""Task 8 with Agent Framework: a workflow of executors joined by edges, with a loop for review and revise.

    gather -> client_update --+--> review --(approved, or MAX_REVIEWS)--> done
          \-> risk_note -----/        \--(feedback)--> revise -> review

- add_fan_out_edges sends gather's message to client_update and risk_note, which run in the same superstep.
- add_fan_in_edges waits for both and hands review a list of their messages.
- review is an agent whose response_format is tasks.Review; a conditional add_edge sends it round revise or on.
Every executor takes a typed message and passes the next one on with ctx.send_message; the last yields the output.
"""
import asyncio
import json
from dataclasses import dataclass, replace

from _af import chat_client
from agent_framework import Agent, Executor, WorkflowBuilder, WorkflowContext, handler
from typing_extensions import Never

from shared import checks, engagements, tasks

agent = Agent(chat_client(), name="writer")
reviewer = Agent(chat_client(), tasks.REVIEW, name="reviewer")


@dataclass
class Pack:
    """The message every step passes on; each step fills in its own fields."""
    facts: str = ""
    update: str = ""
    note: str = ""
    feedback: str = ""
    approved: bool = False
    reviews: int = 0


class Gather(Executor):
    @handler
    async def run(self, start: str, ctx: WorkflowContext[Pack]) -> None:  # plain code: no model to fetch a record
        checks.step("gather")
        await ctx.send_message(Pack(facts=json.dumps(engagements.get_engagement(start))))


class ClientUpdate(Executor):
    @handler
    async def run(self, pack: Pack, ctx: WorkflowContext[Pack]) -> None:
        checks.step("client_update")
        reply = await agent.run(f"{tasks.CLIENT_UPDATE}\n\nFacts: {pack.facts}")
        await ctx.send_message(replace(pack, update=reply.text))


class RiskNote(Executor):
    @handler
    async def run(self, pack: Pack, ctx: WorkflowContext[Pack]) -> None:
        checks.step("risk_note")
        reply = await agent.run(f"{tasks.RISK_NOTE}\n\nFacts: {pack.facts}")
        await ctx.send_message(replace(pack, note=reply.text))


class Review(Executor):
    @handler
    async def join(self, packs: list[Pack], ctx: WorkflowContext[Pack]) -> None:  # fan-in from the two parallel steps
        await self.run(Pack(facts=packs[0].facts, update=next(p.update for p in packs if p.update),
                            note=next(p.note for p in packs if p.note)), ctx)

    @handler
    async def again(self, pack: Pack, ctx: WorkflowContext[Pack]) -> None:  # back from revise
        await self.run(pack, ctx)

    async def run(self, pack: Pack, ctx: WorkflowContext[Pack]) -> None:
        checks.step("review")
        reply = await reviewer.run(f"Facts: {pack.facts}\n\nUpdate:\n{pack.update}", options={"response_format": tasks.Review})
        print(f"    approved={reply.value.approved} {reply.value.feedback}")
        await ctx.send_message(replace(pack, approved=reply.value.approved, feedback=reply.value.feedback,
                                       reviews=pack.reviews + 1))


class Revise(Executor):
    @handler
    async def run(self, pack: Pack, ctx: WorkflowContext[Pack]) -> None:
        checks.step("revise")
        prompt = f"{tasks.CLIENT_UPDATE}\n\nFacts: {pack.facts}\n\nDraft:\n{pack.update}\n\nFix this: {pack.feedback}"
        await ctx.send_message(replace(pack, update=(await agent.run(prompt)).text))


class Done(Executor):
    @handler
    async def run(self, pack: Pack, ctx: WorkflowContext[Never, Pack]) -> None:
        await ctx.yield_output(pack)


def finished(pack: Pack) -> bool:
    return pack.approved or pack.reviews >= tasks.MAX_REVIEWS


async def main() -> None:
    gather, client_update, risk_note = Gather(id="gather"), ClientUpdate(id="client_update"), RiskNote(id="risk_note")
    review, revise, done = Review(id="review"), Revise(id="revise"), Done(id="done")
    workflow = (WorkflowBuilder(start_executor=gather)
                .add_fan_out_edges(gather, [client_update, risk_note])
                .add_fan_in_edges([client_update, risk_note], review)
                .add_edge(review, done, condition=finished)
                .add_edge(review, revise, condition=lambda pack: not finished(pack))
                .add_edge(revise, review)
                .build())
    result = await workflow.run(tasks.WORKFLOW_ENGAGEMENT)
    pack = result.get_outputs()[0]
    print(f"\nClient update:\n{pack.update}\n\nInternal note:\n{pack.note}")
    checks.workflow_ok(pack.update, pack.note)


asyncio.run(main())
