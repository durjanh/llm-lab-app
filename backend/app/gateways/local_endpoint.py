"""An OpenAI-compatible chat endpoint on this machine (the LoRA lab serves its fine-tuned model as one), called with
the `openai` client exactly as an application would call a hosted one: only the base URL differs."""
from __future__ import annotations

from dataclasses import dataclass
from typing import Iterator, Protocol

from openai import OpenAI


@dataclass(frozen=True)
class Piece:
    """One streamed event: some text, the reason the answer ended, or the tokens it read and wrote (sent last)."""

    text: str = ""
    finish_reason: str | None = None
    completion_tokens: int | None = None
    prompt_tokens: int | None = None


class ChatEndpoint(Protocol):
    def stream(self, model: str, messages: list[dict[str, str]], max_tokens: int) -> Iterator[Piece]: ...


class OpenAIEndpoint:
    """A streamed chat completion, with the token count asked for in the stream's last event. The key is a
    placeholder: the client needs one, and the local endpoint does not check it."""

    def __init__(self, base_url: str, timeout_s: float = 120):
        self.client = OpenAI(base_url=base_url, api_key="local", max_retries=0, timeout=timeout_s)

    def stream(self, model: str, messages: list[dict[str, str]], max_tokens: int) -> Iterator[Piece]:
        chunks = self.client.chat.completions.create(model=model, messages=messages,  # type: ignore[arg-type]
                                                     max_tokens=max_tokens, stream=True,
                                                     stream_options={"include_usage": True})
        for chunk in chunks:
            if chunk.choices:
                choice = chunk.choices[0]
                yield Piece(text=choice.delta.content or "", finish_reason=choice.finish_reason)
            if chunk.usage:
                yield Piece(completion_tokens=chunk.usage.completion_tokens, prompt_tokens=chunk.usage.prompt_tokens)
