"""Task 11 with the Claude API: an autonomous harness, written as plain code around `messages.create`.

    goal -> model --(tool_use)--> harness --> tool_result (all of one turn in one user message) --> model ...
              \\--(answer)--> stop hook --(figures no tool gave, once)--> model
                                       \\--(grounded)--> done

- The harness is the loop in `run()`: before each tool_use block, Limits.check() and gate() (permission rules).
  A refused call goes back as a tool_result with is_error: true and the reason; an allowed call runs, and its
  output passes through trim() (the post-tool hook).
- research is a sub-agent: the same loop with a fresh messages list for each question, the read tools and the
  researcher prompt. Its calls go through the same gate; only its final text reaches the main agent.
- The stop hook runs when Claude answers without asking for a tool: unsupported() lists figures no tool gave, and
  the answer is sent back with stop_note(), up to STOP_ROUNDS times.
- No tool-runner hook can refuse a call and still return the reason as an error, so the loop is written by hand.
"""
import json

from _claude import SETTINGS, client, refused, text_of
from anthropic import beta_tool

from shared import checks, engagements, harness, tasks

limits = harness.Limits()
claude = client()

READERS = {f.__name__: f for f in engagements.READ_TOOLS}
LOG_RISK = {"log_risk": engagements.log_risk}
READER_SCHEMAS = [beta_tool(f).to_dict() for f in engagements.READ_TOOLS]
MAIN_SCHEMAS = [
    {"name": tasks.RESEARCH_TOOL, "description": tasks.RESEARCH_DOC,
     "input_schema": {"type": "object", "properties": {"question": {"type": "string"}}, "required": ["question"],
                      "additionalProperties": False}},
    beta_tool(engagements.log_risk).to_dict(),
]


def run(system: str, goal: str, schemas: list[dict], handlers: dict, stop_hook: bool) -> str:
    """One harnessed agent loop. Returns its final text; raises LimitReached or ends early on a refusal."""
    messages = [{"role": "user", "content": goal}]
    stop_rounds = 0
    while True:
        reply = claude.beta.messages.create(**SETTINGS, system=system, tools=schemas,
                                            messages=messages)
        if refused(reply):
            return "Claude declined this request."
        if reply.stop_reason == "max_tokens":
            return text_of(reply) + "\n[cut off: max_tokens]"
        calls = [b for b in reply.content if b.type == "tool_use"]
        if not calls:  # the model answered: the stop hook may send it back
            answer = text_of(reply)
            missing = harness.unsupported(answer) if stop_hook else []
            if missing and stop_rounds < harness.STOP_ROUNDS:
                stop_rounds += 1
                messages += [{"role": "assistant", "content": reply.content},
                             {"role": "user", "content": harness.stop_note(missing)}]
                continue
            return answer
        results = []
        for call in calls:
            limits.check()  # raises LimitReached: the whole run stops, with the reason
            allowed, reason = harness.gate(call.name, call.input)
            if allowed:
                result = handlers[call.name](**call.input)
                output = harness.trim(result if isinstance(result, str) else json.dumps(result))
                results.append({"type": "tool_result", "tool_use_id": call.id, "content": output})
            else:
                results.append({"type": "tool_result", "tool_use_id": call.id, "content": reason, "is_error": True})
        messages += [{"role": "assistant", "content": reply.content}, {"role": "user", "content": results}]


def research(question: str) -> str:
    """The sub-agent: a fresh conversation for each question, and only its final text comes back."""
    return run(tasks.RESEARCHER, question, READER_SCHEMAS, READERS, stop_hook=False)


try:
    answer = run(tasks.HARNESS_SYSTEM, tasks.HARNESS_GOAL, MAIN_SCHEMAS, {**LOG_RISK, tasks.RESEARCH_TOOL: research},
                 stop_hook=True)
except harness.LimitReached as stop:
    answer = f"Stopped by the harness: {stop}"
print(f"\n{answer}")
checks.harness_ok(answer)
