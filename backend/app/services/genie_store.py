"""What a Genie space keeps on disk (generated/genie/, and a folder in it for each other space): the space itself (its tables, instructions, sample questions,
trusted queries, benchmarks and the feedback people gave), and every person's chats, so a conversation can be picked up
again after the backend restarts. Dashboards are in PostgreSQL (genie_boards.py).

The space starts from its defaults (genie_spaces.py). Edits are written whole with
write_atomic under one lock, so two requests at once never leave half a file or lose the other's change.
"""
from __future__ import annotations

import json
import re
import shutil
import threading
import time
import uuid
from collections.abc import Collection
from copy import deepcopy
from pathlib import Path
from typing import Any

from ..core.errors import ApiError
from ..core.files import write_atomic
from ..shared import sandbox_skills
from .genie_files import WorkshopError, discard
from .genie_people import ANDREW, owner
from .genie_prompt import Briefings
from .genie_spaces import SHOP, SpaceDef

MAX_CHATS = 50  # for each person
MAX_FEEDBACK = 200
MAX_ITEMS = 40  # instructions, trusted queries or benchmarks
MAX_FILE_BYTES = 25_000_000  # one file made for a chat


def default_space(space: SpaceDef) -> dict[str, Any]:
    """What a space starts with: its author's instructions, samples, trusted queries and benchmarks, every table."""
    return {**deepcopy(space.space), "tables": list(space.views), "feedback": []}


def new_id(prefix: str) -> str:
    return f"{prefix}-{uuid.uuid4().hex[:8]}"


