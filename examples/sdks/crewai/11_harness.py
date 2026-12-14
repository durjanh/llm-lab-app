"""Task 11, CrewAI: an autonomous harness, built from CrewAI's own hook points.

    Task --> main agent --(research tool)--> research Agent.kickoff (fresh each time, read tools)
                |   every tool call, in both agents:
                |     before_tool_call: Limits.check(), gate()      (a refused call is not run)
                |     after_tool_call:  trim()  (or the refusal reason, for a refused call)
                v
        Task guardrail: unsupported() --(figures no tool gave, once)--> back to the agent with stop_note()

- The gate is a global @before_tool_call hook, so it covers the main agent and the sub-agent alike. Returning False
  blocks the call, but CrewAI's own message ("blocked by hook") has no reason, so the after hook swaps in the
  gate's reason, which the model must see to report the refusal rather than retry.
- trim() is the @after_tool_call hook, and records each result for the stop hook.
- research is a tool whose body runs a fresh Agent (the read tools, tasks.RESEARCHER as backstory) with
  Agent.kickoff, so only its final answer reaches the main agent's context.
- The stop hook is a Task guardrail: (False, stop_note) sends the output back; guardrail_max_retries sets how often.
- max_iter caps each agent's steps; Limits caps tool calls and time, and LimitReached ends the run.
"""

from crew_common import as_tool, azure_llm, read_tools
from crewai import Agent, Crew, Task
from crewai.hooks import after_tool_call, before_tool_call
from crewai.tools import tool

from shared import checks, engagements, harness, tasks



limits = harness.Limits()
stopped: list[harness.LimitReached] = []  # a hook cannot be sure its exception survives CrewAI's loop
refusals: dict[str, str] = {}  # call key -> the gate's reason, passed from the before hook to the after hook


def call_key(context) -> str:
    return f"{context.tool_name}:{sorted(context.tool_input.items())}"


@before_tool_call
def permission_gate(context):
    """Limits, then the permission rules, before every tool call. False blocks the call."""
    try:
        limits.check()
    except harness.LimitReached as stop:
        stopped.append(stop)
        refusals[call_key(context)] = f"Stopped by the harness: {stop}. Finish now with what you have."
        return False
    allowed, reason = harness.gate(context.tool_name, dict(context.tool_input))
    if allowed:
        return None
    refusals[call_key(context)] = reason
    return False


@after_tool_call
def post_tool(context):
    """The refusal reason for a blocked call; otherwise the trimmed result (recorded for the stop hook)."""
    reason = refusals.pop(call_key(context), None)
    return reason if reason is not None else harness.trim(context.tool_result)


researcher = Agent(role="Researcher", goal="Gather facts from the engagement tools", backstory=tasks.RESEARCHER,
                   llm=azure_llm(), tools=read_tools(), max_iter=8)


def ask_researcher(question: str) -> str:
    # A new kickoff starts with an empty context; only the answer text goes back to the caller.
    return researcher.kickoff(question).raw


ask_researcher.__doc__ = tasks.RESEARCH_DOC
research = tool(tasks.RESEARCH_TOOL)(ask_researcher)


def stop_hook(output):
    """The stop hook, as a Task guardrail: figures no tool gave send the answer back with a note."""
    missing = harness.unsupported(output.raw)
    return (False, harness.stop_note(missing)) if missing else (True, output)


main = Agent(role="Unattended engagement risk reviewer", goal="Keep the risk register right without supervision",
             backstory=tasks.HARNESS_SYSTEM, llm=azure_llm(), tools=[research, as_tool(engagements.log_risk)],
             max_iter=12)
review = Task(description=tasks.HARNESS_GOAL, expected_output="A short report of what was logged, what was refused and "
              "why, and each engagement's budget used", agent=main, guardrail=stop_hook,
              guardrail_max_retries=harness.STOP_ROUNDS)
try:
    answer = Crew(agents=[main], tasks=[review]).kickoff().raw
except harness.LimitReached as stop:
    answer = f"Stopped by the harness: {stop}"
if stopped:
    answer = f"Stopped by the harness: {stopped[0]}\n{answer}"
print(f"\n{answer}")
checks.harness_ok(answer)
