"""Task 0, LangGraph: the simplest program. One node that calls the model, between START and END.

Underneath, the model is a LangChain chat model, so llm().invoke(tasks.HELLO) alone would do; the graph is what
every later rung grows from: more nodes, edges between them, and state that flows through.
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from azure_model import llm  # noqa: E402
from langgraph.graph import END, START, MessagesState, StateGraph  # noqa: E402
from shared import checks, tasks  # noqa: E402

model = llm()


def call_model(state: MessagesState) -> dict:
    return {"messages": [model.invoke(state["messages"])]}


graph = StateGraph(MessagesState).add_node("model", call_model).add_edge(START, "model").add_edge("model", END).compile()
reply = graph.invoke({"messages": [("user", tasks.HELLO)]})["messages"][-1]
print(reply.content)
print(f"tokens: {reply.usage_metadata}")
checks.hello_ok(reply.content)
