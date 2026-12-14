"""Task 10, LangGraph: trace every model call and tool call with a callback handler.

LangChain runs callbacks on every chat model and tool inside the graph; passing the handler in the run config
reaches nested calls too. Setting LANGSMITH_TRACING=true and LANGSMITH_API_KEY sends the same events to
LangSmith with no code change; this handler keeps them local, in the shared Trace.
"""
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from azure_model import llm  # noqa: E402
from graph_parts import agent_graph, as_tools  # noqa: E402
from langchain_core.callbacks import BaseCallbackHandler  # noqa: E402
from shared import checks, engagements, tasks  # noqa: E402
from shared.trace import Trace  # noqa: E402

trace = Trace()


class Recorder(BaseCallbackHandler):
    def __init__(self):
        self.started: dict = {}

    def on_chat_model_start(self, serialized, messages, *, run_id, **kwargs):
        self.started[run_id] = time.perf_counter()

    def on_llm_end(self, response, *, run_id, **kwargs):
        usage = getattr(response.generations[0][0].message, "usage_metadata", None) or {}
        trace.add("model", "chat", (time.perf_counter() - self.started.pop(run_id)) * 1000,
                  usage.get("input_tokens"), usage.get("output_tokens"))

    def on_tool_start(self, serialized, input_str, *, run_id, **kwargs):
        self.started[run_id] = (time.perf_counter(), serialized.get("name", "tool"), input_str)

    def on_tool_end(self, output, *, run_id, **kwargs):
        start, name, args = self.started.pop(run_id)
        trace.add("tool", name, (time.perf_counter() - start) * 1000, detail=str(args))


graph = agent_graph(llm(), as_tools(engagements.READ_TOOLS), tasks.SYSTEM)
result = graph.invoke({"messages": [("user", tasks.QUESTION)]}, {"callbacks": [Recorder()], "recursion_limit": 12})
answer = result["messages"][-1].content
print(answer)
trace.print()
checks.trace_ok(trace, answer)
