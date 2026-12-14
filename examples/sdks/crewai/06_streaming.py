"""Task 6, CrewAI: stream a crew's run as chunks of text and tool calls.

Crew(stream=True).kickoff() returns a streaming output instead of the result: iterate it for chunks
(text, or pieces of a tool call), then read .result once the stream has finished.
"""
from crew_common import make_analyst, question_task
from crewai import Crew
from crewai.types.streaming import StreamChunkType

from shared import checks

analyst = make_analyst()
answer = question_task(analyst)
stream = Crew(agents=[analyst], tasks=[answer], stream=True).kickoff()

chunks = 0
for chunk in stream:
    if chunk.chunk_type == StreamChunkType.TEXT:
        chunks += 1
        print(chunk.content, end="", flush=True)
    elif chunk.tool_call and chunk.tool_call.tool_name:  # a tool call arrives in pieces; the first names the tool
        print(f"\n  tool call: {chunk.tool_call.tool_name}", flush=True)
print()
checks.stream_ok(chunks, stream.result.raw)
