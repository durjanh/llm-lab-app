"""Task 7 with the OpenAI Agents SDK: memory is a session.

Pass the same SQLiteSession to Runner.run and each turn is loaded from it and saved back; a session with another
id starts empty. SQLiteSession() with no file keeps history in memory; give it a path to keep it across runs.
"""
import asyncio

from _common import get_engagement, model, search_engagements
from agents import Agent, Runner, SQLiteSession
from shared import checks, tasks


async def ask(agent: Agent, session: SQLiteSession, text: str) -> str:
    answer = (await Runner.run(agent, text, session=session, max_turns=12)).final_output
    print(f"\n[{session.session_id}] {text}\n{answer}")
    return answer


async def main() -> None:
    agent = Agent(name="assistant", instructions=tasks.SYSTEM, model=model(), tools=[search_engagements, get_engagement])
    alex, other = SQLiteSession("alex"), SQLiteSession("someone-else")
    await ask(agent, alex, tasks.MEMORY_TURNS[0])
    second = await ask(agent, alex, tasks.MEMORY_TURNS[1])
    fresh = await ask(agent, other, tasks.MEMORY_FRESH)
    print(f"\nitems saved in session alex: {len(await alex.get_items())}")
    checks.memory_ok(second, fresh)


asyncio.run(main())
