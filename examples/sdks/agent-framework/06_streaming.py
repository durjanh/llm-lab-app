"""Task 6 with Agent Framework: agent.run(..., stream=True) yields updates as the model writes and calls tools.

Each AgentResponseUpdate carries contents: "text" pieces to print, and "function_call" pieces for a tool call
(its name and arguments arrive in fragments, so the name is shown once per call id).
"""
import asyncio

from _af import chat_client
from agent_framework import Agent, tool

from shared import checks, engagements, tasks


async def main() -> None:
    agent = Agent(chat_client(), tasks.SYSTEM, name="analyst", tools=[tool(f) for f in engagements.READ_TOOLS])
    chunks, text, seen = 0, "", set()
    async for update in agent.run(tasks.QUESTION, stream=True):
        for content in update.contents:
            if content.type == "function_call" and content.call_id not in seen:
                seen.add(content.call_id)
                print(f"\n  tool call: {content.name}", flush=True)
            elif content.type == "text" and content.text:
                chunks += 1
                text += content.text
                print(content.text, end="", flush=True)
    print()
    checks.stream_ok(chunks, text)


asyncio.run(main())
