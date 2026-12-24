"""Genie's workshop: files and pictures the built-in charts cannot make (a workbook, a deck, a PDF, a heat map), made by
Python the model writes and the lab's own sandbox runs (python/sandbox_skills.py), never by this process or beside its
credentials.

Each chat has one workspace, kept between questions, so "make the title bigger" can change the script and run it again.
The model never copies figures into its code: every query it runs has a name (inputs/q1.csv, inputs/q2.csv), and when
code mentions one its SQL is run again as the space's reader and the rows are written there. Nothing is fetched or
written for a chat that makes no files, and a workspace cleared away in the meantime fills itself again.
"""
from __future__ import annotations

import csv
import io
import re
from collections.abc import Callable
from pathlib import Path
from typing import Any

from ..shared import ModelUnavailable, NeedsClaude, sandbox_skills as S

SKILLS = S.OFFICE_SKILLS
# `python` in the container and in a virtual environment; a Mac's own sandbox may only have python3.
RUN = '"$(command -v python || command -v python3)" {script}'

TOOLS: list[dict[str, Any]] = [
    {"name": "run_python",
     "description": "Run a Python script in a sandbox to make what run_sql and set_chart cannot: an Excel workbook, a "
                    "PowerPoint deck, a Word document, a PDF, or a picture such as a heat map, box plot or annotated "
                    "chart. pandas, numpy, scipy, matplotlib, seaborn, openpyxl, python-pptx, python-docx and "
                    "reportlab are installed; run a shell command with subprocess. The script starts in the "
                    "workspace root. Read a query's rows from the file run_sql named, such as inputs/q1.csv, writing "
                    "each path out in full: only the files the code names are put there. Never type figures into the "
                    "code. Save what the user should get in outputs/: pictures (.png) are shown in the chat, other "
                    "files are offered to download. Returns what the script printed.",
     "input_schema": {"type": "object", "properties": {"code": {"type": "string"}}, "required": ["code"]}},
    {"name": "read_skill",
     "description": "Read how to make one kind of file well, before you make it: " + ", ".join(SKILLS) + ".",
     "input_schema": {"type": "object", "properties": {"name": {"type": "string", "enum": list(SKILLS)}},
                      "required": ["name"]}},
]

PROMPT = """
7. When the user asks for a file (Excel, PowerPoint, Word, PDF, CSV) or a picture set_chart cannot draw, run the
   queries it needs, then run_python on their rows. Read the skill for the kind of file first. The page shows every
   file under your answer by itself: say what is in it, but do not list files, paths or links. An ordinary chart is set_chart's job.
{skills}"""


class WorkshopError(Exception):
    """Something the model should read and act on, or tell the user."""


def available() -> bool:
    """Whether this machine has somewhere to run the code at all; the container may still be stopped."""
    return S.available()


def prompt() -> str:
    return PROMPT.format(skills=S.describe_skills(SKILLS))


def discard(workspace_id: str) -> None:
    """Deletes a chat's workspace. The files it made are kept with the chat, not here."""
    if workspace_id:
        S.workspace(workspace_id).delete()


def to_csv(columns: list[str], rows: list[dict[str, Any]]) -> str:
    out = io.StringIO()
    writer = csv.writer(out, lineterminator="\n")
    writer.writerow(columns)
    writer.writerows([r.get(c) for c in columns] for r in rows)
    return out.getvalue()


class Workshop:
    """One question's use of its chat's workspace. `queries` is the chat's own list of SQL, added to here; `query` runs
    one again for its rows; `save` keeps a made file with the chat and returns its entry for the page."""

    def __init__(self, workspace_id: str, queries: list[str], query: Callable[[str], dict[str, Any]],
                 save: Callable[[Path], dict[str, Any]]):
        self.ws = S.workspace(workspace_id)
        self.queries, self.query, self.save = queries, query, save
        self._runner: Any = None
        self._unfinished: dict[Path, None] = {}  # written by a script that then failed
        self._filled: set[int] = set()  # the queries whose rows this question has written

    def name(self, sql: str) -> str:
        """The file a query's rows will be in, should any code ask for them."""
        if sql not in self.queries:
            self.queries.append(sql)
        return f"inputs/q{self.queries.index(sql) + 1}.csv"

    def _ready(self) -> Any:
        if self._runner is None:
            try:
                S.check_running()
                self.ws.prepare(SKILLS)
                self.ws.touch()
                S.prune()
                self._runner = S.Runner(self.ws, SKILLS, lambda _: None)
            except (ModelUnavailable, NeedsClaude) as exc:
                raise WorkshopError("The sandbox that runs code is not running, so no file can be made. Tell the user "
                                    "to start it with ./tools/sandbox.sh and ask again.") from exc
        return self._runner

    def _fill(self, runner: Any, code: str) -> list[str]:
        """Writes the rows of every query the code names, once a question: a file left from an earlier one may hold
        rows that have changed since, or another query's."""
        notes = []
        for n in sorted({int(n) for n in re.findall(r"\bq(\d{1,4})\.csv", code)}):
            rel = f"inputs/q{n}.csv"
            if not 1 <= n <= len(self.queries):
                raise WorkshopError(f"There is no {rel}. Run the query first: its result names its file.")
            if n in self._filled:
                continue
            r = self.query(self.queries[n - 1])
            text, failed, _ = runner.call("write_file", {"path": rel, "content": to_csv(r["columns"], r["rows"])})
            if failed:
                raise WorkshopError(text)
            self._filled.add(n)
            if r["truncated"]:
                notes.append(f"{rel} has only the first {r['row_count']:,} rows: aggregate in SQL for the whole.")
        return notes

    def run(self, code: str) -> tuple[dict[str, Any], list[dict[str, Any]]]:
        """Runs a script. Returns what the model reads and the files made, which count only once a script succeeds."""
        if not code.strip():
            raise WorkshopError("The code is empty.")
        runner = self._ready()
        notes = self._fill(runner, code)
        script = f"work/step-{len(list((self.ws.root / 'work').glob('step-*.py'))) + 1}.py"
        text, failed, _ = runner.call("write_file", {"path": script, "content": code})
        if not failed:
            text, failed, made = runner.call("bash", {"command": RUN.format(script=script)})
            self._unfinished.update(dict.fromkeys(runner.made[i] for i in made))
        if failed:
            return {"error": text, "script": script}, []
        files = []
        # A picture drawn again exactly as it was is not a change, but it is still what was asked for.
        for path in [p for p in self._unfinished if p in runner.seen] or [p for p in runner.seen if p.name in code]:
            try:
                files.append(self.save(path))
            except WorkshopError as exc:
                notes.append(str(exc))
        self._unfinished.clear()
        return {"output": text, "script": script, "files": [f["name"] for f in files],
                **({"notes": notes} if notes else {})}, files

    def read_skill(self, name: str) -> str:
        text, failed, _ = self._ready().call("read_skill", {"name": name})
        if failed:
            raise WorkshopError(text)
        return text
