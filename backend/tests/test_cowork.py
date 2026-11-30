"""Cowork: folders allowed and refused, the copy the agent works on, the changes and their review, writing back with
backups and undo, conflicts, and scheduled tasks. A fake assistant edits its copy as the real agent would; the folders
are in a throwaway home folder. No model, no sandbox, no cost."""
from __future__ import annotations

import dataclasses
import json
import os
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable

import pytest
from fastapi.testclient import TestClient

from backend.app.api import deps
from backend.app.core.errors import ApiError
from backend.app.main import create_app
from backend.app.services import cowork as C
from backend.app.settings import Settings
from backend.tests.test_assistant import Fake
from backend.tests.test_api import LAB


class Store:
    def __init__(self, root: Path):
        self.root = root

    def workspace(self, chat_id: str) -> Path:
        return self.root / chat_id / "workspace"


class FakeAssistant:
    """Creates chats and, for each task, runs `work(copy)` on the folder's copy, as the agent would."""

    def __init__(self, root: Path, work: Callable[[Path], None] = lambda copy: None):
        self.store, self.work, self.sent, self.n = Store(root), work, [], 0
        self.spend = type("Spend", (), {"over_budget": False})()

    def models(self) -> list[str]:
        return ["claude-haiku-5-5"]

    def create_chat(self) -> dict[str, Any]:
        self.n += 1
        return {"id": f"{self.n:032x}"}

    def info(self) -> dict[str, Any]:
        return {"run_budget_usd": 0.5}

    def send(self, chat_id, text, attachments, model, effort, budget, approve_plans):
        self.sent.append({"chat_id": chat_id, "text": text, "model": model, "budget": budget})

        def stream():
            yield json.dumps({"type": "run", "run_id": "r"}) + "\n"
            self.work(self.store.workspace(chat_id) / C.FOLDER)
            yield json.dumps({"type": "done", "text": "Done."}) + "\n"
        return stream()


@pytest.fixture
def home(tmp_path: Path) -> Path:
    h = tmp_path / "home"
    (h / "Documents" / "notes").mkdir(parents=True)
    (h / "Documents" / "notes" / "a.txt").write_text("one\ntwo\n")
    (h / "Documents" / "notes" / "photo.jpg").write_bytes(b"\xff\xd8\xff" + b"x" * 50)
    (h / "Documents" / "notes" / "old.md").write_text("remove me")
    (h / ".ssh").mkdir()
    (h / "Library").mkdir()
    (h / "lab").mkdir()
    return h


def service(tmp_path: Path, home: Path, work: Callable[[Path], None] = lambda copy: None) -> C.CoworkService:
    return C.CoworkService(FakeAssistant(tmp_path / "assistant", work), tmp_path / "cowork", home, [home / "lab"])


NOTES = "Documents/notes"
HAIKU = "claude-haiku-5-5"


def granted(svc: C.CoworkService, home: Path, access: str = "edit", always: bool = False) -> str:
    folder = str(home / NOTES)
    svc.grant(folder, access, always)
    return folder


def run_task(svc: C.CoworkService, chat_id: str, text: str = "Tidy up") -> list[dict]:
    return [json.loads(line) for line in svc.send(chat_id, text, "claude-haiku-5-5", "", 0.5)]


# ----- folders and permission -----
def test_only_ordinary_folders_inside_home_can_be_given(tmp_path, home):
    svc = service(tmp_path, home)
    assert svc.folder(str(home / NOTES)) == (home / NOTES).resolve()
    for path, status in ((home / "nope", 404), (home / NOTES / "a.txt", 400), (home, 403), (tmp_path, 403),
                         (home / ".ssh", 403), (home / "Library", 403), (home / "lab", 403)):
        with pytest.raises(ApiError) as err:
            svc.folder(str(path))
        assert err.value.status == status, path
    (home / "lab" / "inside").mkdir()
    with pytest.raises(ApiError):
        svc.folder(str(home / "lab" / "inside"))  # inside the lab's own folder


def test_browsing_lists_folders_from_home_down_without_hidden_or_sensitive_ones(tmp_path, home):
    svc = service(tmp_path, home)
    top = svc.browse(None)
    assert top["folders"] == ["Documents", "lab"] and top["parent"] is None and not top["can_choose"]
    assert svc.browse(str(home))["path"] == str(home.resolve())
    docs = svc.browse(str(home / "Documents"))
    assert docs["folders"] == ["notes"] and docs["parent"] == str((home).resolve()) and docs["can_choose"]


