"""The agent frameworks page's designer: "I want to build X with LangGraph" in, a design and code out.

The model is given that framework's own tested examples from examples/sdks/<folder>/ (the numbered scripts, their
helpers and NOTES.md, which records the pinned versions, the API names and the gotchas found while building them),
so the code it writes follows patterns known to run with those versions rather than whatever it remembers. The
reply streams as NDJSON events: what was sent, then text, then done (with the cost) or error.
"""
from __future__ import annotations

import functools
import re
from collections.abc import Iterator
from pathlib import Path
from typing import Any

from ..core.errors import ApiError
from ..gateways.claude import MessageSender
from ..shared import ROOT
from .messages import MessagesService
from .spend import SpendTracker

SDK_DIR = ROOT / "examples" / "sdks"
MAX_CONTEXT_CHARS = 90_000  # about 25k tokens of examples; later scripts are left out past this, and the reply says so
MAX_TOKENS = 8_000
NUMBERED = re.compile(r"^\d\d_[a-z_]+\.py$")

SYSTEM = """You design agent code for a developer, using one framework: {name}.

You are given the LLM Lab's own examples for {name}: scripts that run and pass their checks with the package versions
pinned in their notes. Prefer the APIs, imports and patterns they use; they are known to work with those versions. If
the design needs something the examples and notes do not show, say so, and mark that part as not checked against the
pinned version. The examples import the lab's `shared` package (sample prompts, tools and checks, and the Azure
settings); the developer's code must stand alone, so write its own equivalents instead of importing `shared`.

Answer in this order, in plain British English, with Markdown headings:
1. **Design**: a few sentences, and a small diagram in a ```text block if the flow has more than two steps. Name the
   lab examples it builds on (file names), so the developer can run those first.
2. **Code**: complete, runnable Python in one or more fenced blocks, each headed by its file name. No placeholders
   where the examples show the real call. Keep secrets out of code (environment variables, or Entra sign-in as the
   examples do).
3. **Run it**: the install and run commands.
4. **Check and watch for**: how to tell it works, and the gotchas from the notes that apply.

If the request is not something to build with {name}, or is unclear, say what you need instead of guessing."""


def frameworks() -> list[str]:
    """The SDK folders the designer can use: every folder in examples/sdks with its NOTES.md (none in a copy without it)."""
    if not SDK_DIR.is_dir():
        return []
    return sorted(d.name for d in SDK_DIR.iterdir() if d.is_dir() and (d / "NOTES.md").is_file())


def framework_name(folder: str) -> str:
    """The framework's name from the first heading of its NOTES.md, such as "LangGraph"."""
    first = (SDK_DIR / folder / "NOTES.md").read_text(encoding="utf-8", errors="replace").splitlines()[:1]
    return first[0].lstrip("# ").strip() if first and first[0].startswith("#") else folder


def context_files(folder: str) -> list[Path]:
    """The notes, then the helper modules the scripts import, then the numbered scripts in order."""
    here = SDK_DIR / folder
    helpers = sorted(p for p in here.glob("*.py") if not NUMBERED.match(p.name))
    scripts = sorted(p for p in here.glob("*.py") if NUMBERED.match(p.name))
    return [here / "NOTES.md", *helpers, *scripts]


def build_context(folder: str) -> tuple[str, list[str], list[str]]:
    """The examples as one text block, the files included, and the files left out for length.

    NOTES.md always goes in, as the pinned versions and gotchas the prompt relies on; after it, files go in order
    until one does not fit, and it and every file after it are left out, so the model never sees a gap in the ladder.
    Kept until a file changes: each request then costs one look at the files' dates, not reading them all, and sends
    the same bytes, which the prompt cache needs.
    """
    files = tuple((str(p), p.stat().st_mtime_ns, p.stat().st_size) for p in context_files(folder))
    return _build_context(folder, files, MAX_CONTEXT_CHARS)


@functools.lru_cache(maxsize=32)
def _build_context(folder: str, files: tuple[tuple[str, int, int], ...], limit: int) -> tuple[str, list[str], list[str]]:
    parts, used, skipped, size = [], [], [], 0
    for path in (Path(f[0]) for f in files):
        text = path.read_text(encoding="utf-8", errors="replace")
        block = f'<file path="examples/sdks/{folder}/{path.name}">\n{text}\n</file>'
        if used and (skipped or size + len(block) > limit):
            skipped.append(path.name)
            continue
        parts.append(block)
        used.append(path.name)
        size += len(block)
    return "\n\n".join(parts), used, skipped


class FrameworkDesignerService:
    def __init__(self, claude: MessageSender, spend: SpendTracker):
        self.messages = MessagesService(claude, spend)  # the lab's one streamed reply, with its charging and errors

    def design(self, folder: str, request: str, model: str) -> Iterator[dict[str, Any]]:
        """Checks the framework before anything streams, so an unknown one is a plain 404, not a broken stream."""
        if folder not in frameworks():
            raise ApiError(404, "not_found", f"No examples for {folder!r}. Pick one of: {', '.join(frameworks())}.")
        return self._stream(folder, request, model)

    def _stream(self, folder: str, request: str, model: str) -> Iterator[dict[str, Any]]:
        """{"type": "context"}, {"type": "text"} events as text arrives, then one {"type": "done"} or {"type": "error"}.

        The reply is `MessagesService.stream`'s, which charges one that stops part-way; on top of it, a refusal or an
        empty reply ends in an error rather than a blank design."""
        try:
            name = framework_name(folder)
            examples, used, skipped = build_context(folder)
        except OSError as exc:  # a file removed or unreadable since the check: a clean error line, not a cut stream
            yield {"type": "error", "message": f"Could not read the {folder} examples: {exc}"}
            return
        yield {"type": "context", "framework": name, "files": used, "skipped": skipped}
        examples_block: dict[str, Any] = {"type": "text", "text": f"<examples>\n{examples}\n</examples>"}
        if model.startswith("claude-"):  # the examples are the same on every request for this framework: cache them
            examples_block["cache_control"] = {"type": "ephemeral"}
        params = {"model": model, "max_tokens": MAX_TOKENS,
                  "system": [{"type": "text", "text": SYSTEM.format(name=name)}, examples_block],
                  "messages": [{"role": "user", "content": request}]}
        text, done = "", None
        events = self.messages.stream(params)
        try:
            for event in events:
                if event["type"] == "text":
                    text += event["text"]
                    yield event
                elif event["type"] == "error":
                    yield event
                    return
                else:
                    done = event
        finally:
            events.close()  # the page leaving closes this stream, and that one, which charges what was made
        message, cost = done["message"], done["cost_usd"]
        stop = message.get("stop_reason")
        if stop == "refusal":
            yield {"type": "error", "message": "The model declined this request. Try describing what you want to build differently.",
                   "cost_usd": cost}
            return
        if not text.strip():
            yield {"type": "error", "message": "The model sent an empty reply. Try again, or pick another model.", "cost_usd": cost}
            return
        yield {"type": "done", "truncated": stop == "max_tokens", "usage": message.get("usage", {}),
               "total_ms": done["timing"]["total_ms"], "cost_usd": cost, "spent_usd": done["spent_usd"]}
