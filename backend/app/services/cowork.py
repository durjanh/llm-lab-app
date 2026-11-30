"""Cowork: an agent that works on a folder on this machine, as Anthropic's Cowork (and OpenAI's ChatGPT Work) do,
built on the assistant's engine: its plan, its tools, its skills for documents, decks and spreadsheets, its sub-agents
and its sandbox.

The person grants access to one folder, to read it or to edit it, once or always. For each task the folder is copied
into the chat's sandbox workspace and its files' hashes are recorded; the agent works on that copy, never on the
folder itself, so its commands stay confined (no command runs next to the backend's keys). When the task ends, the
copy is compared with the record and the changes (added, edited, deleted) wait for the person. Only what they approve
is written back, each file the change replaces or deletes is backed up first, and a backup can be restored. A file
the person changed meanwhile is a conflict, never overwritten. A task can also run on a schedule; its changes wait for
review in the same way, never written on their own.

Layout, under generated/cowork/:
  permissions.json     the folders granted, with read or edit, and whether always
  sessions.json        each Cowork chat's folder, access and the changes waiting
  snapshots/<chat>.json the hashes of the folder as the agent was given it
  backups/<chat>/<id>/ the files an applied change replaced or deleted
  schedules.json       the scheduled tasks, when each last ran and runs next
"""
from __future__ import annotations

import difflib
import hashlib
import json
import logging
import os
import re
import shutil
import threading
import uuid
from collections.abc import Iterator
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from ..core.errors import ApiError
from ..core.files import write_atomic
from .assistant import MAX_TEXT

log = logging.getLogger("backend.cowork")

FOLDER = "folder"  # where the folder's copy sits in the chat's workspace
MAX_FILES = 500
MAX_TOTAL_BYTES = 50 * 2**20  # the copy travels to the sandbox with each command
MAX_FILE_BYTES = 20 * 2**20
SKIP = {".git", "node_modules", ".venv", "venv", "__pycache__", ".DS_Store", ".idea", ".vscode"}
# Never offered: credentials, settings and the system's own folders.
SENSITIVE = {".ssh", ".aws", ".gnupg", ".config", ".kube", ".docker", ".azure", "Library", "Applications", "System"}
TEXT = {".txt", ".md", ".csv", ".json", ".html", ".css", ".js", ".ts", ".py", ".yml", ".yaml", ".xml", ".tsv", ".log",
        ".ini", ".toml", ".sql", ".rtf"}
DIFF_BYTES = 200_000
EVERY = {"hourly": timedelta(hours=1), "daily": timedelta(days=1), "weekly": timedelta(weeks=1)}
CHECK_EVERY_S = 60.0
SCHEDULE_ID = re.compile(r"^[0-9a-f]{12}$")
BACKUP_ID = re.compile(r"^[0-9]{8}T[0-9]{6}-[0-9a-f]{6}$")

