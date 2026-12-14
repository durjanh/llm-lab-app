"""Task 8, CrewAI: a Flow, whose steps are Python methods wired by decorators, with model calls inside some of them.

    gather -> client_update, risk_note (both listen to gather: parallel) -> review (and_) -> decide: done, or
    revise -> review again

- @start() begins the flow; two @listen("gather") methods run in parallel threads.
- @listen(and_(...)) waits for both; or_ lets "revised" (revise has finished) send the flow back to review.
- @router returns a label that triggers whatever listens to it: decide returns "done" or "needs_revision", and
  revise (itself a router) returns "revised", which sends the flow back to review.
- The reviewer is an LLM call with response_model=tasks.Review, so its verdict is typed.
"""
import json

from crew_common import azure_llm
from crewai.flow.flow import Flow, and_, listen, or_, router, start
from pydantic import BaseModel

from shared import checks, engagements, tasks

llm = azure_llm()


class Pack(BaseModel):
    facts: str = ""
    update: str = ""
    note: str = ""
    feedback: str = ""
    approved: bool = False
    reviews: int = 0


class Workflow(Flow[Pack]):
    @start()
    def gather(self):  # plain code: no model needed to fetch a record
        checks.step("gather")
        self.state.facts = json.dumps(engagements.get_engagement(tasks.WORKFLOW_ENGAGEMENT))

    @listen("gather")
    def client_update(self):
        checks.step("client_update")
        self.state.update = llm.call(f"{tasks.CLIENT_UPDATE}\n\nFacts: {self.state.facts}")

    @listen("gather")
    def risk_note(self):
        checks.step("risk_note")
        self.state.note = llm.call(f"{tasks.RISK_NOTE}\n\nFacts: {self.state.facts}")

    @listen(or_(and_(client_update, risk_note), "revised"))
    def review(self):
        checks.step("review")
        verdict = llm.call(f"{tasks.REVIEW}\n\nFacts: {self.state.facts}\n\nUpdate:\n{self.state.update}",
                           response_model=tasks.Review)
        print(f"    approved={verdict.approved} {verdict.feedback}")
        self.state.approved, self.state.feedback, self.state.reviews = verdict.approved, verdict.feedback, self.state.reviews + 1

    @router(review)
    def decide(self):
        return "done" if self.state.approved or self.state.reviews >= tasks.MAX_REVIEWS else "needs_revision"

    @router("needs_revision")
    def revise(self):
        checks.step("revise")
        s = self.state
        s.update = llm.call(f"{tasks.CLIENT_UPDATE}\n\nFacts: {s.facts}\n\nDraft:\n{s.update}\n\nFix this: {s.feedback}")
        return "revised"


flow = Workflow(suppress_flow_events=True)
flow.kickoff()
print(f"\nClient update:\n{flow.state.update}\n\nInternal note:\n{flow.state.note}")
checks.workflow_ok(flow.state.update, flow.state.note)
