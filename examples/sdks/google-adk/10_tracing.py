"""Task 10 with Google ADK: callbacks on the agent record a span for every model call and tool call.

before_/after_model_callback and before_/after_tool_callback wrap each call; the after callbacks stop the clock.
Tokens come from the response's usage_metadata. (ADK also emits OpenTelemetry spans on its own; these callbacks
keep them local, in the shared Trace.)
"""
import asyncio
import time

from google.adk.agents import LlmAgent

from _adk import ask, final_text, model
from shared import checks, engagements, tasks
from shared.trace import Trace

trace = Trace()
started: dict = {}


def model_start(callback_context, llm_request):
    started["model"] = time.perf_counter()


def model_end(callback_context, llm_response):
    usage = llm_response.usage_metadata
    trace.add("model", "chat", (time.perf_counter() - started["model"]) * 1000,
              usage.prompt_token_count if usage else None, usage.candidates_token_count if usage else None)


def tool_start(tool, args, tool_context):
    started[tool_context.function_call_id] = time.perf_counter()


def tool_end(tool, args, tool_context, tool_response):
    trace.add("tool", tool.name, (time.perf_counter() - started.pop(tool_context.function_call_id)) * 1000, detail=str(args))


async def main() -> None:
    agent = LlmAgent(name="analyst", model=model(), instruction=tasks.SYSTEM, tools=engagements.READ_TOOLS,
                     before_model_callback=model_start, after_model_callback=model_end,
                     before_tool_callback=tool_start, after_tool_callback=tool_end)
    answer = ""
    async for event in ask(agent, tasks.QUESTION):
        answer = final_text(event) or answer
    print(answer)
    trace.print()
    checks.trace_ok(trace, answer)


asyncio.run(main())
