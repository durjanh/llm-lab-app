"""Pass or fail for each task, printed in the same format by every SDK example."""
from __future__ import annotations

import re
import time

from .engagements import WRITES

_start = time.time()
STEPS: list[str] = []  # the workflow steps that ran (task 8), in order; each step appends its own name


def step(name: str) -> None:
    """Record that a workflow step ran, and show it."""
    STEPS.append(name)
    print(f"  step: {name}")


def report(task: str, ok: bool, detail: str = "") -> bool:
    print(f"\n{'PASS' if ok else 'FAIL'} {task} ({time.time() - _start:.1f}s){': ' + detail if detail else ''}")
    return ok


def triage_ok(t) -> bool:
    return report("01_structured", getattr(t, "category", None) == "repairs" and getattr(t, "urgency", None) == "high",
                  f"category={getattr(t, 'category', None)}, urgency={getattr(t, 'urgency', None)}")


def answer_ok(task: str, text: str) -> bool:
    return report(task, "ENG-101" in text and bool(re.search(r"53(\.3)?\s?%", text)), "mentions ENG-101 and 53.3%")


def agent_ok() -> bool:
    good = len(WRITES) == 1 and WRITES[0]["engagement_id"] == "ENG-107" and WRITES[0]["severity"] == "medium" \
        and "Eleni" in WRITES[0]["owner"]
    return report("04_agent", good, f"writes={[(w['engagement_id'], w['severity'], w['owner']) for w in WRITES]}")


def update_ok(text: str) -> bool:
    return report("05_multi_agent", "Northgate" in text and bool(re.search(r"53|96,?000|£96", text)),
                  "mentions Northgate and the budget used")


def approve(name: str, args: dict, auto: bool) -> bool:
    """The human-in-the-loop gate every SDK's harness calls before a write tool runs."""
    print(f"\n  APPROVAL NEEDED: {name}({args})")
    if auto:
        print("  (auto-approved)")
        return True
    return input("  Allow it? [y/N] ").strip().lower() == "y"


def hello_ok(text: str) -> bool:
    return report("00_hello", len(text.strip()) > 20 and "agent" in text.lower(), f"{len(text.strip())} characters")


def stream_ok(chunks: int, text: str) -> bool:
    return report("06_streaming", chunks > 1 and "ENG-101" in text and bool(re.search(r"53(\.3)?\s?%", text)),
                  f"{chunks} chunks; mentions ENG-101 and 53.3%")


def memory_ok(second: str, fresh: str) -> bool:
    remembered = bool(re.search(r"53(\.3)?\s?%", second))
    forgot = "alex" not in fresh.lower()
    return report("07_memory", remembered and forgot,
                  f"second turn used the first: {remembered}; new conversation forgot it: {forgot}")


def workflow_ok(update: str, note: str) -> bool:
    parallel = "client_update" in STEPS and "risk_note" in STEPS
    reviewed = "review" in STEPS
    good = "Northgate" in update and bool(re.search(r"53(\.3)?\s?%", update)) and "Tom Hughes" in update \
        and "Tom Hughes" in note
    return report("08_workflow", parallel and reviewed and good,
                  f"steps={STEPS}; update names Northgate, 53% and Tom Hughes; note names Tom Hughes")


def rag_ok(text: str) -> bool:
    good = "delivery director" in text.lower() and "24 hours" in text and "[HB-3]" in text
    return report("09_rag", good, "says the delivery director within 24 hours and cites [HB-3]")


def trace_ok(trace, text: str) -> bool:
    kinds = {s.kind for s in trace.spans}
    tools = {s.name for s in trace.spans if s.kind == "tool"}
    good = {"model", "tool"} <= kinds and "get_engagement" in tools and "ENG-101" in text \
        and bool(re.search(r"53(\.3)?\s?%", text))
    return report("10_tracing", good, f"{len(trace.spans)} spans, kinds={sorted(kinds)}, tools={sorted(tools)}")


def harness_ok(answer: str) -> bool:
    """Task 11: the medium risk on ENG-107 only, the high one refused by the rules and reported, every call gated,
    the research sub-agent used, and the stop hook run."""
    from . import harness

    asked_high = any(g["tool"] == "log_risk" and g["decision"] == "ask" for g in harness.GATE)
    writes_ok = [(w["engagement_id"], w["severity"]) for w in WRITES] == [("ENG-107", "medium")] \
        and "Eleni" in WRITES[0]["owner"]  # its partner, not the client
    used_research = any(g["tool"] == "research" for g in harness.GATE)
    reported = bool(re.search(r"approv|not allowed|refused|blocked|denied|person", answer, re.I))
    good = writes_ok and asked_high and used_research and bool(harness.STOPS) and reported and "ENG-107" in answer
    return report("11_harness", good,
                  f"writes={[(w['engagement_id'], w['severity'], w['owner']) for w in WRITES]}; gate={len(harness.GATE)} calls, "
                  f"high refused: {asked_high}; research used: {used_research}; stop hook runs: {len(harness.STOPS)}; "
                  f"refusal reported: {reported}")
