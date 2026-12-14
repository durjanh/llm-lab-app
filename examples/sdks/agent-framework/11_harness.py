"""Task 11 with Agent Framework: an autonomous harness built from middleware and an agent used as a tool.

    main agent --research(question)--> researcher agent (fresh session each call, read tools)
        |  every tool call, in either agent, passes through harness_gate
        '--final answer--> stop hook (follow-up in the same session, once)

- @function_middleware (harness_gate) wraps every tool call in both agents: Limits.check(), then gate(). A refused
  call never reaches call_next(); its result is set to the reason. An allowed call runs, then trim() cuts the result.
- Agent.as_tool() makes the researcher a tool named "research". With propagate_session left False, each call gets a
  private new session, so only its final text reaches the main agent's context.
- The stop hook is a plain loop after agent.run(): unsupported() lists figures no tool gave, and stop_note() goes back
  as a follow-up with the same session, so the agent keeps its history.
- LimitReached is raised in the middleware, which stops the run; the caller prints the reason as the answer.
"""
import asyncio

from _af import chat_client
from agent_framework import Agent, FunctionInvocationContext, function_middleware, tool

from shared import checks, engagements, harness, tasks

limits = harness.Limits()


def text_of(result: object) -> str:
    """A tool result as text: AF gives a string or a list of Content items."""
    if isinstance(result, str):
        return result
    return "".join(getattr(c, "text", None) or str(c) for c in result) if isinstance(result, list) else str(result)


@function_middleware
async def harness_gate(context: FunctionInvocationContext, call_next) -> None:
    """Pre-tool hook (limits, permission rules) and post-tool hook (trim) around every tool call."""
    args = context.arguments if isinstance(context.arguments, dict) else context.arguments.model_dump()
    limits.check()
    allowed, reason = harness.gate(context.function.name, args)
    if not allowed:
        context.result = reason  # the tool is not run; the model reads the reason
        return
    await call_next()
    context.result = harness.trim(text_of(context.result))


async def main() -> None:
    researcher = Agent(chat_client(), tasks.RESEARCHER, name="researcher",
                       tools=[tool(f) for f in engagements.READ_TOOLS], middleware=[harness_gate])
    research = researcher.as_tool(name=tasks.RESEARCH_TOOL, description=tasks.RESEARCH_DOC, arg_name="question")
    agent = Agent(chat_client(max_iterations=14), tasks.HARNESS_SYSTEM, name="harness",
                  tools=[research, tool(engagements.log_risk)], middleware=[harness_gate])
    session = agent.create_session()
    try:
        answer = (await agent.run(tasks.HARNESS_GOAL, session=session)).text
        rounds = 0
        while (missing := harness.unsupported(answer)) and rounds < harness.STOP_ROUNDS:  # the stop hook
            rounds += 1
            answer = (await agent.run(harness.stop_note(missing), session=session)).text
    except harness.LimitReached as stop:
        answer = f"Stopped by the harness: {stop}"
    print(f"\n{answer}")
    checks.harness_ok(answer)


asyncio.run(main())
