"""The agent frameworks page: design code for something a developer wants to build, from a framework's examples."""
from __future__ import annotations

import json
from fastapi import APIRouter, Depends
from fastapi.responses import StreamingResponse

from ..schemas import FrameworkDesignRequest
from ..services.framework_designer import FrameworkDesignerService
from ..shared import DEFAULT_MODEL
from .deps import framework_designer, require_budget, require_lab_page
from .streaming import ndjson

router = APIRouter(dependencies=[Depends(require_lab_page)])


@router.post("/agent-frameworks/design", dependencies=[Depends(require_budget)])
def design(body: FrameworkDesignRequest,
           service: FrameworkDesignerService = Depends(framework_designer)) -> StreamingResponse:
    """Newline-delimited JSON: one {"type": "context"} line, {"type": "text"} lines, then {"type": "done"} or "error"."""
    events = service.design(body.framework, body.request, body.model or DEFAULT_MODEL)
    return ndjson(json.dumps(event) + "\n" for event in events)
