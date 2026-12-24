"""Genie: talk to your data. Every route works on one space, named by the `space` query parameter (the shop when it is
left out). Questions, widget drafts and benchmark runs call the model and are streamed; the space, the dashboard,
typed SQL and feedback cost nothing."""
from __future__ import annotations

import mimetypes
from typing import Any

from fastapi import APIRouter, Depends, Query
from fastapi.responses import FileResponse, StreamingResponse

from ..schemas import (GenieAsk, GenieBenchmark, GenieBriefing, GenieDraft, GenieFeedback, GenieId, GenieInstruction,
                       GenieSpaceEdit, GenieSql, GenieTrusted, GenieWidget, ModelChoice)
from ..services.genie import GenieService
from .deps import genie, require_budget, require_lab_page
from .streaming import ndjson

router = APIRouter(dependencies=[Depends(require_lab_page)])
media = APIRouter()  # <img> tags and download links cannot send the lab header; these files are already made
PICTURES = ("image/png", "image/jpeg", "image/gif", "image/webp", "image/svg+xml")  # shown; the rest download
SpaceKey = Query("shop", pattern=r"^[a-z]{1,20}$", description="the space: shop or northwind")
# The lab has no sign-in, so the page says who is using it. A real system takes this from the sign-in, never the request.
Who = Query("andrew", pattern=r"^[a-z]{1,20}$", description="the person: whose rows, chats and dashboard")
Shared = Query(False, description="the shared dashboard, rather than the person's own")


@router.get("/genie/space")
def space(service: GenieService = Depends(genie), space: str = SpaceKey, person: str = Who) -> dict[str, Any]:
    """The space (tables, instructions, samples, trusted queries, benchmarks), whether it is set up, and the chats."""
    return service.space(space, person)


@router.put("/genie/space")
def save_space(body: GenieSpaceEdit, service: GenieService = Depends(genie), space: str = SpaceKey,
               person: str = Who) -> dict[str, Any]:
    return service.save_space(body.model_dump(exclude_none=True), space, person)


@router.post("/genie/space/reset")
def reset_space(service: GenieService = Depends(genie), space: str = SpaceKey, person: str = Who) -> dict[str, Any]:
    return service.reset_space(space, person)


@router.post("/genie/space/instructions")
def add_instruction(body: GenieInstruction, service: GenieService = Depends(genie), space: str = SpaceKey,
                    person: str = Who) -> dict[str, Any]:
    return service.add_to_space("instructions", {"text": body.text}, space, person)


@router.post("/genie/space/trusted")
def add_trusted(body: GenieTrusted, service: GenieService = Depends(genie), space: str = SpaceKey,
                person: str = Who) -> dict[str, Any]:
    return service.add_to_space("trusted", body.model_dump(exclude={"id"}), space, person)


@router.post("/genie/space/benchmarks")
def add_benchmark(body: GenieBenchmark, service: GenieService = Depends(genie), space: str = SpaceKey,
                  person: str = Who) -> dict[str, Any]:
    return service.add_to_space("benchmarks", body.model_dump(exclude={"id"}), space, person)


@router.get("/genie/prompt")
def prompt(service: GenieService = Depends(genie), space: str = SpaceKey, person: str = Who) -> dict[str, Any]:
    """The whole system prompt this person's next question is asked with, and the briefing's versions."""
    return service.prompt(space, person)


@router.put("/genie/prompt/briefing")
def save_briefing(body: GenieBriefing, service: GenieService = Depends(genie), space: str = SpaceKey,
                  person: str = Who) -> dict[str, Any]:
    return service.save_briefing(body.text, body.base, space, person)


@router.post("/genie/prompt/briefing/write", dependencies=[Depends(require_budget)])
def write_briefing(body: ModelChoice, service: GenieService = Depends(genie), space: str = SpaceKey,
                   person: str = Who) -> StreamingResponse:
    """The model reads the tables afresh and writes the briefing again; the one before is kept."""
    return ndjson(service.write_briefing(body.model, space, person))


@router.post("/genie/prompt/briefing/{version_id}/restore")
def restore_briefing(version_id: GenieId, service: GenieService = Depends(genie), space: str = SpaceKey,
                     person: str = Who) -> dict[str, Any]:
    return service.restore_briefing(version_id, space, person)


@router.get("/genie/tables")
def tables(service: GenieService = Depends(genie), space: str = SpaceKey, person: str = Who) -> dict[str, Any]:
    """Every view with its columns, notes and row counts, as the model reads them."""
    return service.tables(space, person)


@router.get("/genie/size")
def size(service: GenieService = Depends(genie), space: str = SpaceKey) -> dict[str, Any]:
    """How many records the space's tables hold and how big they are: stored, and measured at most twice a day."""
    return service.size(space)


@router.post("/genie/size/measure")
def measure_size(service: GenieService = Depends(genie), space: str = SpaceKey) -> dict[str, Any]:
    """The same, counted again now, for after a load."""
    return service.size(space, fresh=True)


@router.post("/genie/setup")
def setup(service: GenieService = Depends(genie), space: str = SpaceKey) -> dict[str, Any]:
    """Creates the views and the read-only reader, and loads the policy documents. Safe to run again, and
    open to everybody, as it always makes the same ones and changes nothing that the space says."""
    return service.setup(space)


@router.post("/genie/sql")
def sql(body: GenieSql, service: GenieService = Depends(genie), space: str = SpaceKey,
        person: str = Who) -> dict[str, Any]:
    """SQL from the page's editor, run read-only. No model is involved, so it costs nothing."""
    return service.run_sql(body.sql, space, person)


