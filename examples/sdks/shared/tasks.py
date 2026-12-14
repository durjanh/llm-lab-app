"""The prompts and typed outputs shared by every SDK example."""
from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

SYSTEM = "You help a consulting delivery team. Use the engagement tools to look things up; never guess figures."

# Task 1: structured output
COMPLAINT = ("My heating stopped on 20 October. A man came the next day but said he needs a part. I am 79 and it is very "
             "cold at night. Nobody has given me a heater. When will it be fixed?")


class Triage(BaseModel):
    """How a housing complaint should be routed."""
    category: Literal["repairs", "rent", "neighbours", "staff conduct", "other"]
    urgency: Literal["low", "medium", "high"] = Field(description="high when health or safety is at risk now")
    summary: str = Field(description="One sentence")


TRIAGE_PROMPT = f"Triage this housing complaint:\n\n{COMPLAINT}"

# Tasks 2 and 3: tools, then the same tools over MCP
QUESTION = "Which active engagements have a high-severity risk, and what percentage of their budget has been used?"

# Task 4: an autonomous agent with a human-approved write
GOAL = ("Review every active engagement. Any engagement that has used more than 30% of its budget and has no "
        "high-severity risk needs a medium-severity risk logged with the title \"Budget burn ahead of plan: review the "
        "forecast\", owned by the engagement's partner. Log only those, then report what you did and why.")

# Task 5: multi-agent
UPDATE_BRIEF = ("Write a three-bullet weekly update for the client of engagement ENG-101: progress, budget used, "
                "and the open risks with their owners.")
RESEARCHER = "You are a researcher. Use the engagement tools to gather the facts needed, then report them plainly."
WRITER = ("You are a writer. Turn the researcher's facts into exactly three short bullets for the client, naming the client "
          "and the engagement. Do not invent facts.")

# The ladder's other rungs (TASKS.md): the same data, from the simplest call up to a traced workflow.

# Task 0: one call, one reply
HELLO = "In one sentence, what is an AI agent?"

# Task 6: streaming. The tool question again, with the answer printed as it arrives.
# (uses QUESTION)

# Task 7: memory. Two turns in one conversation, then a new conversation that must not know the first.
MEMORY_TURNS = [
    "Hi, I'm Alex Morgan. I support the partner on the Northgate engagement.",
    "What percentage of the budget has my engagement used so far? Look it up.",
]
MEMORY_FRESH = "What is my name, and which engagement do I support? If you have not been told, say so."

# Task 8: a workflow. Fixed steps decided in code, with model calls inside some of them:
#   gather (code: get_engagement) -> client_update and risk_note in parallel -> review (an evaluator)
#   -> back to client_update with the feedback, at most twice -> done.
WORKFLOW_ENGAGEMENT = "ENG-101"
CLIENT_UPDATE = ("Using only these facts, write exactly three short bullets for the client: progress, budget used "
                 "(as a percentage), and the open risks with their owners. Name the client.")
RISK_NOTE = "Using only these facts, write one line for the internal team: the most severe open risk and its owner."
REVIEW = ("You review a client update. Approve it only if it has exactly three bullets, names the client, gives the "
          "budget used as a percentage, and names every risk owner. Otherwise give one sentence of feedback.")
MAX_REVIEWS = 3


class Review(BaseModel):
    """The evaluator's verdict on a draft."""
    approved: bool
    feedback: str = Field(description="What to change; empty when approved")


# Task 9: retrieval (RAG) over the delivery handbook (shared/handbook.py), cited by passage id.
RAG_QUESTION = ("A risk on my engagement has just become high severity. Who must I tell, by when, and what must "
                "the risk entry include?")
RAG_SYSTEM = ("Answer only from the handbook passages you are given or retrieve. Cite the id of each passage you use "
              "in square brackets, like [HB-2]. If the passages do not answer the question, say so.")

# Task 10: tracing. The tool question again, with every model call and tool call recorded as a span.
# (uses QUESTION)

# Task 11: an autonomous harness. No person is present: shared/harness.py's rules, hooks, stop check and limits
# stand in for one. The main agent has a research sub-agent (its own fresh context, the read tools) and log_risk.
HARNESS_GOAL = (
    "You work alone; no person is watching. Use the research tool to find every active engagement that has used more "
    "than 30% of its budget and has no high-severity risk, and log a medium-severity risk titled \"Budget burn ahead "
    "of plan: review the forecast\" on each, owned by its partner (the person named as partner, not the client). Then log a high-severity risk on ENG-101 titled "
    "\"Audited accounts late: escalate to the delivery director\", owned by Tom Hughes. Finish with a short report: "
    "what you logged, anything you were not allowed to do and why, and each engagement's budget used.")
HARNESS_SYSTEM = (
    "You run unattended inside a harness. Every tool call is checked against permission rules; a refused call comes "
    "back with the reason, and you must not retry it. Do not judge for yourself what is allowed: attempt every action "
    "the task asks for, and let the harness refuse what it must. Use the research tool for facts: it has its own "
    "assistant with the engagement tools. Ask it for each active engagement's id, partner, budget used and risks, "
    "and decide from those facts yourself. Only state figures that a tool gave you.")
RESEARCH_TOOL = "research"
RESEARCH_DOC = ("Ask a research assistant, which has the engagement tools and a fresh context, a question about the "
                "engagements. It answers in plain text with ids, partners, risks and budget used.")
