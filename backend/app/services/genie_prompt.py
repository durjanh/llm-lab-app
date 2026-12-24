"""What Genie tells the model about a space's data, in every question's system prompt. It has three parts, by who can be
trusted to get each one right:

- the rules, fixed in genie.py: how to work, what may not be done, and which rows the person asking may see;
- the tables, written here by code from what PostgreSQL says about them, so a column is never invented or out of date;
- the briefing: notes on what the tables mean together, how to join them and what goes wrong, which the model drafts
  from the tables and a person corrects. The current one and the two before it are kept, to compare or go back to.

The briefing is the same for everybody, so it is drafted from the tables' structure alone: no row counts and no values,
which differ with the rows a person may see.
"""
from __future__ import annotations

import hashlib
import json
import threading
import time
import uuid
from pathlib import Path
from typing import Any

from ..core.errors import ApiError
from ..core.files import write_atomic

KEPT = 3  # the current briefing and the two before it
MAX_CHARS = 6000

DRAFT_SYSTEM = """You write the briefing that a data assistant reads before every question about one database. The assistant
answers people by writing one PostgreSQL SELECT. It is always given the exact tables and columns, how they join, and the
authors' instructions, so do not list those again: write what they do not say by themselves.

Cover, in short plain sentences:
- what one row of each main table stands for, and which table a question about money, customers, stock or time starts from;
- the joins that questions most often need, and the ones that would multiply rows and every figure with them;
- which columns are easily confused, what their units are, and which may be empty and what that means;
- mistakes to avoid with this data.

Use only what you are given. If something is not clear from it, leave it out: a guess here is repeated in every answer.
Do not contradict or repeat the authors' instructions. No introduction and no closing remark. Under 350 words, as short
Markdown bullets under two to four headings. Plain British English."""


def schema_text(described: dict[str, Any], people: bool = True) -> str:
    """The tables as the model reads them. With `people`, also what depends on who is asking: how many rows they can
    see, and the values of short text columns."""
    out = []
    for t in described["tables"]:
        rows = f" ({t['rows']:,} rows)" if people else ""
        out.append(f"{t['table']}{rows}{': ' + t['note'] if t['note'] else ''}")
        for c in t["columns"]:
            values = f" [values: {', '.join(map(str, c['values']))}]" if people and c.get("values") else ""
            out.append(f"  {c['name']} {c['type']}{': ' + c['note'] if c.get('note') else ''}{values}")
    if described["joins"]:
        out += ["Joins:", *(f"  {j}" for j in described["joins"])]
    return "\n".join(out)


def inside(text: str) -> str:
    """Text to go between tags in a prompt, unable to close them: a value in the data, such as a customer's budget,
    could otherwise end <tables> and carry on as if it were the prompt's own rules."""
    return text.replace("</", "< /")


def fingerprint(described: dict[str, Any]) -> str:
    """Changes when a table, column, note or join does, so a briefing can tell that it was written for other tables."""
    return hashlib.sha256(schema_text(described, people=False).encode()).hexdigest()[:16]


def draft_request(space: dict[str, Any], described: dict[str, Any], note: str) -> str:
    instructions = "\n".join(f"- {i['text']}" for i in space["instructions"]) or "- (none)"
    return (f"The database: {space['title']}. {space['description']} {note}\n\n<tables>\n"
            f"{inside(schema_text(described, people=False))}\n</tables>\n\n<authors_instructions>\n{inside(instructions)}\n"
            "</authors_instructions>\n\nWrite the briefing.")


class Briefings:
    """A space's briefing and its earlier versions, newest first, in a file beside the space's own."""

    def __init__(self, folder: Path):
        self.path = folder / "briefing.json"
        self._lock = threading.Lock()

    def versions(self) -> list[dict[str, Any]]:
        try:
            return json.loads(self.path.read_text())["versions"]
        except (OSError, ValueError, KeyError, TypeError):  # not written yet, or damaged
            return []

    def text(self) -> str:
        return next((v["text"] for v in self.versions()), "")

    def add(self, text: str, by: str, schema: str, model: str | None = None, base: str | None = None) -> None:
        """Makes this the current briefing. `base` is the version an edit started from: if somebody has changed the
        briefing since, theirs is not silently replaced."""
        with self._lock:
            have = self.versions()
            if base is not None and base != (have[0]["id"] if have else ""):
                raise ApiError(409, "conflict", "The briefing has changed since you opened it. Copy your text, load the "
                                                "page again, and make your change to the new one.")
            if have and have[0]["text"] == text:
                return
            entry = {"id": uuid.uuid4().hex[:12], "text": text, "by": by, "model": model, "at": time.time(),
                     "schema": schema}
            self._write([entry, *have])

    def restore(self, version_id: str) -> None:
        """Puts an earlier version on top; the others move down, so nothing is lost."""
        with self._lock:
            have = self.versions()
            chosen = [v for v in have if v["id"] == version_id]
            if not chosen:
                raise ApiError(404, "not_found", "That version is no longer kept.")
            self._write(chosen + [v for v in have if v["id"] != version_id])

    def _write(self, versions: list[dict[str, Any]]) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        write_atomic(self.path, json.dumps({"versions": versions[:KEPT]}, indent=1), mode=0o644)
