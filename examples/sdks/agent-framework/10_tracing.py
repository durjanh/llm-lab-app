"""Task 10 with Agent Framework: chat and function middleware record a span around every model and tool call.

@chat_middleware wraps each request the agent sends to the model (so the tool loop gives several spans, with the
token usage from the response); @function_middleware wraps each tool call. Both go in Agent(middleware=[...]).
AF can also emit OpenTelemetry spans itself (agent_framework.observability.configure_otel_providers), which any
OTLP backend or Foundry can collect; this example keeps the spans local in the shared Trace.
"""
import asyncio
import json
import time

from _af import chat_client
from agent_framework import Agent, ChatContext, FunctionInvocationContext, chat_middleware, function_middleware, tool

from shared import checks, engagements, tasks
from shared.trace import Trace

trace = Trace()


@chat_middleware
async def record_model(context: ChatContext, call_next) -> None:
    start = time.perf_counter()
    await call_next()
    usage = context.result.usage_details or {}
    trace.add("model", str(context.options.get("model") or "chat"), (time.perf_counter() - start) * 1000,
              usage.get("input_token_count"), usage.get("output_token_count"))


@function_middleware
async def record_tool(context: FunctionInvocationContext, call_next) -> None:
    args = context.arguments if isinstance(context.arguments, dict) else context.arguments.model_dump()
    with trace.span("tool", context.function.name, json.dumps(args, default=str)):
        await call_next()


async def main() -> None:
    agent = Agent(chat_client(), tasks.SYSTEM, name="analyst", tools=[tool(f) for f in engagements.READ_TOOLS],
                  middleware=[record_model, record_tool])
    response = await agent.run(tasks.QUESTION)
    print(response.text)
    trace.print()
    checks.trace_ok(trace, response.text)


asyncio.run(main())
