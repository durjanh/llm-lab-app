"""The IT helpdesk's call centre: every call the voice agent's helpdesk role has taken, what was done, the tickets
raised and the figures a desk is run on. The calls themselves go through the voice agent's routes."""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends

from ..services.helpdesk import Helpdesk
from .deps import helpdesk, require_lab_page

router = APIRouter(dependencies=[Depends(require_lab_page)])


@router.get("/helpdesk/desk")
def desk(service: Helpdesk = Depends(helpdesk)) -> dict[str, Any]:
    """Calls (live and finished), tickets, known incidents and the desk's figures."""
    return service.desk()
