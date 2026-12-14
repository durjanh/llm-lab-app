"""Task 6 with Bedrock: stream the tool loop with converse_stream.

converse_stream returns events instead of one reply: `contentBlockStart` (a `toolUse` start names the tool),
`contentBlockDelta` (a piece of text, or a piece of the tool's JSON arguments), `contentBlockStop`, `messageStop`
(the stopReason) and `metadata` (usage). b.StreamingClient rebuilds the ordinary reply from them, so the same
tool loop as task 2 runs, and this script prints the text pieces and the tool starts as they arrive.
"""
import _bedrock as b

from shared import checks, engagements, tasks

chunks, streamed = 0, ""


def on_text(piece: str) -> None:
    global chunks, streamed
    chunks, streamed = chunks + 1, streamed + piece
    print(piece, end="", flush=True)


def main() -> None:
    specs, run_tool = b.local_tools(engagements.READ_TOOLS)
    client = b.StreamingClient(b.Client("bedrock-runtime"), on_text, lambda name, _id: print(f"\n  tool call: {name}", flush=True))
    b.converse_loop(client, tasks.SYSTEM, tasks.QUESTION, specs, run_tool)
    print()
    checks.stream_ok(chunks, streamed)


b.require_aws("06_streaming")
b.run("06_streaming", main)