def test_permission_is_read_or_edit_once_or_always_and_can_be_taken_back(tmp_path, home):
    svc = service(tmp_path, home)
    with pytest.raises(ApiError):
        svc.grant(str(home / NOTES), "delete", False)
    folder = granted(svc, home, "read", always=False)
    with pytest.raises(ApiError) as err:
        svc.start(str(home / "Documents"))  # not granted
    assert err.value.kind == "needs_permission"
    session = svc.start(folder)
    assert session["access"] == "read" and session["folder"] == str((home / NOTES).resolve())
    with pytest.raises(ApiError):
        svc.start(folder)  # "once" was used up by that session
    granted(svc, home, "edit", always=True)
    svc.start(folder)
    svc.start(folder)  # "always" stays
    svc.revoke(folder)
    assert svc.permissions() == {}


# ----- the copy, the changes, writing back -----
def test_a_task_works_on_a_copy_and_its_changes_wait_for_review(tmp_path, home):
    def work(copy: Path) -> None:
        (copy / "a.txt").write_text("one\nTWO\nthree\n")
        (copy / "summary.md").write_text("# Summary\n")
        (copy / "old.md").unlink()
    svc = service(tmp_path, home, work)
    chat = svc.start(granted(svc, home))["chat_id"]
    events = run_task(svc, chat)
    assert [e["type"] for e in events] == ["run", "done", "cowork_changes"]
    sent = svc.assistant.sent[0]["text"]
    assert sent.startswith(C.PREAMBLE) and sent.endswith("Tidy up")
    changes = {c["path"]: c for c in events[-1]["changes"]}
    assert changes["a.txt"]["change"] == "edited" and "+TWO" in changes["a.txt"]["diff"]
    assert changes["summary.md"]["change"] == "added" and changes["old.md"]["change"] == "deleted"
    assert (home / NOTES / "a.txt").read_text() == "one\ntwo\n"  # the real folder is untouched until approved
    with pytest.raises(ApiError) as err:
        run_task(svc, chat)
    assert err.value.status == 409  # review first
    assert svc.waiting() == 1 and svc.info()["waiting"] == 1


def test_a_task_needs_words_and_a_new_session_has_nothing_to_review(tmp_path, home):
    svc = service(tmp_path, home)
    chat = svc.start(granted(svc, home))["chat_id"]
    assert svc.changes(chat) == []  # no task yet: no copy, no record
    with pytest.raises(ApiError) as err:
        svc.send(chat, "  ", "m", "", 0.5)
    assert err.value.status == 400


def test_applying_writes_back_with_a_backup_and_undo_restores_it(tmp_path, home):
    def work(copy: Path) -> None:
        (copy / "a.txt").write_text("changed\n")
        (copy / "new.txt").write_text("new\n")
        (copy / "old.md").unlink()
    svc = service(tmp_path, home, work)
    chat = svc.start(granted(svc, home))["chat_id"]
    run_task(svc, chat)
    result = svc.apply(chat, ["a.txt", "new.txt", "old.md"])
    assert result["applied"] == ["a.txt", "new.txt", "old.md"] and result["conflicts"] == []
    folder = home / NOTES
    assert (folder / "a.txt").read_text() == "changed\n" and (folder / "new.txt").exists()
    assert not (folder / "old.md").exists() and svc.waiting() == 0
    [backup] = svc.backups(chat)
    assert backup["id"] == result["backup"] and backup["created"] == ["new.txt"]
    assert svc.undo(chat, backup["id"])["restored"] == ["a.txt", "new.txt", "old.md"]
    assert (folder / "a.txt").read_text() == "one\ntwo\n" and (folder / "old.md").read_text() == "remove me"
    assert not (folder / "new.txt").exists() and svc.backups(chat) == []
    for bad in ("../x", "20261127T000000-zzzzzz"):
        with pytest.raises(ApiError):
            svc.undo(chat, bad)
    with pytest.raises(ApiError) as err:
        svc.undo(chat, "20261127T000000-abcdef")
    assert err.value.status == 404


def test_a_file_changed_by_the_person_meanwhile_is_a_conflict_and_left_alone(tmp_path, home):
    svc = service(tmp_path, home, lambda copy: (copy / "a.txt").write_text("agent\n"))
    chat = svc.start(granted(svc, home))["chat_id"]
    run_task(svc, chat)
    (home / NOTES / "a.txt").write_text("person\n")
    result = svc.apply(chat, ["a.txt"])
    assert result == {"applied": [], "conflicts": ["a.txt"], "backup": None}
    assert (home / NOTES / "a.txt").read_text() == "person\n"


