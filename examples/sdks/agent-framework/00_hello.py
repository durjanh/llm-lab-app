"""Task 0 with Agent Framework: one prompt, one reply, and the token usage the response reports."""
import asyncio

from _af import chat_client
from agent_framework import Agent

from shared import checks, tasks


async def main() -> None:
    agent = Agent(chat_client(), name="hello")
    response = await agent.run(tasks.HELLO)
    print(response.text)
    usage = response.usage_details or {}
    print(f"tokens: in={usage.get('input_token_count')} out={usage.get('output_token_count')}")
    checks.hello_ok(response.text)


asyncio.run(main())
