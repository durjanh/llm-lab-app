"""Task 11 with Bedrock: an autonomous harness around the Converse tool loop.

Converse has no hook points, so the harness lives in the run_tool function the loop calls, and in a stop hook:
- before every tool call: Limits.check() (calls and time), then gate() (permission rules); a refused call is
  answered with a toolResult whose status is "error", carrying the reason (b.ToolRefused);
- after it: trim() cuts the output;
- research is a sub-agent: a tool whose body is a fresh Converse loop (empty messages, the read tools and
  tasks.RESEARCHER), so only its final answer reaches the main agent;
- the stop hook (harness.unsupported / stop_note) sends the answer back once if it has a figure no tool gave.

Bedrock's managed equivalents: Guardrails (`guardrailConfig` on Converse, or ApplyGuardrail) filter and block
content, and Bedrock Agents' return of control (task 4) hands each call to your code to approve or refuse.
"""
import _bedrock as b

from shared import checks, engagements, harness, tasks

limits = harness.Limits()
RESEARCH_SPEC = {"toolSpec": {"name": tasks.RESEARCH_TOOL, "description": tasks.RESEARCH_DOC, "inputSchema": {"json": {
    "type": "object", "properties": {"question": {"type": "string", "description": "What to find out"}}, "required": ["question"]}}}}


def harnessed(tools: dict):
    """A run_tool function that applies the limits, the permission rules and the post-tool trim to every call."""
    def run(name: str, args: dict) -> str:
        limits.check()
        allowed, reason = harness.gate(name, args)
        if not allowed:
            raise b.ToolRefused(reason)
        return harness.trim(tools[name](**args))
    return run


def main() -> None:
    bedrock = b.Client("bedrock-runtime")
    read_specs, _ = b.local_tools(engagements.READ_TOOLS)
    read_run = harnessed({f.__name__: f for f in engagements.READ_TOOLS})

    def research(question: str) -> str:  # the sub-agent: a fresh conversation each time
        return b.converse_loop(bedrock, tasks.RESEARCHER, question, read_specs, read_run, max_steps=10)

    stop_rounds = 0

    def stop_hook(answer: str) -> str | None:
        nonlocal stop_rounds
        missing = harness.unsupported(answer)
        if missing and stop_rounds < harness.STOP_ROUNDS:
            stop_rounds += 1
            return harness.stop_note(missing)
        return None

    main_run = harnessed({"research": research, "log_risk": engagements.log_risk})
    try:
        answer = b.converse_loop(bedrock, tasks.HARNESS_SYSTEM, tasks.HARNESS_GOAL,
                                 [RESEARCH_SPEC, b.tool_spec(engagements.log_risk)], main_run, on_answer=stop_hook)
    except harness.LimitReached as stop:
        answer = f"Stopped by the harness: {stop}"
    print(f"\n{answer}")
    checks.harness_ok(answer)


b.require_aws("11_harness")
b.run("11_harness", main)