def test_read_only_access_cannot_write_and_discard_drops_the_changes(tmp_path, home):
    svc = service(tmp_path, home, lambda copy: (copy / "a.txt").write_text("agent\n"))
    chat = svc.start(granted(svc, home, "read"))["chat_id"]
    run_task(svc, chat)
    with pytest.raises(ApiError) as err:
        svc.apply(chat, ["a.txt"])
    assert err.value.status == 403
    svc.discard(chat)
    assert svc.waiting() == 0
    assert run_task(svc, chat)[-1]["type"] == "cowork_changes"  # a new task may start
    with pytest.raises(ApiError) as err:
        svc.changes("0" * 32)
    assert err.value.status == 404


def test_the_copy_leaves_out_hidden_tool_and_large_files_and_refuses_a_huge_folder(tmp_path, home, monkeypatch):
    folder = home / NOTES
    (folder / ".git").mkdir()
    (folder / ".git" / "HEAD").write_text("x")
    (folder / "node_modules").mkdir()
    (folder / "node_modules" / "x.js").write_text("x")
    (folder / "big.bin").write_bytes(b"x" * 100)
    os.symlink(folder / "a.txt", folder / "link.txt")
    monkeypatch.setattr(C, "MAX_FILE_BYTES", 99)
    assert set(C.scan(folder)) == {"a.txt", "photo.jpg", "old.md"}
    monkeypatch.setattr(C, "MAX_FILES", 2)
    with pytest.raises(ApiError) as err:
        C.scan(folder)
    assert err.value.status == 413


def test_binary_edits_have_no_diff_and_large_text_says_so(tmp_path, home, monkeypatch):
    def work(copy: Path) -> None:
        (copy / "photo.jpg").write_bytes(b"\xff\xd8\xff" + b"y" * 50)
        (copy / "a.txt").write_text("x" * 300)
    svc = service(tmp_path, home, work)
    monkeypatch.setattr(C, "DIFF_BYTES", 100)
    chat = svc.start(granted(svc, home))["chat_id"]
    changes = {c["path"]: c for c in run_task(svc, chat)[-1]["changes"]}
    assert "diff" not in changes["photo.jpg"] and changes["a.txt"]["diff"] == "(too large to show)"


def test_no_changes_means_nothing_waits(tmp_path, home):
    svc = service(tmp_path, home)
    chat = svc.start(granted(svc, home))["chat_id"]
    assert run_task(svc, chat)[-1]["changes"] == [] and svc.waiting() == 0
    assert svc.sessions()[0]["chat_id"] == chat


# ----- scheduled tasks -----
def test_scheduled_tasks_run_when_due_and_their_changes_wait_for_review(tmp_path, home):
    svc = service(tmp_path, home, lambda copy: (copy / "report.md").write_text("weekly\n"))
    folder = granted(svc, home, always=True)
    for bad in (("monthly", "x"), ("daily", " ")):
        with pytest.raises(ApiError):
            svc.add_schedule(folder, bad[1], bad[0], "m")
    item = svc.add_schedule(folder, "Write the weekly report", "weekly", "claude-haiku-5-5")
    assert svc.run_due() == []  # not yet due
    later = datetime.now(timezone.utc) + timedelta(weeks=1, minutes=1)
    assert svc.run_due(later) == [item["id"]]
    [after] = svc.schedules()
    assert after["last_result"] == "changes waiting for review" and after["last_chat"]
    assert datetime.fromisoformat(after["next_run"]) > later
    assert svc.assistant.sent[-1]["budget"] == 0.5 and svc.waiting() == 1
    svc.delete_schedule(item["id"])
    assert svc.schedules() == []
    for bad, status in (("nope", 400), ("0" * 12, 404)):
        with pytest.raises(ApiError) as err:
            svc.delete_schedule(bad)
        assert err.value.status == status


