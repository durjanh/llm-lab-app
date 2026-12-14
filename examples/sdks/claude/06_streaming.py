"""Task 6 with the Claude API: the tool runner in streaming mode, so each turn is a stream of events.

With stream=True the runner yields one message stream per model turn. Text deltas arrive as "text" events;
a tool_use block shows as soon as it starts, and the runner runs the tools when the turn's stream is consumed.
"""
from _claude import SETTINGS, as_tool, client

from shared import checks, engagements, tasks

runner = client().beta.messages.tool_runner(
    **SETTINGS, system=tasks.SYSTEM,
    tools=[as_tool(f) for f in engagements.READ_TOOLS],
    messages=[{"role": "user", "content": tasks.QUESTION}],
    max_iterations=8, stream=True,
)
chunks, text = 0, ""
for turn in runner:  # one stream per model turn
    for event in turn:
        if event.type == "content_block_start" and event.content_block.type == "tool_use":
            print(f"\n  tool call: {event.content_block.name}", flush=True)
        elif event.type == "text":
            chunks += 1
            text += event.text
            print(event.text, end="", flush=True)
print()
checks.stream_ok(chunks, text)
