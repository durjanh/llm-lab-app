"""Task 10, CrewAI: trace every model call and tool call with an event listener.

CrewAI emits events on its event bus for each LLM call and tool use; a BaseEventListener subscribes handlers to them
and nothing else changes. CrewAI's own telemetry and hosted tracing stay off (crew_common): this listener keeps the
spans local, in the shared Trace.
"""
import time

from crew_common import make_analyst, question_task
from crewai import Crew
from crewai.events import BaseEventListener, LLMCallCompletedEvent, LLMCallStartedEvent, ToolUsageFinishedEvent

from shared import checks
from shared.trace import Trace

trace = Trace()


class Recorder(BaseEventListener):
    def __init__(self):
        self.started: dict = {}
        super().__init__()

    def setup_listeners(self, bus):
        @bus.on(LLMCallStartedEvent)
        def llm_start(source, event):
            self.started[event.call_id] = time.perf_counter()

        @bus.on(LLMCallCompletedEvent)
        def llm_end(source, event):
            usage = event.usage or {}
            trace.add("model", event.model or "llm", (time.perf_counter() - self.started.pop(event.call_id)) * 1000,
                      usage.get("prompt_tokens"), usage.get("completion_tokens"))

        @bus.on(ToolUsageFinishedEvent)
        def tool_end(source, event):
            trace.add("tool", event.tool_name, (event.finished_at - event.started_at).total_seconds() * 1000,
                      detail=str(event.tool_args))


recorder = Recorder()
analyst = make_analyst()
answer = question_task(analyst)
result = Crew(agents=[analyst], tasks=[answer]).kickoff().raw
print(result)
trace.print()
checks.trace_ok(trace, result)