def test_a_schedule_needs_always_and_a_failed_run_is_recorded_not_raised(tmp_path, home, monkeypatch):
    svc = service(tmp_path, home)
    folder = granted(svc, home, always=False)
    with pytest.raises(ApiError) as err:
        svc.add_schedule(folder, "x", "daily", HAIKU)
    assert err.value.status == 403
    folder = granted(svc, home, always=True)
    svc.add_schedule(folder, "Tidy", "hourly", HAIKU)
    svc.add_schedule(folder, "Tidy again", "hourly", HAIKU)
    svc._write("permissions.json", {})  # the permission went: the run is refused, and says so
    later = datetime.now(timezone.utc) + timedelta(hours=2)
    first, second = svc.run_due(later), None
    assert all(s["last_result"].startswith("did not run: Allow Cowork") for s in svc.schedules())
    granted(svc, home, always=True)
    monkeypatch.setattr(svc, "send", lambda *a: (_ for _ in ()).throw(RuntimeError("sandbox down")))
    svc.run_due(later + timedelta(hours=2))
    assert all("RuntimeError: sandbox down" in s["last_result"] for s in svc.schedules())
    assert len(first) == 2 and second is None
    svc.add_schedule(folder, "No changes", "daily", HAIKU)
    monkeypatch.undo()
    svc.run_due(later + timedelta(days=2))
    assert any(s["last_result"] == "no changes" for s in svc.schedules())


def test_the_scheduler_checks_while_the_backend_runs_and_stops_with_it(tmp_path, home, monkeypatch):
    svc = service(tmp_path, home)
    calls: list[int] = []
    monkeypatch.setattr(C, "CHECK_EVERY_S", 0.01)
    monkeypatch.setattr(svc, "run_due", lambda now=None: calls.append(1) or [])
    svc.start_scheduler()
    svc.start_scheduler()  # already running: one thread
    deadline = time.time() + 2
    while not calls and time.time() < deadline:
        time.sleep(0.01)
    svc.stop_scheduler()
    assert calls and not svc._thread.is_alive()
    svc_idle = service(tmp_path / "other", home)
    svc_idle.stop_scheduler()  # never started: nothing to stop


# ----- the routes and the wiring -----
def test_every_route_works_through_the_app(tmp_path, home):
    settings = Settings(port=8000, budget_usd=2.0, generated_dir=tmp_path / "generated", frontend_dist=tmp_path,
                        models_dir=tmp_path / "none")
    app = create_app(settings, client=Fake([]))
    svc = service(tmp_path, home, lambda copy: (copy / "a.txt").write_text("agent\n"))
    app.dependency_overrides[deps.cowork] = lambda: svc
    client = TestClient(app, base_url="http://localhost:8000")
    folder = str(home / NOTES)
    assert client.get("/api/cowork/info", headers=LAB).json()["waiting"] == 0
    assert client.get("/api/cowork/browse", headers=LAB, params={"path": str(home / "Documents")}).json()["folders"] == ["notes"]
    assert client.post("/api/cowork/permissions", headers=LAB, json={"folder": folder, "access": "edit",
                                                                    "always": True}).status_code == 200
    chat = client.post("/api/cowork/sessions", headers=LAB, json={"folder": folder}).json()["chat_id"]
    r = client.post(f"/api/cowork/sessions/{chat}/tasks", headers=LAB, json={"text": "Edit", "model": "claude-haiku-5-5"})
    assert json.loads(r.text.splitlines()[-1])["type"] == "cowork_changes"
    assert client.get(f"/api/cowork/sessions/{chat}/changes", headers=LAB).json()[0]["path"] == "a.txt"
    applied = client.post(f"/api/cowork/sessions/{chat}/apply", headers=LAB, json={"paths": ["a.txt"]}).json()
    backups = client.get(f"/api/cowork/sessions/{chat}/backups", headers=LAB).json()
    assert backups[0]["id"] == applied["backup"]
    assert client.post(f"/api/cowork/sessions/{chat}/backups/{applied['backup']}/undo", headers=LAB).json()["restored"]
    assert client.post(f"/api/cowork/sessions/{chat}/discard", headers=LAB).status_code == 204
    schedule = client.post("/api/cowork/schedules", headers=LAB, json={"folder": folder, "task": "x", "every": "daily",
                                                                      "model": "claude-haiku-5-5"}).json()
    assert client.delete(f"/api/cowork/schedules/{schedule['id']}", headers=LAB).status_code == 204
    assert client.post("/api/cowork/permissions/revoke", headers=LAB, json={"folder": folder}).status_code == 204


def test_the_container_builds_cowork_on_the_assistant_and_schedules_with_the_app(tmp_path):
    settings = Settings(port=8000, budget_usd=2.0, generated_dir=tmp_path / "generated", frontend_dist=tmp_path,
                        models_dir=tmp_path / "none")
    container = create_app(settings, client=Fake([])).state.container
    assert container.cowork.assistant is container.assistant
    assert deps.cowork(container) is container.cowork
    assert any("Cowork" in h.name for h in container.lifecycle())
    with pytest.raises(ApiError) as err:
        deps.cowork(dataclasses.replace(container, cowork=None))
    assert err.value.status == 503
    assert all("Cowork" not in h.name for h in dataclasses.replace(container, cowork=None).lifecycle())


