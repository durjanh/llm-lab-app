r"""Task 8, LangGraph: a workflow whose steps are fixed in code, with model calls inside some of them.

    START -> gather -> client_update --+--> review --(approved, or MAX_REVIEWS)--> END
                   \-> risk_note ----/        \--(feedback)--> revise -> review

- Two edges out of gather run client_update and risk_note in parallel (one superstep).
- add_edge(["client_update", "risk_note"], "review") waits for both: fan-in.
- review is an evaluator returning a typed Review; a conditional edge loops through revise until it approves.
"""
import json
import sys
from pathlib import Path
from typing import TypedDict

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from azure_model import llm  # noqa: E402
from langgraph.graph import END, START, StateGraph  # noqa: E402
from shared import checks, engagements, tasks  # noqa: E402

model = llm()
reviewer = model.with_structured_output(tasks.Review)


class Pack(TypedDict, total=False):
    facts: str
    update: str
    note: str
    feedback: str
    approved: bool
    reviews: int


def gather(state: Pack) -> dict:  # plain code: no model needed to fetch a record
    checks.step("gather")
    return {"facts": json.dumps(engagements.get_engagement(tasks.WORKFLOW_ENGAGEMENT)), "reviews": 0}


def client_update(state: Pack) -> dict:
    checks.step("client_update")
    return {"update": model.invoke(f"{tasks.CLIENT_UPDATE}\n\nFacts: {state['facts']}").content}


def risk_note(state: Pack) -> dict:
    checks.step("risk_note")
    return {"note": model.invoke(f"{tasks.RISK_NOTE}\n\nFacts: {state['facts']}").content}


def review(state: Pack) -> dict:
    checks.step("review")
    verdict = reviewer.invoke(f"{tasks.REVIEW}\n\nFacts: {state['facts']}\n\nUpdate:\n{state['update']}")
    print(f"    approved={verdict.approved} {verdict.feedback}")
    return {"approved": verdict.approved, "feedback": verdict.feedback, "reviews": state["reviews"] + 1}


def revise(state: Pack) -> dict:
    checks.step("revise")
    prompt = f"{tasks.CLIENT_UPDATE}\n\nFacts: {state['facts']}\n\nDraft:\n{state['update']}\n\nFix this: {state['feedback']}"
    return {"update": model.invoke(prompt).content}


def after_review(state: Pack) -> str:
    return END if state["approved"] or state["reviews"] >= tasks.MAX_REVIEWS else "revise"


builder = StateGraph(Pack)
for name, node in [("gather", gather), ("client_update", client_update), ("risk_note", risk_note),
                   ("review", review), ("revise", revise)]:
    builder.add_node(name, node)
builder.add_edge(START, "gather")
builder.add_edge("gather", "client_update")
builder.add_edge("gather", "risk_note")
builder.add_edge(["client_update", "risk_note"], "review")
builder.add_conditional_edges("review", after_review, ["revise", END])
builder.add_edge("revise", "review")
graph = builder.compile()
print(graph.get_graph().draw_mermaid())

pack = graph.invoke({})
print(f"\nClient update:\n{pack['update']}\n\nInternal note:\n{pack['note']}")
checks.workflow_ok(pack["update"], pack["note"])