@router.post("/genie/ask", dependencies=[Depends(require_budget)])
def ask(body: GenieAsk, service: GenieService = Depends(genie), space: str = SpaceKey,
        person: str = Who) -> StreamingResponse:
    """Genie works on the question; each step, result, chart and passage is streamed as it happens. The same question
    asked within the hour is served from the database, unless `fresh`."""
    return ndjson(service.ask(body.question, body.chat_id, body.model, space, body.fresh, person))


@media.get("/genie/chats/{chat_id}/files/{file_id}")
def file(chat_id: GenieId, file_id: str, service: GenieService = Depends(genie), space: str = SpaceKey,
         person: str = Who) -> FileResponse:
    """A file Genie made. A picture shows in the page; anything else, a web page included, only downloads, and the
    policy stops any script in one that is opened by itself."""
    path = service.file(chat_id, file_id, space, person)
    kind = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
    return FileResponse(path, media_type=kind, filename=path.name,
                        content_disposition_type="inline" if kind in PICTURES else "attachment",
                        headers={"Content-Security-Policy": "sandbox; default-src 'none'; style-src 'unsafe-inline'",
                                 "X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=3600"})


@router.get("/genie/chats")
def chats(service: GenieService = Depends(genie), space: str = SpaceKey, person: str = Who) -> dict[str, Any]:
    """The space's saved chats, for the list beside the conversation."""
    return service.chats(space, person)


@router.get("/genie/chats/{chat_id}")
def chat(chat_id: GenieId, service: GenieService = Depends(genie), space: str = SpaceKey,
         person: str = Who) -> dict[str, Any]:
    return service.chat(chat_id, space, person)


@router.delete("/genie/chats/{chat_id}")
def delete_chat(chat_id: GenieId, service: GenieService = Depends(genie), space: str = SpaceKey,
                person: str = Who) -> dict[str, Any]:
    return service.delete_chat(chat_id, space, person)


@router.post("/genie/feedback")
def feedback(body: GenieFeedback, service: GenieService = Depends(genie), space: str = SpaceKey,
             person: str = Who) -> dict[str, Any]:
    return service.feedback(body.chat_id, body.turn, body.rating, body.note, space, person)


@router.get("/genie/dashboard")
def dashboard(service: GenieService = Depends(genie), space: str = SpaceKey,
              person: str = Who, shared: bool = Shared) -> dict[str, Any]:
    """The person's own dashboard, or the shared one, with the rows each widget last had and when they were read."""
    return service.dashboard(space, person, shared)


@router.post("/genie/dashboard/refresh")
def refresh_dashboard(service: GenieService = Depends(genie), space: str = SpaceKey,
                      person: str = Who, shared: bool = Shared) -> dict[str, Any]:
    """Every widget's saved SQL run again. No model is involved, so it costs nothing."""
    return service.dashboard(space, person, shared, fresh=True)


@router.post("/genie/dashboard/widgets/{widget_id}/refresh")
def refresh_widget(widget_id: GenieId, service: GenieService = Depends(genie), space: str = SpaceKey,
                   person: str = Who) -> dict[str, Any]:
    return service.refresh_widget(widget_id, space, person)


@router.post("/genie/dashboard/widgets")
def add_widget(body: GenieWidget, service: GenieService = Depends(genie), space: str = SpaceKey,
               person: str = Who) -> dict[str, Any]:
    """Saves a widget on the person's own dashboard: an accepted draft, or an answer from the chat with the rows it showed."""
    widget = body.model_dump(exclude_none=True, exclude={"chat_id", "turn"})
    return service.add_widget(widget, space, body.chat_id, body.turn, person)


@router.post("/genie/dashboard/widgets/{widget_id}/copy")
def copy_widget(widget_id: GenieId, service: GenieService = Depends(genie), space: str = SpaceKey, person: str = Who,
                shared: bool = Shared) -> dict[str, Any]:
    """Puts a widget from the shared dashboard on the person's own, or with `shared` one of theirs on the shared one."""
    return service.copy_widget(widget_id, space, person, shared)


@router.delete("/genie/dashboard/widgets/{widget_id}")
def remove_widget(widget_id: GenieId, service: GenieService = Depends(genie), space: str = SpaceKey,
                  person: str = Who, shared: bool = Shared) -> dict[str, Any]:
    return service.remove_widget(widget_id, space, person, shared)


@router.post("/genie/dashboard/reset")
def reset_dashboard(service: GenieService = Depends(genie), space: str = SpaceKey, person: str = Who) -> dict[str, Any]:
    return service.reset_dashboard(space, person)


@router.post("/genie/dashboard/draft", dependencies=[Depends(require_budget)])
def draft(body: GenieDraft, service: GenieService = Depends(genie), space: str = SpaceKey,
          person: str = Who) -> StreamingResponse:
    """A widget drafted from a sentence, for the page to accept or reject. Nothing is saved here."""
    return ndjson(service.draft_widget(body.request, body.model, space, person))


@router.post("/genie/benchmarks/run", dependencies=[Depends(require_budget)])
def benchmarks(body: ModelChoice, service: GenieService = Depends(genie), space: str = SpaceKey,
               person: str = Who) -> StreamingResponse:
    """Asks every benchmark question and scores each answer against the benchmark's own SQL."""
    return ndjson(service.run_benchmarks(body.model, space, person))
