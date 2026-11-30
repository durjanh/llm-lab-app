"""Cowork: a folder on this machine, a task, the agent's changes reviewed, then written back with backups; and tasks
that run on a schedule. Every route needs the lab page; a task calls a model, so it also needs the budget."""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, Query
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from ..services.cowork import CoworkService
from .deps import cowork, require_budget, require_lab_page

router = APIRouter(dependencies=[Depends(require_lab_page)])


class Grant(BaseModel):
    folder: str = Field(min_length=1, max_length=1000)
    access: str = Field(pattern="^(read|edit)$")
    always: bool = False


class Folder(BaseModel):
    folder: str = Field(min_length=1, max_length=1000)


class Task(BaseModel):
    text: str = Field(min_length=1, max_length=20_000)
    model: str = Field(min_length=1, max_length=80)
    effort: str = Field(default="", max_length=10)
    run_budget_usd: float = 1.0


class Apply(BaseModel):
    paths: list[str] = Field(max_length=500)


class Schedule(BaseModel):
    folder: str = Field(min_length=1, max_length=1000)
    task: str = Field(min_length=1, max_length=2000)
    every: str = Field(pattern="^(hourly|daily|weekly)$")
    model: str = Field(min_length=1, max_length=80)


@router.get("/cowork/info")
def info(service: CoworkService = Depends(cowork)) -> dict[str, Any]:
    """Folders allowed, sessions, scheduled tasks and how many changes wait for review."""
    return service.info()


@router.get("/cowork/browse")
def browse(path: str | None = Query(default=None, max_length=1000),
           service: CoworkService = Depends(cowork)) -> dict[str, Any]:
    return service.browse(path)


@router.post("/cowork/permissions")
def grant(body: Grant, service: CoworkService = Depends(cowork)) -> dict[str, Any]:
    return service.grant(body.folder, body.access, body.always)


@router.post("/cowork/permissions/revoke", status_code=204)
def revoke(body: Folder, service: CoworkService = Depends(cowork)) -> None:
    service.revoke(body.folder)


@router.post("/cowork/sessions")
def start(body: Folder, service: CoworkService = Depends(cowork)) -> dict[str, Any]:
    return service.start(body.folder)


@router.post("/cowork/sessions/{chat_id}/tasks", dependencies=[Depends(require_budget)])
def task(chat_id: str, body: Task, service: CoworkService = Depends(cowork)) -> StreamingResponse:
    """The task on a copy of the folder, streamed; the last line lists the changes waiting for review."""
    return StreamingResponse(service.send(chat_id, body.text, body.model, body.effort, body.run_budget_usd),
                             media_type="application/x-ndjson", headers={"Cache-Control": "no-store"})


@router.get("/cowork/sessions/{chat_id}/changes")
def changes(chat_id: str, service: CoworkService = Depends(cowork)) -> list[dict[str, Any]]:
    return service.changes(chat_id)


@router.post("/cowork/sessions/{chat_id}/apply")
def apply(chat_id: str, body: Apply, service: CoworkService = Depends(cowork)) -> dict[str, Any]:
    """Writes the chosen changes to the folder, each replaced or deleted file backed up first."""
    return service.apply(chat_id, body.paths)


@router.post("/cowork/sessions/{chat_id}/discard", status_code=204)
def discard(chat_id: str, service: CoworkService = Depends(cowork)) -> None:
    service.discard(chat_id)


@router.get("/cowork/sessions/{chat_id}/backups")
def backups(chat_id: str, service: CoworkService = Depends(cowork)) -> list[dict[str, Any]]:
    return service.backups(chat_id)


@router.post("/cowork/sessions/{chat_id}/backups/{backup_id}/undo")
def undo(chat_id: str, backup_id: str, service: CoworkService = Depends(cowork)) -> dict[str, Any]:
    return service.undo(chat_id, backup_id)


@router.post("/cowork/schedules")
def add_schedule(body: Schedule, service: CoworkService = Depends(cowork)) -> dict[str, Any]:
    return service.add_schedule(body.folder, body.task, body.every, body.model)


@router.delete("/cowork/schedules/{schedule_id}", status_code=204)
def delete_schedule(schedule_id: str, service: CoworkService = Depends(cowork)) -> None:
    service.delete_schedule(schedule_id)
