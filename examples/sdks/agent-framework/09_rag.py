"""Task 9 with Agent Framework: retrieval as a context provider.

A ContextProvider's before_run runs ahead of every agent.run: it searches the shared handbook with the user's
question and adds the passages to the context (extend_messages), so the model answers from them with no tool call.
For agentic RAG, pass search_handbook as a tool to the Agent instead and the model decides when to search.
"""
import asyncio

from _af import chat_client
from agent_framework import Agent, ContextProvider, Message

from shared import checks, handbook, tasks


class HandbookProvider(ContextProvider):
    async def before_run(self, *, agent, session, context, state) -> None:
        question = " ".join(m.text for m in context.input_messages)
        passages = handbook.search_handbook(question)
        for p in passages:
            print(f"  retrieved {p['id']} ({p['score']}): {p['title']}")
        context.extend_messages(self, [Message("user", [f"Handbook passages:\n\n{handbook.as_context(passages)}"])])


async def main() -> None:
    agent = Agent(chat_client(), tasks.RAG_SYSTEM, name="handbook", context_providers=[HandbookProvider("handbook")])
    response = await agent.run(tasks.RAG_QUESTION)
    print(response.text)
    checks.rag_ok(response.text)


asyncio.run(main())
