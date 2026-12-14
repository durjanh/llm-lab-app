"""Task 11, LangGraph: an autonomous harness, built as the graph itself.

    START -> model --(tool calls)--> tools --> model ...
                   \\--(answer)--> stop_hook --(figures no tool gave, once)--> model
                                           \\--(grounded)--> END

- tools is our own node, not ToolNode, because the harness lives there: Limits.check() before each call, gate()
  (permission rules: a refused call is answered with the reason instead of run), the tool, then trim() (post-tool).
- research is a sub-agent: a second compiled graph with the read tools, started with an empty message list for
  each question, so only its final answer reaches the main agent's context.
- stop_hook is a node between the model's answer and END: unsupported() lists figures no tool gave, and the graph
  loops back once with stop_note().
- recursion_limit caps the steps; Limits caps tool calls and time.
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from azure_model import llm  # noqa: E402
from graph_parts import agent_graph, as_tools  # noqa: E402
from langchain_core.messages import HumanMessage, ToolMessage  # noqa: E402
from langchain_core.tools import tool  # noqa: E402
from langgraph.graph import MessagesState  # noqa: E402
from shared import checks, engagements, harness, tasks  # noqa: E402

model = llm()
limits = harness.Limits()


def harnessed(tools, system: str, stop_hook: bool):
    """The tool loop (graph_parts.agent_graph) with the harness as its tool node: limits, permission rules and the
    post-tool hook on every call; and, for the main agent, a stop hook that checks the answer's figures."""
    by_name = {t.name: t for t in tools}

    def run_tools(state: MessagesState) -> dict:
        answers = []
        for call in state["messages"][-1].tool_calls:
            limits.check()
            allowed, reason = harness.gate(call["name"], call["args"])
            output = harness.trim(by_name[call["name"]].invoke(call["args"])) if allowed else reason
            answers.append(ToolMessage(output, tool_call_id=call["id"], status="success" if allowed else "error"))
        return {"messages": answers}

    def check_answer(state: MessagesState) -> dict:
        missing = harness.unsupported(state["messages"][-1].content)
        rounds = sum(1 for m in state["messages"] if isinstance(m, HumanMessage) and m.content.startswith("Before"))
        return {"messages": [HumanMessage(harness.stop_note(missing))]} if missing and rounds < harness.STOP_ROUNDS else {}

    return agent_graph(model, tools, system, tool_node=run_tools, stop_hook=check_answer if stop_hook else None)


readers = as_tools(engagements.READ_TOOLS)
researcher = harnessed(readers, tasks.RESEARCHER, stop_hook=False)


@tool(tasks.RESEARCH_TOOL, description=tasks.RESEARCH_DOC)
def research(question: str) -> str:
    """The sub-agent: a fresh conversation for each question, and only its last message comes back."""
    return researcher.invoke({"messages": [("user", question)]}, {"recursion_limit": 16})["messages"][-1].content


main = harnessed([research, *as_tools([engagements.log_risk])], tasks.HARNESS_SYSTEM, stop_hook=True)
print(main.get_graph().draw_mermaid())
try:
    result = main.invoke({"messages": [("user", tasks.HARNESS_GOAL)]}, {"recursion_limit": 30})
    answer = result["messages"][-1].content
except harness.LimitReached as stop:
    answer = f"Stopped by the harness: {stop}"
print(f"\n{answer}")
checks.harness_ok(answer)
