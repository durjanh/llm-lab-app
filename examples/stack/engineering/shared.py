"""The engineering area's shared pieces: wrap a library call as a tool, let Claude operate it, and check the numbers.

Every example does the same three steps. It runs its library once with fixed inputs and checks the result against a
value worked out another way (a formula, a hand count, a known file), so the library is checked even without a key.
Then Claude gets the same library call as a tool and a task in plain words, and must call the tool to answer. The
check reads the number from the tool's own output, never from Claude's text, and then also wants Claude's answer to
state it. Standard library only; the Anthropic SDK is imported when the agent step runs.
"""
from __future__ import annotations

import json
import re
import shutil
import subprocess
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # examples/stack
from common import checks, config  # noqa: E402

MAX_TURNS = 6
MAX_RESULT_CHARS = 4000  # keeps each tool result, and so the spend, small
SYSTEM = ("You are an engineering assistant. Use the tools to do the work and read the numbers from their results; "
          "never compute or guess a result yourself. Answer in one or two sentences and state the key number with its unit.")


@dataclass
class Tool:
    """One library call offered to Claude: its name, what it does, its JSON schema, and the Python that runs it."""
    name: str
    description: str
    schema: dict
    run: Callable[..., Any]  # called with the tool input as keyword arguments; returns something JSON can encode


@dataclass
class Call:
    name: str
    input: dict
    output: Any = None
    error: str = ""


@dataclass
class AgentResult:
    text: str = ""
    calls: list[Call] = field(default_factory=list)

    def last(self, name: str) -> Call | None:
        """The last successful call to the named tool, or None."""
        return next((c for c in reversed(self.calls) if c.name == name and not c.error), None)


def close(value: Any, expected: float, rel: float = 0.02, abs_tol: float = 1e-9) -> bool:
    """Whether a number is within rel (relative) or abs_tol of the expected value. Non-numbers are never close."""
    try:
        v = float(value)
    except (TypeError, ValueError):
        return False
    return abs(v - expected) <= max(rel * abs(expected), abs_tol)


def number_in(text: str, expected: float, rel: float = 0.02) -> bool:
    """Whether any number written in the text (commas allowed, as in 1,234.5) is close to the expected value.

    Models often write a minus as the Unicode sign (−27.3), so that counts as a minus too.
    """
    text = (text or "").replace("−", "-")
    for m in re.finditer(r"-?\d[\d,]*(?:\.\d+)?(?:[eE][-+]?\d+)?", text):
        if close(m.group().replace(",", ""), expected, rel):
            return True
    return False


def _encode(value: Any) -> str:
    return json.dumps(value, default=str)[:MAX_RESULT_CHARS]


def run_agent(task: str, tools: list[Tool], system: str = "", client: Any = None) -> AgentResult:
    """A short tool loop: Claude reads the task, calls the tools, and answers. A tool that raises returns its error."""
    if client is None:
        from anthropic import Anthropic
        client = Anthropic()
    by_name = {t.name: t for t in tools}
    specs = [{"name": t.name, "description": t.description, "input_schema": t.schema} for t in tools]
    messages: list[dict] = [{"role": "user", "content": task}]
    result = AgentResult()
    for _ in range(MAX_TURNS):
        reply = client.messages.create(model=config.CLAUDE_MODEL, max_tokens=800, tools=specs, messages=messages,
                                       system=(system + " " + SYSTEM).strip())
        messages.append({"role": "assistant", "content": reply.content})
        result.text = "".join(b.text for b in reply.content if b.type == "text").strip()
        uses = [b for b in reply.content if b.type == "tool_use"]
        if not uses:
            break
        outputs = []
        for use in uses:
            call = Call(use.name, dict(use.input or {}))
            result.calls.append(call)
            tool = by_name.get(use.name)
            try:
                if tool is None:
                    raise ValueError(f"there is no tool called {use.name}")
                call.output = tool.run(**call.input)
                content = _encode(call.output)
            except Exception as e:  # the model sees the error and can correct its input
                call.error = f"{type(e).__name__}: {e}"[:500]
                content = call.error
            print(f"  tool call: {use.name}({json.dumps(call.input)[:150]}) -> {content[:150]}")
            outputs.append({"type": "tool_result", "tool_use_id": use.id, "content": content,
                            "is_error": bool(call.error)})
        messages.append({"role": "user", "content": outputs})
    else:
        result.text = result.text or "(no answer: the turn limit was reached)"
    print(f"  answer: {result.text[:300]}")
    return result


def finish(name: str, library_ok: bool, library_detail: str, task: str, tools: list[Tool],
           check: Callable[[AgentResult], tuple[bool, str]], system: str = "", client: Any = None) -> None:
    """Print the result line: FAIL if the library check failed, SKIP with no key, else the agent step's PASS or FAIL."""
    print(f"Library check: {'ok' if library_ok else 'FAILED'}, {library_detail}")
    if not library_ok:
        return checks.report(name, False, f"library check: {library_detail}")
    if client is None and not config.HAS_CLAUDE:
        return checks.skip(name, f"library check passed ({library_detail}); set ANTHROPIC_API_KEY for the agent step")
    print(f"Task: {task}")
    ok, detail = check(run_agent(task, tools, system, client))
    checks.report(name, ok, f"{library_detail}; agent: {detail}")


def have(program: str) -> bool:
    """Whether a program is on the PATH."""
    return shutil.which(program) is not None


def docker_ready() -> bool:
    try:
        return subprocess.run(["docker", "info"], capture_output=True, timeout=20).returncode == 0
    except (OSError, subprocess.TimeoutExpired):
        return False
