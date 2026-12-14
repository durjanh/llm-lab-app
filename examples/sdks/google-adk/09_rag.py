"""Task 9 with Google ADK: retrieval injected by a before_model_callback, so every model call sees the passages.

The callback searches the handbook with the user's question and appends the passages to the request's system
instruction. For agentic RAG, put handbook.search_handbook in LlmAgent(tools=[...]) and the model decides when to search.
"""
import asyncio

from google.adk.agents import LlmAgent

from _adk import ask, final_text, model
from shared import checks, handbook, tasks


def retrieve(callback_context, llm_request):
    """Runs before each model call: search for the latest user message and add the passages to the prompt."""
    question = "".join(p.text or "" for p in llm_request.contents[0].parts)  # the user's first message
    passages = handbook.search_handbook(question)
    for p in passages:
        print(f"  retrieved {p['id']} ({p['score']}): {p['title']}")
    llm_request.append_instructions([f"Handbook passages:\n\n{handbook.as_context(passages)}"])


async def main() -> None:
    agent = LlmAgent(name="handbook", model=model(), instruction=tasks.RAG_SYSTEM, before_model_callback=retrieve)
    answer = ""
    async for event in ask(agent, tasks.RAG_QUESTION):
        answer = final_text(event) or answer
    print(answer)
    checks.rag_ok(answer)


asyncio.run(main())
