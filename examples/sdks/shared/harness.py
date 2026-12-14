"""The harness task 11 builds in every framework: rules, hooks, a sub-agent and limits around an agent no one watches.

The same parts as the lab's harness page (python/11_harness_loop.py), as plain functions each framework calls from
its own hook points (graph nodes, middleware, guardrails, callbacks):

- gate(): permission rules, checked before every tool call. Deny wins, then ask, then allow. With no person present,
  "ask" is answered no, so the agent is told to report the action for a person instead.
- trim(): a post-tool hook that keeps tool output short before the model reads it.
- unsupported(): the stop hook's check. Every percentage or money figure in the final answer must appear in a tool
  result, or the answer is sent back once with stop_note().
- Limits: a cap on tool calls and on time, checked before each call, so a runaway loop stops with a reason.
"""
from __future__ import annotations

import re
import time
from dataclasses import dataclass, field

# Rules as "tool" or "tool:value-of-an-argument". Checked in order deny, ask, allow; anything unlisted is asked.
RULES = {
    "deny": [],
    "ask": ["log_risk:high"],  # a high-severity risk is a person's call
    "allow": ["search_engagements", "get_engagement", "research", "log_risk:low", "log_risk:medium"],
}
MAX_TOOL_OUTPUT = 1500  # characters of a tool result the model sees
STOP_ROUNDS = 1  # times the stop hook may send an answer back before it is accepted

GATE: list[dict] = []  # every decision: {"tool", "args", "decision", "reason"}
SOURCES: list[str] = []  # every tool result's text, for the stop hook
STOPS: list[list[str]] = []  # each stop-hook run: the figures it could not find in a tool result


def _keys(name: str, args: dict) -> list[str]:
    return [name] + [f"{name}:{v}" for v in args.values() if isinstance(v, str)]


def gate(name: str, args: dict) -> tuple[bool, str]:
    """Permission rules for one tool call: (allowed, reason). The reason goes back to the model when it is refused."""
    keys = _keys(name, args)
    if any(k in RULES["deny"] for k in keys):
        decision, reason = "deny", f"{name} is not allowed in this harness."
    elif any(k in RULES["ask"] for k in keys):
        decision, reason = "ask", (f"{name}({args}) needs a person's approval and no one is present. Do not retry it; "
                                   "report it in your answer for a person to do.")
    elif any(k in RULES["allow"] for k in keys):
        decision, reason = "allow", ""
    else:
        decision, reason = "ask", f"{name} is not on the allow list, and no one is present to approve it."
    GATE.append({"tool": name, "args": args, "decision": decision, "reason": reason})
    print(f"  gate: {decision:5} {name}({args})")
    return decision == "allow", reason


def trim(output: object) -> str:
    """The post-tool hook: the result as text, cut to MAX_TOOL_OUTPUT, and kept as a source for the stop hook."""
    text = output if isinstance(output, str) else str(output)
    SOURCES.append(text)
    return text if len(text) <= MAX_TOOL_OUTPUT else text[:MAX_TOOL_OUTPUT] + f"... [{len(text) - MAX_TOOL_OUTPUT} more]"


FIGURE = re.compile(r"£\s?[\d,]+(?:\.\d+)?|\b\d+(?:\.\d+)?\s?%")
NUMBER = re.compile(r"\d[\d,]*(?:\.\d+)?")


def _value(text: str) -> float:
    return float(re.sub(r"[£,\s%]", "", text))


def _supported(figure: str, sources: list[float]) -> bool:
    """A figure a tool gave: the same number, or a whole number that rounds one (53% for 53.3)."""
    v = _value(figure)
    return any(abs(s - v) < 1e-6 or (v == int(v) and round(s) == v) for s in sources)


def unsupported(answer: str) -> list[str]:
    """The stop hook: figures in the answer (percentages, pounds) that no tool result contains. Records the run."""
    sources = [_value(n) for n in NUMBER.findall(" ".join(SOURCES))]
    missing = [f for f in FIGURE.findall(answer) if not _supported(f, sources)]
    STOPS.append(missing)
    print(f"  stop hook: {'ok' if not missing else 'unsupported ' + ', '.join(missing)}")
    return missing


def stop_note(missing: list[str]) -> str:
    """What the stop hook sends back when the answer has figures no tool gave."""
    return (f"Before you finish: these figures are not in any tool result: {', '.join(missing)}. Look them up with a "
            "tool, or leave them out.")


class LimitReached(Exception):
    """A harness limit stopped the run; the message says which."""


@dataclass
class Limits:
    max_tool_calls: int = 14
    max_seconds: float = 180.0
    calls: int = 0
    started: float = field(default_factory=time.monotonic)

    def check(self) -> None:
        """Called before each tool call: one more call, or a LimitReached saying which limit stopped the run."""
        self.calls += 1
        if self.calls > self.max_tool_calls:
            raise LimitReached(f"tool-call limit reached ({self.max_tool_calls})")
        if time.monotonic() - self.started > self.max_seconds:
            raise LimitReached(f"time limit reached ({self.max_seconds:.0f}s)")
