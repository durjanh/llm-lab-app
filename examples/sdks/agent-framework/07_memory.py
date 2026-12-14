"""Task 7 with Agent Framework: memory is the AgentSession.

Pass the same session to each agent.run and its history comes along; a new create_session() starts empty.
The default in-memory history lives in session.state; session.to_dict() / AgentSession.from_dict() save and
restore it, so a store of your choice can keep it across restarts.
"""
import asyncio

from _af import chat_client
from agent_framework import Agent, tool

from shared import checks, engagements, tasks


async def main() -> None:
    agent = Agent(chat_client(), tasks.SYSTEM, name="analyst", tools=[tool(f) for f in engagements.READ_TOOLS])
    session = agent.create_session()
    answers = []
    for text in [*tasks.MEMORY_TURNS, None]:
        if text is None:  # the new conversation
            session = agent.create_session()
            text = tasks.MEMORY_FRESH
        answers.append((await agent.run(text, session=session)).text)
        print(f"\n[{session.session_id[:8]}] {text}\n{answers[-1]}")
    checks.memory_ok(answers[1], answers[2])


asyncio.run(main())
