"""The agent loop as an explicit graph, shared by the LangGraph examples: a model node that may ask for tools, a tool
node that runs them, and a conditional edge (tools_condition) that loops back until the model answers."""
from __future__ import annotations

from langchain_core.messages import HumanMessage, SystemMessage
from langchain_core.tools import tool
from langgraph.graph import END, START, MessagesState, StateGraph
from langgraph.prebuilt import ToolNode, tools_condition


def as_tools(functions) -> list:
    """The lab's shared Python functions as LangChain tools, each argument described from the docstring's Args."""
    return [tool(parse_docstring=True)(f) for f in functions]


def model_node(model, tools, system: str):
    """The node that calls the model with the system prompt and the conversation so far, and adds its reply."""
    bound = model.bind_tools(tools)

    def call_model(state: MessagesState) -> dict:
        return {"messages": [bound.invoke([SystemMessage(system), *state["messages"]])]}

    return call_model


def agent_graph(model, tools, system: str, *, tool_node=None, stop_hook=None, **compile_args):
    """The tool loop. `tool_node` replaces the prebuilt ToolNode (11_harness runs its own, with permission rules), and
    `stop_hook`, a node, checks each final answer: when it adds a user message, the model goes round again."""
    builder = StateGraph(MessagesState)
    builder.add_node("model", model_node(model, tools, system))
    builder.add_node("tools", tool_node or ToolNode(tools))
    builder.add_edge(START, "model")
    builder.add_conditional_edges("model", tools_condition, {"tools": "tools", END: "stop_hook" if stop_hook else END})
    builder.add_edge("tools", "model")
    if stop_hook:
        builder.add_node("stop_hook", stop_hook)
        builder.add_conditional_edges("stop_hook", lambda s: "model" if isinstance(s["messages"][-1], HumanMessage)
                                      else END, ["model", END])
    return builder.compile(**compile_args)