def test_undo_removes_the_folders_a_change_created_once_they_are_empty(tmp_path, home):
    """Found live: undoing "move the receipts into receipts/" left an empty receipts folder behind."""
    def work(copy: Path) -> None:
        (copy / "receipts" / "2026").mkdir(parents=True)
        (copy / "a.txt").rename(copy / "receipts" / "2026" / "a.txt")
        (copy / "keep").mkdir()
        (copy / "keep" / "new.txt").write_text("x")
    svc = service(tmp_path, home, work)
    chat = svc.start(granted(svc, home))["chat_id"]
    run_task(svc, chat)
    folder = home / NOTES
    (folder / "keep").mkdir()
    (folder / "keep" / "mine.txt").write_text("the person's own file")
    applied = svc.apply(chat, [c["path"] for c in svc.changes(chat)])
    assert (folder / "receipts" / "2026" / "a.txt").exists()
    svc.undo(chat, applied["backup"])
    assert not (folder / "receipts").exists()  # both levels it made are gone
    assert (folder / "a.txt").exists() and (folder / "keep" / "mine.txt").exists()  # a folder still in use stays


# ----- found in review -----
def test_one_task_at_a_time_per_session_and_nothing_applied_while_it_runs(tmp_path, home):
    """Two tabs, or a double click: a second task would recopy the folder over the first one's work."""
    seen: list[str] = []

    def work(copy: Path) -> None:
        (copy / "a.txt").write_text("agent\n")
        for attempt in (lambda: svc.send(chat, "again", HAIKU, "", 0.5), lambda: svc.apply(chat, ["a.txt"]),
                        lambda: svc.discard(chat)):
            with pytest.raises(ApiError) as err:
                attempt()
            seen.append(err.value.kind)
    svc = service(tmp_path, home, work)
    chat = svc.start(granted(svc, home))["chat_id"]
    run_task(svc, chat)
    assert seen == ["running"] * 3
    assert (svc.assistant.store.workspace(chat) / C.FOLDER / "a.txt").read_text() == "agent\n"  # not recopied
    assert svc.apply(chat, ["a.txt"])["applied"] == ["a.txt"]  # free again once it finished


def test_a_task_that_fails_to_start_frees_the_session(tmp_path, home, monkeypatch):
    svc = service(tmp_path, home)
    chat = svc.start(granted(svc, home))["chat_id"]
    monkeypatch.setattr(C, "MAX_FILES", 1)
    with pytest.raises(ApiError) as err:
        run_task(svc, chat)
    assert err.value.status == 413
    monkeypatch.undo()
    assert run_task(svc, chat)[-1]["type"] == "cowork_changes"


def test_a_page_that_goes_part_way_still_leaves_the_changes_for_review(tmp_path, home):
    svc = service(tmp_path, home, lambda copy: (copy / "a.txt").write_text("agent\n"))
    chat = svc.start(granted(svc, home))["chat_id"]
    stream = svc.send(chat, "Edit", HAIKU, "", 0.5)
    next(stream)
    next(stream)  # the work is done; the page goes before the end
    stream.close()
    assert svc.waiting() == 1 and chat not in svc._running


def test_changes_too_large_to_compare_are_reported_in_the_stream(tmp_path, home, monkeypatch):
    def work(copy: Path) -> None:
        monkeypatch.setattr(C, "MAX_FILES", 1)  # the agent made more files than can be compared
    svc = service(tmp_path, home, work)
    chat = svc.start(granted(svc, home))["chat_id"]
    last = run_task(svc, chat)[-1]
    assert last["type"] == "cowork_changes" and last["changes"] == [] and "files" in last["error"]
    assert svc.waiting() == 0 and chat not in svc._running


def test_a_file_removed_from_the_folder_meanwhile_has_no_diff_and_no_error(tmp_path, home):
    svc = service(tmp_path, home, lambda copy: (copy / "a.txt").write_text("agent\n"))
    chat = svc.start(granted(svc, home))["chat_id"]
    run_task(svc, chat)
    (home / NOTES / "a.txt").unlink()
    [change] = svc.changes(chat)
    assert change["diff"] == "(changed or removed meanwhile)"


