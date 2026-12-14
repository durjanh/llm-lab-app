"""Task 7 with Google ADK: memory is the session; the same session_id carries on, a new one starts empty.

The Runner replays the session's events to the model each turn. InMemorySessionService keeps sessions in this
process; DatabaseSessionService (SQL) and VertexAiSessionService keep them across restarts with the same code.
"""
import asyncio

from google.adk.agents import LlmAgent
from google.adk.runners import InMemoryRunner

from _adk import ask, final_text, model
from shared import checks, engagements, tasks


async def main() -> None:
    agent = LlmAgent(name="analyst", model=model(), instruction=tasks.SYSTEM, tools=engagements.READ_TOOLS)
    runner = InMemoryRunner(agent=agent, app_name="sdks")  # one runner, so one session service

    async def turn(session: str, text: str) -> str:
        answer = ""
        async for event in ask(agent, text, session_id=session, runner=runner):
            answer = final_text(event) or answer
        print(f"\n[{session}] {text}\n{answer}")
        return answer

    await turn("alex", tasks.MEMORY_TURNS[0])
    second = await turn("alex", tasks.MEMORY_TURNS[1])
    fresh = await turn("someone-else", tasks.MEMORY_FRESH)
    saved = await runner.session_service.get_session(app_name="sdks", user_id="u", session_id="alex")
    print(f"\nevents saved in session alex: {len(saved.events)}")
    checks.memory_ok(second, fresh)


asyncio.run(main())
