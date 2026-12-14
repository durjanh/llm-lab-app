"""Task 9, CrewAI: retrieval as a tool the agent decides to call (agentic RAG).

The shared retriever is wrapped with @tool, so the agent searches the handbook when it needs to, and as often as it
needs. CrewAI's knowledge sources would embed the documents with their own embedder instead of the shared retriever.
"""
from crew_common import azure_llm
from crewai import Agent, Crew, Task
from crewai.tools import tool

from shared import checks, handbook, tasks


@tool("search_handbook")
def search_handbook(query: str) -> str:
    """Search the delivery handbook. Returns the most relevant passages, each headed by its id."""
    passages = handbook.search_handbook(query)
    for p in passages:
        print(f"  retrieved {p['id']} ({p['score']}): {p['title']}")
    return handbook.as_context(passages)


advisor = Agent(role="Delivery handbook advisor", goal="Answer from the handbook, citing passage ids",
                backstory=tasks.RAG_SYSTEM, llm=azure_llm(), tools=[search_handbook], max_iter=6)
answer = Task(description=tasks.RAG_QUESTION, expected_output="A short answer with the passage ids in square brackets",
              agent=advisor)
result = Crew(agents=[advisor], tasks=[answer]).kickoff().raw
print(result)
checks.rag_ok(result)
