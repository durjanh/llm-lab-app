"""Task 0 with OpenAI Codex: `codex exec --json` once, read the JSONL events, print the final message and usage."""
import _codex as c
from shared import checks, tasks

cmd = c.command(tasks.HELLO, "read-only")  # a question needs no write access
c.require_codex("00_hello", cmd)
message, usage = c.run(cmd)
print(message)
print(f"tokens: {usage}")
checks.hello_ok(message)