def test_a_linked_folder_inside_the_folder_is_not_followed(tmp_path, home):
    """A link to ~/.ssh inside the chosen folder would otherwise copy the keys to the agent."""
    (home / ".ssh" / "id_rsa").write_text("secret")
    (home / NOTES / "keys").symlink_to(home / ".ssh", target_is_directory=True)
    (home / NOTES / "key.txt").symlink_to(home / ".ssh" / "id_rsa")
    files = C.scan(home / NOTES)
    assert not any("keys" in rel or rel == "key.txt" for rel in files) and "a.txt" in files


def test_scheduled_tasks_keep_to_the_spending_cap_and_a_known_model(tmp_path, home):
    svc = service(tmp_path, home)
    folder = granted(svc, home, always=True)
    with pytest.raises(ApiError) as err:
        svc.add_schedule(folder, "Tidy", "daily", "gpt-unknown")
    assert err.value.status == 400
    svc.add_schedule(folder, "Tidy", "daily", HAIKU)
    svc.assistant.spend.over_budget = True
    svc.run_due(datetime.now(timezone.utc) + timedelta(days=2))
    [item] = svc.schedules()
    assert item["last_result"] == "did not run: the spending cap is reached" and svc.assistant.sent == []


def test_a_task_too_long_for_the_assistant_is_refused_before_the_copy(tmp_path, home):
    svc = service(tmp_path, home)
    chat = svc.start(granted(svc, home))["chat_id"]
    with pytest.raises(ApiError) as err:
        run_task(svc, chat, "x" * C.MAX_TEXT)
    assert err.value.status == 400 and not (svc.assistant.store.workspace(chat) / C.FOLDER).exists()


def test_an_apply_that_fails_part_way_can_still_be_undone(tmp_path, home, monkeypatch):
    def work(copy: Path) -> None:
        (copy / "a.txt").write_text("agent\n")
        (copy / "b.txt").write_text("new\n")
    svc = service(tmp_path, home, work)
    chat = svc.start(granted(svc, home))["chat_id"]
    run_task(svc, chat)
    real_copy, calls = C.shutil.copy2, []

    def failing(src, dst):
        calls.append(dst)
        if Path(dst).name == "b.txt":
            raise OSError("disk full")
        return real_copy(src, dst)
    monkeypatch.setattr(C.shutil, "copy2", failing)
    with pytest.raises(OSError):
        svc.apply(chat, ["a.txt", "b.txt"])
    monkeypatch.undo()
    [backup] = svc.backups(chat)
    assert backup["applied"] == ["a.txt"] and (home / NOTES / "a.txt").read_text() == "agent\n"
    assert svc.undo(chat, backup["id"])["restored"] == ["a.txt"]
    assert (home / NOTES / "a.txt").read_text() == "one\ntwo\n"


def test_undo_keeps_a_file_the_person_changed_after_the_apply(tmp_path, home):
    svc = service(tmp_path, home, lambda copy: (copy / "a.txt").write_text("agent\n"))
    chat = svc.start(granted(svc, home))["chat_id"]
    run_task(svc, chat)
    backup = svc.apply(chat, ["a.txt"])["backup"]
    (home / NOTES / "a.txt").write_text("the person's later edit\n")
    assert svc.undo(chat, backup) == {"restored": [], "conflicts": ["a.txt"]}
    assert (home / NOTES / "a.txt").read_text() == "the person's later edit\n"


def test_a_once_only_permission_is_kept_when_the_session_cannot_be_made(tmp_path, home, monkeypatch):
    svc = service(tmp_path, home)
    folder = granted(svc, home, always=False)
    monkeypatch.setattr(svc.assistant, "create_chat", lambda: (_ for _ in ()).throw(OSError("disk full")))
    with pytest.raises(OSError):
        svc.start(folder)
    assert str((home / NOTES).resolve()) in svc.permissions()


def test_taking_permission_back_stops_its_sessions_writing_and_removes_its_schedules(tmp_path, home):
    svc = service(tmp_path, home, lambda copy: (copy / "a.txt").write_text("agent\n"))
    folder = granted(svc, home, always=True)
    chat = svc.start(folder)["chat_id"]
    svc.add_schedule(folder, "Tidy", "daily", HAIKU)
    run_task(svc, chat)
    svc.revoke(str(home / "Documents" / ".." / NOTES))  # the same folder, written another way
    with pytest.raises(ApiError) as err:
        svc.apply(chat, ["a.txt"])
    assert err.value.kind == "read_only" and svc.schedules() == [] and svc.permissions() == {}
