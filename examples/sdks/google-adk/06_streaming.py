"""Task 6 with Google ADK: RunConfig(streaming_mode=SSE) makes the runner emit partial events as text arrives.

Partial events (event.partial) carry each new piece of text; the full text comes again in the closing event, so
only partial text is printed here. Tool calls arrive complete in their own non-partial events.
"""
import asyncio

from google.adk.agents import LlmAgent, RunConfig
from google.adk.agents.run_config import StreamingMode

from _adk import ask, model
from shared import checks, engagements, tasks


async def main() -> None:
    agent = LlmAgent(name="analyst", model=model(), instruction=tasks.SYSTEM, tools=engagements.READ_TOOLS)
    chunks, text = 0, ""
    async for event in ask(agent, tasks.QUESTION, run_config=RunConfig(streaming_mode=StreamingMode.SSE)):
        for call in [] if event.partial else event.get_function_calls():  # partial calls have half-built arguments
            print(f"\n  tool call: {call.name}({call.args})", flush=True)
        if event.partial and event.content and event.content.parts:
            piece = "".join(p.text or "" for p in event.content.parts if not p.function_call)
            if piece:
                chunks += 1
                text += piece
                print(piece, end="", flush=True)
    print()
    checks.stream_ok(chunks, text)


asyncio.run(main())
