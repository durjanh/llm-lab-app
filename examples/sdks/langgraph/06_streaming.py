"""Task 6, LangGraph: stream the tool loop as it runs.

stream_mode=["updates", "messages"] gives two kinds of event: "updates" after each node finishes (here, the tool
calls the model asked for), and "messages" for each token the model writes, tagged with the node it came from.
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from azure_model import llm  # noqa: E402
from graph_parts import agent_graph, as_tools  # noqa: E402
from shared import checks, engagements, tasks  # noqa: E402

graph = agent_graph(llm(), as_tools(engagements.READ_TOOLS), tasks.SYSTEM)
chunks, text = 0, ""
for mode, event in graph.stream({"messages": [("user", tasks.QUESTION)]}, stream_mode=["updates", "messages"]):
    if mode == "updates" and "model" in event:
        for call in event["model"]["messages"][-1].tool_calls:
            print(f"\n  tool call: {call['name']}({call['args']})", flush=True)
    elif mode == "messages":
        token, meta = event
        if meta["langgraph_node"] == "model" and isinstance(token.content, str) and token.content:
            chunks += 1
            text += token.content
            print(token.content, end="", flush=True)
print()
checks.stream_ok(chunks, text)
