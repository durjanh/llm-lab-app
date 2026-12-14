"""Task 11, Google ADK: an autonomous harness, built from callbacks, an AgentTool and a loop around the run.

    goal -> main agent --(tool call)--> before_tool_callback (limits, gate) -> tool -> after_tool_callback (trim)
                  \\--(answer)--> stop hook (in the script) --(figures no tool gave, once)--> same session again

- before_tool_callback runs Limits.check() and gate(). Returning a dict skips the tool and becomes its result, so a
  refused call returns {"error": reason} and the model reads why. after_tool_callback passes the result through trim().
- research is an LlmAgent with the read tools, exposed to the main agent through AgentTool. AgentTool names the tool
  after the agent, so the agent is called "research". Each call runs in its own new session, so only its answer comes
  back. Its tool calls use the same callbacks as the main agent's.
- The stop hook is a loop in the script: unsupported() on the final text, then stop_note() in the same session, once.
- RunConfig(max_llm_calls) caps the steps; Limits caps tool calls and time (LimitReached ends the run).
"""
import asyncio

from google.adk.agents import LlmAgent
from google.adk.agents.run_config import RunConfig
from google.adk.runners import InMemoryRunner
from google.adk.tools import AgentTool

from _adk import ask, final_text, model
from shared import checks, engagements, harness, tasks

limits = harness.Limits()


def gate(tool, args, tool_context):
    """Before every tool call: the limits, then the permission rules. A dict skips the tool and is its result."""
    limits.check()
    allowed, reason = harness.gate(tool.name, args)
    return None if allowed else {"error": reason}


def trim(tool, args, tool_context, tool_response):
    """After every tool call: the result as short text, which the model reads instead of the raw one."""
    return {"result": harness.trim(tool_response)}


hooks = dict(before_tool_callback=gate, after_tool_callback=trim)


async def run(runner: InMemoryRunner, prompt: str) -> str:
    """One turn in the main session; the last final answer."""
    answer = ""
    async for event in ask(None, prompt, session_id="harness", runner=runner, run_config=RunConfig(max_llm_calls=30)):
        answer = final_text(event) or answer
    return answer


async def main() -> None:
    researcher = LlmAgent(name=tasks.RESEARCH_TOOL, description=tasks.RESEARCH_DOC, model=model(),
                          instruction=tasks.RESEARCHER, tools=engagements.READ_TOOLS, **hooks)
    main_agent = LlmAgent(name="harness", model=model(), instruction=tasks.HARNESS_SYSTEM,
                          tools=[AgentTool(researcher), engagements.log_risk], **hooks)
    runner = InMemoryRunner(agent=main_agent, app_name="sdks")
    try:
        answer = await run(runner, tasks.HARNESS_GOAL)
        for _ in range(harness.STOP_ROUNDS + 1):
            missing = harness.unsupported(answer)
            if not missing or len(harness.STOPS) > harness.STOP_ROUNDS:
                break
            answer = await run(runner, harness.stop_note(missing))
    except harness.LimitReached as stop:
        answer = f"Stopped by the harness: {stop}"
    print(f"\n{answer}")
    checks.harness_ok(answer)


asyncio.run(main())
