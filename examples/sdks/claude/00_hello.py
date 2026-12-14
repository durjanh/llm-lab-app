"""Task 0 with the Claude API: one messages.create call, one reply, and the token usage the API reports."""
from _claude import SETTINGS, client, refused, text_of

from shared import checks, tasks

message = client().beta.messages.create(
    **SETTINGS,
    messages=[{"role": "user", "content": tasks.HELLO}],
)
if not refused(message):
    answer = text_of(message)
    print(answer)
    print(f"usage: {message.usage.input_tokens} in, {message.usage.output_tokens} out")
    checks.hello_ok(answer)
