"""Task 7, LangGraph: memory across turns is the checkpointer.

Compile the graph with a checkpointer and every invoke with the same thread_id carries on from the saved state;
a new thread_id starts empty. InMemorySaver keeps threads in this process; SqliteSaver or PostgresSaver
(langgraph-checkpoint-sqlite / -postgres) keep them across restarts with the same code.
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from azure_model import llm  # noqa: E402
from graph_parts import agent_graph, as_tools  # noqa: E402
from langgraph.checkpoint.memory import InMemorySaver  # noqa: E402
from shared import checks, engagements, tasks  # noqa: E402

graph = agent_graph(llm(), as_tools(engagements.READ_TOOLS), tasks.SYSTEM,
                    checkpointer=InMemorySaver())


def ask(thread: str, text: str) -> str:
    result = graph.invoke({"messages": [("user", text)]}, {"configurable": {"thread_id": thread}, "recursion_limit": 12})
    answer = result["messages"][-1].content
    print(f"\n[{thread}] {text}\n{answer}")
    return answer


ask("alex", tasks.MEMORY_TURNS[0])
second = ask("alex", tasks.MEMORY_TURNS[1])
fresh = ask("someone-else", tasks.MEMORY_FRESH)
print(f"\nmessages saved on thread alex: {len(graph.get_state({'configurable': {'thread_id': 'alex'}}).values['messages'])}")
checks.memory_ok(second, fresh)
