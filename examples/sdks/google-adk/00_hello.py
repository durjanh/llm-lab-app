"""Task 0 with Google ADK: one prompt, one reply, through a Runner and an in-memory session, with the token usage.

ADK has no bare "call the model" API: even one turn goes through a Runner, which needs a session service. The
reply's tokens are on the final event's usage_metadata (Gemini's field names: prompt and candidates).
"""
import asyncio

from google.adk.agents import LlmAgent
from google.adk.runners import Runner
from google.adk.sessions import InMemorySessionService

from _adk import final_text, message, model
from shared import checks, tasks


async def main() -> None:
    runner = Runner(agent=LlmAgent(name="hello", model=model()), app_name="sdks", session_service=InMemorySessionService())
    await runner.session_service.create_session(app_name="sdks", user_id="u", session_id="s")
    answer, usage = "", None
    async for event in runner.run_async(user_id="u", session_id="s", new_message=message(tasks.HELLO)):
        answer = final_text(event) or answer
        usage = event.usage_metadata or usage
    print(answer)
    print(f"tokens: in={usage.prompt_token_count} out={usage.candidates_token_count}" if usage else "tokens: not reported")
    checks.hello_ok(answer)


asyncio.run(main())