class GenieStore:
    def __init__(self, folder: Path, space: SpaceDef = SHOP):
        self.folder, self.defn = folder, space
        self.briefings = Briefings(folder)
        self._listed: dict[str, tuple[int, dict[str, Any]]] = {}  # a chat file's name -> when it changed, its list entry
        self.chats_dir = folder / "chats"
        self.files_dir = folder / "files"  # files/<chat>/<file id>/<name>
        self._lock = threading.RLock()

    # ----- files -----
    def _read(self, name: str, default: dict[str, Any]) -> dict[str, Any]:
        path = self.folder / name
        if not path.exists():
            return deepcopy(default)
        try:
            return json.loads(path.read_text())
        except (OSError, ValueError):  # a damaged file starts again from the default rather than breaking the page
            return deepcopy(default)

    def _write(self, name: str, data: dict[str, Any]) -> None:
        self.folder.mkdir(parents=True, exist_ok=True)
        write_atomic(self.folder / name, json.dumps(data, indent=1, default=str), mode=0o644)

    # ----- the space -----
    def space(self) -> dict[str, Any]:
        with self._lock:
            return self._read("space.json", default_space(self.defn))

    def save_space(self, edits: dict[str, Any]) -> dict[str, Any]:
        """Replaces the parts of the space that were sent; feedback is kept. New items get ids."""
        with self._lock:
            space = self.space()
            for key in ("title", "description", "tables", "samples"):
                if key in edits:
                    space[key] = edits[key]
            if "tables" in edits:
                unknown = [t for t in edits["tables"] if t not in self.defn.views]
                if unknown or not edits["tables"]:
                    raise ApiError(400, "invalid_request",
                                   f"Tables must be some of: {', '.join(self.defn.views)}." if unknown
                                   else "Keep at least one table in the space.")
            for key, prefix in (("instructions", "i"), ("trusted", "t"), ("benchmarks", "b")):
                if key in edits:
                    space[key] = [{**item, "id": item.get("id") or new_id(prefix),
                                   **({"source": item.get("source") or "author"} if key == "instructions" else {})}
                                  for item in edits[key]][:MAX_ITEMS]
            self._write("space.json", space)
            return space

    def add(self, key: str, item: dict[str, Any]) -> dict[str, Any]:
        """Adds one instruction, trusted query or benchmark (from feedback on an answer)."""
        with self._lock:
            space = self.space()
            if len(space[key]) >= MAX_ITEMS:
                raise ApiError(400, "invalid_request", f"The space already has {MAX_ITEMS} of these; remove one first.")
            entry = {**item, "id": new_id(key[0])}
            space[key].append(entry)
            self._write("space.json", space)
            return entry

    def record_feedback(self, entry: dict[str, Any]) -> None:
        with self._lock:
            space = self.space()
            space["feedback"] = [*space.get("feedback", []), {**entry, "at": time.time()}][-MAX_FEEDBACK:]
            self._write("space.json", space)

    def reset_space(self) -> dict[str, Any]:
        with self._lock:
            (self.folder / "space.json").unlink(missing_ok=True)
            return self.space()

    # ----- chats -----
    def _chat_path(self, chat_id: str) -> Path:
        if not re.fullmatch(r"[a-z0-9-]{1,40}", chat_id):  # as schemas.GenieId
            raise ApiError(400, "invalid_request", "Not a chat id.")
        return self.chats_dir / f"{chat_id}.json"

    def chats(self, person: str = ANDREW.key) -> list[dict[str, Any]]:
        """A person's saved chats, newest first: its id, title and when it last changed. A chat file holds every row its
        answers showed, so one is read again only when it has changed."""
        with self._lock:
            listed = {}
            for path in self.chats_dir.glob("*.json"):
                changed = path.stat().st_mtime_ns
                kept = self._listed.get(path.name)
                if not kept or kept[0] != changed:
                    c = self._load(path)
                    if c is None:
                        continue
                    kept = (changed, {"id": c["id"], "title": c.get("title", ""), "updated": c.get("updated", 0),
                                      "person": owner(c),
                                      "turns": len(c.get("turns", []))})
                listed[path.name] = kept
            self._listed = listed
            return sorted(({k: v for k, v in entry.items() if k != "person"} for _, entry in listed.values()
                           if entry["person"] == person), key=lambda c: -c["updated"])

    @staticmethod
    def _load(path: Path) -> dict[str, Any] | None:
        """A chat file's contents, or None when it is missing or damaged."""
        try:
            return json.loads(path.read_text())
        except (OSError, ValueError):
            return None

    def load_chat(self, chat_id: str, person: str = ANDREW.key) -> dict[str, Any] | None:
        """This person's chat, or None: somebody else's is as if it were not there."""
        with self._lock:
            chat = self._load(self._chat_path(chat_id))
        return chat if chat and owner(chat) == person else None

    def save_chat(self, chat: dict[str, Any], busy: Collection[str] = ()) -> None:
        """Writes the chat and keeps only its person's newest MAX_CHATS, and any in `busy`, which are answering now."""
        with self._lock:
            self.chats_dir.mkdir(parents=True, exist_ok=True)
            write_atomic(self._chat_path(chat["id"]), json.dumps(chat, default=str), mode=0o644)
            for old in self.chats(owner(chat))[MAX_CHATS:]:
                if old["id"] not in busy:
                    self.delete_chat(old["id"])

    def delete_chat(self, chat_id: str) -> None:
        """Removes the chat, the files made in it and its workspace."""
        with self._lock:
            path = self._chat_path(chat_id)
            discard((self._load(path) or {}).get("workspace", ""))
            path.unlink(missing_ok=True)
            shutil.rmtree(self.files_dir / chat_id, ignore_errors=True)

    # ----- files made in a chat -----
    def save_file(self, chat_id: str, path: Path) -> dict[str, Any]:
        """Keeps a copy of a made file with the chat, since its workspace is cleared after a day. Returns its entry
        for the page. The same file made again is kept once."""
        content = sandbox_skills.read_output(path)
        if content is None:
            raise WorkshopError(f"{path.name} is not an ordinary file in outputs/, so it cannot be kept.")
        size = len(content)
        if size > MAX_FILE_BYTES:
            raise WorkshopError(f"{path.name} is {size / 1e6:.0f} MB. A file can be up to {MAX_FILE_BYTES / 1e6:.0f} MB.")
        file_id = sandbox_skills.file_id(path, content)
        folder = self.files_dir / self._chat_path(chat_id).stem / file_id
        write_atomic(folder / path.name, content, mode=0o644)  # whole, as another chat may be copying it
        return {"id": file_id, "name": path.name, "size_bytes": size}

    def file(self, chat_id: str, file_id: str) -> Path | None:
        """A made file on disk, or None when there is no such file."""
        if not re.fullmatch(r"sbx_[0-9a-f]{32}", file_id):
            return None
        folder = self.files_dir / self._chat_path(chat_id).stem / file_id
        return next((p for p in folder.glob("*") if p.is_file() and p.suffix != ".tmp"), None) if folder.is_dir() else None

    def remove_file(self, chat_id: str, file_id: str) -> None:
        shutil.rmtree(self.files_dir / self._chat_path(chat_id).stem / file_id, ignore_errors=True)
