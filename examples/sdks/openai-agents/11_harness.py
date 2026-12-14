"""Task 11, OpenAI Agents SDK: an autonomous harness built from tool guardrails and a loop around Runner.run.

    main agent --research--> research agent (fresh run, read tools)
        |  \\--log_risk                |
        |        every tool call: input guardrail (Limits.check, gate) -> tool -> output guardrail (trim)
        \\--answer --> unsupported()? --(figures no tool gave, once)--> Runner.run again with stop_note

- Pre-tool hook: a tool input guardrail on every tool. It calls Limits.check() and gate(); a refused call returns
  reject_content(reason), so the model reads the reason and the tool never runs.
- Post-tool hook: a tool output guardrail that passes the result through trim(). The SDK has no "replace the
  output" result, so it returns reject_content(trimmed text), which the model reads in place of the original.
- research is a sub-agent: an Agent with the read tools, exposed by as_tool(). Each call is a fresh run, so only
  its final text reaches the main agent. Its tools and research itself carry the same guardrails.
- Stop hook: an output guardrail can only stop a run, not send the answer back. So after Runner.run the script
  calls unsupported(); if figures are missing and the rounds used are under STOP_ROUNDS, it runs again with
  result.to_input_list() plus stop_note() as a user message.
- Limits: max_turns caps the steps (MaxTurnsExceeded); Limits caps tool calls and time (LimitReached, which the
  guardrail lets through as an exception).
"""
import asyncio
import json

from _common import get_engagement, model, search_engagements
from agents import (Agent, MaxTurnsExceeded, Runner, ToolGuardrailFunctionOutput, function_tool,
                    tool_input_guardrail, tool_output_guardrail)
from shared import checks, engagements, harness, tasks

limits = harness.Limits()
MAX_TURNS = 12


@tool_input_guardrail
def pre_tool(data) -> ToolGuardrailFunctionOutput:
    """Limits, then the permission rules: a refused call is answered with the reason instead of run."""
    limits.check()  # raises LimitReached, which ends the run
    allowed, reason = harness.gate(data.context.tool_name, json.loads(data.context.tool_arguments or "{}"))
    return ToolGuardrailFunctionOutput.allow() if allowed else ToolGuardrailFunctionOutput.reject_content(reason)


@tool_output_guardrail
def post_tool(data) -> ToolGuardrailFunctionOutput:
    """The post-tool hook: the model reads the trimmed text, and the stop hook keeps it as a source."""
    return ToolGuardrailFunctionOutput.reject_content(harness.trim(data.output))


def harnessed(*tools):
    """The tools with the harness's two guardrails on each."""
    for t in tools:
        t.tool_input_guardrails = [pre_tool]
        t.tool_output_guardrails = [post_tool]
    return list(tools)


researcher = Agent(name="researcher", instructions=tasks.RESEARCHER, model=model(),
                   tools=harnessed(function_tool(engagements.search_engagements),
                                   function_tool(engagements.get_engagement)))
research = harnessed(researcher.as_tool(tool_name=tasks.RESEARCH_TOOL, tool_description=tasks.RESEARCH_DOC))[0]
main = Agent(name="main", instructions=tasks.HARNESS_SYSTEM, model=model(),
             tools=harnessed(research, function_tool(engagements.log_risk)))  # no needs_approval: the gate decides


async def run() -> str:
    items = tasks.HARNESS_GOAL
    for rounds in range(harness.STOP_ROUNDS + 1):
        result = await Runner.run(main, items, max_turns=MAX_TURNS)
        answer = result.final_output
        missing = harness.unsupported(answer)
        if not missing or rounds >= harness.STOP_ROUNDS:
            return answer
        items = result.to_input_list() + [{"role": "user", "content": harness.stop_note(missing)}]
    return answer


try:
    answer = asyncio.run(run())
except MaxTurnsExceeded:
    answer = f"Stopped by the harness: reached the {MAX_TURNS}-turn limit."
except harness.LimitReached as stop:
    answer = f"Stopped by the harness: {stop}"
print(f"\n{answer}")
checks.harness_ok(answer)
