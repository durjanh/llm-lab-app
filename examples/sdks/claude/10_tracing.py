"""Task 10 with the Claude API: no tracing hooks, so we time each runner turn and wrap each tool to fill a Trace.

Every message the runner yields is a model span with its usage tokens; each tool function is wrapped in a tool span.
(For production, the SDK also emits OpenTelemetry spans.)
"""
import functools
import time

from _claude import SETTINGS, as_tool, client, text_of

from shared import checks, engagements, tasks
from shared.trace import Trace

trace = Trace()


def traced(fn):
    """The same tool, recorded as a tool span each time it runs."""
    @functools.wraps(fn)
    def run(**kwargs):
        with trace.span("tool", fn.__name__, str(kwargs)):
            return fn(**kwargs)
    return run


runner = client().beta.messages.tool_runner(
    **SETTINGS, system=tasks.SYSTEM,
    tools=[as_tool(traced(f)) for f in engagements.READ_TOOLS],
    messages=[{"role": "user", "content": tasks.QUESTION}], max_iterations=8,
)
start = time.perf_counter()
for message in runner:
    trace.add("model", message.model, (time.perf_counter() - start) * 1000, message.usage.input_tokens,
              message.usage.output_tokens, message.stop_reason or "")
    runner.generate_tool_call_response()  # runs the tools now, so their spans come after this model span
    start = time.perf_counter()
answer = text_of(message)
print(answer)
trace.print()
checks.trace_ok(trace, answer)
