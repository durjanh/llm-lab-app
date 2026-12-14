"""Task 10 with the OpenAI Agents SDK: a custom TracingProcessor turns the SDK's own spans into the shared Trace.

The SDK emits a generation span per model call and a function span per tool call. Its default exporter (OpenAI's
platform) is replaced by set_trace_processors([...]), so nothing leaves the machine. _common switches tracing off
because there is no OpenAI key; this script switches it back on, for the local processor only.
"""
import asyncio
from datetime import datetime

from _common import get_engagement, model, search_engagements
from agents import Agent, Runner, set_trace_processors, set_tracing_disabled
from agents.tracing import Span, TracingProcessor
from shared import checks, tasks
from shared.trace import Trace

trace = Trace()


class Recorder(TracingProcessor):
    def on_trace_start(self, trace) -> None: ...
    def on_trace_end(self, trace) -> None: ...
    def on_span_start(self, span: Span) -> None: ...
    def shutdown(self) -> None: ...
    def force_flush(self) -> None: ...

    def on_span_end(self, span: Span) -> None:
        data = span.span_data
        ms = (datetime.fromisoformat(span.ended_at) - datetime.fromisoformat(span.started_at)).total_seconds() * 1000
        if data.type == "generation":
            usage = data.usage or {}
            trace.add("model", data.model or "chat", ms, usage.get("input_tokens"), usage.get("output_tokens"))
        elif data.type == "function":
            trace.add("tool", data.name, ms, detail=str(data.input))


async def main() -> None:
    agent = Agent(name="assistant", instructions=tasks.SYSTEM, model=model(), tools=[search_engagements, get_engagement])
    result = await Runner.run(agent, tasks.QUESTION)
    print(result.final_output)
    trace.print()
    checks.trace_ok(trace, result.final_output)


set_trace_processors([Recorder()])  # replaces the default OpenAI exporter
set_tracing_disabled(False)
asyncio.run(main())
