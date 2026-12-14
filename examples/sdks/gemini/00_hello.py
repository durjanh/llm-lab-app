"""Task 0 with the Gemini SDK (google-genai): one generate_content call, one reply, with the token usage.

Needs GEMINI_API_KEY (Google AI Studio); without one it prints SKIP and exits 0.
"""
from _gemini import MODEL, client

from shared import checks, tasks

response = client("00_hello").models.generate_content(model=MODEL, contents=tasks.HELLO)
print(response.text)
usage = response.usage_metadata
print(f"tokens: in={usage.prompt_token_count} out={usage.candidates_token_count}")
checks.hello_ok(response.text)
