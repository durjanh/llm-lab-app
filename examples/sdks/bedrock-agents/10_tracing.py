"""Task 10 with Bedrock: trace every Converse call and tool run by wrapping them.

Converse has no hooks, so the script wraps the two places things happen: a client whose converse() records a
model span with the tokens from the reply's `usage`, and a run_tool that records a tool span. Bedrock's own
tracing is different: for Bedrock Agents, `enableTrace=True` on invoke_agent streams `trace` events (the
reasoning, each action group call, each model input and output), and model invocation logging, metrics and
agent logs go to CloudWatch.
"""
import _bedrock as b

from shared import checks, engagements, tasks
from shared.trace import Trace

trace = Trace()


class Traced:
    """A client whose converse() adds one model span per call, with token counts from `usage`."""

    def __init__(self, bedrock: b.Client):
        self.bedrock = bedrock

    def converse(self, **request) -> dict:
        with trace.span("model", b.MODEL_ID) as span:
            reply = self.bedrock.converse(**request)
            span.input_tokens, span.output_tokens = reply["usage"]["inputTokens"], reply["usage"]["outputTokens"]
        return reply


def main() -> None:
    specs, run_tool = b.local_tools(engagements.READ_TOOLS)

    def traced_tool(name: str, args: dict):
        with trace.span("tool", name, detail=str(args)):
            return run_tool(name, args)

    answer = b.converse_loop(Traced(b.Client("bedrock-runtime")), tasks.SYSTEM, tasks.QUESTION, specs, traced_tool)
    print(answer)
    trace.print()
    checks.trace_ok(trace, answer)


b.require_aws("10_tracing")
b.run("10_tracing", main)