PREAMBLE = """You are working on the person's own folder, in Cowork. A copy of it is in your workspace at folder/: read
it there, and make every change there, in place: edit files, create new ones, move or rename them, delete them only
when the task asks. Keep their names and layout unless the task is to change them. Put a new document, deck or
spreadsheet in folder/ where it belongs. Nothing reaches the real folder until the person reviews your changes, so
finish the task, then say in a few lines what you changed and why.

The task:
"""


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _hash(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def scan(root: Path) -> dict[str, str]:
    """Every file under `root` that Cowork works on, by its relative path, with its hash. Hidden folders, tool folders
    and links are left out; a folder too large to copy to the sandbox is refused."""
    files: dict[str, str] = {}
    total = 0
    found = []
    # os.walk with followlinks=False never enters a linked folder; a linked file is skipped below. A link inside the
    # folder could otherwise reach anything (~/.ssh, the lab's .env) and copy it to the agent.
    for here, dirs, names in os.walk(root, followlinks=False):
        dirs[:] = sorted(d for d in dirs if d not in SKIP and not d.startswith(".")
                         and not os.path.islink(os.path.join(here, d)))
        found += [Path(here) / n for n in names]
    for path in sorted(found):
        rel = path.relative_to(root)
        if rel.name in SKIP or rel.name.startswith(".") or path.is_symlink() or not path.is_file():
            continue
        size = path.stat().st_size
        if size > MAX_FILE_BYTES:
            continue  # too large to be worth sending: the agent works around it
        total += size
        if len(files) >= MAX_FILES or total > MAX_TOTAL_BYTES:
            raise ApiError(413, "too_large", f"The folder is too large for Cowork: at most {MAX_FILES} files and "
                                             f"{MAX_TOTAL_BYTES // 2**20} MB. Choose a smaller folder.")
        files[rel.as_posix()] = _hash(path)
    return files


class CoworkService:
    def __init__(self, assistant: Any, folder: Path, home: Path, protected: list[Path] | None = None):
        self.assistant, self.root, self.home = assistant, folder, home.resolve()
        self.protected = [p.resolve() for p in (protected or [])]  # the lab itself: its .env holds the keys
        self._lock = threading.RLock()
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self._running: set[str] = set()  # sessions with a task under way: one at a time, nothing applied meanwhile

    # ----- small JSON files -----
    def _read(self, name: str, default: Any) -> Any:
        try:
            return json.loads((self.root / name).read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return default

    def _write(self, name: str, data: Any) -> None:
        write_atomic(self.root / name, json.dumps(data, indent=1))

    # ----- folders and permission -----
    def folder(self, raw: str) -> Path:
        """A folder Cowork may be given: in the home folder, not the home folder itself, not hidden or sensitive, not
        the lab's own folder (whose .env holds its keys)."""
        try:
            path = Path(raw).expanduser().resolve(strict=True)
        except (OSError, RuntimeError):
            raise ApiError(404, "not_found", "No such folder.") from None
        if not path.is_dir():
            raise ApiError(400, "invalid_request", "That is a file, not a folder.")
        if path == self.home or self.home not in path.parents:
            raise ApiError(403, "not_allowed", "Choose a folder inside your home folder, not the home folder itself.")
        rel = path.relative_to(self.home).parts
        if any(p.startswith(".") or p in SENSITIVE for p in rel):
            raise ApiError(403, "not_allowed", "That folder holds settings or credentials: Cowork does not open it.")
        if any(path == p or p in path.parents or path in p.parents for p in self.protected):
            raise ApiError(403, "not_allowed", "The lab's own folder holds its keys: Cowork does not open it.")
        return path

    def browse(self, raw: str | None) -> dict[str, Any]:
        """The folders inside one, for choosing: from the home folder down."""
        at_home = not raw or Path(raw).expanduser().resolve() == self.home
        here = self.home if at_home else self.folder(raw)
        folders = sorted(p.name for p in here.iterdir()
                         if p.is_dir() and not p.is_symlink() and not p.name.startswith(".") and p.name not in SENSITIVE)
        return {"path": str(here), "parent": str(here.parent) if here != self.home else None, "folders": folders,
                "can_choose": here != self.home}

    def permissions(self) -> dict[str, Any]:
        return self._read("permissions.json", {})

    def grant(self, raw: str, access: str, always: bool) -> dict[str, Any]:
        if access not in ("read", "edit"):
            raise ApiError(400, "invalid_request", "access is read or edit.")
        path = str(self.folder(raw))
        with self._lock:
            granted = self.permissions()
            granted[path] = {"access": access, "always": bool(always), "granted_at": _now().isoformat()}
            self._write("permissions.json", granted)
        return granted[path]

    def revoke(self, raw: str) -> None:
        """Takes a folder's permission back, and with it what the permission allowed: its sessions can no longer
        write to it, and its scheduled tasks are removed."""
        path = str(Path(raw).expanduser().resolve())
        with self._lock:
            granted = self.permissions()
            granted.pop(path, None)
            self._write("permissions.json", granted)
            sessions = self._sessions()
            for session in sessions.values():
                if session["folder"] == path:
                    session["access"] = "read"
            self._write("sessions.json", sessions)
            self._write("schedules.json", [s for s in self.schedules() if s["folder"] != path])

    # ----- sessions: a folder bound to an assistant chat -----
    def _sessions(self) -> dict[str, Any]:
        return self._read("sessions.json", {})

    def _session(self, chat_id: str) -> dict[str, Any]:
        session = self._sessions().get(chat_id)
        if session is None:
            raise ApiError(404, "not_found", "No Cowork session with that id.")
        return session

    def _save_session(self, chat_id: str, session: dict[str, Any]) -> None:
        with self._lock:
            sessions = self._sessions()
            sessions[chat_id] = session
            self._write("sessions.json", sessions)

    def sessions(self) -> list[dict[str, Any]]:
        return [{"chat_id": k, **v} for k, v in sorted(self._sessions().items(), key=lambda kv: kv[1]["created"],
                                                         reverse=True)]

    def start(self, raw: str) -> dict[str, Any]:
        """A Cowork session on a granted folder. Access granted once lasts for this one session."""
        path = str(self.folder(raw))
        grant = self.permissions().get(path)
        if grant is None:
            raise ApiError(403, "needs_permission", "Allow Cowork to use this folder first.")
        chat = self.assistant.create_chat()
        session = {"folder": path, "access": grant["access"], "created": _now().isoformat(), "pending": False,
                   "title": Path(path).name}
        self._save_session(chat["id"], session)
        if not grant["always"]:  # used up by this session, once it exists
            with self._lock:
                granted = self.permissions()
                granted.pop(path, None)
                self._write("permissions.json", granted)
        return {"chat_id": chat["id"], **session}

    def _copy_in(self, chat_id: str, folder: Path) -> dict[str, str]:
        """The folder's files into the workspace copy, replacing the last copy; their hashes, as given."""
        files = scan(folder)
        copy = self.assistant.store.workspace(chat_id) / FOLDER
        if copy.exists():
            shutil.rmtree(copy)
        for rel in files:
            target = copy / rel
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(folder / rel, target)
        copy.mkdir(parents=True, exist_ok=True)
        write_atomic(self.root / "snapshots" / f"{chat_id}.json", json.dumps(files))
        return files

    def send(self, chat_id: str, text: str, model: str, effort: str, budget: float) -> Iterator[str]:
        """One task on the folder, streamed as the assistant streams it, then the changes waiting for review."""
        session = self._session(chat_id)
        if session["pending"]:
            raise ApiError(409, "review_first", "The last task's changes are waiting: apply or discard them first.")
        text = (text or "").strip()
        if not text:
            raise ApiError(400, "invalid_request", "Say what to do.")
        if len(PREAMBLE) + len(text) > MAX_TEXT:
            raise ApiError(400, "invalid_request", f"A task can be at most {MAX_TEXT - len(PREAMBLE):,} characters.")
        self._claim(chat_id)
        try:
            self._copy_in(chat_id, Path(session["folder"]))
            stream = self.assistant.send(chat_id, PREAMBLE + text, [], model, effort, budget, False)
        except BaseException:
            self._release(chat_id)
            raise
        return self._then_changes(chat_id, stream)

    def _claim(self, chat_id: str) -> None:
        with self._lock:
            if chat_id in self._running:
                raise ApiError(409, "running", "A task is already running in this session. Wait for it, or stop it.")
            self._running.add(chat_id)

    def _release(self, chat_id: str) -> None:
        with self._lock:
            self._running.discard(chat_id)

    def _idle(self, chat_id: str) -> None:
        if chat_id in self._running:
            raise ApiError(409, "running", "A task is running in this session: its changes are not ready yet.")

    def _then_changes(self, chat_id: str, stream: Iterator[str]) -> Iterator[str]:
        """The task's stream, then its changes. The review state is saved even when the page goes part-way (the run
        then stops), so the work the agent did still waits for review."""
        finished = False
        try:
            yield from stream
            finished = True
        finally:
            try:
                changes, problem = self.changes(chat_id), None
            except ApiError as exc:  # the agent made the copy too large to compare, say
                changes, problem = [], exc.message
            session = self._session(chat_id)
            session["pending"] = bool(changes)
            self._save_session(chat_id, session)
            self._release(chat_id)
        if finished:
            yield json.dumps({"type": "cowork_changes", "changes": changes,
                              **({"error": problem} if problem else {})}) + "\n"

    # ----- the changes, and writing them back -----
    def _snapshot(self, chat_id: str) -> dict[str, str]:
        try:
            return json.loads((self.root / "snapshots" / f"{chat_id}.json").read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {}

    def changes(self, chat_id: str) -> list[dict[str, Any]]:
        """What the agent changed in its copy, against the folder as it was given: added, edited and deleted files,
        with a line-by-line diff for text files."""
        self._session(chat_id)
        copy = self.assistant.store.workspace(chat_id) / FOLDER
        before = self._snapshot(chat_id)
        after = scan(copy) if copy.exists() else {}
        out = []
        for rel in sorted(set(before) | set(after)):
            if before.get(rel) == after.get(rel):
                continue
            kind = "added" if rel not in before else "deleted" if rel not in after else "edited"
            item: dict[str, Any] = {"path": rel, "change": kind}
            if kind != "deleted":
                item["size"] = (copy / rel).stat().st_size
            if kind == "edited" and Path(rel).suffix.lower() in TEXT:
                real = Path(self._session(chat_id)["folder"]) / rel
                item["diff"] = self._diff(real, copy / rel, rel) if real.is_file() else "(changed or removed meanwhile)"
            out.append(item)
        return out

    @staticmethod
    def _diff(old: Path, new: Path, rel: str) -> str:
        if old.stat().st_size > DIFF_BYTES or new.stat().st_size > DIFF_BYTES:
            return "(too large to show)"
        a = old.read_text(encoding="utf-8", errors="replace").splitlines()
        b = new.read_text(encoding="utf-8", errors="replace").splitlines()
        return "\n".join(difflib.unified_diff(a, b, f"before/{rel}", f"after/{rel}", lineterm="", n=2))

    def apply(self, chat_id: str, paths: list[str]) -> dict[str, Any]:
        """Writes the chosen changes to the real folder. Each file replaced or deleted is backed up first; a file the
        person changed since the task began is a conflict and left alone. The other changes are discarded."""
        session = self._session(chat_id)
        self._idle(chat_id)
        if session["access"] != "edit":
            raise ApiError(403, "read_only", "Cowork was given this folder to read only: allow edits to apply changes.")
        folder = Path(session["folder"])
        copy = self.assistant.store.workspace(chat_id) / FOLDER
        before = self._snapshot(chat_id)
        wanted = {c["path"]: c for c in self.changes(chat_id) if c["path"] in set(paths)}
        backup_id = f"{_now().strftime('%Y%m%dT%H%M%S')}-{uuid.uuid4().hex[:6]}"
        backup = self.root / "backups" / chat_id / backup_id
        applied, conflicts, written = [], [], {}
        manifest = {"applied": applied, "created": [], "written": written, "at": _now().isoformat()}
        try:
            for rel, change in sorted(wanted.items()):
                real = folder / rel
                now = _hash(real) if real.is_file() else None
                if now != before.get(rel):
                    conflicts.append(rel)  # changed by the person since the task began
                    continue
                if real.is_file():
                    (backup / rel).parent.mkdir(parents=True, exist_ok=True)
                    shutil.copy2(real, backup / rel)
                if change["change"] == "deleted":
                    real.unlink()
                    written[rel] = None
                else:
                    real.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copy2(copy / rel, real)
                    written[rel] = _hash(real)
                    if change["change"] == "added":
                        manifest["created"].append(rel)
                applied.append(rel)
        finally:  # a failure part-way still leaves a record of what was written, so it can be undone
            if applied:
                backup.mkdir(parents=True, exist_ok=True)
                write_atomic(backup.parent / f"{backup_id}.json", json.dumps(manifest))
        session["pending"] = False
        self._save_session(chat_id, session)
        return {"applied": applied, "conflicts": conflicts, "backup": backup_id if applied else None}

    def discard(self, chat_id: str) -> None:
        session = self._session(chat_id)
        self._idle(chat_id)
        session["pending"] = False
        self._save_session(chat_id, session)

    def backups(self, chat_id: str) -> list[dict[str, Any]]:
        self._session(chat_id)
        root = self.root / "backups" / chat_id
        out = []
        for manifest in sorted(root.glob("*.json"), reverse=True):
            data = json.loads(manifest.read_text(encoding="utf-8"))
            out.append({"id": manifest.stem, **data})
        return out

    def undo(self, chat_id: str, backup_id: str) -> dict[str, Any]:
        """Puts the folder back as it was before an applied change: replaced and deleted files restored from the
        backup, files the change created removed."""
        session = self._session(chat_id)
        if not BACKUP_ID.match(backup_id or ""):
            raise ApiError(400, "invalid_request", "Not a backup id.")
        manifest_path = self.root / "backups" / chat_id / f"{backup_id}.json"
        if not manifest_path.is_file():
            raise ApiError(404, "not_found", "No such backup.")
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        folder, backup = Path(session["folder"]), manifest_path.with_suffix("")
        written = manifest.get("written", {})
        restored, conflicts = [], []
        for rel in manifest["applied"]:
            real = folder / rel
            if (_hash(real) if real.is_file() else None) != written.get(rel):
                conflicts.append(rel)  # changed by the person since it was applied: theirs is kept
                continue
            if rel in manifest["created"]:
                real.unlink(missing_ok=True)
                self._prune(folder, real.parent)  # a folder the change made, now empty, goes too
            else:
                real.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(backup / rel, real)
            restored.append(rel)
        manifest_path.unlink()
        shutil.rmtree(backup, ignore_errors=True)
        return {"restored": restored, "conflicts": conflicts}

    @staticmethod
    def _prune(folder: Path, here: Path) -> None:
        """Removes `here` and its parents up to (not including) `folder` while they are empty."""
        while here != folder and folder in here.parents and here.is_dir() and not any(here.iterdir()):
            here.rmdir()
            here = here.parent

    # ----- scheduled tasks -----
    def schedules(self) -> list[dict[str, Any]]:
        return self._read("schedules.json", [])

    def add_schedule(self, raw: str, task: str, every: str, model: str) -> dict[str, Any]:
        """A task that runs on its own, hourly, daily or weekly, on a folder granted always. Its changes wait for
        review like any other."""
        path = str(self.folder(raw))
        if every not in EVERY:
            raise ApiError(400, "invalid_request", f"every is one of: {', '.join(EVERY)}.")
        if not (task or "").strip():
            raise ApiError(400, "invalid_request", "Say what to do.")
        if model not in self.assistant.models():
            raise ApiError(400, "invalid_request", f"model must be one of: {', '.join(self.assistant.models())}")
        if not self.permissions().get(path, {}).get("always"):
            raise ApiError(403, "needs_permission", "A scheduled task needs the folder allowed always.")
        item = {"id": uuid.uuid4().hex[:12], "folder": path, "task": task.strip()[:2000], "every": every,
                "model": model, "next_run": (_now() + EVERY[every]).isoformat(), "last_run": None, "last_chat": None,
                "last_result": None}
        with self._lock:
            self._write("schedules.json", [*self.schedules(), item])
        return item

    def delete_schedule(self, schedule_id: str) -> None:
        if not SCHEDULE_ID.match(schedule_id or ""):
            raise ApiError(400, "invalid_request", "Not a schedule id.")
        with self._lock:
            kept = [s for s in self.schedules() if s["id"] != schedule_id]
            if len(kept) == len(self.schedules()):
                raise ApiError(404, "not_found", "No such scheduled task.")
            self._write("schedules.json", kept)

    def run_due(self, now: datetime | None = None) -> list[str]:
        """Runs every scheduled task whose time has come, each in a new session, to the end. Returns their ids."""
        now = now or _now()
        ran = []
        for item in self.schedules():
            if datetime.fromisoformat(item["next_run"]) > now:
                continue
            result: str
            chat_id = None
            try:
                if self.assistant.spend.over_budget:  # what require_budget checks for a task started on the page
                    raise ApiError(429, "budget_exceeded", "the spending cap is reached")
                chat_id = self.start(item["folder"])["chat_id"]
                budget = float(self.assistant.info().get("run_budget_usd") or 1.0)
                for _ in self.send(chat_id, item["task"], item["model"], "", budget):
                    pass
                result = "changes waiting for review" if self._session(chat_id)["pending"] else "no changes"
            except ApiError as exc:
                result = f"did not run: {exc.message}"
            except Exception as exc:  # noqa: BLE001  (one task's failure must not stop the others)
                log.exception("Cowork: a scheduled task failed.")
                result = f"did not run: {type(exc).__name__}: {exc}"
            with self._lock:
                items = self.schedules()
                for s in items:
                    if s["id"] == item["id"]:
                        s.update(last_run=now.isoformat(), last_chat=chat_id, last_result=result,
                                 next_run=(now + EVERY[s["every"]]).isoformat())
                self._write("schedules.json", items)
            ran.append(item["id"])
        return ran

    def start_scheduler(self) -> None:
        """Checks for due tasks every minute while the backend runs."""
        if self._thread and self._thread.is_alive():
            return
        self._stop.clear()

        def loop() -> None:
            while not self._stop.wait(CHECK_EVERY_S):
                self.run_due()
        self._thread = threading.Thread(target=loop, name="cowork-schedules", daemon=True)
        self._thread.start()

    def stop_scheduler(self) -> None:
        self._stop.set()
        if self._thread:
            self._thread.join(5)

    def waiting(self) -> int:
        """Sessions whose changes wait for review: the page shows the count."""
        return sum(1 for s in self._sessions().values() if s["pending"])

    def info(self) -> dict[str, Any]:
        return {"home": str(self.home), "limits": {"files": MAX_FILES, "megabytes": MAX_TOTAL_BYTES // 2**20},
                "every": list(EVERY), "waiting": self.waiting(), "permissions": self.permissions(),
                "sessions": self.sessions(), "schedules": self.schedules()}
