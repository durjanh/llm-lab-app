"""Task 0 with Bedrock: the simplest program, one Converse call and its token usage.

Converse is Bedrock's model-agnostic chat API: a list of messages in, one message out. The reply carries
`usage` (inputTokens, outputTokens, totalTokens), so there is nothing to add to count tokens.
"""
import _bedrock as b

from shared import checks, tasks


def main() -> None:
    reply = b.converse_once(b.Client("bedrock-runtime"), tasks.HELLO)
    text = b.reply_text(reply)
    print(text)
    print(f"tokens: {reply['usage']}")
    checks.hello_ok(text)


b.require_aws("00_hello")
b.run("00_hello", main)
