"""Task 6 with the OpenAI Agents SDK: Runner.run_streamed, then iterate stream_events().

Raw response events carry the text deltas; run item events say when the agent has made a tool call.
"""
import asyncio

from _common import get_engagement, model, search_engagements
from agents import Agent, Runner
from openai.types.responses import ResponseTextDeltaEvent
from shared import checks, tasks


async def main() -> None:
    agent = Agent(name="assistant", instructions=tasks.SYSTEM, model=model(), tools=[search_engagements, get_engagement])
    run = Runner.run_streamed(agent, tasks.QUESTION)
    chunks = 0
    async for event in run.stream_events():
        if event.type == "raw_response_event" and isinstance(event.data, ResponseTextDeltaEvent):
            chunks += 1
            print(event.data.delta, end="", flush=True)
        elif event.type == "run_item_stream_event" and event.item.type == "tool_call_item":
            raw = event.item.raw_item
            print(f"\n  tool call: {raw.name}({raw.arguments})", flush=True)
    print()
    checks.stream_ok(chunks, run.final_output)


asyncio.run(main())
