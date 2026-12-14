"""Task 9, LangGraph: retrieval-augmented generation as two nodes, retrieve then generate.

retrieve calls the shared handbook search and puts the passages in the state; generate answers from them alone,
citing their ids. For agentic RAG, give the model search_handbook as a tool in agent_graph instead, and it decides
when (and how often) to search.
"""
import sys
from pathlib import Path
from typing import TypedDict

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from azure_model import llm  # noqa: E402
from langchain_core.messages import HumanMessage, SystemMessage  # noqa: E402
from langgraph.graph import END, START, StateGraph  # noqa: E402
from shared import checks, handbook, tasks  # noqa: E402

model = llm()


class Rag(TypedDict, total=False):
    question: str
    passages: list[dict]
    answer: str


def retrieve(state: Rag) -> dict:
    passages = handbook.search_handbook(state["question"])
    for p in passages:
        print(f"  retrieved {p['id']} ({p['score']}): {p['title']}")
    return {"passages": passages}


def generate(state: Rag) -> dict:
    prompt = f"Handbook passages:\n\n{handbook.as_context(state['passages'])}\n\nQuestion: {state['question']}"
    return {"answer": model.invoke([SystemMessage(tasks.RAG_SYSTEM), HumanMessage(prompt)]).content}


graph = (StateGraph(Rag).add_node("retrieve", retrieve).add_node("generate", generate)
         .add_edge(START, "retrieve").add_edge("retrieve", "generate").add_edge("generate", END).compile())
answer = graph.invoke({"question": tasks.RAG_QUESTION})["answer"]
print(answer)
checks.rag_ok(answer)
